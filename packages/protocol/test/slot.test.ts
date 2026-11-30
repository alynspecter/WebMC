import { describe, expect, it } from "vitest";
import { Reader, Writer } from "../src/buffer";
import { writeNetworkNbt } from "../src/nbt";
import { readSlot, decodeContainerContent, decodeContainerSlot, decodePlayerInventorySlot, UnsupportedComponentError } from "../src/slot";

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
