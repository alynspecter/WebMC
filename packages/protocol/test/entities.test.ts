import { describe, expect, it } from "vitest";
import { Reader } from "../src/buffer";
import { decodeMoveEntity, decodeMoveEntityRot, decodePositionSync, decodeEntityData, decodeSetEquipment, decodeRemoveEntities } from "../src/entities";
import { DATA_COMPONENT_TYPES, ITEMS } from "../src/data/registries";

const hex = (h: string) => new Reader(Uint8Array.from(Buffer.from(h.replace(/ /g, ""), "hex")));
const ctx = { componentNames: DATA_COMPONENT_TYPES };

// Byte strings captured from a live 26.3 server (2026-11-28).
describe("entity packets (live layouts)", () => {
  it("decodes move entity position with and without the kind byte", () => {
    const m = decodeMoveEntity(hex("9c12 03 02 fb8d 0000 0189"), false);
    expect(m.id).toBe(2332);
    expect(m.onGround).toBe(true);
    expect(m.dx).toBeCloseTo(-1139 / 4096);
    expect(m.dz).toBeCloseTo(393 / 4096);
    const z = decodeMoveEntity(hex("bf18 01 000000000000"), false);
    expect(z).toMatchObject({ dx: 0, dy: 0, dz: 0, onGround: true });
  });
  it("decodes move with rotation and rotation-only", () => {
    const m = decodeMoveEntity(hex("9c12 03 02 ff09 0000 fec3 65 13"), true);
    expect(m.yaw).toBeCloseTo((0x65 * 360) / 256);
    const r = decodeMoveEntityRot(hex("9c12 01 cc 15"));
    expect(r).toMatchObject({ id: 2332, onGround: true });
    expect(r.pitch).toBeCloseTo((0x15 * 360) / 256);
  });
  it("decodes position sync", () => {
    const s = decodePositionSync(hex("c418 01 01 405bdf5c29000000 4030000000000000 405f3ceff9a25eab 01 43130000 00000000 01"));
    expect(s.y).toBe(16);
    expect(s.x).toBeCloseTo(111.49, 2);
    expect(s.yaw).toBe(147);
    expect(s.onGround).toBe(true);
  });
  it("reads the item of an item entity and equipment", () => {
    const d = decodeEntityData(hex("a119 08 07 01 fd08 00 00 ff"), ctx);
    expect(ITEMS[(d.entries[0].value as { item: number }).item]).toBe("minecraft:blue_egg");
    // Painting: direction (serializer 12) then variant (serializer 34).
    const pt = decodeEntityData(hex("9c27 08 0c 05 09 22 09 ff"), ctx);
    expect(pt.complete).toBe(true);
    expect(pt.entries.map((e) => [e.index, e.serializer, e.value])).toEqual([[8, 12, 5], [9, 34, 9]]);
    expect(decodeRemoveEntities(hex("02 e517 ca18"))).toEqual([3045, 3146]);
    const e = decodeSetEquipment(hex("9c12 00 01 fd08 00 00"), ctx);
    expect(e.items.get(0)?.item).toBe(1149);
  });
});
