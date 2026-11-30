import { describe, expect, it } from "vitest";
import { AIR, BlockRegistry, UNLOADED_BLOCK } from "../src/blocks/registry";
import { registerDefaultBlocks } from "../src/blocks/defaultBlocks";
import { buildBlockShapes } from "../src/blocks/shapes";
import { AABB } from "../src/physics/aabb";
import { moveBox, collides } from "../src/physics/collision";
import { raycastBlocks } from "../src/physics/raycast";
import { PlayerMovement, JUMP_VELOCITY, type MovementInput } from "../src/player/movement";
import { predictPlacement, protocolFace, cursorOnFace } from "../src/interaction/placement";
import type { BlockAccess } from "../src/world/chunkStore";

const reg = registerDefaultBlocks(new BlockRegistry());
const shapes = buildBlockShapes(reg);
const STONE = reg.id("stone");
const WATER = reg.id("water");
const GRASS = reg.id("short_grass");

/** Sparse test world: unspecified cells are air (no unloaded areas unless set). */
class TestWorld implements BlockAccess {
  private m = new Map<string, number>();
  set(x: number, y: number, z: number, id: number): this {
    this.m.set(`${x},${y},${z}`, id);
    return this;
  }
  floor(y: number, r = 20, id = STONE): this {
    for (let x = -r; x <= r; x++) for (let z = -r; z <= r; z++) this.set(x, y, z, id);
    return this;
  }
  getBlock(x: number, y: number, z: number): number {
    return this.m.get(`${Math.floor(x)},${Math.floor(y)},${Math.floor(z)}`) ?? AIR;
  }
}

const idle: MovementInput = { forward: 0, strafe: 0, jump: false, sneak: false, sprint: false };

function player(world: BlockAccess, x: number, y: number, z: number) {
  const p = new PlayerMovement(shapes, (id) => id === WATER);
  p.setPosition(x, y, z);
  return { p, tick: (input: MovementInput = idle, n = 1) => { for (let i = 0; i < n; i++) p.tick(world, input); } };
}

describe("AABB collision", () => {
  it("lands exactly on top of a floor", () => {
    const w = new TestWorld().floor(63);
    const { p, tick } = player(w, 0.5, 70, 0.5);
    tick(idle, 60);
    expect(p.y).toBeCloseTo(64, 10);
    expect(p.onGround).toBe(true);
    expect(p.vy).toBeLessThan(0); // gravity keeps pulling; contact resolves it each tick
  });

  it("stops at a wall with the box face flush against it", () => {
    const w = new TestWorld().floor(63);
    for (let y = 64; y < 67; y++) for (let z = -3; z <= 3; z++) w.set(3, y, z, STONE);
    const { p, tick } = player(w, 0.5, 64, 0.5);
    p.yaw = -90; // facing +X
    tick({ ...idle, forward: 1 }, 40);
    expect(p.x).toBeCloseTo(3 - 0.3, 6);
    expect(p.horizontalCollision).toBe(true);
  });

  it("cannot jump through a ceiling", () => {
    const w = new TestWorld().floor(63).floor(66);
    const { p, tick } = player(w, 0.5, 64, 0.5);
    tick({ ...idle, jump: true }, 20);
    expect(p.y + 1.8).toBeLessThanOrEqual(66 + 1e-9);
    expect(p.y).toBeGreaterThanOrEqual(64 - 1e-9);
  });

  it("treats unloaded blocks as solid", () => {
    const unloaded: BlockAccess = { getBlock: (_x, y) => (y < 64 ? UNLOADED_BLOCK : AIR) };
    const { p, tick } = player(unloaded, 0.5, 66, 0.5);
    tick(idle, 40);
    expect(p.y).toBeCloseTo(64, 10);
  });

  it("does not collide with non-solid blocks (water, plants)", () => {
    const w = new TestWorld().set(0, 64, 0, GRASS).set(1, 64, 0, WATER);
    expect(collides(w, shapes, AABB.entity(0.5, 64, 0.5, 0.6, 1.8))).toBe(false);
    expect(collides(w, shapes, AABB.entity(1.5, 64, 0.5, 0.6, 1.8))).toBe(false);
  });

  it("resolves a diagonal corner slide without tunneling", () => {
    const w = new TestWorld().set(1, 64, 1, STONE);
    const r = moveBox(w, shapes, AABB.entity(0.5, 64, 0.5, 0.6, 1.8), 0.6, 0, 0.6);
    expect(r.box.intersects(new AABB(1, 64, 1, 2, 65, 2))).toBe(false);
  });

  it("does not step up full blocks without jumping (vanilla step height 0.6)", () => {
    const w = new TestWorld().floor(63).set(2, 64, 0, STONE);
    const { p, tick } = player(w, 0.5, 64, 0.5);
    p.yaw = -90;
    tick({ ...idle, forward: 1 }, 30);
    expect(p.y).toBeCloseTo(64, 6);
    expect(p.x).toBeCloseTo(1.7, 6);
  });
});

