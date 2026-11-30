import { describe, expect, it } from "vitest";
import { blockHardness, breakProgressPerTick, requiresCorrectTool, specialToolSpeed, toolInfo, type MiningContext } from "../src/blocks/hardness";

const ticks = (c: Partial<MiningContext> & { hardness: number }) => {
  const p = breakProgressPerTick({ toolMatches: false, tierTooLow: false, requiresTool: false, tool: null, special: null, efficiency: 0, onGround: true, underwater: false, ...c });
  return p >= 1 ? 0 : Math.ceil(1 / p);
};

describe("block hardness and break time", () => {
  it("uses documented hardness values", () => {
    expect(blockHardness("snow")).toBe(0.1);
    expect(blockHardness("snow_block")).toBe(0.2);
    expect(blockHardness("oak_log")).toBe(2);
    expect(blockHardness("oak_stairs")).toBe(2);
    expect(blockHardness("stone")).toBe(1.5);
    expect(blockHardness("cobblestone_slab")).toBe(2);
    expect(blockHardness("deepslate_iron_ore")).toBe(4.5);
    expect(blockHardness("obsidian")).toBe(50);
    expect(blockHardness("short_grass")).toBe(0);
    expect(blockHardness("crimson_stem")).toBe(2);
    expect(blockHardness("white_wool")).toBe(0.8);
    expect(blockHardness("bedrock")).toBe(-1);
  });

  it("matches vanilla break ticks", () => {
    // Snow layer by hand needs a shovel for drops: 0.1 hardness, /100 → 10 ticks (0.5 s), not log speed.
    expect(ticks({ hardness: 0.1, requiresTool: requiresCorrectTool("snow", false) })).toBe(10);
    // Oak log by hand: 2 * 30 = 60 ticks (3 s).
    expect(ticks({ hardness: 2 })).toBe(60);
    // Stone by hand (needs pickaxe): 1.5 * 100 = 150 ticks (7.5 s); wooden pickaxe: 1.5*30/2 = 23.
    expect(ticks({ hardness: 1.5, requiresTool: true })).toBe(150);
    expect(ticks({ hardness: 1.5, requiresTool: true, tool: toolInfo("wooden_pickaxe"), toolMatches: true })).toBe(23);
    // Diamond pickaxe + efficiency V on stone: (8 + 26) / 1.5 / 30 = 0.76 → 2 ticks (instant needs haste).
    expect(ticks({ hardness: 1.5, requiresTool: true, tool: toolInfo("diamond_pickaxe"), toolMatches: true, efficiency: 5 })).toBe(2);
    // Iron ore with a wooden pickaxe (tier too low): speed 2 but /100 → 150 ticks.
    expect(ticks({ hardness: 3, requiresTool: true, tool: toolInfo("wooden_pickaxe"), toolMatches: true, tierTooLow: true })).toBe(150);
    // In the air: 5x slower.
    expect(ticks({ hardness: 2, onGround: false })).toBe(300);
    // Shears on leaves: 15 → instant-ish (0.2 * 30 / 15 = 0.4 tick).
    expect(ticks({ hardness: 0.2, tool: toolInfo("shears"), special: specialToolSpeed(toolInfo("shears"), "oak_leaves") })).toBe(0);
  });
});
