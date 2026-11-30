import type { BlockAccess } from "../world/chunkStore";
import { AABB } from "../physics/aabb";
import { collides, moveBox, type CollisionShapes } from "../physics/collision";

/**
 * Client-side movement prediction at 20 ticks/s, using the vanilla client's movement constants so
 * the server's movement checks accept the result. The server stays authoritative: a
 * `player_position` packet replaces this state (see ServerSession).
 *
 * Limits: no ice/soul-sand/honey friction, simplified swimming,
 * no status effects or attribute modifiers (speed comes from Player Abilities defaults).
 */
export const PLAYER_WIDTH = 0.6;
export const PLAYER_HEIGHT = 1.8;
export const PLAYER_SNEAK_HEIGHT = 1.5;
export const EYE_HEIGHT = 1.62;
export const SNEAK_EYE_HEIGHT = 1.27;
export const GRAVITY = 0.08;
export const VERTICAL_DRAG = 0.98;
export const JUMP_VELOCITY = 0.42;

/** Vanilla per-block movement properties (Block.friction, speedFactor, jumpFactor, fall-on bounce). */
export interface Surface {
  friction?: number;
  speedFactor?: number;
  jumpFactor?: number;
  /** Landing reverses vy times this (slime 1.0, beds 0.66), unless the sneak key is held. */
  bounce?: number;
  /** Slime stepOn: slows horizontal motion while resting on it. */
  sticky?: boolean;
}
const NORMAL: Surface = {};

/** Vanilla values by block name (BlockBehaviour.Properties of each block). */
export function surfaceOf(block: string): Surface | null {
  if (block === "ice" || block === "packed_ice" || block === "frosted_ice") return { friction: 0.98 };
  if (block === "blue_ice") return { friction: 0.989 };
  if (block === "slime_block") return { friction: 0.8, bounce: 1, sticky: true };
  if (block === "honey_block") return { speedFactor: 0.4, jumpFactor: 0.5 };
  if (block === "soul_sand") return { speedFactor: 0.4 };
  if (block.endsWith("_bed")) return { bounce: 0.66 };
  return null;
}
export const BASE_MOVEMENT_SPEED = 0.1;
export const SPRINT_MULTIPLIER = 1.3;
export const DEFAULT_SLIPPERINESS = 0.6;
export const AIR_FRICTION = 0.91;
export const SNEAK_INPUT_SCALE = 0.3;
export const STEP_HEIGHT = 0.6;

export interface MovementInput {
  /** -1..1, +1 = forward (W). */
  forward: number;
  /** -1..1, +1 = left (A), matching the vanilla convention. */
  strafe: number;
  jump: boolean;
  sneak: boolean;
  sprint: boolean;
}

export interface Abilities {
  flying: boolean;
  mayFly: boolean;
  flySpeed: number;
  walkSpeed: number;
}

export class PlayerMovement {
  x = 0;
  y = 0;
  z = 0;
  vx = 0;
  vy = 0;
  vz = 0;
  /** Degrees, vanilla convention: 0 = +Z (south), 90 = -X (west). */
  yaw = 0;
  /** Degrees, -90 up .. 90 down. */
  pitch = 0;
  onGround = false;
  horizontalCollision = false;
  /** Vanilla minorHorizontalCollision: the blocked move still went within 8 degrees of the input direction. */
  minorHorizontalCollision = false;
  private inputDir: [number, number] = [0, 0];
  sprinting = false;
  sneaking = false;
  inLiquid = false;
  abilities: Abilities = { flying: false, mayFly: false, flySpeed: 0.05, walkSpeed: BASE_MOVEMENT_SPEED };
  private jumpCooldown = 0;

  constructor(
    private readonly shapes: CollisionShapes,
    private readonly isLiquid: (id: number) => boolean,
    /** Ladders, vines, scaffolding... (the server's minecraft:climbable block tag). */
    private readonly isClimbable: (id: number) => boolean = () => false,
    /** Horizontal flow direction of the liquid at a block (not normalised), or null. */
    private readonly liquidFlow: (world: BlockAccess, x: number, y: number, z: number) => [number, number] | null = () => null,
    /** Movement properties of a block state (null = a normal block). */
    private readonly surface: (id: number) => Surface | null = () => null,
  ) {}