describe("step-up onto partial blocks", () => {
  it("walks up a bottom slab (0.5 high) without jumping", async () => {
    const { buildServerRegistry } = await import("../src/blocks/serverBlocks");
    const sreg = buildServerRegistry([["air", null], ["stone", null], ["oak_slab", { type: "bottom", waterlogged: "false" }]]);
    const sshapes = buildBlockShapes(sreg);
    const w = new TestWorld();
    for (let x = -3; x <= 6; x++) for (let z = -3; z <= 3; z++) w.set(x, 63, z, 1);
    for (let z = -3; z <= 3; z++) w.set(2, 64, z, 2);
    const p = new PlayerMovement(sshapes, () => false);
    p.setPosition(0.5, 64, 0.5);
    p.yaw = -90;
    for (let i = 0; i < 30; i++) p.tick(w, { ...idle, forward: 1 });
    expect(p.x).toBeGreaterThan(3);
    expect(p.y).toBeCloseTo(64, 6); // stepped up onto the slab, then down off it
  });
});

describe("vanilla movement constants", () => {
  it("walks at ~4.317 m/s on flat ground", () => {
    const w = new TestWorld().floor(63, 200);
    const { p, tick } = player(w, 0.5, 64, 0.5);
    tick(idle, 5);
    tick({ ...idle, forward: 1 }, 40);
    const z0 = p.z;
    tick({ ...idle, forward: 1 }, 20);
    expect(p.z - z0).toBeCloseTo(4.317, 2);
  });

  it("sprints at ~5.612 m/s", () => {
    const w = new TestWorld().floor(63, 200);
    const { p, tick } = player(w, 0.5, 64, 0.5);
    tick(idle, 5);
    tick({ ...idle, forward: 1, sprint: true }, 40);
    const z0 = p.z;
    tick({ ...idle, forward: 1, sprint: true }, 20);
    expect(p.z - z0).toBeCloseTo(5.612, 2);
  });

  it("jumps ~1.25 blocks high", () => {
    const w = new TestWorld().floor(63);
    const { p, tick } = player(w, 0.5, 64, 0.5);
    tick(idle, 3);
    let maxY = p.y;
    p.tick(w, { ...idle, jump: true });
    expect(p.vy).toBeCloseTo((JUMP_VELOCITY - 0.08) * 0.98, 10);
    for (let i = 0; i < 20; i++) {
      p.tick(w, idle);
      maxY = Math.max(maxY, p.y);
    }
    expect(maxY - 64).toBeGreaterThan(1.24);
    expect(maxY - 64).toBeLessThan(1.26);
  });

  it("does not walk off a ledge while sneaking", () => {
    const w = new TestWorld();
    for (let x = -5; x <= 0; x++) for (let z = -5; z <= 5; z++) w.set(x, 63, z, STONE);
    const { p, tick } = player(w, -0.5, 64, 0.5);
    p.yaw = -90;
    tick({ ...idle, forward: 1, sneak: true }, 100);
    expect(p.y).toBeCloseTo(64, 6);
    expect(p.x).toBeLessThan(1 + 0.3);
  });

  it("bounces on slime (vy reversed), not while sneaking; ice keeps momentum", async () => {
    const { surfaceOf } = await import("../src/player/movement");
    const { buildServerRegistry } = await import("../src/blocks/serverBlocks");
    const sreg = buildServerRegistry([["air", null], ["slime_block", null], ["ice", null], ["stone", null]]);
    const sshapes = buildBlockShapes(sreg);
    const surf = (id: number) => surfaceOf(sreg.tryGet(id)?.block ?? "");
    const w = new TestWorld();
    for (let x = -3; x <= 3; x++) for (let z = -3; z <= 3; z++) w.set(x, 63, z, 1);
    const drop = (sneak: boolean) => {
      const p = new PlayerMovement(sshapes, () => false, () => false, () => null, surf);
      p.setPosition(0.5, 68, 0.5);
      let peak = 0, landed = false;
      for (let i = 0; i < 60; i++) {
        p.tick(w, { ...idle, sneak });
        if (p.y < 64.01) landed = true;
        if (landed) peak = Math.max(peak, p.y);
      }
      return peak;
    };
    expect(drop(false)).toBeGreaterThan(66); // bounced back up most of the 4-block drop
    expect(drop(true)).toBeLessThan(64.01); // sneaking lands flat
    // Ice: after releasing the key the player slides much further than on stone.
    const slide = (block: number) => {
      const w2 = new TestWorld();
      for (let x = -3; x <= 3; x++) for (let z = -3; z <= 60; z++) w2.set(x, 63, z, block);
      const p = new PlayerMovement(sshapes, () => false, () => false, () => null, surf);
      p.setPosition(0.5, 64, 0.5);
      for (let i = 0; i < 3; i++) p.tick(w2, idle);
      for (let i = 0; i < 20; i++) p.tick(w2, { ...idle, forward: 1 });
      const z0 = p.z;
      for (let i = 0; i < 40; i++) p.tick(w2, idle);
      return p.z - z0;
    };
    expect(slide(2)).toBeGreaterThan(slide(3) * 3);
  });

  it("crouches at the end of the tick, so the first sneaking move still uses the standing box", async () => {
    // Live capture of a kick: a top slab 1.5 above the floor, player flush with its edge. The server
    // checks the move of the tick shift goes down with the standing box; entering then is rejected.
    const { buildServerRegistry } = await import("../src/blocks/serverBlocks");
    const sreg = buildServerRegistry([["air", null], ["stone", null], ["oak_slab", { type: "top", waterlogged: "false" }]]);
    const sshapes = buildBlockShapes(sreg);
    const w = new TestWorld();
    for (let x = -3; x <= 6; x++) for (let z = -3; z <= 3; z++) w.set(x, 63, z, 1);
    for (let x = 1; x <= 6; x++) for (let z = -3; z <= 3; z++) w.set(x, 65, z, 2); // slab bottom at y 65.5
    const p = new PlayerMovement(sshapes, () => false);
    p.setPosition(0.7, 64, 0.5); // box max x = 1.0: touching the slab's edge
    p.yaw = -90; // facing +x
    const standing = () => collides(w, sshapes, AABB.entity(p.x, p.y, p.z, 0.6, 1.8));
    p.tick(w, { ...idle, forward: 1, sneak: true });
    expect(standing()).toBe(false); // first tick: still blocked by the standing box
    expect(p.sneaking).toBe(true);
    for (let i = 0; i < 20; i++) p.tick(w, { ...idle, forward: 1, sneak: true });
    expect(p.x).toBeGreaterThan(1.5); // then walks under it crouched
    // Releasing shift under the slab keeps the crouch (no room to stand).
    p.tick(w, { ...idle, forward: 1 });
    expect(p.sneaking).toBe(true);
    expect(p.height).toBeCloseTo(1.5, 6);
  });
});

