import { describe, expect, it } from "vitest";
import { SectionOcclusion, VIS_ALL, VIS_NONE, sectionVisibility } from "../src/render/occlusion";

describe("section visibility (flood fill)", () => {
  it("air links every face, solid links none", () => {
    expect([...sectionVisibility(() => false)]).toEqual([...VIS_ALL]);
    expect([...sectionVisibility(() => true)]).toEqual([...VIS_NONE]);
  });

  it("a straight tunnel along x links only -X and +X", () => {
    const v = sectionVisibility((_x, y, z) => !(y === 8 && z === 8));
    expect(v[0]).toBe(0b000011);
    expect(v[1]).toBe(0b000011);
    expect(v[2]).toBe(0);
    expect(v[3]).toBe(0);
  });

  it("two separate pockets do not link each other's faces", () => {
    // Open cells at the -X face (x=0) and the +Y face (y=15), not touching.
    const v = sectionVisibility((x, y) => !(x === 0 && y < 4) && !(y === 15 && x > 8));
    expect(v[0] & (1 << 3)).toBe(0);
    expect(v[3] & (1 << 0)).toBe(0);
  });
});

describe("occlusion walk", () => {
  it("does not see through a wall of solid sections", () => {
    const o = new SectionOcclusion();
    // Solid sections at x = 2 for every y and z in range: nothing beyond is reachable.
    for (let y = 0; y < 24; y++) for (let z = -4; z <= 4; z++) o.set(2, y, z, VIS_NONE);
    o.update(0, 5, 0, 4, 0);
    expect(o.isReachable(1, 5, 0)).toBe(true);
    expect(o.isReachable(2, 5, 0)).toBe(true); // the wall itself is reached (its faces are drawn)
    expect(o.isReachable(3, 5, 0)).toBe(false);
    expect(o.isReachable(-3, 5, 0)).toBe(true);
  });

  it("sees through a tunnel section in the wall, and recomputes when it is filled", () => {
    const o = new SectionOcclusion();
    for (let y = 0; y < 24; y++) for (let z = -4; z <= 4; z++) o.set(2, y, z, VIS_NONE);
    const tunnel = sectionVisibility((_x, y, z) => !(y === 8 && z === 8));
    o.set(2, 5, 0, tunnel);
    o.update(0, 5, 0, 4, 0);
    expect(o.isReachable(3, 5, 0)).toBe(true);
    o.set(2, 5, 0, VIS_NONE);
    o.update(0, 5, 0, 4, 1000);
    expect(o.isReachable(3, 5, 0)).toBe(false);
  });

  it("buried caves are hidden from the surface", () => {
    const o = new SectionOcclusion();
    // Sections y 0..9 solid (stone), above is air; a cave section at y 3.
    for (let x = -4; x <= 4; x++) for (let z = -4; z <= 4; z++) for (let y = 0; y < 10; y++) o.set(x, y, z, VIS_NONE);
    o.set(1, 3, 1, VIS_ALL);
    o.update(0, 15, 0, 4, 0);
    expect(o.isReachable(0, 9, 0)).toBe(true); // surface layer
    expect(o.isReachable(1, 3, 1)).toBe(false);
    expect(o.isReachable(0, 8, 0)).toBe(false);
  });
});