  private sneakKey = false;
  private surfaceAt(world: BlockAccess, dy: number): Surface {
    return this.surface(world.getBlock(Math.floor(this.x), Math.floor(this.y + dy), Math.floor(this.z))) ?? NORMAL;
  }
  /** Vanilla getBlockSpeedFactor / getBlockJumpFactor: the block at the feet, else the one below. */
  private factor(world: BlockAccess, key: "speedFactor" | "jumpFactor"): number {
    const here = this.surfaceAt(world, 0)[key];
    return here ?? this.surfaceAt(world, -0.5000001)[key] ?? 1;
  }

  /** Vanilla fluid pushing: normalised sum of the flows of touched water blocks, 0.014 per tick. */
  private pushByFluid(world: BlockAccess): void {
    const b = this.box();
    let fx = 0, fz = 0, n = 0;
    for (let y = Math.floor(b.minY); y <= Math.floor(b.maxY - 1e-7); y++)
      for (let z = Math.floor(b.minZ); z <= Math.floor(b.maxZ - 1e-7); z++)
        for (let x = Math.floor(b.minX); x <= Math.floor(b.maxX - 1e-7); x++) {
          const f = this.liquidFlow(world, x, y, z);
          if (!f) continue;
          fx += f[0];
          fz += f[1];
          n++;
        }
    if (!n) return;
    fx /= n;
    fz /= n;
    const len = Math.hypot(fx, fz);
    if (len < 1e-6) return;
    this.vx += (fx / len) * 0.014;
    this.vz += (fz / len) * 0.014;
  }

  /** Vanilla onClimbable(): the block at the player's feet is climbable. */
  onClimbable(world: BlockAccess): boolean {
    return this.isClimbable(world.getBlock(Math.floor(this.x), Math.floor(this.y), Math.floor(this.z)));
  }

  /** Swimming pose (sprint-swimming, or crawling where even crouching does not fit): 0.6 tall. */
  swimPose = false;
  /** Sprint-swimming state (vanilla Entity.isSwimming). */
  swimming = false;
  /** Active effects by mob_effect id -> amplifier (levitation 24 confirmed live; jump boost 7, slow falling 27). */
  readonly effects = new Map<number, number>();
  /** Movement speed attribute when the server sent one (else abilities.walkSpeed). */
  speedAttribute: number | null = null;
  /** Vanilla: no sprinting at 6 food or less (unless the player may fly). Set by the session. */
  canSprint = true;
  /** Gliding with an elytra (started by the session, ends on landing or in water). */
  fallFlying = false;

  get height(): number {
    if (this.abilities.flying) return PLAYER_HEIGHT;
    if (this.fallFlying) return 0.6;
    return this.swimPose ? 0.6 : this.sneaking ? PLAYER_SNEAK_HEIGHT : PLAYER_HEIGHT;
  }

  get eyeHeight(): number {
    if (this.abilities.flying) return EYE_HEIGHT;
    if (this.fallFlying) return 0.4;
    return this.swimPose ? 0.4 : this.sneaking ? SNEAK_EYE_HEIGHT : EYE_HEIGHT;
  }

  box(): AABB {
    return AABB.entity(this.x, this.y, this.z, PLAYER_WIDTH, this.height);
  }

  setPosition(x: number, y: number, z: number): void {
    this.x = x;
    this.y = y;
    this.z = z;
  }

  tick(world: BlockAccess, input: MovementInput): void {
    this.travel(world, input);
    // Vanilla Player.updatePlayerPose(), at the END of the tick: this tick's move used last tick's
    // box, as the server's does. Crouching a tick early lets the client step under a 1.5-block gap
    // the server still checks with the standing box (invalid_player_movement kick).
    // Desired pose: swimming (sprint-swimming), crouching (sneak key) or standing; if it does not
    // fit, crouch, and if that does not fit either, crawl in the swimming pose (vanilla).
    const fits = (h: number) => !collides(world, this.shapes, AABB.entity(this.x, this.y, this.z, PLAYER_WIDTH, h));
    let pose: "stand" | "crouch" | "swim" = this.abilities.flying ? "stand" : this.swimming ? "swim" : input.sneak ? "crouch" : "stand";
    if (pose === "stand" && !fits(PLAYER_HEIGHT)) pose = fits(PLAYER_SNEAK_HEIGHT) ? "crouch" : "swim";
    else if (pose === "crouch" && !fits(PLAYER_SNEAK_HEIGHT)) pose = "swim";
    this.sneaking = pose === "crouch";
    this.swimPose = pose === "swim";
  }

