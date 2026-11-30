import { describe, expect, it } from "vitest";
import { RangeAllocator } from "../src/render/allocator";
import { Frustum, multiply, perspective, transformPoint, viewRotation } from "../src/render/math";
import { generateTexture, generateCrackTexture, hasTransparency, TEX_SIZE } from "../src/assets/proceduralTextures";

describe("GPU arena allocator", () => {
  it("allocates first-fit and coalesces on release", () => {
    const a = new RangeAllocator(100);
    const x = a.alloc(10)!, y = a.alloc(20)!, z = a.alloc(30)!;
    expect([x.start, y.start, z.start]).toEqual([0, 10, 30]);
    expect(a.used).toBe(60);
    a.release(y);
    expect(a.alloc(25)!.start).toBe(60); // y's hole (20) is too small
    const w = a.alloc(15)!;
    expect(w.start).toBe(10); // fits in y's hole
    a.release(w);
    a.release(x);
    a.release(z);
    expect(a.freeRanges).toBe(2);
    expect(a.alloc(60)!.start).toBe(0);
  });

  it("returns null when full and supports growing", () => {
    const a = new RangeAllocator(10);
    a.alloc(8);
    expect(a.alloc(5)).toBeNull();
    a.grow(20);
    expect(a.alloc(5)!.start).toBe(8);
    expect(a.largestFree).toBe(7);
  });

  it("detects double frees", () => {
    const a = new RangeAllocator(10);
    const x = a.alloc(4)!;
    a.release(x);
    expect(() => a.release(x)).toThrow();
  });

  it("stays consistent under random alloc/free", () => {
    const a = new RangeAllocator(1000);
    const live: Array<{ start: number; size: number }> = [];
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    for (let i = 0; i < 5000; i++) {
      if (live.length && rnd() < 0.5) a.release(live.splice(Math.floor(rnd() * live.length), 1)[0]);
      else {
        const r = a.alloc(1 + Math.floor(rnd() * 40));
        if (r) {
          for (const l of live) expect(r.start + r.size <= l.start || l.start + l.size <= r.start).toBe(true);
          live.push(r);
        }
      }
    }
    expect(a.used).toBe(live.reduce((n, l) => n + l.size, 0));
    for (const l of live.splice(0)) a.release(l);
    expect(a.freeRanges).toBe(1);
  });
});

describe("camera math and frustum culling", () => {
  const proj = perspective((70 * Math.PI) / 180, 16 / 9, 0.05, 500);

  it("looks along +Z at yaw 0 and -X at yaw 90 (Java convention)", () => {
    const vp0 = multiply(proj, viewRotation(0, 0));
    const [, , , w0] = transformPoint(vp0, 0, 0, 10);
    expect(w0).toBeGreaterThan(0); // in front (w = distance)
    const vp90 = multiply(proj, viewRotation(90, 0));
    expect(transformPoint(vp90, -10, 0, 0)[3]).toBeGreaterThan(0);
    expect(transformPoint(vp90, 10, 0, 0)[3]).toBeLessThan(0);
  });

  it("pitch +90 looks down", () => {
    const vp = multiply(proj, viewRotation(0, 89.9));
    expect(transformPoint(vp, 0, -10, 0)[3]).toBeGreaterThan(9);
  });

  it("culls boxes behind the camera and keeps boxes in front or around it", () => {
    const f = new Frustum();
    f.update(multiply(proj, viewRotation(0, 0)));
    expect(f.intersectsBox(-1, -1, 5, 1, 1, 7)).toBe(true);
    expect(f.intersectsBox(-1, -1, -20, 1, 1, -10)).toBe(false);
    expect(f.intersectsBox(-8, -8, -8, 8, 8, 8)).toBe(true); // camera inside
    expect(f.intersectsBox(200, -1, 5, 210, 1, 7)).toBe(false); // far to the side
    expect(f.intersectsBox(-1, -1, 600, 1, 1, 610)).toBe(false); // beyond far plane
  });
});

describe("procedural textures", () => {
  it("are deterministic 16x16 RGBA", () => {
    const a = generateTexture("stone");
    expect(a.length).toBe(TEX_SIZE * TEX_SIZE * 4);
    expect([...a]).toEqual([...generateTexture("stone")]);
    expect([...a]).not.toEqual([...generateTexture("dirt")]);
  });

  it("are opaque for solid materials and transparent where needed", () => {
    for (const n of ["stone", "dirt", "oak_planks", "oak_log", "oak_log_top", "diamond_ore", "red_wool", "bricks", "cobblestone"]) {
      expect(hasTransparency(generateTexture(n))).toBe(false);
    }
    for (const n of ["glass", "oak_leaves", "short_grass", "poppy", "water", "torch"]) expect(hasTransparency(generateTexture(n))).toBe(true);
    expect(hasTransparency(generateCrackTexture(5))).toBe(true);
  });
});
