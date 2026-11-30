import { describe, expect, it } from "vitest";
import { Writer, type ItemStack } from "@webcraft/protocol";
import { predictClick, writeContainerClick, type Window } from "../src/containers";

const stack = (item: number, count: number): ItemStack => ({ item, count, components: {}, removed: [] });
const bytes = (f: (w: Writer) => void) => {
  const w = new Writer();
  f(w);
  return Buffer.from(w.toBytes()).toString("hex");
};
const inv = (): Window => ({ id: 0, menu: "inventory", title: "", slots: new Array(46).fill(null), stateId: 8 });

// Byte strings captured from the real 26.3 client (2026-11-28, item 55 = the stack being moved).
describe("container click (matches the real client)", () => {
  it("left-click picks up a whole stack", () => {
    const w = inv();
    w.slots[37] = stack(55, 64);
    const r = predictClick(w, null, 37, 0, 0, () => "dirt");
    expect(bytes(writeContainerClick(0, 8, 37, 0, 0, r))).toBe("000800250000010025000137400000");
  });
  it("left-click puts it down in an empty slot", () => {
    const w = inv();
    const r = predictClick(w, stack(55, 64), 28, 0, 0, () => "dirt");
    expect(bytes(writeContainerClick(0, 8, 28, 0, 0, r))).toBe("0008001c000001001c013740000000");
  });
  it("chest window: put one item in (window 2, state 1)", () => {
    const w: Window = { id: 2, menu: "generic_9x3", title: "Chest", slots: new Array(63).fill(null), stateId: 1 };
    w.slots[54] = stack(55, 1);
    const r = predictClick(w, null, 54, 0, 0, () => "dirt");
    expect(bytes(writeContainerClick(2, 1, 54, 0, 0, r))).toBe("020100360000010036000137010000");
  });
  it("merges up to the stack limit and swaps different items", () => {
    const w = inv();
    w.slots[10] = stack(55, 60);
    const m = predictClick(w, stack(55, 10), 10, 0, 0, () => "dirt");
    expect(m.changed.get(10)?.count).toBe(64);
    expect(m.carried?.count).toBe(6);
    const sw = predictClick(w, stack(7, 1), 10, 0, 0, () => "dirt");
    expect(sw.changed.get(10)?.item).toBe(7);
    expect(sw.carried?.item).toBe(55);
  });
  it("leaves crafting results and shift-clicks to the server", () => {
    const w = inv();
    w.slots[0] = stack(36, 4);
    expect(predictClick(w, null, 0, 0, 0, () => "oak_planks").predicted).toBe(false);
    expect(predictClick(w, null, 10, 0, 1, () => "dirt").predicted).toBe(false);
  });
});
