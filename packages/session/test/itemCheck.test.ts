import { describe, expect, it } from "vitest";
import { checkItemTags } from "../src/itemCheck";

const COLORS = ["white", "orange", "magenta", "light_blue", "yellow", "lime", "pink", "gray", "light_gray", "cyan", "purple", "blue", "brown", "green", "red", "black"];

describe("item tag check", () => {
  const items = ["minecraft:air", ...COLORS.map((c) => `minecraft:${c}_wool`)];
  it("passes when ids match", () => {
    const r = checkItemTags(items, new Map([["minecraft:wool", COLORS.map((_, i) => i + 1)]]));
    expect(r).toEqual({ checked: 1, mismatched: [] });
  });
  it("flags shifted ids", () => {
    const r = checkItemTags(items, new Map([["minecraft:wool", COLORS.map((_, i) => i + 38)]]));
    expect(r.mismatched).toEqual(["wool"]);
  });
});
