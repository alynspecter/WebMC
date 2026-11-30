import { describe, expect, it } from "vitest";
import { BLOCK_DEFAULTS, BLOCK_DEFINITIONS, BLOCK_IDS, BLOCK_STATES } from "../src/data/blockDefs";
import { buildServerRegistry } from "../src/blocks/serverBlocks";

const def = (n: string) => BLOCK_DEFINITIONS[BLOCK_IDS[n]];

describe("self-contained block-state table", () => {
  it("expands states by sorted property cartesian product", () => {
    expect(BLOCK_STATES[0]).toEqual(["air", null]);
    const grass = def("grass_block");
    expect(BLOCK_STATES[grass.firstState]).toEqual(["grass_block", { snowy: "true" }]);
    expect(grass.defaultState).toBe(grass.firstState + 1); // snowy=false
    const stairs = def("oak_stairs");
    expect(stairs.stateCount).toBe(4 * 2 * 5 * 2);
    expect(Object.keys(BLOCK_STATES[stairs.firstState][1]!)).toEqual(["facing", "half", "shape", "waterlogged"]);
    // default facing=north, half=bottom, shape=straight, waterlogged=false → offset 0*20 + 1*10 + 0*2 + 1
    expect(stairs.defaultState - stairs.firstState).toBe(11);
    expect(def("oak_leaves").stateCount).toBe(28);
    expect(def("oak_leaves").defaultState - def("oak_leaves").firstState).toBe(27);
    expect(def("redstone_wire").stateCount).toBe(3 ** 4 * 16);
  });

  // Default-state ids observed on a live 26.3 server (2026-11-28): the most common states of a
  // natural overworld, matched by distribution (see tools/live/ and STATUS.md).
  it.each([
    ["stone", 1],
    ["granite", 2],
    ["diorite", 4],
    ["andesite", 6],
    ["dirt", 10],
    ["bedrock", 88],
    ["water", 89],
    ["lava", 105],
    ["sand", 121],
    ["gravel", 127],
    ["iron_ore", 134],
    ["coal_ore", 136],
    ["sandstone", 677],
    ["cobweb", 2362],
    ["short_grass", 2363],
    ["seagrass", 2370],
    ["mossy_cobblestone", 4924],
    ["diamond_ore", 6863],
    ["deepslate_diamond_ore", 6864],
    ["redstone_ore", 8552],
    ["snow", 8589],
    ["ice", 8597],
    ["clay", 8616],
    ["magma_block", 16826],
    ["cave_air", 18650],
    ["amethyst_block", 26759],
    ["tuff", 26809],
    ["calcite", 30517],
    ["copper_ore", 31147],
    ["deepslate", 33774],
    ["smooth_basalt", 35426],
  ])("%s default state is %i (live)", (name, id) => {
    expect(BLOCK_DEFAULTS[name as string]).toBe(id);
  });

  it("has the live server's block count", () => {
    expect(BLOCK_DEFINITIONS.length).toBe(1286);
  });

  it("has unique names, consistent defaults and a buildable registry", () => {
    expect(new Set(BLOCK_DEFINITIONS.map((b) => b.name)).size).toBe(BLOCK_DEFINITIONS.length);
    for (const b of BLOCK_DEFINITIONS) {
      expect(BLOCK_DEFAULTS[b.name]).toBeGreaterThanOrEqual(b.firstState);
      expect(BLOCK_DEFAULTS[b.name]).toBeLessThan(b.firstState + b.stateCount);
      expect(BLOCK_STATES[b.firstState][0]).toBe(b.name);
    }
    const reg = buildServerRegistry(BLOCK_STATES);
    expect(reg.size).toBe(BLOCK_STATES.length);
    expect(reg.get(BLOCK_DEFAULTS.water).shape).toBe("liquid");
    expect(reg.get(BLOCK_DEFAULTS.stone).opaque).toBe(true);
  });

  it("covers the highest state id seen live", () => {
    expect(BLOCK_STATES.length).toBeGreaterThan(35722);
  });
});
