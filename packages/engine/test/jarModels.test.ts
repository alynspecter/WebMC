import { describe, expect, it } from "vitest";
import { JarModelResolver, applyUvTransform, modelRefs, type JarBlockData } from "../src/blocks/jarModels";
import { buildServerRegistry } from "../src/blocks/serverBlocks";
import { JavaRandom, blockOffset, blockSeed } from "../src/blocks/blockRandom";
import { meshSection, PADDED, paddedIndex, unpackVertex, WORDS_PER_VERTEX } from "../src/mesh/mesher";

// A tiny set of game-format block models (same shapes as the game's files).
const cubeFaces = { down: { texture: "#down", cullface: "down" }, up: { texture: "#up", cullface: "up" }, north: { texture: "#north", cullface: "north" }, south: { texture: "#south", cullface: "south" }, west: { texture: "#west", cullface: "west" }, east: { texture: "#east", cullface: "east" } };
const data: JarBlockData = {
  blockstates: {
    stone: { variants: { "": [{ model: "minecraft:block/stone" }, { model: "minecraft:block/stone", y: 90 }, { model: "minecraft:block/stone", y: 180 }, { model: "minecraft:block/stone", y: 270 }] } },
    oak_log: {
      variants: {
        "axis=x": { model: "minecraft:block/oak_log_horizontal", x: 90, y: 90 },
        "axis=y": { model: "minecraft:block/oak_log" },
        "axis=z": { model: "minecraft:block/oak_log_horizontal", x: 90 },
      },
    },
    oak_fence: {
      multipart: [
        { apply: { model: "minecraft:block/oak_fence_post" } },
        { when: { north: "true" }, apply: { model: "minecraft:block/oak_fence_side", uvlock: true } },
        { when: { OR: [{ east: "true" }, { west: "true" }] }, apply: { model: "minecraft:block/oak_fence_side", y: 90, uvlock: true } },
      ],
    },
    dandelion: { variants: { "": { model: "minecraft:block/dandelion" } } },
    lily_pad: { variants: { "": [{ model: "minecraft:block/lily_pad" }, { model: "minecraft:block/lily_pad", y: 90 }, { model: "minecraft:block/lily_pad", y: 180 }, { model: "minecraft:block/lily_pad", y: 270 }] } },
  },
  models: {
    "block/cube": { elements: [{ from: [0, 0, 0], to: [16, 16, 16], faces: cubeFaces }] },
    "block/cube_all": { parent: "block/cube", textures: { down: "#all", up: "#all", north: "#all", south: "#all", west: "#all", east: "#all" } },
    "block/cube_column": { parent: "block/cube", textures: { down: "#end", up: "#end", north: "#side", south: "#side", west: "#side", east: "#side" } },
    "block/stone": { parent: "minecraft:block/cube_all", textures: { all: { sprite: "minecraft:block/stone" } } },
    "block/oak_log": { parent: "block/cube_column", textures: { end: "minecraft:block/oak_log_top", side: "minecraft:block/oak_log" } },
    "block/oak_log_horizontal": { parent: "block/cube_column", textures: { end: "minecraft:block/oak_log_top", side: "minecraft:block/oak_log" } },
    "block/oak_fence_post": { textures: { texture: "minecraft:block/oak_planks" }, elements: [{ from: [6, 0, 6], to: [10, 16, 10], faces: { down: { texture: "#texture", cullface: "down" }, up: { texture: "#texture", cullface: "up" }, north: { texture: "#texture" }, south: { texture: "#texture" }, west: { texture: "#texture" }, east: { texture: "#texture" } } }] },
    "block/oak_fence_side": { textures: { texture: "minecraft:block/oak_planks" }, elements: [{ from: [7, 12, 0], to: [9, 15, 9], faces: { up: { texture: "#texture", tintindex: 0 }, north: { texture: "#texture", cullface: "north" } } }] },
    "block/dandelion": { textures: { cross: "minecraft:block/dandelion" }, elements: [{ from: [0.8, 0, 8], to: [15.2, 16, 8], faces: { north: { texture: "#cross" }, south: { texture: "#cross" } } }] },
    "block/lily_pad": { textures: { texture: "minecraft:block/lily_pad" }, elements: [{ from: [0, 0.25, 0], to: [16, 0.25, 16], faces: { down: { texture: "#texture", uv: [16, 16, 0, 0] }, up: { texture: "#texture", uv: [16, 0, 0, 16], tintindex: 0 } } }] },
  },
  offsets: { dandelion: [1, 0.25, 0.2] },
};