  private travel(world: BlockAccess, input: MovementInput): void {
    let forward = input.forward * 0.98;
    let strafe = input.strafe * 0.98;
    // Input slow-down follows the current pose (vanilla isMovingSlowly: crouching or crawling).
    if (this.sneaking || (this.swimPose && !this.swimming)) {
      forward *= SNEAK_INPUT_SCALE;
      strafe *= SNEAK_INPUT_SCALE;
    }
    if (input.sprint && forward > 0 && !this.sneaking && this.canSprint) this.sprinting = true;
    if (!this.canSprint && !this.abilities.flying) this.sprinting = false;
    // Vanilla shouldStopRunSprinting: glancing collisions (minor) keep the sprint.
    if (forward <= 0 || (this.horizontalCollision && !this.minorHorizontalCollision) || this.sneaking) this.sprinting = false;
    this.inputDir = [strafe, forward];

    if (this.jumpCooldown > 0) this.jumpCooldown--;
    this.inLiquid = this.touchesLiquid(world);

    if (this.abilities.flying) {
      if (input.jump) this.vy += this.abilities.flySpeed * 3;
      if (input.sneak) this.vy -= this.abilities.flySpeed * 3;
      const speed = this.abilities.flySpeed * (this.sprinting ? 2 : 1);
      this.accelerate(strafe, forward, speed);
      this.move(world);
      this.vx *= AIR_FRICTION;
      this.vz *= AIR_FRICTION;
      this.vy *= 0.6;
      return;
    }

    // Sprint-swimming (Entity.updateSwimming): starts when sprinting with the eyes under water,
    // continues while sprinting in water.
    const eyeIn = this.isLiquid(world.getBlock(Math.floor(this.x), Math.floor(this.y + this.eyeHeight), Math.floor(this.z)));
    this.swimming = this.swimming ? this.sprinting && this.inLiquid : this.sprinting && this.inLiquid && eyeIn;

    if (this.fallFlying && (this.onGround || this.inLiquid)) this.fallFlying = false;
    if (this.fallFlying) {
      this.travelFallFlying(world);
      return;
    }

    if (this.inLiquid) {
      this.pushByFluid(world);
      if (this.swimming) {
        // Player.travel while swimming: steer vertically toward the look direction.
        const lookY = -Math.sin((this.pitch * Math.PI) / 180);
        const k = lookY < -0.2 ? 0.085 : 0.06;
        const waterAbove = this.isLiquid(world.getBlock(Math.floor(this.x), Math.floor(this.y + 1 - 0.1), Math.floor(this.z)));
        if (lookY <= 0 || input.jump || waterAbove) this.vy += (lookY - this.vy) * k;
      } else if (input.jump) this.vy += 0.04;
      this.accelerate(strafe, forward, 0.02);
      this.move(world);
      // Water drag: 0.8, or 0.9 while sprinting (LivingEntity.travelInFluid).
      const drag = this.sprinting ? 0.9 : 0.8;
      this.vx *= drag;
      this.vy *= 0.8;
      this.vz *= drag;
      if (!this.swimming) this.vy -= 0.02;
      return;
    }

    this.sneakKey = input.sneak;
    if (input.jump && this.onGround && this.jumpCooldown === 0) {
      // Jump boost adds 0.1 per level (LivingEntity.getJumpBoostPower).
      const boost = this.effects.has(7) ? 0.1 * (this.effects.get(7)! + 1) : 0;
      this.vy = JUMP_VELOCITY * this.factor(world, "jumpFactor") + boost;
      if (this.sprinting) {
        const r = (this.yaw * Math.PI) / 180;
        this.vx -= Math.sin(r) * 0.2;
        this.vz += Math.cos(r) * 0.2;
      }
      this.jumpCooldown = 10;
    }
    // Vanilla: friction of the block under the feet (getBlockPosBelowThatAffectsMyMovement).
    const slip = this.onGround ? (this.surfaceAt(world, -0.5000001).friction ?? DEFAULT_SLIPPERINESS) : DEFAULT_SLIPPERINESS;
    const friction = this.onGround ? slip * AIR_FRICTION : AIR_FRICTION;
    const moveSpeed = (this.speedAttribute ?? this.abilities.walkSpeed) * (this.sprinting ? SPRINT_MULTIPLIER : 1);
    // Vanilla: ground acceleration scales with the block's raw slipperiness cubed (0.6^3 = 0.216).
    const speed = this.onGround ? moveSpeed * (0.21600002 / (slip * slip * slip)) : this.sprinting ? 0.026 : 0.02;
    this.accelerate(strafe, forward, speed);
    // Vanilla isStayingOnGroundSurface(): the sneak key, not the crouching pose. Forced crouching
    // under a low ceiling with the key released does not stop at edges.
    if (input.sneak && !this.abilities.flying && this.onGround) this.backOffFromEdge(world);
    // Climbing (LivingEntity.handleOnClimbable): limited horizontal speed and fall speed, sneaking
    // holds position; pushing into the wall or jumping climbs at 0.2 before gravity.
    const climbing = this.onClimbable(world);
    if (climbing) {
      this.vx = Math.max(-0.15, Math.min(0.15, this.vx));
      this.vz = Math.max(-0.15, Math.min(0.15, this.vz));
      this.vy = Math.max(this.vy, -0.15);
      if (this.sneaking && this.vy < 0) this.vy = 0;
    }
    this.move(world);
    if (climbing && (this.horizontalCollision || input.jump)) this.vy = 0.2;
    // LivingEntity.travel: levitation lifts toward 0.05 per level; slow falling caps gravity at 0.01 when falling.
    if (this.effects.has(24)) this.vy = (this.vy + (0.05 * (this.effects.get(24)! + 1) - this.vy) * 0.2) * VERTICAL_DRAG;
    else {
      const g = this.effects.has(27) && this.vy <= 0 ? Math.min(GRAVITY, 0.01) : GRAVITY;
      this.vy = (this.vy - g) * VERTICAL_DRAG;
    }
    this.vx *= friction;
    this.vz *= friction;
  }

