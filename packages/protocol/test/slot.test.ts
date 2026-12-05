import { describe, expect, it } from "vitest";
import { Reader, Writer } from "../src/buffer";
import { writeNetworkNbt } from "../src/nbt";
import { readSlot, decodeContainerContent, decodeContainerSlot, decodePlayerInventorySlot, UnsupportedComponentError, writeUntrustedSlot, writableStack } from "../src/slot";

// Index → name, as in the 26.3 `minecraft:data_component_type` registry dump (first entries).
const componentNames = ["minecraft:custom_data", "minecraft:max_stack_size", "minecraft:max_damage", "minecraft:damage", "minecraft:unbreakable", "minecraft:use_effects", "minecraft:custom_name"];
const ctx = { componentNames };
const ENCHANTMENTS = componentNames.length;
const ctxWithEnchants = { componentNames: [...componentNames, "minecraft:enchantments"] };

const empty = (w: Writer) => w.varInt(0);
const plain = (w: Writer, item: number, count: number) => w.varInt(count).varInt(item).varInt(0).varInt(0);

describe("slot data", () => {
  it("reads empty and plain stacks", () => {
    const w = new Writer();
    empty(w);
    plain(w, 28, 32);
    const r = new Reader(w.toBytes());
    expect(readSlot(r, ctx)).toBeNull();
    expect(readSlot(r, ctx)).toEqual({ count: 32, item: 28, components: {}, removed: [] });
    expect(r.remaining).toBe(0);
  });

  it("reads damage, custom name, unbreakable and removed components (the live server's pickaxe case)", () => {
    const w = new Writer().varInt(1).varInt(900).varInt(3).varInt(1);
    w.varInt(3).varInt(100); // damage
    w.varInt(6);
    writeNetworkNbt(w, "Probe Pick"); // custom_name as an NBT string tag
    w.varInt(4); // unbreakable: no data
    w.varInt(1); // removed: max_stack_size
    const r = new Reader(w.toBytes());
    expect(readSlot(r, ctx)).toEqual({ count: 1, item: 900, components: { damage: 100, custom_name: "Probe Pick", unbreakable: true }, removed: [1] });
    expect(r.remaining).toBe(0);
  });

  it("reads enchantment lists", () => {
    const w = new Writer().varInt(1).varInt(5).varInt(1).varInt(0).varInt(ENCHANTMENTS).varInt(2).varInt(10).varInt(3).varInt(4).varInt(1);
    expect(readSlot(new Reader(w.toBytes()), ctxWithEnchants)!.components.enchantments).toEqual([
      { id: 10, level: 3 },
      { id: 4, level: 1 },
    ]);
  });

  it("refuses to guess unsupported components (so it never misreads the rest of a packet)", () => {
    const w = new Writer().varInt(1).varInt(5).varInt(1).varInt(0).varInt(5).varInt(7); // use_effects: not implemented
    expect(() => readSlot(new Reader(w.toBytes()), ctx)).toThrow(UnsupportedComponentError);
  });
});

describe("inventory packets", () => {
  it("decodes Set Container Content for window 0", () => {
    const w = new Writer().varInt(0).varInt(7).varInt(46);
    for (let i = 0; i < 46; i++) i === 36 ? plain(w, 28, 32) : i === 37 ? plain(w, 140, 8) : empty(w);
    empty(w); // carried
    const c = decodeContainerContent(new Reader(w.toBytes()), ctx);
    expect(c.complete).toBe(true);
    expect([c.windowId, c.stateId, c.slots.length]).toEqual([0, 7, 46]);
    expect(c.slots[36]).toEqual({ count: 32, item: 28, components: {}, removed: [] });
    expect(c.slots[37]!.count).toBe(8);
  });

  it("keeps the slots read before an unsupported component and reports the error", () => {
    const w = new Writer().varInt(0).varInt(1).varInt(3);
    plain(w, 1, 1);
    w.varInt(1).varInt(2).varInt(1).varInt(0).varInt(5); // use_effects → unsupported
    const c = decodeContainerContent(new Reader(w.toBytes()), ctx);
    expect(c.complete).toBe(false);
    expect(c.slots).toHaveLength(1);
    expect(c.error).toMatch(/use_effects/);
  });

  it("decodes Set Container Slot and Set Player Inventory Slot", () => {
    const a = new Writer().varInt(0).varInt(9).i16(38);
    plain(a, 900, 1);
    expect(decodeContainerSlot(new Reader(a.toBytes()), ctx)).toEqual({ windowId: 0, stateId: 9, slot: 38, stack: { count: 1, item: 900, components: {}, removed: [] } });
    const b = new Writer().varInt(4);
    empty(b);
    expect(decodePlayerInventorySlot(new Reader(b.toBytes()), ctx)).toEqual({ slot: 4, stack: null });
  });
});

describe("creative slot writing (untrusted stream codec)", () => {
  const names = ["minecraft:custom_data", "minecraft:stored_enchantments", "minecraft:potion_contents", "minecraft:ominous_bottle_amplifier", "minecraft:fireworks"];
  const bytes = (f: (w: Writer) => void) => {
    const w = new Writer();
    f(w);
    return [...w.toBytes()];
  };

  it("writes empty and plain stacks like the trusted form", () => {
    expect(bytes((w) => writeUntrustedSlot(w, null, names))).toEqual([0]);
    expect(bytes((w) => writeUntrustedSlot(w, { count: 64, item: 1, components: {}, removed: [] }, names))).toEqual([64, 1, 0, 0]);
  });

  it("prefixes each component's data with its length", () => {
    const potion = bytes((w) => writeUntrustedSlot(w, { count: 1, item: 900, components: { potion_contents: { potion: 13 } }, removed: [] }, names));
    // count 1, item 900 (varint 0x84 0x07), 1 added, 0 removed, type 2, length 5: has potion, 13, no colour, no effects, no name.
    expect(potion).toEqual([1, 0x84, 0x07, 1, 0, 2, 5, 1, 13, 0, 0, 0]);
    const book = bytes((w) => writeUntrustedSlot(w, { count: 1, item: 5, components: { stored_enchantments: [{ id: 3, level: 4 }] }, removed: [] }, names));
    expect(book).toEqual([1, 5, 1, 0, 1, 3, 1, 3, 4]);
    // The trusted reader reads the same data once the length prefixes are removed.
    const r = new Reader(new Uint8Array([1, 5, 1, 0, 1, 1, 3, 4]));
    expect(readSlot(r, { componentNames: names })).toEqual({ count: 1, item: 5, components: { stored_enchantments: [{ id: 3, level: 4 }] }, removed: [] });
  });

  it("leaves out components it cannot write", () => {
    const st = { count: 2, item: 7, components: { custom_data: {}, ominous_bottle_amplifier: 2 }, removed: [] };
    expect(writableStack(st)).toBe(false);
    expect(bytes((w) => writeUntrustedSlot(w, st, names))).toEqual([2, 7, 1, 0, 3, 1, 2]);
  });
});
