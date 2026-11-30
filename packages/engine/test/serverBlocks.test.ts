import { describe, expect, it } from "vitest";
import { buildServerRegistry, type BlockStateTable } from "../src/blocks/serverBlocks";
import { buildBlockShapes } from "../src/blocks/shapes";
import { meshSection, paddedIndex, PADDED_VOLUME, unpackVertex } from "../src/mesh/mesher";

const synthetic: BlockStateTable = [
  ["air", null],
  ["stone", null],
  ["oak_log", { axis: "x" }],
  ["oak_log", { axis: "y" }],
  ["oak_slab", { type: "bottom", waterlogged: "false" }],
  ["oak_slab", { type: "top", waterlogged: "false" }],
  ["oak_slab", { type: "double", waterlogged: "false" }],
  ["water", { level: "0" }],
  ["short_grass", null],
  ["oak_leaves", { distance: "1", persistent: "false", waterlogged: "false" }],
  ["snow", { layers: "1" }],
  ["snow", { layers: "3" }],
  ["oak_fence", { east: "false", north: "false", south: "false", waterlogged: "false", west: "false" }],
  ["rail", { shape: "north_south", waterlogged: "false" }],
  ["cave_air", null],
  ["barrier", { waterlogged: "false" }],
  ["grass_block", { snowy: "true" }],
];

describe("server block-state registry", () => {
  const reg = buildServerRegistry(synthetic);
  const shapes = buildBlockShapes(reg);

  it("keeps registry id == state id", () => {
    expect(reg.size).toBe(synthetic.length);
    expect(reg.get(4).name).toBe("oak_slab[type=bottom,waterlogged=false]");
    expect(reg.get(4).block).toBe("oak_slab");
    expect(reg.id("oak_slab")).toBe(4); // base name resolves to the first state
  });

  it("classifies shapes and collision", () => {
    expect(reg.get(1).opaque).toBe(true);
    expect(reg.get(4).shape).toBe("box");
    expect(shapes.boxesFor(4)![0].maxY).toBe(0.5);
    expect(shapes.boxesFor(5)![0].minY).toBe(0.5);
    expect(reg.get(6).shape).toBe("cube");
    expect(reg.get(7).shape).toBe("liquid");
    expect(shapes.boxesFor(7)).toBeNull();
    expect(reg.get(8).shape).toBe("cross");
    expect(reg.get(8).replaceable).toBe(true);
    expect(reg.get(9).layer).toBe("cutout");
    expect(reg.get(9).opaque).toBe(false);
    expect(shapes.boxesFor(10)).toBeNull(); // 1 snow layer has no collision
    expect(reg.get(10).replaceable).toBe(true);
    expect(shapes.boxesFor(11)![0].maxY).toBeCloseTo(4 / 16); // 3 layers collide like 2
    expect(shapes.boxesFor(12)![0].maxY).toBe(1.5); // fences collide 1.5 high
    expect(shapes.boxesFor(13)).toBeNull(); // rails don't collide
    expect(shapes.outlineFor(13)).not.toBeNull();
    expect(reg.get(14).shape).toBe("none");
    expect(reg.get(15).solid).toBe(true); // barrier: invisible but solid
    expect(shapes.outlineFor(15)).toBeNull();
  });

  it("rotates log textures by axis and uses snowy grass textures", () => {
    expect(reg.get(2).faceTextures[0]).toBe("oak_log_top"); // west face of an x-axis log
    expect(reg.get(2).faceTextures[3]).toBe("oak_log");
    expect(reg.get(3).faceTextures[3]).toBe("oak_log_top");
    expect(reg.get(16).faceTextures[3]).toBe("snow");
    const grass = buildServerRegistry([["air", null], ["grass_block", { snowy: "false" }], ["mycelium", { snowy: "false" }]]);
    expect(grass.get(1).faceTextures).toEqual(["grass_block_side", "grass_block_side", "dirt", "grass_block_top", "grass_block_side", "grass_block_side"]);
    expect(grass.get(2).faceTextures[0]).toBe("mycelium_side");
  });

  it("meshes a bottom slab as a half-height box with lower-half texture coordinates", () => {
    const names = reg.textureNames();
    const table = reg.buildRenderTable((n) => names.indexOf(n));
    const p = new Uint16Array(PADDED_VOLUME);
    p[paddedIndex(3, 3, 3)] = 4;
    const m = meshSection(p, table);
    expect(m.opaqueQuads).toBe(6);
    const verts = Array.from({ length: m.opaqueQuads * 4 }, (_, i) => unpackVertex(m.opaque, i));
    expect(Math.max(...verts.map((v) => v.y))).toBe(3.5);
    const side = verts.filter((v) => v.normal === 4);
    expect(Math.min(...side.map((v) => v.v))).toBe(0.5); // top edge of slab samples texture middle
    expect(Math.max(...side.map((v) => v.v))).toBe(1);
  });

  it("culls a slab's bottom face against an opaque block below", () => {
    const names = reg.textureNames();
    const table = reg.buildRenderTable((n) => names.indexOf(n));
    const p = new Uint16Array(PADDED_VOLUME);
    p[paddedIndex(3, 3, 3)] = 4;
    p[paddedIndex(3, 2, 3)] = 1;
    const m = meshSection(p, table);
    const verts = Array.from({ length: m.opaqueQuads * 4 }, (_, i) => unpackVertex(m.opaque, i));
    expect(verts.filter((v) => v.normal === 2 && v.y === 3)).toHaveLength(0);
  });
});
