import { describe, expect, it } from "vitest";
import { ITEM_SHAPES, generateItemIcon, itemIconShape } from "../src/assets/proceduralItems";
import { TEX_SIZE } from "../src/assets/proceduralTextures";

describe("procedural item icons", () => {
  it("has well-formed 16x16 silhouettes using only . m h", () => {
    for (const [name, rows] of Object.entries(ITEM_SHAPES)) {
      expect(rows, name).toHaveLength(TEX_SIZE);
      for (const [y, row] of rows.entries()) {
        expect(row.length, `${name} row ${y}`).toBe(TEX_SIZE);
        expect(row, `${name} row ${y}`).toMatch(/^[.mh]+$/);
      }
    }
  });

  it("picks a silhouette by item type", () => {
    const cases: Record<string, string> = {
      diamond_pickaxe: "pickaxe",
      wooden_axe: "axe",
      iron_shovel: "shovel",
      stone_hoe: "hoe",
      netherite_sword: "sword",
      iron_ingot: "ingot",
      gold_nugget: "nugget",
      diamond: "gem",
      iron_helmet: "helmet",
      diamond_chestplate: "chestplate",
      leather_leggings: "leggings",
      golden_boots: "boots",
      stick: "stick",
      water_bucket: "bucket",
      bow: "bow",
      arrow: "arrow",
      bread: "food_long",
      cooked_beef: "meat",
      apple: "food_round",
      ender_pearl: "blob",
    };
    for (const [item, shape] of Object.entries(cases)) expect(itemIconShape(`minecraft:${item}`), item).toBe(shape);
  });

  it("draws deterministic, material-colored icons", () => {
    const a = generateItemIcon("minecraft:diamond_pickaxe");
    expect([...a]).toEqual([...generateItemIcon("diamond_pickaxe")]);
    expect([...a]).not.toEqual([...generateItemIcon("wooden_pickaxe")]);
    let opaque = 0;
    for (let i = 3; i < a.length; i += 4) if (a[i] === 255) opaque++;
    expect(opaque).toBeGreaterThan(30);
    // The head of a diamond pickaxe is cyan-ish (green and blue well above red).
    const i = (2 * TEX_SIZE + 8) * 4;
    expect(a[i + 1]).toBeGreaterThan(a[i] + 60);
    expect(a[i + 2]).toBeGreaterThan(a[i] + 60);
  });
});
