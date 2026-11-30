import { describe, expect, it } from "vitest";
import { ChunkStore, ChunkColumn, Section, buildServerRegistry, buildBlockShapes, AIR, type RayHit } from "@webcraft/engine";
import { Reader, Writer, decodeChunk, type ProtocolConnection } from "@webcraft/protocol";
import { ServerSession, playerInventoryToWindowSlot, HOTBAR_WINDOW_SLOT, type ItemData } from "../src/serverSession";

const states = [
  ["air", null],
  ["stone", null],
  ["dirt", null],
  ["oak_log", { axis: "x" }],
  ["oak_log", { axis: "y" }],
  ["chest", { facing: "north", type: "single", waterlogged: "false" }],
] as const;
const reg = buildServerRegistry(states as never);
const shapes = buildBlockShapes(reg);
const STONE = 1, DIRT = 2, CHEST = 5;
const items: ItemData = {
  componentNames: ["minecraft:custom_data", "minecraft:max_stack_size", "minecraft:max_damage", "minecraft:damage"],
  itemNames: ["minecraft:air", "minecraft:stone", "minecraft:dirt", "minecraft:oak_log", "minecraft:chest", "minecraft:bread"],
  blockDefaults: { stone: STONE, dirt: DIRT, oak_log: 4, chest: CHEST },
};
const ITEM = { stone: 1, dirt: 2, oak_log: 3, chest: 4, bread: 5 };

function setup() {
  const sent: Array<{ name: string; body: Reader }> = [];
  const conn = {
    state: "play",
    registries: new Map([["minecraft:dimension_type", { names: ["o"], data: [{ min_y: -64, height: 384 }] }]]),
    unhandled: new Map<string, number>(),
    send(name: string, write: (w: Writer) => void = () => {}) {
      const w = new Writer();
      write(w);
      sent.push({ name, body: new Reader(w.toBytes()) });
    },
    count() {},
  } as unknown as ProtocolConnection;
  const store = new ChunkStore();
  const s = new ServerSession(conn, store, reg, shapes, { decode: async (b, n) => decodeChunk(b, n) }, {}, items);
  return { s, store, sent };
}

const settle = () => new Promise((r) => setTimeout(r, 5));
const slotBytes = (w: Writer, item: number, count: number) => (count ? w.varInt(count).varInt(item).varInt(0).varInt(0) : w.varInt(0));

function containerContent(hotbar: Array<[number, number] | null>): Reader {
  const w = new Writer().varInt(0).varInt(3).varInt(46);
  for (let i = 0; i < 46; i++) {
    const h = i >= 36 && i <= 44 ? hotbar[i - 36] : null;
    slotBytes(w, h?.[0] ?? 0, h?.[1] ?? 0);
  }
  w.varInt(0);
  return new Reader(w.toBytes());
}

async function playing() {
  const { s, store, sent } = setup();
  // Login, a flat world (y < 64 stone), and the spawn teleport.
  const login = new Writer().i32(1).bool(false).varInt(1).string("minecraft:overworld").varInt(20).varInt(8).varInt(8).bool(false).bool(true).bool(false);
  login.varInt(0).string("minecraft:overworld").i64(0n).varInt(0).varInt(0).bool(false).bool(false).bool(false).varInt(0).varInt(63).bool(false).bool(false);
  s.handlePacket("login", 0, new Reader(login.toBytes()));
  for (let cx = -1; cx <= 1; cx++)
    for (let cz = -1; cz <= 1; cz++) {
      const col = new ChunkColumn(cx, cz);
      for (let i = 0; i < 8; i++) col.sections[i] = Section.filled(STONE);
      store.addColumn(col);
    }
  s.handlePacket("player_position", 0, new Reader(new Writer().varInt(1).f64(8.5).f64(64).f64(8.5).f64(0).f64(0).f64(0).f32(0).f32(0).i32(0).toBytes()));
  await settle();
  s.tick({ forward: 0, strafe: 0, jump: false, sneak: false, sprint: false }, { yaw: 0, pitch: 0 });
  sent.length = 0;
  return { s, store, sent };
}

