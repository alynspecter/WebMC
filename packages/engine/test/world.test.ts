import { describe, expect, it } from "vitest";
import { Section } from "../src/world/section";
import { ChunkColumn } from "../src/world/column";
import { ChunkStore, type BlockChange } from "../src/world/chunkStore";
import { AIR, BlockRegistry, UNLOADED_BLOCK } from "../src/blocks/registry";
import { registerDefaultBlocks } from "../src/blocks/defaultBlocks";
import { MAX_Y, MIN_Y } from "../src/core/coords";

describe("Section", () => {
  it("starts uniform and expands on first differing write", () => {
    const s = Section.filled(AIR);
    expect(s.isUniform()).toBe(true);
    expect(s.set(10, AIR)).toBe(false);
    expect(s.isUniform()).toBe(true);
    expect(s.set(10, 3)).toBe(true);
    expect(s.isUniform()).toBe(false);
    expect(s.get(10)).toBe(3);
    expect(s.nonAirCount).toBe(1);
    s.set(10, AIR);
    expect(s.isEmpty).toBe(true);
    s.compact();
    expect(s.isUniform()).toBe(true);
  });

  it("compacts uniform arrays in fromData", () => {
    expect(Section.fromData(new Uint16Array(4096).fill(1)).isUniform()).toBe(true);
    const d = new Uint16Array(4096).fill(1);
    d[4095] = 2;
    const s = Section.fromData(d);
    expect(s.isUniform()).toBe(false);
    expect(s.nonAirCount).toBe(4096);
  });
});

describe("ChunkStore", () => {
  function storeWith(...coords: Array<[number, number]>): ChunkStore {
    const st = new ChunkStore();
    for (const [cx, cz] of coords) st.addColumn(new ChunkColumn(cx, cz));
    return st;
  }

  it("reads and writes across chunk boundaries with negative coordinates", () => {
    const st = storeWith([-1, -1], [0, -1], [-1, 0], [0, 0]);
    const pts: Array<[number, number, number, number]> = [
      [-1, 64, -1, 1],
      [0, 64, 0, 2],
      [-16, 64, 15, 3],
      [15, 64, -16, 4],
      [-1, MIN_Y, 0, 5],
      [0, MAX_Y, -1, 6],
    ];
    for (const [x, y, z, id] of pts) expect(st.setBlock(x, y, z, id)).toBe(true);
    for (const [x, y, z, id] of pts) expect(st.getBlock(x, y, z)).toBe(id);
    expect(st.getColumn(-1, -1)!.getBlock(15, 64, 15)).toBe(1);
    expect(st.getColumn(-1, 0)!.getBlock(0, 64, 15)).toBe(3);
  });

  it("returns UNLOADED below the world and in unloaded columns, AIR above", () => {
    const st = storeWith([0, 0]);
    expect(st.getBlock(0, MIN_Y - 1, 0)).toBe(UNLOADED_BLOCK);
    expect(st.getBlock(0, MAX_Y + 1, 0)).toBe(AIR);
    expect(st.getBlock(16, 64, 0)).toBe(UNLOADED_BLOCK);
    expect(st.setBlock(16, 64, 0, 1)).toBe(false);
    expect(st.setBlock(0, MAX_Y + 1, 0, 1)).toBe(false);
  });

  it("fires change events only for real changes and marks columns modified", () => {
    const st = storeWith([0, 0]);
    const changes: BlockChange[] = [];
    st.addListener({ blockChanged: (c) => changes.push(c) });
    st.setBlock(3, 70, 4, 7);
    st.setBlock(3, 70, 4, 7);
    expect(changes).toEqual([{ x: 3, y: 70, z: 4, oldId: AIR, newId: 7 }]);
    expect(st.getColumn(0, 0)!.modified).toBe(true);
  });

  it("fires load/unload events", () => {
    const st = new ChunkStore();
    const log: string[] = [];
    st.addListener({ columnLoaded: (c) => log.push(`+${c.cx},${c.cz}`), columnUnloaded: (c) => log.push(`-${c.cx},${c.cz}`) });
    st.addColumn(new ChunkColumn(2, -3));
    st.addColumn(new ChunkColumn(2, -3));
    st.removeColumn(2, -3);
    st.removeColumn(2, -3);
    expect(log).toEqual(["+2,-3", "-2,-3", "+2,-3", "-2,-3"]);
  });

  it("finds the top block of a column", () => {
    const col = new ChunkColumn(0, 0);
    col.setBlock(1, 10, 1, 1);
    col.setBlock(1, -60, 1, 1);
    expect(col.topY(1, 1, (id) => id !== AIR)).toBe(10);
    expect(col.topY(2, 2, (id) => id !== AIR)).toBe(null);
  });
});

describe("BlockRegistry", () => {
  const reg = registerDefaultBlocks(new BlockRegistry());

  it("reserves id 0 for air and derives properties", () => {
    expect(reg.id("air")).toBe(0);
    const stone = reg.byName("stone");
    expect(stone.solid && stone.opaque && stone.targetable).toBe(true);
    const glass = reg.byName("glass");
    expect(glass.solid).toBe(true);
    expect(glass.opaque).toBe(false);
    const water = reg.byName("water");
    expect(water.solid || water.targetable).toBe(false);
    expect(water.replaceable).toBe(true);
    const grass = reg.byName("short_grass");
    expect(grass.solid).toBe(false);
    expect(grass.targetable && grass.replaceable).toBe(true);
    expect(reg.byName("bedrock").hardness).toBe(-1);
  });

  it("resolves per-face textures in west,east,down,up,north,south order", () => {
    expect(reg.byName("grass_block").faceTextures).toEqual([
      "grass_block_side",
      "grass_block_side",
      "dirt",
      "grass_block_top",
      "grass_block_side",
      "grass_block_side",
    ]);
    expect(reg.byName("stone").faceTextures.every((t) => t === "stone")).toBe(true);
  });

  it("rejects duplicates and unknown names", () => {
    expect(() => reg.register({ name: "stone" })).toThrow();
    expect(() => reg.byName("nope")).toThrow();
  });

  it("builds compact render and physics tables", () => {
    const names = reg.textureNames();
    const t = reg.buildRenderTable((n) => names.indexOf(n));
    expect(t.count).toBe(reg.size);
    expect(t.opaque[reg.id("stone")]).toBe(1);
    expect(t.faceTexture[reg.id("grass_block") * 6 + 3]).toBe(names.indexOf("grass_block_top"));
    const p = reg.buildPhysicsTable();
    expect(p.solid[reg.id("water")]).toBe(0);
    expect(p.liquid[reg.id("water")]).toBe(1);
  });
});
