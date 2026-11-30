import { describe, expect, it } from "vitest";
import { ChunkStore, buildServerRegistry, buildBlockShapes, AIR, type RayHit } from "@webcraft/engine";
import { Reader, Writer, decodeChunk, writeNetworkNbt, type DecodedChunk, type ProtocolConnection } from "@webcraft/protocol";
import { ServerSession } from "../src/serverSession";
import { BlockPredictions } from "../src/predictions";

const states = [
  ["air", null],
  ["stone", null],
  ["dirt", null],
  ["grass_block", { snowy: "false" }],
] as const;
const reg = buildServerRegistry(states as never);
const shapes = buildBlockShapes(reg);
const STONE = 1, DIRT = 2;

interface Sent {
  name: string;
  body: Reader;
}

/** Minimal ProtocolConnection stand-in: records what the session sends. */
function stubConnection() {
  const sent: Sent[] = [];
  const conn = {
    state: "play",
    registries: new Map([["minecraft:dimension_type", { names: ["minecraft:overworld"], data: [{ min_y: -64, height: 384 }] }]]),
    // Block tags as a server sends them (block registry ids): stone (id 1) needs a pickaxe.
    tags: new Map([["minecraft:block", new Map([["minecraft:mineable/pickaxe", [1]]])]]),
    unhandled: new Map<string, number>(),
    send(name: string, write: (w: Writer) => void = () => {}) {
      const w = new Writer();
      write(w);
      sent.push({ name, body: new Reader(w.toBytes()) });
    },
    count(name: string) {
      this.unhandled.set(name, (this.unhandled.get(name) ?? 0) + 1);
    },
  };
  return { conn: conn as unknown as ProtocolConnection, sent };
}

function loginPacket(): Reader {
  const w = new Writer().i32(42).bool(false).varInt(1).string("minecraft:overworld").varInt(20).varInt(8).varInt(8).bool(false).bool(true).bool(false);
  w.varInt(0).string("minecraft:overworld").i64(0n).varInt(0).varInt(0).bool(false).bool(false).bool(false).varInt(0).varInt(63);
  w.bool(false).bool(false);
  return new Reader(w.toBytes());
}

/** Flat chunk body: sections 0..7 stone (y -64..63), everything else air. */
function flatChunkBody(cx: number, cz: number): Uint8Array {
  const data = new Writer();
  for (let s = 0; s < 24; s++) {
    const id = s < 8 ? STONE : AIR;
    data.i16(id ? 4096 : 0).i16(0).u8(0).varInt(id).u8(0).varInt(0);
  }
  const d = data.toBytes();
  const w = new Writer().i32(cx).i32(cz).varInt(0).varInt(d.length).bytes(d).varInt(0);
  w.varInt(0).varInt(0).varInt(0).varInt(0).varInt(0).varInt(0);
  return w.toBytes();
}

function chunkPacket(cx: number, cz: number): Reader {
  return new Reader(flatChunkBody(cx, cz));
}

function playerPosition(id: number, x: number, y: number, z: number, flags = 0): Reader {
  return new Reader(new Writer().varInt(id).f64(x).f64(y).f64(z).f64(0).f64(0).f64(0).f32(90).f32(10).i32(flags).toBytes());
}

/** Decoder whose results resolve in reverse order, to prove packets still apply in order. */
function delayedDecoder() {
  const pending: Array<() => void> = [];
  return {
    decoder: {
      decode: (body: Uint8Array, n: number) =>
        new Promise<DecodedChunk>((resolve) => pending.push(() => resolve(decodeChunk(body, n)))),
    },
    releaseReversed: () => {
      for (const f of pending.splice(0).reverse()) f();
    },
  };
}

const settle = () => new Promise((r) => setTimeout(r, 10));
const idle = { forward: 0, strafe: 0, jump: false, sneak: false, sprint: false };

async function joined() {
  const store = new ChunkStore();
  const { conn, sent } = stubConnection();
  const dd = delayedDecoder();
  const s = new ServerSession(conn, store, reg, shapes, dd.decoder);
  s.handlePacket("login", 0x32, loginPacket());
  return { s, store, sent, dd };
}

