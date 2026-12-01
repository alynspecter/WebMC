import { describe, expect, it } from "vitest";
import { JarModelResolver, modelRefs, type JarBlockData } from "../src/blocks/jarModels";
import { buildServerRegistry } from "../src/blocks/serverBlocks";

// A tiny set of game-format block models (same shapes as the game's files).
const data: JarBlockData = {
  blockstates: {
    stone: { variants: { "": { model: "minecraft:block/stone" } } },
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
  },
  models: {
    "block/cube": { elements: [{ from: [0, 0, 0], to: [16, 16, 16], faces: { down: { texture: "#down", cullface: "down" }, up: { texture: "#up", cullface: "up" }, north: { texture: "#north", cullface: "north" }, south: { texture: "#south", cullface: "south" }, west: { texture: "#west", cullface: "west" }, east: { texture: "#east", cullface: "east" } } }] },
    "block/cube_all": { parent: "block/cube", textures: { down: "#all", up: "#all", north: "#all", south: "#all", west: "#all", east: "#all" } },
    "block/cube_column": { parent: "block/cube", textures: { down: "#end", up: "#end", north: "#side", south: "#side", west: "#side", east: "#side" } },
    "block/stone": { parent: "minecraft:block/cube_all", textures: { all: { sprite: "minecraft:block/stone" } } },
    "block/oak_log": { parent: "block/cube_column", textures: { end: "minecraft:block/oak_log_top", side: "minecraft:block/oak_log" } },
    "block/oak_log_horizontal": { parent: "block/cube_column", textures: { end: "minecraft:block/oak_log_top", side: "minecraft:block/oak_log" } },
    "block/oak_fence_post": { textures: { texture: "minecraft:block/oak_planks" }, elements: [{ from: [6, 0, 6], to: [10, 16, 10], faces: { down: { texture: "#texture", cullface: "down" }, up: { texture: "#texture", cullface: "up" }, north: { texture: "#texture" }, south: { texture: "#texture" }, west: { texture: "#texture" }, east: { texture: "#texture" } } }] },
    "block/oak_fence_side": { textures: { texture: "minecraft:block/oak_planks" }, elements: [{ from: [7, 12, 0], to: [9, 15, 9], faces: { up: { texture: "#texture", tintindex: 0 }, north: { texture: "#texture", cullface: "north" } } }] },
  },
};

describe("game block models", () => {
  it("matches variants and multipart conditions", () => {
    expect(modelRefs(data, "oak_log", { axis: "x" })).toEqual([{ model: "minecraft:block/oak_log_horizontal", x: 90, y: 90 }]);
    expect(modelRefs(data, "oak_fence", { north: "false", east: "false", west: "false" }).length).toBe(1);
    expect(modelRefs(data, "oak_fence", { north: "true", east: "false", west: "true" }).length).toBe(3);
    expect(modelRefs(data, "dirt", null)).toEqual([]);
  });

  it("resolves parents, texture variables and sprite objects; plain cubes keep the cube path", () => {
    const r = new JarModelResolver(data);
    const stone = r.blockState("stone", null)!;
    expect(stone.cubeFaces).toEqual(["stone", "stone", "stone", "stone", "stone", "stone"]);
    const upright = r.blockState("oak_log", { axis: "y" })!;
    expect(upright.cubeFaces).toEqual(["oak_log", "oak_log", "oak_log_top", "oak_log_top", "oak_log", "oak_log"]);
    // A rotated log is drawn from quads; its ends face east/west after x=90, y=90.
    const side = r.blockState("oak_log", { axis: "x" })!;
    expect(side.cubeFaces).toBeNull();
    const ends = side.quads.filter((q) => q.tex === "oak_log_top").map((q) => q.cull).sort();
    expect(ends).toEqual([0, 1]); // west, east
  });

  it("culls only named cullfaces, flags tinted faces, and shares pieces between states", () => {
    const r = new JarModelResolver(data);
    const a = r.blockState("oak_fence", { north: "true", east: "true", west: "false" })!;
    const b = r.blockState("oak_fence", { north: "true", east: "false", west: "true" })!;
    expect(a.parts.length).toBe(3);
    expect(a.parts[0]).toBe(b.parts[0]); // the post piece is the same array
    const post = a.parts[0];
    expect(post.filter((q) => q.cull >= 0).length).toBe(2); // only down/up name a cullface
    const sideUp = a.parts[1].find((q) => q.normal === 3)!;
    expect(sideUp.tint).toBe(true);
    // The side turned by y=90 culls toward east (its "north" cullface rotated).
    expect(a.parts[2].find((q) => q.cull >= 0)!.cull).toBe(1);
  });

  it("feeds the registry: quads for model blocks, face textures from the model", () => {
    const states = [["air", null], ["stone", null], ["oak_log", { axis: "x" }], ["oak_fence", { north: "true", east: "false", west: "false", south: "false", waterlogged: "false" }]] as const;
    const reg = buildServerRegistry(states as never, data);
    expect(reg.get(1).quads.length).toBe(0); // plain cube: merged-face path
    expect(reg.get(1).faceTextures[3]).toBe("stone");
    expect(reg.get(2).quads.length).toBe(6);
    expect(reg.get(3).quadParts.length).toBe(2);
    expect(reg.get(3).collision.length).toBeGreaterThan(0); // physics still from the classification
    const table = reg.buildRenderTable(() => 1);
    expect(table.partStart[4] - table.partStart[3]).toBe(2);
  });
});
