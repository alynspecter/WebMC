import { describe, expect, it } from "vitest";
import { BLOCK_IDS, COLORS, checkBlockTags, describeTagChecks } from "../src/index";

describe("block tag check", () => {
  const wool = COLORS.map((c) => BLOCK_IDS[`${c}_wool`]);
  it("accepts matching tags", () => {
    const r = checkBlockTags(new Map([["minecraft:wool", wool]]));
    expect(r).toEqual([{ tag: "minecraft:wool", ok: true, offset: 0 }]);
    expect(describeTagChecks(r)).toMatch(/1\/1 checked block tags match/);
  });
  it("reports the offset of a shifted tag", () => {
    const r = checkBlockTags(new Map([["minecraft:wool", wool.map((i) => i + 3)]]));
    expect(r[0]).toEqual({ tag: "minecraft:wool", ok: false, offset: 3 });
    expect(describeTagChecks(r)).toMatch(/wool off by \+3/);
  });
});
