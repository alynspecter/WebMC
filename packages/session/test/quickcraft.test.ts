import { describe, expect, it } from "vitest";
import { predictQuickCraft, type Window } from "../src/containers";
import { decodeEntityData, Reader } from "@webcraft/protocol";

const stack = (item: number, count: number) => ({ item, count, components: {}, removed: [] });

describe("quick craft (drag placing)", () => {
  const w = (): Window => ({ id: 1, menu: "crafting", title: "", slots: new Array(46).fill(null), stateId: 0 });
  it("left drag splits the stack evenly and keeps the rest", () => {
    const r = predictQuickCraft(w(), stack(5, 10), [1, 2, 3], 0, () => "oak_planks");
    expect([...r.changed.values()].map((s) => s?.count)).toEqual([3, 3, 3]);
    expect(r.carried?.count).toBe(1);
  });
  it("right drag puts one in each slot", () => {
    const r = predictQuickCraft(w(), stack(5, 10), [1, 2, 3, 4], 1, () => "oak_planks");
    expect([...r.changed.values()].map((s) => s?.count)).toEqual([1, 1, 1, 1]);
    expect(r.carried?.count).toBe(6);
  });
  it("skips the result slot and slots holding other items", () => {
    const win = w();
    win.slots[2] = stack(9, 1);
    const r = predictQuickCraft(win, stack(5, 4), [0, 1, 2], 0, () => "oak_planks");
    expect([...r.changed.keys()]).toEqual([1]);
  });
});

describe("entity data (26.3 live captures)", () => {
  it("decodes villager data (serializer 18) and cow variants (23, 24)", () => {
    const ctx = { componentNames: [] as string[] };
    const villager = decodeEntityData(new Reader(Uint8Array.from(Buffer.from("960d090341a000001312040001140801ff", "hex"))), ctx);
    expect(villager.complete).toBe(true);
    expect(villager.entries.find((e) => e.index === 19)?.value).toEqual({ type: 4, profession: 0, level: 1 });
    const cow = decodeEntityData(new Reader(Uint8Array.from(Buffer.from("b00d090341000000121700131801ff", "hex"))), ctx);
    expect(cow.complete).toBe(true);
    expect(cow.entries.length).toBe(3);
  });
});