const topHit = (x: number, y: number, z: number, id: number): RayHit => ({ x, y, z, face: 3, distance: 3, px: x + 0.5, py: y + 1, pz: z + 0.5, blockId: id });

describe("inventory sync", () => {
  it("fills window 0 from Set Container Content and exposes the held item", async () => {
    const { s } = setup();
    s.handlePacket("container_set_content", 0, containerContent([[ITEM.dirt, 32], [ITEM.oak_log, 8], null, [ITEM.bread, 4]]));
    await settle();
    expect(s.inventory[HOTBAR_WINDOW_SLOT]).toMatchObject({ item: ITEM.dirt, count: 32 });
    expect(s.itemName(s.heldItem)).toBe("dirt");
    s.selectSlot(3);
    expect(s.itemName(s.heldItem)).toBe("bread");
    expect(s.inventoryStateId).toBe(3);
  });

  it("applies Set Container Slot and Set Player Inventory Slot to the right window slots", async () => {
    const { s } = setup();
    const a = new Writer().varInt(0).varInt(4).i16(38);
    slotBytes(a, ITEM.stone, 5);
    s.handlePacket("container_set_slot", 0, new Reader(a.toBytes()));
    const b = new Writer().varInt(4); // player inventory index 4 = hotbar 4 = window 40
    slotBytes(b, ITEM.chest, 1);
    s.handlePacket("set_player_inventory", 0, new Reader(b.toBytes()));
    await settle();
    expect(s.inventory[38]).toMatchObject({ item: ITEM.stone, count: 5 });
    expect(s.inventory[40]).toMatchObject({ item: ITEM.chest, count: 1 });
  });

  it("maps player-inventory indices to window slots", () => {
    expect([0, 8, 9, 35, 36, 39, 40].map(playerInventoryToWindowSlot)).toEqual([36, 44, 9, 35, 8, 5, 45]);
  });
});

describe("placement prediction (verified against the live server: shown at once, confirmed by the server)", () => {
  it("predicts a plain cube block item placed on the clicked face", async () => {
    const { s, store, sent } = await playing();
    s.handlePacket("container_set_content", 0, containerContent([[ITEM.dirt, 10]]));
    await settle();
    s.useOn(topHit(10, 63, 10, STONE), false);
    expect(store.getBlock(10, 64, 10)).toBe(DIRT);
    expect(sent.map((p) => p.name)).toEqual(["use_item_on"]);
    // Server rejects (ack without an update): the prediction rolls back.
    s.handlePacket("block_changed_ack", 0, new Reader(new Writer().varInt(s.predictions.currentSequence).toBytes()));
    await settle();
    expect(store.getBlock(10, 64, 10)).toBe(AIR);
  });

  it("does not predict blocks with orientation or state (the server decides those)", async () => {
    const { s, store } = await playing();
    s.handlePacket("container_set_content", 0, containerContent([[ITEM.oak_log, 4]]));
    await settle();
    s.useOn(topHit(10, 63, 10, STONE), false);
    expect(store.getBlock(10, 64, 10)).toBe(AIR);
  });

  it("does not predict non-block items or when right-clicking an interactive block", async () => {
    const { s, store } = await playing();
    s.handlePacket("container_set_content", 0, containerContent([[ITEM.bread, 4], [ITEM.dirt, 4]]));
    await settle();
    s.useOn(topHit(10, 63, 10, STONE), false);
    expect(store.getBlock(10, 64, 10)).toBe(AIR);
    store.setBlock(12, 64, 12, CHEST);
    s.selectSlot(1);
    for (let i = 0; i < 5; i++) s.tick({ forward: 0, strafe: 0, jump: false, sneak: false, sprint: false }, { yaw: 0, pitch: 0 });
    s.useOn(topHit(12, 64, 12, CHEST), false);
    expect(store.getBlock(12, 65, 12)).toBe(AIR);
  });

  it("does not predict a block inside the player", async () => {
    const { s, store } = await playing();
    s.handlePacket("container_set_content", 0, containerContent([[ITEM.dirt, 4]]));
    await settle();
    s.useOn(topHit(8, 63, 8, STONE), false); // the player stands on (8,63,8)
    expect(store.getBlock(8, 64, 8)).toBe(AIR);
  });
});
