import { candleFlames, panel, type BlockRegistry, type EntityDraw, type EntityRenderer } from "@webcraft/engine";

/**
 * Client-side ambient particles, following vanilla's emitters:
 *  - ClientLevel.animateTick: each tick, 667 random positions within 16 blocks and 667 within 32
 *    (x + rand(r) - rand(r), so nearer blocks are picked more often) run their block's
 *    animateTick: torches (smoke + flame), redstone torches (red dust), lit candles (small flame,
 *    30% smoke), lit campfires (lava pops, 1 in 5).
 *  - Campfire block entities tick every tick: cosy smoke columns (CampfireBlockEntity.particleTick).
 * Motion, lifetimes and sizes approximate the vanilla particle classes.
 */
type Kind = "flame" | "small_flame" | "soul_flame" | "copper_flame" | "smoke" | "dust" | "lava" | "cosy_smoke";

interface Particle {
  kind: Kind;
  x: number; y: number; z: number;
  px: number; py: number; pz: number;
  vx: number; vy: number; vz: number;
  age: number;
  life: number;
  /** Quad width in blocks. */
  size: number;
  frame: number;
}

type Emitter =
  | { type: "torch"; flame: Kind; wall: string | null }
  | { type: "redstone_torch"; wall: string | null }
  | { type: "candle"; flames: Array<[number, number, number]> }
  | { type: "campfire"; soul: boolean };

const OPP: Record<string, [number, number]> = { north: [0, 1], south: [0, -1], west: [1, 0], east: [-1, 0] };
const MAX = 1000;

export class Particles {
  private list: Particle[] = [];
  private emitters = new Map<number, Emitter | null>();
  private campfires = new Map<string, [number, number, number]>();
  private readonly quad = panel(1, 1, 0.001);

  constructor(private readonly registry: BlockRegistry) {}

  get count(): number {
    return this.list.length;
  }

  private emitterFor(id: number): Emitter | null {
    let e = this.emitters.get(id);
    if (e !== undefined) return e;
    e = null;
    const def = this.registry.tryGet(id);
    if (def) {
      const b = def.block, p = def.properties ?? {};
      const wall = b.endsWith("wall_torch") ? (p.facing ?? "north") : null;
      if (b === "redstone_torch" || b === "redstone_wall_torch") e = p.lit === "false" ? null : { type: "redstone_torch", wall };
      else if (/^(torch|wall_torch)$/.test(b)) e = { type: "torch", flame: "flame", wall };
      else if (/^soul_(wall_)?torch$/.test(b)) e = { type: "torch", flame: "soul_flame", wall };
      else if (/^copper_(wall_)?torch$/.test(b)) e = { type: "torch", flame: "copper_flame", wall };
      else if ((b === "candle" || b.endsWith("_candle")) && p.lit === "true") e = { type: "candle", flames: candleFlames(p) };
      else if ((b === "campfire" || b === "soul_campfire") && p.lit === "true") e = { type: "campfire", soul: b === "soul_campfire" };
    }
    this.emitters.set(id, e);
    return e;
  }

  private add(kind: Kind, x: number, y: number, z: number, vx = 0, vy = 0, vz = 0): void {
    if (this.list.length >= MAX) return;
    const r = Math.random;
    let life = 20, size = 0.2 * (r() * 0.5 + 0.5);
    switch (kind) {
      case "flame": case "soul_flame": case "copper_flame":
        life = Math.floor(8 / (r() * 0.8 + 0.2)) + 4;
        vx = vx * 0.01 + (r() - 0.5) * 0.004; vy = vy * 0.01 + (r() - 0.5) * 0.004; vz = vz * 0.01 + (r() - 0.5) * 0.004;
        break;
      case "small_flame":
        life = Math.floor(8 / (r() * 0.8 + 0.2)) + 4;
        size *= 0.5;
        vx = (r() - 0.5) * 0.002; vy = (r() - 0.5) * 0.002; vz = (r() - 0.5) * 0.002;
        break;
      case "smoke":
        life = Math.floor(8 / (r() * 0.8 + 0.2));
        size *= 0.75;
        vx = (r() - 0.5) * 0.02; vy = 0.01 + r() * 0.02; vz = (r() - 0.5) * 0.02;
        break;
      case "dust":
        life = Math.floor(8 / (r() * 0.8 + 0.2));
        size *= 0.75;
        vx = (r() - 0.5) * 0.02; vy = (r() - 0.5) * 0.02; vz = (r() - 0.5) * 0.02;
        break;
      case "lava":
        life = Math.floor(16 / (r() * 0.8 + 0.2));
        size *= r() * 2 + 0.2;
        vy = r() * 0.4 + 0.05;
        break;
      case "cosy_smoke":
        life = 280 + Math.floor(r() * 50);
        size = 0.6 + r() * 0.6;
        break;
    }
    this.list.push({ kind, x, y, z, px: x, py: y, pz: z, vx, vy, vz, age: 0, life, size, frame: Math.floor(r() * 12) });
  }