describe("ServerSession: world state from server packets", () => {
  it("applies chunks and block updates in packet order even when decoding finishes out of order", async () => {
    const { s, store, dd } = await joined();
    s.handlePacket("level_chunk_with_light", 0, chunkPacket(0, 0));
    s.handlePacket("level_chunk_with_light", 0, chunkPacket(1, 0));
    s.handlePacket("block_update", 0, new Reader(new Writer().position({ x: 3, y: 63, z: 3 }).varInt(DIRT).toBytes()));
    dd.releaseReversed();
    await settle();
    expect(store.columnCount).toBe(2);
    expect(store.getBlock(3, 63, 3)).toBe(DIRT); // the update came after the chunk, so it survives
    expect(store.getBlock(20, 63, 3)).toBe(STONE);
    expect(store.getBlock(3, 64, 3)).toBe(AIR);
    expect(s.stats.chunksReceived).toBe(2);
  });

  it("applies section block updates and unloads chunks", async () => {
    const { s, store, dd } = await joined();
    s.handlePacket("level_chunk_with_light", 0, chunkPacket(-1, 2));
    dd.releaseReversed();
    await settle();
    const sec = BigInt.asIntN(64, ((-1n & 0x3fffffn) << 42n) | (3n & 0xfffffn) | ((2n & 0x3fffffn) << 20n));
    const entry = (BigInt(DIRT) << 12n) | (15n << 8n) | (0n << 4n) | 15n; // local x15 z0 y15 → world (-1, 63, 32)
    s.handlePacket("section_blocks_update", 0, new Reader(new Writer().i64(sec).varInt(1).varLong(entry).toBytes()));
    await settle();
    expect(store.getBlock(-1, 63, 32)).toBe(DIRT);
    s.handlePacket("forget_level_chunk", 0, new Reader(new Writer().i32(2).i32(-1).toBytes())); // Z first
    await settle();
    expect(store.hasColumn(-1, 2)).toBe(false);
  });

  it("places Nether-height chunks (16 sections from y=0) at the right offset", async () => {
    const store = new ChunkStore();
    const { conn } = stubConnection();
    (conn.registries as Map<string, unknown>).set("minecraft:dimension_type", { names: ["n"], data: [{ min_y: 0, height: 256 }] });
    const s = new ServerSession(conn, store, reg, shapes, { decode: async (b, n) => decodeChunk(b, n) });
    s.handlePacket("login", 0, loginPacket());
    const data = new Writer();
    for (let i = 0; i < 16; i++) data.i16(0).i16(0).u8(0).varInt(i === 0 ? STONE : AIR).u8(0).varInt(0);
    const d = data.toBytes();
    const w = new Writer().i32(0).i32(0).varInt(0).varInt(d.length).bytes(d).varInt(0).varInt(0).varInt(0).varInt(0).varInt(0).varInt(0).varInt(0);
    s.handlePacket("level_chunk_with_light", 0, new Reader(w.toBytes()));
    await settle();
    expect(store.getBlock(0, 0, 0)).toBe(STONE);
    expect(store.getBlock(0, -1, 0)).toBe(AIR);
  });
});

describe("ServerSession: movement and teleports", () => {
  it("confirms teleports with the resulting position and resolves relative flags", async () => {
    const { s, sent } = await joined();
    s.handlePacket("player_position", 0, playerPosition(7, 10.5, 70, -3.5));
    await settle();
    const acc = sent.find((p) => p.name === "accept_teleportation")!.body;
    expect([acc.varInt(), acc.f64(), acc.f64(), acc.f64(), acc.f32(), acc.f32()]).toEqual([7, 10.5, 70, -3.5, 90, 10]);
    expect(sent.at(-1)!.name).toBe("move_player_pos_rot");
    s.handlePacket("player_position", 0, playerPosition(8, 1, 0, 0, 0x1 | 0x2)); // relative X and Y
    await settle();
    expect([s.player.x, s.player.y, s.player.z]).toEqual([11.5, 70, 0]);
  });

  it("sends client_tick_end every tick but movement only after the player is loaded", async () => {
    const { s, sent, dd } = await joined();
    s.tick(idle, { yaw: 0, pitch: 0 });
    expect(sent.map((p) => p.name)).toEqual(["client_tick_end"]);
    s.handlePacket("level_chunk_with_light", 0, chunkPacket(0, 0));
    s.handlePacket("player_position", 0, playerPosition(1, 8.5, 64, 8.5));
    dd.releaseReversed();
    await settle();
    sent.length = 0;
    s.tick(idle, { yaw: 0, pitch: 0 });
    const names = sent.map((p) => p.name);
    expect(names[0]).toBe("player_loaded");
    expect(names).toContain("player_input");
    expect(names).toContain("move_player_rot");
    expect(names.at(-1)).toBe("client_tick_end");
    expect(s.playing).toBe(true);
  });

  it("sends a position at least every 20 ticks while standing still", async () => {
    const { s, sent, dd } = await joined();
    s.handlePacket("level_chunk_with_light", 0, chunkPacket(0, 0));
    s.handlePacket("player_position", 0, playerPosition(1, 8.5, 64, 8.5));
    dd.releaseReversed();
    await settle();
    for (let i = 0; i < 5; i++) s.tick(idle, { yaw: 90, pitch: 10 }); // settle on ground
    sent.length = 0;
    for (let i = 0; i < 40; i++) s.tick(idle, { yaw: 90, pitch: 10 });
    const moves = sent.filter((p) => p.name.startsWith("move_player_pos"));
    expect(moves.length).toBe(2);
  });
});

