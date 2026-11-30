import { describe, expect, it } from "vitest";
import { Reader } from "../src/buffer";
import { decodeMerchantOffers } from "../src/slot";
import { DATA_COMPONENT_TYPES } from "../src/data/registries";

const ctx = { componentNames: [...DATA_COMPONENT_TYPES] };
const hex = (h: string) => new Reader(Uint8Array.from(h.match(/../g)!.map((b) => parseInt(b, 16))));

// Captured from the real 26.3 client trading with a cartographer (2026-11-29).
const LEVEL1 = "0102f908180001f50700000000000000000000000c00000002000000003d4ccccdffffffd0f507070001e60a00000000000000000000000c00000001000000003d4ccccdffffffd001000101";
const LEVEL2 = "0304f908180001f50700000000000000000000000c00000002000000003d4ccccdffffffc4f507070001e60a00000000000000010000000c00000001000000003d4ccccdffffffd6e2030b0001f50700000000000000000000000c0000000a000000003d4ccccd00000000f507080001e00902003000310a0a00012b0800047479706500176d696e6563726166743a76696c6c6167655f7461696761050008726f746174696f6e433400000600017a408c00000000000006000178c086000000000000000001ff08010000000000000000000c00000005000000003e4ccccd00000000020a0101";

describe("merchant offers (live capture)", () => {
  it("decodes a novice cartographer's two trades exactly", () => {
    const r = hex(LEVEL1);
    const m = decodeMerchantOffers(r, ctx);
    expect(r.remaining).toBe(0);
    expect(m.windowId).toBe(1);
    expect(m.offers).toHaveLength(2);
    expect(m.offers[0]).toMatchObject({ costA: { item: 1145, count: 24 }, result: { item: 1013, count: 1 }, costB: null, uses: 0, maxUses: 12, xp: 2, demand: -48 });
    expect(m.offers[0].priceMultiplier).toBeCloseTo(0.05, 6);
    expect(m.offers[1]).toMatchObject({ costA: { item: 1013, count: 7 }, result: { item: 1382 }, xp: 1 });
    expect(m).toMatchObject({ villagerLevel: 1, villagerXp: 0, showProgress: true, canRestock: true });
  });

  it("decodes four trades including a cost B and an explorer map with components", () => {
    const r = hex(LEVEL2);
    const m = decodeMerchantOffers(r, ctx);
    expect(r.remaining).toBe(0);
    expect(m.windowId).toBe(3);
    expect(m.offers).toHaveLength(4);
    expect(m.offers[1].uses).toBe(1);
    expect(m.offers[3].costB).not.toBeNull();
    expect(Object.keys(m.offers[3].result!.components).length).toBe(2);
    expect(m.villagerLevel).toBe(2);
  });
});