  /** One client tick: emit around the player, then move and age every particle. */
  tick(getBlock: (x: number, y: number, z: number) => number, px: number, py: number, pz: number): void {
    const rnd = (n: number) => Math.floor(Math.random() * n);
    const bx = Math.floor(px), by = Math.floor(py), bz = Math.floor(pz);
    for (let i = 0; i < 667; i++) {
      for (const radius of [16, 32]) {
        const x = bx + rnd(radius) - rnd(radius), y = by + rnd(radius) - rnd(radius), z = bz + rnd(radius) - rnd(radius);
        const e = this.emitterFor(getBlock(x, y, z));
        if (e) this.animate(e, x, y, z);
      }
    }
    // Campfire block entities: smoke every tick while still lit and within 32 blocks.
    for (const [key, [x, y, z]] of this.campfires) {
      const e = this.emitterFor(getBlock(x, y, z));
      if (!e || e.type !== "campfire" || Math.abs(x - px) > 32 || Math.abs(z - pz) > 32) {
        this.campfires.delete(key);
        continue;
      }
      if (Math.random() < 0.11) {
        const n = rnd(2) + 2;
        for (let k = 0; k < n; k++) {
          const sign = () => (Math.random() < 0.5 ? 1 : -1);
          this.add("cosy_smoke", x + 0.5 + (Math.random() / 3) * sign(), y + Math.random() + Math.random(), z + 0.5 + (Math.random() / 3) * sign(), 0, 0.07, 0);
        }
      }
    }
    for (const p of this.list) {
      p.px = p.x; p.py = p.y; p.pz = p.z;
      p.age++;
      switch (p.kind) {
        case "smoke": case "dust":
          p.vy += 0.004;
          p.vx *= 0.96; p.vy *= 0.96; p.vz *= 0.96;
          break;
        case "lava":
          p.vy -= 0.03;
          p.vx *= 0.999; p.vz *= 0.999;
          if (p.y + p.vy <= Math.floor(p.y) && getBlock(Math.floor(p.x), Math.floor(p.y) - 1, Math.floor(p.z)) !== 0) p.vy = 0;
          break;
        case "cosy_smoke":
          p.vx += (Math.random() / 5000) * (Math.random() < 0.5 ? 1 : -1);
          p.vz += (Math.random() / 5000) * (Math.random() < 0.5 ? 1 : -1);
          p.vy -= 3e-6;
          break;
        default:
          p.vx *= 0.96; p.vy *= 0.96; p.vz *= 0.96;
      }
      p.x += p.vx; p.y += p.vy; p.z += p.vz;
    }
    this.list = this.list.filter((p) => p.age < p.life);
  }

  private animate(e: Emitter, x: number, y: number, z: number): void {
    const r = Math.random;
    switch (e.type) {
      case "torch": {
        let [px, py, pz] = [x + 0.5, y + 0.7, z + 0.5];
        if (e.wall) {
          const [ox, oz] = OPP[e.wall] ?? [0, 0];
          px += 0.27 * ox; py += 0.22; pz += 0.27 * oz;
        }
        this.add("smoke", px, py, pz);
        this.add(e.flame, px, py, pz);
        return;
      }
      case "redstone_torch": {
        let [px, py, pz] = [x + 0.5 + (r() - 0.5) * 0.2, y + 0.7 + (r() - 0.5) * 0.2, z + 0.5 + (r() - 0.5) * 0.2];
        if (e.wall) {
          const [ox, oz] = OPP[e.wall] ?? [0, 0];
          px += 0.27 * ox; py += 0.22; pz += 0.27 * oz;
        }
        this.add("dust", px, py, pz);
        return;
      }
      case "candle":
        for (const [fx, fy, fz] of e.flames) {
          if (r() < 0.3) this.add("smoke", x + fx, y + fy, z + fz);
          this.add("small_flame", x + fx, y + fy, z + fz);
        }
        return;
      case "campfire":
        this.campfires.set(`${x},${y},${z}`, [x, y, z]);
        if (Math.floor(r() * 5) === 0) {
          const n = Math.floor(r() * 1) + 1;
          for (let i = 0; i < n; i++) this.add("lava", x + 0.5, y + 0.5, z + 0.5, r() / 2, 5e-5, r() / 2);
        }
        return;
    }
  }