  /** Apply a server correction (absolute values already resolved). */
  teleport(x: number, y: number, z: number, yaw: number, pitch: number, vx: number, vy: number, vz: number): void {
    this.setPosition(x, y, z);
    this.yaw = yaw;
    this.pitch = pitch;
    this.vx = vx;
    this.vy = vy;
    this.vz = vz;
  }

  private accelerate(strafe: number, forward: number, speed: number): void {
    let len = strafe * strafe + forward * forward;
    if (len < 1e-7) return;
    len = Math.sqrt(len);
    if (len < 1) len = 1;
    const s = (strafe / len) * speed;
    const f = (forward / len) * speed;
    const r = (this.yaw * Math.PI) / 180;
    const sin = Math.sin(r);
    const cos = Math.cos(r);
    this.vx += s * cos - f * sin;
    this.vz += f * cos + s * sin;
  }

  private move(world: BlockAccess): void {
    const box = this.box();
    let r = moveBox(world, this.shapes, box, this.vx, this.vy, this.vz);
    // Step up (vanilla maxUpStep 0.6): slabs, snow layers, paths. Only when grounded and blocked.
    if (!this.abilities.flying && (this.onGround || (r.onGround && this.vy < 0)) && (r.collidedX || r.collidedZ)) {
      const up = moveBox(world, this.shapes, box, 0, STEP_HEIGHT, 0);
      const across = moveBox(world, this.shapes, up.box, this.vx, 0, this.vz);
      const down = moveBox(world, this.shapes, across.box, 0, -up.dy + Math.min(0, this.vy), 0);
      const stepped = Math.hypot(across.dx, across.dz);
      if (stepped > Math.hypot(r.dx, r.dz) + 1e-7) {
        r = { ...across, dy: up.dy + down.dy, collidedY: down.collidedY, onGround: true, box: down.box };
      }
    }
    this.x += r.dx;
    this.y += r.dy;
    this.z += r.dz;
    this.onGround = r.onGround;
    this.horizontalCollision = r.collidedX || r.collidedZ;
    this.minorHorizontalCollision = this.horizontalCollision && this.isCollisionMinor(r.dx, r.dz);
    if (r.collidedX) this.vx = 0;
    if (r.collidedZ) this.vz = 0;
    // Block.updateEntityMovementAfterFallOn: slime and beds bounce (not while the sneak key is held).
    const on = this.surfaceAt(world, -0.2);
    if (r.collidedY) {
      if (this.vy < 0 && on.bounce && !this.sneakKey) this.vy = -this.vy * on.bounce;
      else this.vy = 0;
    }
    // SlimeBlock.stepOn: sticky while resting on it.
    if (this.onGround && on.sticky && Math.abs(this.vy) < 0.1 && !this.sneakKey) {
      const d = 0.4 + Math.abs(this.vy) * 0.2;
      this.vx *= d;
      this.vz *= d;
    }
    // Entity.move: soul sand and honey slow horizontal motion.
    const sf = this.factor(world, "speedFactor");
    if (sf !== 1) {
      this.vx *= sf;
      this.vz *= sf;
    }
  }

