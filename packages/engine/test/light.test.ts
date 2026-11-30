import { describe, expect, it } from "vitest";
import { buildServerRegistry } from "../src/blocks/serverBlocks";
import { ChunkStore } from "../src/world/chunkStore";
import { ChunkColumn } from "../src/world/column";
import { applyLightData, ColumnLight, lightColor } from "../src/world/light";
import { LightEngine } from "../src/world/lightEngine";
import { meshSection, paddedIndex, PADDED_VOLUME, unpackVertex } from "../src/mesh/mesher";
import { MIN_Y } from "../src/core/coords";

const reg = buildServerRegistry([["air", null], ["stone", null], ["torch", null], ["glass", null]]);
const STONE = 1, TORCH = 2;

function world(): ChunkStore {
  const store = new ChunkStore();
  for (let cx = -1; cx <= 1; cx++) for (let cz = -1; cz <= 1; cz++) store.addColumn(new ChunkColumn(cx, cz));
  return store;
}

describe("light storage", () => {
  it("reads sky from the section above when a section has no data, 15 under open sky", () => {
    const l = new ColumnLight();
    expect(l.getSky(3, 100, 3)).toBe(15);
    const a = new Uint8Array(2048); // section 5: all zero
    l.sky[5] = a;
    expect(l.getSky(3, 5 * 16 + 4, 3)).toBe(0);
    expect(l.getSky(3, 2 * 16, 3)).toBe(0); // below: bottom layer of section 5
    expect(l.getSky(3, 7 * 16, 3)).toBe(15); // above: nothing stored
    expect(l.getBlock(3, 50, 3)).toBe(0);
  });

  it("applies Light Data with the mask bit = section + 1", () => {
    const l = new ColumnLight();
    const sky = new Uint8Array(2048).fill(0x77); // level 7 everywhere
    applyLightData(l, { skyMask: [1n << 3n], blockMask: [], emptySkyMask: [0b110n], emptyBlockMask: [], sky: [sky], block: [] }, 24, 0);
    expect(l.getSky(0, 2 * 16, 0)).toBe(7); // bit 3 -> section 2
    expect(l.getSky(0, 16, 0)).toBe(0); // bit 2 -> section 1, empty
  });
});

describe("light engine", () => {
  it("spreads a placed torch's light (14, minus one per block) and removes it again", () => {
    const store = world();
    new LightEngine(store, reg);
    store.setBlock(0, 64, 0, TORCH);
    expect(store.getBlockLight(0, 64, 0)).toBe(14);
    expect(store.getBlockLight(3, 64, 0)).toBe(11);
    expect(store.getBlockLight(2, 66, 1)).toBe(9);
    store.setBlock(0, 64, 0, 0);
    expect(store.getBlockLight(0, 64, 0)).toBe(0);
    expect(store.getBlockLight(3, 64, 0)).toBe(0);
  });

  it("blocks light with opaque blocks and lets it around them", () => {
    const store = world();
    new LightEngine(store, reg);
    store.setBlock(1, 64, 0, STONE);
    store.setBlock(0, 64, 0, TORCH);
    expect(store.getBlockLight(1, 64, 0)).toBe(0);
    expect(store.getBlockLight(2, 64, 0)).toBe(10); // around the stone: 4 steps
  });

  it("shades under a new roof and lights it again when the roof goes", () => {
    const store = world();
    new LightEngine(store, reg);
    for (let x = -3; x <= 3; x++) for (let z = -3; z <= 3; z++) store.setBlock(x, 70, z, STONE);
    expect(store.getSkyLight(0, 69, 0)).toBeLessThan(15);
    expect(store.getSkyLight(0, 69, 0)).toBe(11); // 4 blocks in from the edge of the roof
    expect(store.getSkyLight(10, 69, 0)).toBe(15);
    for (let x = -3; x <= 3; x++) for (let z = -3; z <= 3; z++) store.setBlock(x, 70, z, 0);
    expect(store.getSkyLight(0, 69, 0)).toBe(15);
    expect(store.getSkyLight(0, MIN_Y + 1, 0)).toBe(15);
  });

  it("notifies the mesh manager of the sections whose light changed", () => {
    const store = world();
    new LightEngine(store, reg);
    const seen: Array<readonly [number, number, number]> = [];
    store.addListener({ lightChanged: (s) => seen.push(...s) });
    store.setBlock(15, 64, 0, TORCH);
    expect(seen.some(([cx]) => cx === 1)).toBe(true); // light crosses into the next column
  });
});

describe("lit meshes", () => {
  it("puts smooth light on cube faces and the lightmap darkens unlit faces", () => {
    const names = reg.textureNames();
    const table = reg.buildRenderTable((n) => names.indexOf(n));
    const blocks = new Uint16Array(PADDED_VOLUME);
    blocks[paddedIndex(5, 5, 5)] = STONE;
    const light = new Uint8Array(PADDED_VOLUME); // all dark ...
    light[paddedIndex(5, 6, 5)] = (15 << 4) | 0; // ... except open sky above the block
    const m = meshSection(blocks, table, light);
    const verts = Array.from({ length: m.opaqueQuads * 4 }, (_, v) => unpackVertex(m.opaque, v));
    const top = verts.filter((v) => v.normal === 3);
    expect(top.every((v) => v.sky > 0 && v.sky < 15)).toBe(true); // averaged with dark neighbours
    expect(verts.filter((v) => v.normal === 2).every((v) => v.sky === 0)).toBe(true);
    // Lightmap: full daylight is (almost) white, level 0 nearly black, torch light warm.
    expect(lightColor(15, 0, 1)[0]).toBeGreaterThan(0.95);
    expect(lightColor(0, 0, 1)[0]).toBeLessThan(0.05);
    const t = lightColor(0, 14, 1);
    expect(t[0]).toBeGreaterThan(t[2]);
  });
});