describe("raycast", () => {
  const w = new TestWorld().set(0, 64, 3, STONE).set(5, 64, 0, GRASS).set(0, 60, 0, WATER);

  it("hits the first block and reports the face", () => {
    const hit = raycastBlocks(w, shapes, 0.5, 64.5, 0.5, 0, 0, 1, 5)!;
    expect([hit.x, hit.y, hit.z, hit.face]).toEqual([0, 64, 3, 4]); // north face (-Z)
    expect(hit.distance).toBeCloseTo(2.5);
  });

  it("respects reach distance", () => {
    expect(raycastBlocks(w, shapes, 0.5, 64.5, 0.5, 0, 0, 1, 2)).toBeNull();
  });

  it("uses smaller outline boxes for plants and passes through water", () => {
    const hit = raycastBlocks(w, shapes, 0.5, 64.5, 0.5, 1, 0, 0, 6)!;
    expect(hit.x).toBe(5);
    expect(hit.px).toBeCloseTo(5.125);
    expect(raycastBlocks(w, shapes, 0.5, 64.5, 0.5, 0, -1, 0, 10)).toBeNull();
  });

  it("handles negative coordinates and diagonal rays", () => {
    const w2 = new TestWorld().set(-3, 64, -3, STONE);
    const d = Math.SQRT1_2;
    const hit = raycastBlocks(w2, shapes, -0.5, 64.5, -0.5, -d, 0, -d, 6)!;
    expect([hit.x, hit.y, hit.z]).toEqual([-3, 64, -3]);
  });
});