  /** LivingEntity.travelFallFlying (elytra), with gravity 0.08 (0.01 when slow falling and sinking). */
  private travelFallFlying(world: BlockAccess): void {
    const yr = (this.yaw * Math.PI) / 180, pr = (this.pitch * Math.PI) / 180;
    const lx = -Math.sin(yr) * Math.cos(pr), ly = -Math.sin(pr), lz = Math.cos(yr) * Math.cos(pr);
    const d0 = Math.hypot(lx, lz);
    const d1 = Math.hypot(this.vx, this.vz);
    const d2 = Math.hypot(lx, ly, lz);
    let d3 = Math.cos(pr);
    d3 = d3 * d3 * Math.min(1, d2 / 0.4);
    const g = this.effects.has(27) && this.vy <= 0 ? 0.01 : GRAVITY;
    this.vy += g * (-1 + d3 * 0.75);
    if (this.vy < 0 && d0 > 0) {
      const d4 = this.vy * -0.1 * d3;
      this.vx += (lx * d4) / d0;
      this.vy += d4;
      this.vz += (lz * d4) / d0;
    }
    if (pr < 0 && d0 > 0) {
      const d5 = d1 * -Math.sin(pr) * 0.04;
      this.vx += (-lx * d5) / d0;
      this.vy += d5 * 3.2;
      this.vz += (-lz * d5) / d0;
    }
    if (d0 > 0) {
      this.vx += ((lx / d0) * d1 - this.vx) * 0.1;
      this.vz += ((lz / d0) * d1 - this.vz) * 0.1;
    }
    this.vx *= 0.99;
    this.vy *= 0.98;
    this.vz *= 0.99;
    this.move(world);
  }

  /** Vanilla LocalPlayer.isHorizontalCollisionMinor: angle between input direction and actual move < 8 degrees. */
  private isCollisionMinor(mx: number, mz: number): boolean {
    const r = (this.yaw * Math.PI) / 180;
    const sin = Math.sin(r), cos = Math.cos(r);
    const [side, fwd] = this.inputDir;
    const dx = side * cos - fwd * sin;
    const dz = fwd * cos + side * sin;
    const a = dx * dx + dz * dz, b = mx * mx + mz * mz;
    if (a < 1e-5 || b < 1e-5) return false;
    const c = Math.max(-1, Math.min(1, (dx * mx + dz * mz) / Math.sqrt(a * b)));
    return Math.acos(c) < 0.13962634;
  }

  /** Vanilla sneaking: shrink horizontal motion so the box keeps ground under it. */
  private backOffFromEdge(world: BlockAccess): void {
    const step = 0.05;
    const hasGround = (dx: number, dz: number) => collides(world, this.shapes, this.box().offset(dx, -0.6, dz));
    let dx = this.vx;
    let dz = this.vz;
    while (dx !== 0 && !hasGround(dx, 0)) dx = Math.abs(dx) < step ? 0 : dx - Math.sign(dx) * step;
    while (dz !== 0 && !hasGround(0, dz)) dz = Math.abs(dz) < step ? 0 : dz - Math.sign(dz) * step;
    while (dx !== 0 && dz !== 0 && !hasGround(dx, dz)) {
      dx = Math.abs(dx) < step ? 0 : dx - Math.sign(dx) * step;
      dz = Math.abs(dz) < step ? 0 : dz - Math.sign(dz) * step;
    }
    this.vx = dx;
    this.vz = dz;
  }

  private touchesLiquid(world: BlockAccess): boolean {
    const b = this.box();
    for (let y = Math.floor(b.minY); y <= Math.floor(b.maxY - 1e-7); y++)
      for (let z = Math.floor(b.minZ); z <= Math.floor(b.maxZ - 1e-7); z++)
        for (let x = Math.floor(b.minX); x <= Math.floor(b.maxX - 1e-7); x++) if (this.isLiquid(world.getBlock(x, y, z))) return true;
    return false;
  }

  /** Unit look vector from yaw/pitch (vanilla convention). */
  lookVector(): [number, number, number] {
    const yr = (this.yaw * Math.PI) / 180;
    const pr = (this.pitch * Math.PI) / 180;
    return [-Math.sin(yr) * Math.cos(pr), -Math.sin(pr), Math.cos(yr) * Math.cos(pr)];
  }
}
