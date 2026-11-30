import { describe, expect, it } from "vitest";
import { DATA_COMPONENT_TYPES, ITEMS } from "../src/data/registries";
import { SUPPORTED_COMPONENTS } from "../src/slot";
import { Reader, Writer } from "../src/buffer";
import { ProtocolConnection } from "../src/connection";

describe("self-contained static registries", () => {
  it("lists unique component types covering every implemented reader", () => {
    expect(new Set(DATA_COMPONENT_TYPES).size).toBe(DATA_COMPONENT_TYPES.length);
    for (const c of SUPPORTED_COMPONENTS) expect(DATA_COMPONENT_TYPES).toContain(`minecraft:${c}`);
    expect(DATA_COMPONENT_TYPES.slice(0, 4)).toEqual(["minecraft:custom_data", "minecraft:max_stack_size", "minecraft:max_damage", "minecraft:damage"]);
  });

  it("lists unique items starting with air and stone", () => {
    expect(new Set(ITEMS).size).toBe(ITEMS.length);
    expect(ITEMS[0]).toBe("minecraft:air");
    expect(ITEMS[1]).toBe("minecraft:stone");
    expect(ITEMS.length).toBe(1654); // measured live: ids 0..1653
  });

  // Exact ids from the live server (2026-11-28): wool tag ids, and stonecutter recipe pins.
  it.each([
    [250, "white_wool"],
    [265, "black_wool"],
    [12, "tuff"],
    [25, "chiseled_tuff_bricks"],
    [62, "cobblestone"],
    [355, "stone_slab"],
    [449, "stone_bricks"],
    [531, "cobblestone_wall"],
    [1060, "stick"],
    [114, "raw_copper_block"],
    [1017, "raw_iron"],
    [408, "ladder"],
  ])("item %i is %s (live)", (id, name) => {
    expect(ITEMS[id as number]).toBe(`minecraft:${name}`);
  });
});

describe("Update Tags", () => {
  it("reads registries, tags and ids", () => {
    const w = new Writer();
    w.varInt(1).string("minecraft:block").varInt(2);
    w.string("minecraft:wool").varInt(2).varInt(140).varInt(141);
    w.string("minecraft:empty").varInt(0);
    const conn = Object.create(ProtocolConnection.prototype) as ProtocolConnection;
    (conn as unknown as { tags: Map<string, unknown> }).tags = new Map();
    conn.readTags(new Reader(w.toBytes()));
    expect(conn.tags.get("minecraft:block")?.get("minecraft:wool")).toEqual([140, 141]);
    expect(conn.tags.get("minecraft:block")?.get("minecraft:empty")).toEqual([]);
  });
});
