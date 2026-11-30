import { describe, expect, it } from "vitest";
import { geometryFor, rotY } from "../src/blocks/geometry";
import { buildServerRegistry, BLOCK_STATES, BLOCK_DEFINITIONS, BLOCK_IDS } from "../src/index";
import { buildBlockShapes } from "../src/blocks/shapes";

describe("block geometry", () => {
  it("rotates north-defined boxes", () => {
    expect(rotY([0, 0, 0, 16, 16, 8], "east")).toEqual([8, 0, 0, 16, 16, 16]);
    expect(rotY([0, 0, 0, 16, 16, 8], "south")).toEqual([0, 0, 8, 16, 16, 16]);
    expect(rotY([0, 0, 0, 16, 16, 8], "west")).toEqual([0, 0, 0, 8, 16, 16]);
  });
  it("connects fences and collides 1.5 blocks high", () => {
    const g = geometryFor("oak_fence", { east: "true", north: "false", south: "false", waterlogged: "false", west: "true" })!;
    expect(g.collision).toHaveLength(3);
    expect(g.collision.every((b) => b[4] === 24)).toBe(true);
    expect(g.collision).toContainEqual([10, 0, 6, 16, 24, 10]); // east arm
    expect(g.render.length).toBe(5); // post + 2 rails per side
  });
  it("builds stair shapes with the step on the facing side", () => {
    const s = geometryFor("oak_stairs", { facing: "east", half: "bottom", shape: "straight", waterlogged: "false" })!;
    expect(s.collision).toEqual([[0, 0, 0, 16, 8, 16], [8, 8, 0, 16, 16, 16]]);
    const top = geometryFor("oak_stairs", { facing: "north", half: "top", shape: "straight", waterlogged: "false" })!;
    expect(top.collision[0]).toEqual([0, 8, 0, 16, 16, 16]);
  });
  it("swings doors to the hinge side and opens trapdoors against the facing wall", () => {
    const closed = geometryFor("oak_door", { facing: "north", half: "lower", hinge: "left", open: "false", powered: "false" })!;
    expect(closed.collision[0]).toEqual([0, 0, 13, 16, 16, 16]);
    expect(closed.textures?.all).toBe("oak_door_bottom");
    const open = geometryFor("oak_door", { facing: "north", half: "upper", hinge: "right", open: "true", powered: "false" })!;
    expect(open.collision[0]).toEqual([13, 0, 0, 16, 16, 16]); // west
    const td = geometryFor("oak_trapdoor", { facing: "east", half: "bottom", open: "true", powered: "false", waterlogged: "false" })!;
    expect(td.collision[0]).toEqual([0, 0, 0, 3, 16, 16]);
  });
  it("gives every state of the real table a usable render table", () => {
    const reg = buildServerRegistry(BLOCK_STATES);
    const shapes = buildBlockShapes(reg);
    const fence = BLOCK_DEFINITIONS[BLOCK_IDS.oak_fence];
    expect(shapes.boxesFor(fence.defaultState)![0].maxY).toBe(1.5);
    const t = reg.buildRenderTable(() => 0);
    expect(t.boxStart[t.count]).toBe(t.boxes.length / 6);
  });
});

describe("collision matches the server where it matters", () => {
  it("gives candles their vanilla collision (a live kick came from walking into candles)", () => {
    const two = geometryFor("white_candle", { candles: "2", lit: "true", waterlogged: "false" })!;
    expect(two.collision).toEqual([[5, 0, 6, 11, 6, 9]]);
    const four = geometryFor("candle", { candles: "4", lit: "false", waterlogged: "false" })!;
    expect(four.collision).toEqual([[5, 0, 5, 11, 6, 10]]);
  });
});
