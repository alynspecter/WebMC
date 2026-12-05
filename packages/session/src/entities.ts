import { textToPlain, type AddEntity, type EntityDataEntry, type EntityMove, type EntityTeleport, type ItemStack } from "@webcraft/protocol";

/**
 * Client-side view of the server's entities (other players, mobs, dropped items...). The server
 * is authoritative: positions only come from its packets. Like the vanilla client, each update
 * sets a target that the entity glides to over a few ticks, so deltas and absolute syncs blend
 * smoothly.
 */
export interface TrackedEntity {
  id: number;
  uuid: string;
  type: string;
  /** Position at the previous and current client tick (render interpolates between them). */
  px: number; py: number; pz: number;
  x: number; y: number; z: number;
  /** Server position the entity glides toward. */
  tx: number; ty: number; tz: number;
  steps: number;
  yaw: number; pitch: number; headYaw: number;
  pyaw: number; pheadYaw: number;
  tyaw: number; tpitch: number; theadYaw: number;
  onGround: boolean;
  /** Item entities (index 8) and item frames (index 9): the stack. */
  item: ItemStack | null;
  /** Spawn data (direction for frames and paintings, block state for falling blocks...). */
  spawnData: number;
  /** Entity data by index, as last sent. */
  data: Map<number, unknown>;
  /** Custom name (index 2) as plain text, and whether it is always shown (index 3). */
  customName: string | null;
  nameVisible: boolean;
  /** Equipment by slot (0 main hand, 1 off hand, 2 feet, 3 legs, 4 chest, 5 head). */
  equipment: Map<number, ItemStack | null>;
  /** Client ticks since spawn (animation phase). */
  age: number;
  /** Velocity for client-simulated entities (items, falling blocks, projectiles), blocks/tick. */
  vx: number; vy: number; vz: number;
  /** Ticks left of the red hurt flash. */
  hurtTime: number;
  /** Body rotation computed on the client like vanilla LivingEntity.tickHeadTurn (degrees), and last tick's. */
  bodyYaw: number;
  pbodyYaw: number;
  /** Creeper swell (0..30) and last tick's, driven by the swell direction (entity data 16). */
  swell: number;
  pswell: number;
  /** Ticks left of the arm swing (Animate packet), 0 = idle. */
  swingTime: number;
  /** Entity holding this one's lead (Set Entity Link), or null. */
  leashHolder: number | null;
  /** Walk animation: distance moved, smoothed speed. */
  /** WalkAnimationState: position (advances by speed each tick) and speed, with last tick's speed for interpolation. */
  walkDist: number;
  walkSpeed: number;
  pwalkSpeed: number;
  /** Ender dragon wing flap phase (EnderDragon.flapTime) and last tick's. */
  flap?: number;
  pflap?: number;
  /** Slimes and magma cubes: squish (vanilla Slime.squish / oSquish / targetSquish) and last tick's ground state. */
  squish?: number;
  psquish?: number;
  targetSquish?: number;
  wasOnGround?: boolean;
  /** Being collected (Take Item Entity): flies to the collector for 3 ticks, then disappears. */
  pickup?: { collector: number; t: number; sx: number; sy: number; sz: number; removed: boolean };
}

const LERP_STEPS = 3;

/** Client-simulated entities: gravity per tick and drag, like their vanilla physics. */
const PHYSICS: Record<string, { gravity: number; drag: number; bounce?: boolean; stick?: boolean }> = {
  item: { gravity: 0.04, drag: 0.98 },
  experience_orb: { gravity: 0.03, drag: 0.98 },
  falling_block: { gravity: 0.04, drag: 0.98 },
  tnt: { gravity: 0.04, drag: 0.98 },
  arrow: { gravity: 0.05, drag: 0.99, stick: true },
  spectral_arrow: { gravity: 0.05, drag: 0.99, stick: true },
  trident: { gravity: 0.05, drag: 0.99, stick: true },
  snowball: { gravity: 0.03, drag: 0.99 },
  egg: { gravity: 0.03, drag: 0.99 },
  ender_pearl: { gravity: 0.03, drag: 0.99 },
  splash_potion: { gravity: 0.05, drag: 0.99 },
  lingering_potion: { gravity: 0.05, drag: 0.99 },
  experience_bottle: { gravity: 0.07, drag: 0.99 },
};

function wrapDeg(a: number): number {
  a %= 360;
  if (a >= 180) a -= 360;
  if (a < -180) a += 360;
  return a;
}

export class EntityTracker {
  readonly entities = new Map<number, TrackedEntity>();
  /** The local player's entity id (never tracked here). */
  selfId = -1;

  constructor(private readonly typeNames: readonly string[]) {}

