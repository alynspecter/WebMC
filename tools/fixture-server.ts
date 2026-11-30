/**
 * TEST FIXTURE ONLY: a tiny offline "server" that speaks just enough of protocol 777 to drive the
 * browser client end-to-end (bridge, framing, compression, configuration, chunks, movement, block
 * acks) without a real server. It is NOT a Minecraft server and is not a substitute for testing
 * against a real Vanilla/Paper 26.3 server — it uses this project's own encoders, so it can only
 * prove the client is self-consistent.
 *
 * Usage: npx tsx tools/fixture-server.ts [port=25570]
 */
import { createServer, type Socket } from "node:net";
import { Reader, Writer, FrameSplitter, PacketCodec, PACKET_IDS, PACKET_NAMES, writeNetworkNbt } from "../packages/protocol/src/index";
import { nodeZlib } from "../packages/protocol/src/node";

const port = Number(process.argv[2] ?? 25570);
import { BLOCK_STATES as states } from "../packages/engine/src/data/blockDefs";
const sid = (name: string, props?: Record<string, string>) => {
  const i = states.findIndex(([n, p]) => n === name && (!props || Object.entries(props).every(([k, v]) => p?.[k] === v)));
  if (i < 0) throw new Error(`no state ${name}`);
  return i;
};
const B = {
  air: 0,
  stone: sid("stone"),
  dirt: sid("dirt"),
  grass: sid("grass_block", { snowy: "false" }),
  water: sid("water", { level: "0" }),
  sand: sid("sand"),
  log: sid("oak_log", { axis: "y" }),
  leaves: sid("oak_leaves", { distance: "1", persistent: "false", waterlogged: "false" }),
  shortGrass: sid("short_grass"),
  poppy: sid("poppy"),
  slab: sid("oak_slab", { type: "bottom", waterlogged: "false" }),
  glass: sid("glass"),
  bricks: sid("bricks"),
};

type Blocks = Map<string, number>; // world edits
const edits: Blocks = new Map();

function terrain(x: number, y: number, z: number): number {
  const e = edits.get(`${x},${y},${z}`);
  if (e !== undefined) return e;
  const h = Math.floor(64 + 6 * Math.sin(x / 14) * Math.cos(z / 17) + 3 * Math.sin((x + z) / 7));
  if (y > h) {
    if (y <= 62) return B.water;
    if (y === h + 1 && h >= 63) {
      const r = (Math.imul(x, 73856093) ^ Math.imul(z, 19349663)) >>> 0;
      if (r % 23 === 0) return B.shortGrass;
      if (r % 97 === 0) return B.poppy;
      if (x % 37 === 5 && z % 29 === 5 && y < h + 6) return B.log;
    }
    if ((x % 37 === 5 && z % 29 === 5) && y > h && y < h + 6 && h >= 63) return B.log;
    return B.air;
  }
  if (y === h) return h < 63 ? B.sand : B.grass;
  if (y > h - 4) return B.dirt;
  return B.stone;
}

function paletted(w: Writer, values: number[], indirectMax: number, direct: number): void {
  const distinct = [...new Set(values)];
  if (distinct.length === 1) {
    w.u8(0).varInt(distinct[0]);
    return;
  }
  const need = Math.max(1, Math.ceil(Math.log2(distinct.length)));
  const indirect = need <= indirectMax;
  const bits = indirect ? Math.max(indirectMax === 8 ? 4 : 1, need) : direct;
  w.u8(bits);
  if (indirect) {
    w.varInt(distinct.length);
    for (const d of distinct) w.varInt(d);
  }
  const per = Math.floor(64 / bits);
  const index = new Map(distinct.map((d, i) => [d, i]));
  for (let l = 0; l < Math.ceil(values.length / per); l++) {
    let v = 0n;
    for (let k = 0; k < per; k++) {
      const i = l * per + k;
      if (i >= values.length) break;
      v |= BigInt(indirect ? index.get(values[i])! : values[i]) << BigInt(k * bits);
    }
    w.i64(BigInt.asIntN(64, v));
  }
}

function chunkBody(cx: number, cz: number): Uint8Array {
  const data = new Writer();
  for (let s = 0; s < 24; s++) {
    const vals: number[] = new Array(4096);
    let nonAir = 0;
    for (let ly = 0; ly < 16; ly++)
      for (let lz = 0; lz < 16; lz++)
        for (let lx = 0; lx < 16; lx++) {
          const v = terrain(cx * 16 + lx, -64 + s * 16 + ly, cz * 16 + lz);
          vals[(ly << 8) | (lz << 4) | lx] = v;
          if (v) nonAir++;
        }
    data.i16(nonAir).i16(0);
    paletted(data, vals, 8, Math.ceil(Math.log2(states.length)));
    paletted(data, new Array(64).fill(0), 3, 7);
  }
  const d = data.toBytes();
  const w = new Writer().i32(cx).i32(cz).varInt(0).varInt(d.length).bytes(d).varInt(0);
  w.varInt(0).varInt(0).varInt(0).varInt(0).varInt(0).varInt(0);
  return w.toBytes();
}