  private texturePath(p: Particle): string {
    switch (p.kind) {
      case "flame": case "small_flame": return "particle/flame";
      case "soul_flame": return "particle/soul_fire_flame";
      case "copper_flame": return "particle/copper_fire_flame";
      case "lava": return "particle/lava";
      case "cosy_smoke": return `particle/big_smoke_${p.frame % 12}`;
      default: return `particle/generic_${Math.min(7, Math.floor((p.age / p.life) * 8))}`;
    }
  }

  /**
   * Camera-facing quads relative to the camera, split into the glowing (flames, lava: full
   * brightness) and the lit, translucent (smoke, dust) sets.
   */
  draws(r: EntityRenderer, load: (url: string) => Promise<ImageBitmap | null>, cam: { x: number; y: number; z: number; yaw: number; pitch: number }, alpha: number): { glow: EntityDraw[]; smoke: EntityDraw[] } {
    const glow: EntityDraw[] = [], smoke: EntityDraw[] = [];
    const rotY = Math.PI - (cam.yaw * Math.PI) / 180;
    const rotX = -(cam.pitch * Math.PI) / 180;
    // Glowing particles are unlit and untinted: one draw per texture, with the camera-facing quads
    // transformed here (the same translate · rotY · rotX · scale the renderer would apply).
    const cy = Math.cos(rotY), sy = Math.sin(rotY), cx = Math.cos(rotX), sx = Math.sin(rotX);
    const batches = new Map<WebGLTexture, number[]>();
    const q = this.quad;
    const yr = (cam.yaw * Math.PI) / 180, pr = (cam.pitch * Math.PI) / 180;
    const lx = -Math.sin(yr) * Math.cos(pr), ly = -Math.sin(pr), lz = Math.cos(yr) * Math.cos(pr);
    for (const p of this.list) {
      const x = p.px + (p.x - p.px) * alpha - cam.x, y = p.py + (p.y - p.py) * alpha - cam.y, z = p.pz + (p.z - p.pz) * alpha - cam.z;
      const d2 = x * x + y * y + z * z;
      if (d2 > 48 * 48) continue;
      // Behind the camera (outside any field of view): not drawn.
      if (x * lx + y * ly + z * lz < -1) continue;
      const f = (p.age + alpha) / p.life;
      let size = p.size;
      let tint: [number, number, number, number] | undefined;
      if (p.kind === "flame" || p.kind === "small_flame" || p.kind === "soul_flame" || p.kind === "copper_flame") size *= 1 - f * f * 0.5;
      else if (p.kind === "lava") size *= 1 - f * f;
      else if (p.kind === "smoke") { size *= Math.min(1, f * 32); tint = [0.3, 0.3, 0.3, 1]; }
      else if (p.kind === "dust") { size *= Math.min(1, f * 32); tint = [1, 0, 0, 1]; }
      else if (p.kind === "cosy_smoke") tint = [1, 1, 1, p.age >= p.life - 60 ? Math.max(0, (p.life - p.age) / 60) * 0.9 : 0.9];
      const path = this.texturePath(p);
      const texture = r.imageTexture(`tex:${path}`, `/textures/${path}.png`, load, [200, 200, 200]);
      if (p.kind === "smoke" || p.kind === "dust" || p.kind === "cosy_smoke") {
        smoke.push({ vertices: q, texture, x, y, z, rotY, rotX, scale: size, tint });
        continue;
      }
      let b = batches.get(texture);
      if (!b) batches.set(texture, (b = []));
      for (let i = 0; i < q.length; i += 6) {
        const vx = q[i] * size, vy = q[i + 1] * size, vz = q[i + 2] * size;
        b.push(
          cy * vx + sy * sx * vy + sy * cx * vz + x,
          cx * vy - sx * vz + y,
          -sy * vx + cy * sx * vy + cy * cx * vz + z,
          q[i + 3], q[i + 4], q[i + 5],
        );
      }
    }
    for (const [texture, v] of batches) glow.push({ vertices: new Float32Array(v), texture, x: 0, y: 0, z: 0, rotY: 0 });
    return { glow, smoke };
  }
}