  add(a: AddEntity): void {
    if (a.id === this.selfId) return;
    this.entities.set(a.id, {
      id: a.id,
      uuid: a.uuid,
      type: (this.typeNames[a.type] ?? `unknown_${a.type}`).replace(/^minecraft:/, ""),
      px: a.x, py: a.y, pz: a.z, x: a.x, y: a.y, z: a.z, tx: a.x, ty: a.y, tz: a.z, steps: 0,
      yaw: a.yaw, pitch: a.pitch, headYaw: a.headYaw, pyaw: a.yaw, pheadYaw: a.headYaw,
      tyaw: a.yaw, tpitch: a.pitch, theadYaw: a.headYaw,
      onGround: false, item: null, equipment: new Map(), age: 0, walkDist: 0, walkSpeed: 0, pwalkSpeed: 0,
      spawnData: a.data, data: new Map(), customName: null, nameVisible: false, hurtTime: 0, leashHolder: null, bodyYaw: a.yaw, pbodyYaw: a.yaw, swingTime: 0, swell: 0, pswell: 0,
      vx: a.velocity[0], vy: a.velocity[1], vz: a.velocity[2],
    });
  }

  /** Where an entity (or the local player) is, for pickup animations; set by the session. */
  positionOf: (id: number) => readonly [number, number, number] | null = (id) => {
    const e = this.entities.get(id);
    return e ? [e.x, e.y, e.z] : null;
  };

  remove(ids: readonly number[]): void {
    for (const id of ids) {
      const e = this.entities.get(id);
      // An item or orb being collected finishes its flight first (the server removes it at once).
      if (e?.pickup) e.pickup.removed = true;
      else this.entities.delete(id);
    }
  }

  /** Take Item Entity: vanilla ItemPickupParticle, 3 ticks from where it was to the collector. */
  collect(id: number, collector: number): void {
    const e = this.entities.get(id);
    if (e && !e.pickup) e.pickup = { collector, t: 0, sx: e.x, sy: e.y, sz: e.z, removed: false };
  }

  move(m: EntityMove): void {
    const e = this.entities.get(m.id);
    if (!e) return;
    e.tx += m.dx;
    e.ty += m.dy;
    e.tz += m.dz;
    if (m.yaw !== null) e.tyaw = m.yaw;
    if (m.pitch !== null) e.tpitch = m.pitch;
    e.onGround = m.onGround;
    e.steps = LERP_STEPS;
  }

  sync(t: EntityTeleport): void {
    const e = this.entities.get(t.id);
    if (!e) return;
    e.tx = t.x;
    e.ty = t.y;
    e.tz = t.z;
    e.tyaw = t.yaw;
    e.tpitch = t.pitch;
    e.onGround = t.onGround;
    e.steps = LERP_STEPS;
  }

  /** Set Entity Motion for another entity: its velocity (used by client-simulated entities). */
  motion(id: number, v: readonly [number, number, number]): void {
    const e = this.entities.get(id);
    if (!e) return;
    e.vx = v[0];
    e.vy = v[1];
    e.vz = v[2];
  }

  headRotation(id: number, headYaw: number): void {
    const e = this.entities.get(id);
    if (e) e.theadYaw = headYaw;
  }

  setData(id: number, entries: readonly EntityDataEntry[]): void {
    const e = this.entities.get(id);
    if (!e) return;
    for (const d of entries) {
      e.data.set(d.index, d.value);
      if (d.index === 2) e.customName = d.value ? textToPlain(d.value as never) : null;
      if (d.index === 3) e.nameVisible = d.value === true;
      const itemIndex = e.type === "item" ? 8 : e.type.endsWith("item_frame") ? 9 : -1;
      if (d.index === itemIndex) e.item = (d.value as ItemStack | null) ?? null;
    }
  }

  setEquipment(id: number, items: ReadonlyMap<number, ItemStack | null>): void {
    const e = this.entities.get(id);
    if (e) for (const [slot, stack] of items) e.equipment.set(slot, stack);
  }

  /** Damage Event: start the hurt flash (10 ticks, like vanilla). */
  hurt(id: number): void {
    const e = this.entities.get(id);
    if (e) e.hurtTime = 10;
  }

  clear(): void {
    this.entities.clear();
  }