createServer((sock: Socket) => {
  const codec = new PacketCodec(nodeZlib);
  const split = new FrameSplitter();
  let state: keyof typeof PACKET_IDS = "handshake";
  let chain = Promise.resolve();
  let username = "?";
  let transferred = false;
  const send = (st: keyof typeof PACKET_IDS, name: string, f: (w: Writer) => void = () => {}) => {
    const w = new Writer();
    f(w);
    const id = (PACKET_IDS[st].clientbound as Record<string, number>)[name];
    chain = chain.then(async () => void sock.write(await codec.encode(id, w.toBytes())));
  };
  const setBlock = (x: number, y: number, z: number, id: number) => {
    edits.set(`${x},${y},${z}`, id);
    send("play", "block_update", (w) => w.position({ x, y, z }).varInt(id));
  };
  const keepAlive = setInterval(() => state === "play" && send("play", "keep_alive", (w) => w.i64(BigInt(Date.now()))), 10000);
  sock.on("close", () => clearInterval(keepAlive));
  sock.on("error", () => {});
  sock.on("data", (buf) => {
    for (const frame of split.push(new Uint8Array(buf))) {
      chain = chain.then(async () => {
        const p = await codec.decodeFrame(frame);
        const r = new Reader(p.data);
        const name = PACKET_NAMES[state].serverbound.get(p.id);
        if (state === "handshake") {
          r.varInt(); r.string(); r.u16();
          const intent = r.varInt();
          state = intent === 1 ? "status" : "login";
          transferred = intent === 3;
          return;
        }
        if (state === "status") {
          if (name === "status_request") send("status", "status_response", (w) => w.string(JSON.stringify({ version: { name: "26.3 (test fixture)", protocol: 777 }, players: { max: 1, online: 0 }, description: { text: "WebCraft test fixture (not a real server)" } })));
          if (name === "ping_request") send("status", "pong_response", (w) => w.i64(r.i64()));
          return;
        }
        if (state === "login") {
          if (name === "hello") {
            username = r.string(16);
            send("login", "login_compression", (w) => w.varInt(256));
            chain = chain.then(() => void (codec.threshold = 256));
            send("login", "login_finished", (w) => w.uuid("00000000000000000000000000000abc").string(username).varInt(0));
          } else if (name === "login_acknowledged") {
            state = "configuration";
            // TRANSFER_TO=host:port: send first-time (intent 2) logins on with a Transfer packet, like a routing proxy.
            if (process.env.TRANSFER_TO && !transferred) {
              const [th, tp] = process.env.TRANSFER_TO.split(":");
              console.log(`[fixture] transferring ${username} to ${th}:${tp}`);
              send("configuration", "transfer", (w) => w.string(th).varInt(Number(tp)));
              return;
            }
            send("configuration", "select_known_packs", (w) => w.varInt(0));
            send("configuration", "registry_data", (w) => {
              w.string("minecraft:dimension_type").varInt(1).string("minecraft:overworld").bool(true);
              writeNetworkNbt(w, { min_y: -64, height: 384 });
            });
            send("configuration", "finish_configuration");
          }
          return;
        }
        if (state === "configuration") {
          if (name === "finish_configuration") {
            state = "play";
            console.log(`[fixture] ${username} entered play`);
            send("play", "login", (w) => {
              w.i32(1).bool(false).varInt(1).string("minecraft:overworld").varInt(1).varInt(8).varInt(8).bool(false).bool(true).bool(false);
              w.varInt(0).string("minecraft:overworld").i64(0n).varInt(1).varInt(0).bool(false).bool(false).bool(false).varInt(0).varInt(63).bool(false).bool(false);
            });
            send("play", "player_abilities", (w) => w.i8(0x0d).f32(0.05).f32(0.1));
            send("play", "game_event", (w) => w.u8(13).f32(0));
            send("play", "set_chunk_cache_center", (w) => w.varInt(0).varInt(0));
            send("play", "chunk_batch_start");
            let n = 0;
            for (let cx = -8; cx <= 8; cx++)
              for (let cz = -8; cz <= 8; cz++, n++) {
                const body = chunkBody(cx, cz);
                send("play", "level_chunk_with_light", (w) => w.bytes(body));
              }
            send("play", "chunk_batch_finished", (w) => w.varInt(n));
            send("play", "player_position", (w) => w.varInt(1).f64(0.5).f64(80).f64(0.5).f64(0).f64(0).f64(0).f32(0).f32(20).i32(0));
            send("play", "system_chat", (w) => { writeNetworkNbt(w, "Welcome to the WebCraft test fixture (not a real server)."); w.bool(false); });
          }
          return;
        }
        // play
        if (name === "player_action") {
          const status = r.varInt();
          const pos = r.position();
          r.i8();
          const seq = r.varInt();
          if (status === 0 || status === 2) setBlock(pos.x, pos.y, pos.z, B.air);
          send("play", "block_changed_ack", (w) => w.varInt(seq));
        } else if (name === "use_item_on") {
          r.varInt();
          const pos = r.position();
          const face = r.varInt();
          r.f32(); r.f32(); r.f32(); r.bool(); r.bool();
          const seq = r.varInt();
          const off = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]][face];
          const place = [B.bricks, B.glass, B.slab, B.log, B.stone][Math.abs(pos.x + pos.z) % 5];
          setBlock(pos.x + off[0], pos.y + off[1], pos.z + off[2], place);
          send("play", "block_changed_ack", (w) => w.varInt(seq));
        } else if (name === "chat_command") {
          const cmd = r.string();
          send("play", "system_chat", (w) => { writeNetworkNbt(w, `[fixture] got command: /${cmd}`); w.bool(false); });
        } else if (name === "chat") {
          const text = r.string(256);
          send("play", "system_chat", (w) => { writeNetworkNbt(w, `<${username}> ${text}`); w.bool(false); });
        }
      }).catch((e) => console.error("[fixture]", e));
    }
  });
}).listen(port, "127.0.0.1", () => console.log(`[fixture] test fixture listening on 127.0.0.1:${port} (NOT a real Minecraft server)`));
