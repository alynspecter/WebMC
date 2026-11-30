import { describe, expect, it } from "vitest";
import {
  blockIndex,
  chunkCoord,
  columnKey,
  columnKeyToCoords,
  localCoord,
  sectionIndexForY,
  sectionBaseY,
  sectionsAffectedByBlock,
  MIN_Y,
  MAX_Y,
} from "../src/core/coords";

describe("block coordinates", () => {
  it("maps world coords to chunk coords, including negatives", () => {
    expect(chunkCoord(0)).toBe(0);
    expect(chunkCoord(15)).toBe(0);
    expect(chunkCoord(16)).toBe(1);
    expect(chunkCoord(-1)).toBe(-1);
    expect(chunkCoord(-16)).toBe(-1);
    expect(chunkCoord(-17)).toBe(-2);
    expect(chunkCoord(-0.5)).toBe(-1);
    expect(chunkCoord(15.99)).toBe(0);
  });

  it("maps world coords to local 0..15, including negatives", () => {
    expect(localCoord(0)).toBe(0);
    expect(localCoord(17)).toBe(1);
    expect(localCoord(-1)).toBe(15);
    expect(localCoord(-16)).toBe(0);
    expect(localCoord(-17)).toBe(15);
    expect(localCoord(-0.25)).toBe(15);
  });

  it("round-trips chunk + local back to world coords", () => {
    for (let x = -100; x <= 100; x++) expect(chunkCoord(x) * 16 + localCoord(x)).toBe(x);
  });

  it("computes section indices across the full height range", () => {
    expect(sectionIndexForY(MIN_Y)).toBe(0);
    expect(sectionIndexForY(-49)).toBe(0);
    expect(sectionIndexForY(-48)).toBe(1);
    expect(sectionIndexForY(0)).toBe(4);
    expect(sectionIndexForY(MAX_Y)).toBe(23);
    expect(sectionBaseY(4)).toBe(0);
  });

  it("packs block indices as y<<8 | z<<4 | x", () => {
    expect(blockIndex(0, 0, 0)).toBe(0);
    expect(blockIndex(15, 0, 0)).toBe(15);
    expect(blockIndex(0, 0, 1)).toBe(16);
    expect(blockIndex(0, 1, 0)).toBe(256);
    expect(blockIndex(15, 15, 15)).toBe(4095);
  });

  it("gives unique, reversible column keys for negative and positive coords", () => {
    const seen = new Set<number>();
    for (let cx = -20; cx <= 20; cx++)
      for (let cz = -20; cz <= 20; cz++) {
        const k = columnKey(cx, cz);
        expect(seen.has(k)).toBe(false);
        seen.add(k);
        expect(columnKeyToCoords(k)).toEqual([cx, cz]);
      }
    expect(columnKeyToCoords(columnKey(-2_000_000, 1_999_999))).toEqual([-2_000_000, 1_999_999]);
  });
});

describe("chunk boundaries: sections affected by an edit", () => {
  it("is a single section for an interior block", () => {
    expect(sectionsAffectedByBlock(5, 70, 5)).toEqual([[0, sectionIndexForY(70), 0]]);
  });

  it("includes the neighbor column when on an X edge", () => {
    const s = sectionsAffectedByBlock(15, 70, 5);
    expect(s).toHaveLength(2);
    expect(s).toContainEqual([1, sectionIndexForY(70), 0]);
  });

  it("includes the negative-side neighbor for x = 0 and x = -16", () => {
    expect(sectionsAffectedByBlock(0, 70, 5)).toContainEqual([-1, sectionIndexForY(70), 0]);
    expect(sectionsAffectedByBlock(-16, 70, 5)).toContainEqual([-2, sectionIndexForY(70), 0]);
  });

  it("includes diagonal neighbors at a corner (8 sections at a 3-axis corner)", () => {
    expect(sectionsAffectedByBlock(15, 79, 15)).toHaveLength(8);
    expect(sectionsAffectedByBlock(-1, 64, -1)).toContainEqual([0, sectionIndexForY(64), 0]);
  });

  it("ignores sections outside the world height", () => {
    expect(sectionsAffectedByBlock(5, MIN_Y, 5)).toHaveLength(1);
    expect(sectionsAffectedByBlock(5, MAX_Y, 5)).toHaveLength(1);
  });
});