describe("block placement prediction", () => {
  const w = new TestWorld().floor(63).set(2, 64, 2, GRASS);
  const farBox = AABB.entity(10.5, 64, 10.5, 0.6, 1.8);

  it("places against the clicked face", () => {
    const hit = raycastBlocks(w, shapes, 0.5, 66, 0.5, 0, -1, 0, 5)!;
    expect(predictPlacement(w, reg, hit, true, farBox)).toEqual({ x: 0, y: 64, z: 0 });
  });

  it("replaces replaceable blocks in place (short grass)", () => {
    const hit = raycastBlocks(w, shapes, 2.5, 66, 2.5, 0, -1, 0, 5)!;
    expect(hit.blockId).toBe(GRASS);
    expect(predictPlacement(w, reg, hit, true, farBox)).toEqual({ x: 2, y: 64, z: 2 });
  });

  it("refuses to place a solid block inside the player", () => {
    const hit = raycastBlocks(w, shapes, 0.5, 66, 0.5, 0, -1, 0, 5)!;
    expect(predictPlacement(w, reg, hit, true, AABB.entity(0.5, 64, 0.5, 0.6, 1.8))).toBeNull();
    expect(predictPlacement(w, reg, hit, false, AABB.entity(0.5, 64, 0.5, 0.6, 1.8))).not.toBeNull();
  });

  it("refuses to place above the build limit", () => {
    const top = new TestWorld().set(0, 319, 0, STONE);
    const hit = raycastBlocks(top, shapes, 0.5, 318, 0.5, 0, 1, 0, 5);
    expect(hit).not.toBeNull();
    const fromAbove = { ...hit!, face: 3 };
    expect(predictPlacement(top, reg, fromAbove, true, farBox)).toBeNull();
  });

  it("maps engine faces to protocol faces and computes the cursor position", () => {
    expect([0, 1, 2, 3, 4, 5].map(protocolFace)).toEqual([4, 5, 0, 1, 2, 3]);
    const hit = raycastBlocks(w, shapes, 0.25, 66, 0.75, 0, -1, 0, 5)!;
    const [cx, cy, cz] = cursorOnFace(hit);
    expect(cx).toBeCloseTo(0.25);
    expect(cy).toBeCloseTo(1);
    expect(cz).toBeCloseTo(0.75);
  });
});

describe("sprinting and hunger", () => {
  it("sprints with the sprint input and goes faster than walking", () => {
    const w = new TestWorld().floor(63, 60);
    const walk = player(w, 0.5, 64, 0.5);
    walk.tick({ ...idle, forward: 1 }, 20);
    const run = player(w, 0.5, 64, 0.5);
    run.tick({ ...idle, forward: 1, sprint: true }, 20);
    expect(run.p.sprinting).toBe(true);
    expect(Math.abs(run.p.z)).toBeGreaterThan(Math.abs(walk.p.z) * 1.2);
  });

  it("cannot sprint when hunger forbids it (food <= 6)", () => {
    const w = new TestWorld().floor(63, 60);
    const { p, tick } = player(w, 0.5, 64, 0.5);
    p.canSprint = false;
    tick({ ...idle, forward: 1, sprint: true }, 10);
    expect(p.sprinting).toBe(false);
  });
});