describe("game block models", () => {
  it("matches variants and multipart conditions", () => {
    expect(modelRefs(data, "oak_log", { axis: "x" })).toEqual([{ model: "minecraft:block/oak_log_horizontal", x: 90, y: 90 }]);
    expect(modelRefs(data, "oak_fence", { north: "false", east: "false", west: "false" }).length).toBe(1);
    expect(modelRefs(data, "oak_fence", { north: "true", east: "false", west: "true" }).length).toBe(3);
    expect(modelRefs(data, "dirt", null)).toEqual([]);
  });

  it("keeps full cubes (also rotated and weighted ones) as cube variants with face transforms", () => {
    const r = new JarModelResolver(data);
    const stone = r.blockState("stone", null)!;
    expect(stone.cubeVariants!.length).toBe(4);
    expect(stone.cubeVariants![0].faces.map((f) => f.tex)).toEqual(Array(6).fill("stone"));
    // y-rotations turn the top texture: different transforms on the up face across the variants.
    expect(new Set(stone.cubeVariants!.map((v) => v.faces[3].uv)).size).toBe(4);
    const side = r.blockState("oak_log", { axis: "x" })!;
    expect(side.cubeVariants!.length).toBe(1);
    expect(side.cubeVariants![0].faces.map((f) => f.tex)).toEqual(["oak_log_top", "oak_log_top", "oak_log", "oak_log", "oak_log", "oak_log"]);
  });

  it("transforms stay inside the rectangle and form the 8 orientations of a square", () => {
    const seen = new Set<string>();
    for (let code = 0; code < 8; code++) {
      const corners = [[0, 0], [16, 0], [16, 16], [0, 16]].map(([u, v]) => applyUvTransform(code, u, v, 16, 16));
      for (const [u, v] of corners) expect(u >= 0 && v >= 0 && u <= 16 && v <= 16).toBe(true);
      seen.add(JSON.stringify(corners));
    }
    expect(seen.size).toBe(8);
  });

  it("culls only named cullfaces, flags tinted faces, and shares pieces between states", () => {
    const r = new JarModelResolver(data);
    const a = r.blockState("oak_fence", { north: "true", east: "true", west: "false" })!;
    const b = r.blockState("oak_fence", { north: "true", east: "false", west: "true" })!;
    expect(a.parts.length).toBe(3);
    expect(a.parts[0]).toBe(b.parts[0]);
    expect(a.parts[0].filter((q) => q.cull >= 0).length).toBe(2);
    expect(a.parts[1].find((q) => q.normal === 3)!.tint).toBe(true);
    expect(a.parts[2].find((q) => q.cull >= 0)!.cull).toBe(1);
  });
});

describe("per-position randomness (matches the game)", () => {
  it("Java's LCG gives java.util.Random's values", () => {
    expect(new JavaRandom(42n).next(32)).toBe(-1170105035);
    expect(new JavaRandom(42n).nextInt(10)).toBe(0);
    expect(new JavaRandom(0n).next(32)).toBe(-1155484576);
  });

  it("seeds and offsets are deterministic and within the block's limits", () => {
    expect(blockSeed(10, 64, -5)).toBe(blockSeed(10, 64, -5));
    expect(blockSeed(10, 64, -5)).not.toBe(blockSeed(11, 64, -5));
    for (let x = -20; x < 20; x++)
      for (let z = -20; z < 20; z++) {
        const [dx, dy, dz] = blockOffset(1, 0.25, 0.2, x, z);
        expect(Math.abs(dx) <= 0.25 && Math.abs(dz) <= 0.25 && dy === 0).toBe(true);
        const v = blockOffset(2, 0.25, 0.2, x, z)[1];
        expect(v <= 0 && v >= -0.2 - 1e-6).toBe(true);
      }
  });

  it("the mesher picks variants per position and offsets plants", () => {
    const states = [["air", null], ["stone", null], ["dandelion", null], ["lily_pad", null]] as const;
    const reg = buildServerRegistry(states as never, data);
    const table = reg.buildRenderTable((n) => (n === "stone" ? 1 : 2));
    const one = (id: number, origin: [number, number, number]) => {
      const p = new Uint16Array(PADDED ** 3);
      p[paddedIndex(4, 4, 4)] = id;
      return meshSection(p, table, undefined, undefined, origin);
    };
    // Stone: the top face's texture orientation depends on the world position, the same each time.
    const topUv = (origin: [number, number, number]) => {
      const m = one(1, origin);
      const out: string[] = [];
      for (let q = 0; q < m.opaqueQuads; q++) {
        const v = unpackVertex(m.opaque, q * 4);
        if (v.normal === 3) for (let k = 0; k < 4; k++) { const w = unpackVertex(m.opaque, q * 4 + k); out.push(`${w.u},${w.v}`); }
      }
      return out.join(" ");
    };
    const looks = new Set<string>();
    for (let i = 0; i < 24; i++) looks.add(topUv([i * 16, 0, 0]));
    expect(looks.size).toBeGreaterThan(1);
    expect(topUv([32, 0, 48])).toBe(topUv([32, 0, 48]));
    // Dandelion: drawn offset from the cell centre by the game's XZ offset.
    const flower = one(2, [16, 0, 32]);
    const expected = blockOffset(1, 0.25, 0.2, 16 + 4, 32 + 4);
    let sx = 0;
    for (let k = 0; k < flower.opaqueQuads * 4; k++) sx += unpackVertex(flower.opaque, k).x;
    expect(sx / (flower.opaqueQuads * 4)).toBeCloseTo(4.5 + expected[0], 2); // vertex positions are stored in 1/256 block
    void WORDS_PER_VERTEX;
  });
});