  /**
   * One client tick: glide toward targets, advance animation. Items, falling blocks and thrown
   * things are simulated like the vanilla client does (velocity, gravity, drag, landing on the
   * block below); the server's position packets still correct them.
   * `groundAt(x, y, z)` gives the top of the collision boxes in the block at that point, or null.
   */
  tick(groundAt: (x: number, y: number, z: number) => number | null = () => null): void {
    for (const e of this.entities.values()) {
      e.px = e.x; e.py = e.y; e.pz = e.z; e.pyaw = e.yaw; e.pheadYaw = e.headYaw; e.pbodyYaw = e.bodyYaw;
      if (e.pickup) {
        const p = e.pickup;
        p.t++;
        const to = this.positionOf(p.collector);
        if (p.t > 3 || !to) {
          // A partial pickup leaves the rest of the stack where it was.
          if (p.removed) this.entities.delete(e.id);
          else {
            e.x = e.px = p.sx; e.y = e.py = p.sy; e.z = e.pz = p.sz;
            e.pickup = undefined;
          }
          continue;
        }
        const f = p.t / 3;
        e.x = p.sx + (to[0] - p.sx) * f;
        e.y = p.sy + (to[1] + 0.5 - p.sy) * f;
        e.z = p.sz + (to[2] - p.sz) * f;
        continue;
      }
      if (e.swingTime > 0) e.swingTime--;
      if (e.type === "ender_dragon") {
        // EnderDragon.aiStep: flapTime += 0.2 / (horizontal speed * 10 + 1) * 2^(vertical speed), halved while perched.
        e.pflap = e.flap ?? 0;
        const vx = e.x - e.px, vy = e.y - e.py, vz = e.z - e.pz;
        let f = (0.2 / (Math.hypot(vx, vz) * 10 + 1)) * Math.pow(2, vy);
        const phase = e.data.get(16);
        if (typeof phase === "number" && phase >= 5 && phase <= 7) f *= 0.5;
        e.flap = e.pflap + f;
      }
      if (e.type === "slime" || e.type === "magma_cube") {
        // Slime.tick (client): squash on landing, stretch on take-off, easing back.
        e.psquish = e.squish ?? 0;
        let target = e.targetSquish ?? 0;
        e.squish = e.psquish + (target - e.psquish) * 0.5;
        if (e.onGround && e.wasOnGround === false) target = -0.5;
        else if (!e.onGround && e.wasOnGround) target = 1;
        e.wasOnGround = e.onGround;
        e.targetSquish = target * 0.6;
      }
      if (e.type === "creeper") {
        // Creeper.tick (client): swell += swell direction (data 16: -1 idle, 1 fuse), 0..30.
        e.pswell = e.swell;
        const dir = e.data.get(16);
        e.swell = Math.max(0, Math.min(30, e.swell + (typeof dir === "number" ? dir : -1)));
      }
      const phys = PHYSICS[e.type];
      if (phys && e.steps === 0) {
        e.vy -= phys.gravity;
        let nx = e.x + e.vx, ny = e.y + e.vy, nz = e.z + e.vz;
        const top = groundAt(Math.floor(nx), Math.floor(ny), Math.floor(nz));
        if (top !== null && ny < top) {
          ny = top;
          e.vy = phys.bounce ? -e.vy * 0.5 : 0;
          e.vx *= 0.6;
          e.vz *= 0.6;
          if (phys.stick) e.vx = e.vy = e.vz = 0;
        }
        const wall = groundAt(Math.floor(nx), Math.floor(e.y + 0.05), Math.floor(nz));
        if (wall !== null && wall > e.y + 0.05) {
          nx = e.x;
          nz = e.z;
          e.vx = e.vz = 0;
        }
        e.x = e.tx = nx;
        e.y = e.ty = ny;
        e.z = e.tz = nz;
        e.vx *= phys.drag;
        e.vy *= phys.drag;
        e.vz *= phys.drag;
      }
      if (e.steps > 0) {
        const k = 1 / e.steps;
        e.x += (e.tx - e.x) * k;
        e.y += (e.ty - e.y) * k;
        e.z += (e.tz - e.z) * k;
        e.yaw += wrapDeg(e.tyaw - e.yaw) * k;
        e.pitch += (e.tpitch - e.pitch) * k;
        e.steps--;
      }
      e.headYaw += wrapDeg(e.theadYaw - e.headYaw) * 0.5;
      const moved = Math.hypot(e.x - e.px, e.z - e.pz);
      // LivingEntity.tick + tickHeadTurn: the body turns toward the walking direction (or the
      // entity's yaw when still), 30% per tick, and is dragged along when the head turns more
      // than 50 degrees away from it.
      const dx = e.x - e.px, dz = e.z - e.pz;
      const target = dx * dx + dz * dz > 0.0025 ? (Math.atan2(dz, dx) * 180) / Math.PI - 90 : e.yaw;
      e.bodyYaw += wrapDeg(target - e.bodyYaw) * 0.3;
      const rel = wrapDeg(e.headYaw - e.bodyYaw);
      if (Math.abs(rel) > 50) e.bodyYaw += rel - Math.sign(rel) * 50;
      // WalkAnimationState.update(min(distance * 4, 1), 0.4): speed eases toward the target, the
      // position advances by the speed (the limb phase), as LivingEntity.calculateEntityAnimation.
      e.pwalkSpeed = e.walkSpeed;
      e.walkSpeed += (Math.min(1, moved * 4) - e.walkSpeed) * 0.4;
      e.walkDist += e.walkSpeed;
      e.age++;
      if (e.hurtTime > 0) e.hurtTime--;
    }
  }
}