describe("ServerSession: block interactions", () => {
  const hit = (x: number, y: number, z: number, id: number): RayHit => ({ x, y, z, face: 3, distance: 2, px: x + 0.5, py: y + 1, pz: z + 0.5, blockId: id });

  async function ready(creative: boolean) {
    const j = await joined();
    j.s.handlePacket("level_chunk_with_light", 0, chunkPacket(0, 0));
    j.s.handlePacket("player_position", 0, playerPosition(1, 8.5, 64, 8.5));
    if (creative) j.s.handlePacket("player_abilities", 0, new Reader(new Writer().i8(0x0d).f32(0.05).f32(0.1).toBytes()));
    j.dd.releaseReversed();
    await settle();
    j.s.tick(idle, { yaw: 0, pitch: 0 });
    j.sent.length = 0;
    return j;
  }

  it("creative: breaks instantly with a prediction that sticks when the server confirms", async () => {
    const { s, store, sent } = await ready(true);
    s.attackBlock(hit(5, 63, 5, STONE));
    expect(store.getBlock(5, 63, 5)).toBe(AIR); // predicted
    const action = sent.find((p) => p.name === "player_action")!.body;
    expect(action.varInt()).toBe(0); // start digging
    expect(action.position()).toEqual({ x: 5, y: 63, z: 5 });
    expect(action.i8()).toBe(1); // +Y face
    const seq = action.varInt();
    s.handlePacket("block_update", 0, new Reader(new Writer().position({ x: 5, y: 63, z: 5 }).varInt(AIR).toBytes()));
    s.handlePacket("block_changed_ack", 0, new Reader(new Writer().varInt(seq).toBytes()));
    await settle();
    expect(store.getBlock(5, 63, 5)).toBe(AIR);
    expect(s.predictions.size).toBe(0);
  });

  it("rolls back a prediction the server rejects", async () => {
    const { s, store, sent } = await ready(true);
    s.attackBlock(hit(6, 63, 6, STONE));
    const seq = (() => {
      const b = sent.find((p) => p.name === "player_action")!.body;
      b.varInt(); b.position(); b.i8();
      return b.varInt();
    })();
    s.handlePacket("block_changed_ack", 0, new Reader(new Writer().varInt(seq).toBytes()));
    await settle();
    expect(store.getBlock(6, 63, 6)).toBe(STONE);
  });

  it("survival: sends start, then finish after the hand break time for the block", async () => {
    const { s, store, sent } = await ready(false);
    const h = hit(4, 63, 4, STONE);
    let ticks = 0;
    while (store.getBlock(4, 63, 4) !== AIR && ticks < 1000) {
      s.attackBlock(h);
      s.tick(idle, { yaw: 0, pitch: 0 });
      ticks++;
    }
    const actions = sent.filter((p) => p.name === "player_action").map((p) => p.body.varInt());
    // 26.3: FINISH is status 3 (verified by capturing the real client; the wiki's "2" is outdated).
    expect(actions).toEqual([0, 3]);
    expect(ticks).toBe(150); // stone (hardness 1.5) by hand: 1 / 1.5 / 100 per tick
    expect(s.digProgress).toBeNull();
    // Like the vanilla client: one punch per tick while the button is held on the block, after START.
    const names = sent.map((p) => p.name).filter((n) => n === "player_action" || n === "punch");
    expect(names.slice(0, 3)).toEqual(["player_action", "punch", "punch"]);
    expect(names.filter((n) => n === "punch")).toHaveLength(150);
  });

  it("matches the captured vanilla 26.3 START/FINISH bytes", async () => {
    const { s, sent } = await ready(true);
    s.attackBlock(hit(27, 76, 27, STONE)); // creative: START only
    const start = sent.find((p) => p.name === "player_action")!.body;
    const bytes = [...start.buf.subarray(start.pos, start.end)].map((b) => b.toString(16).padStart(2, "0")).join(" ");
    // Captured from the real client: "00 00 00 06 c0 00 01 b0 4c 04 01" (START, (27,76,27), west face, seq 1);
    // here the face is +Y (01) because the test hit is on the top face.
    expect(bytes).toBe("00 00 00 06 c0 00 01 b0 4c 01 01");
  });

  it("cancels digging when the target changes", async () => {
    const { s, sent } = await ready(false);
    s.attackBlock(hit(4, 63, 4, STONE));
    s.tick(idle, { yaw: 0, pitch: 0 });
    s.attackBlock(hit(5, 63, 4, STONE));
    expect(sent.filter((p) => p.name === "player_action").map((p) => p.body.varInt())).toEqual([0, 1, 0]);
  });

  it("sends Use Item On with the cursor position and increasing sequence numbers", async () => {
    const { s, sent } = await ready(false);
    s.useOn(hit(1, 63, 1, STONE), false);
    for (let i = 0; i < 4; i++) s.tick(idle, { yaw: 0, pitch: 0 });
    s.useOn(hit(1, 63, 1, STONE), false);
    const uses = sent.filter((p) => p.name === "use_item_on").map((p) => p.body);
    expect(uses).toHaveLength(2);
    const b = uses[0];
    expect(b.varInt()).toBe(0);
    expect(b.position()).toEqual({ x: 1, y: 63, z: 1 });
    expect(b.varInt()).toBe(1);
    expect([b.f32(), b.f32(), b.f32()]).toEqual([0.5, 1, 0.5]);
    expect([b.bool(), b.bool()]).toEqual([false, false]);
    const seq1 = b.varInt();
    const b2 = uses[1];
    b2.varInt(); b2.position(); b2.varInt(); b2.f32(); b2.f32(); b2.f32(); b2.bool(); b2.bool();
    expect(b2.varInt()).toBeGreaterThan(seq1);
  });

  it("handles death and respawn", async () => {
    const { s, sent } = await ready(false);
    let died = 0;
    (s as unknown as { events: { died: () => void } }).events.died = () => died++;
    s.handlePacket("set_health", 0, new Reader(new Writer().f32(0).varInt(5).f32(0).toBytes()));
    await settle();
    expect(s.status.dead).toBe(true);
    expect(died).toBe(1);
    s.respawn();
    expect(sent.at(-1)!.name).toBe("client_command");
    expect(sent.at(-1)!.body.varInt()).toBe(0);
  });
});

describe("BlockPredictions", () => {
  it("tracks the latest server state and only finalizes sequences up to the ack", () => {
    const world = new Map<string, number>([["0,0,0", 1]]);
    const w = { getBlock: (x: number, y: number, z: number) => world.get(`${x},${y},${z}`) ?? 0, setBlock: (x: number, y: number, z: number, id: number) => void world.set(`${x},${y},${z}`, id) };
    const p = new BlockPredictions(w);
    const s1 = p.nextSequence();
    p.predict(0, 0, 0, 0, s1);
    const s2 = p.nextSequence();
    p.predict(0, 0, 0, 5, s2); // second prediction at the same position bumps its sequence
    expect(p.serverUpdate(0, 0, 0, 7)).toBe(true);
    p.acknowledge(s1);
    expect(world.get("0,0,0")).toBe(5); // still pending (seq s2 > s1)
    p.acknowledge(s2);
    expect(world.get("0,0,0")).toBe(7); // server state wins
  });
});

void writeNetworkNbt;
