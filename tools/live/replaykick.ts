/**
 * Rebuilds the world from a capture and checks the positions the client reported before a kick.
 * Usage: npx tsx tools/live/replaykick.ts [capture.jsonl] [conn]
 * Defaults: the newest bridge capture in tools/live/data/captures, and its last kicked connection.
 */
import { readFileSync, readdirSync } from "node:fs";
import { ChunkStore, ChunkColumn, Section, buildServerRegistry, buildBlockShapes, BLOCK_STATES, AABB, collectBoxes, AIR } from "../../packages/engine/src/index";
import { decodeChunk, Reader, decodeSectionPosition, decodeSectionBlock } from "../../packages/protocol/src/index";

const dir = "tools/live/data/captures";
const args = process.argv.slice(2);
const file = args.find((a) => a.endsWith(".jsonl")) ?? `${dir}/${readdirSync(dir).filter((f) => f.endsWith(".jsonl")).sort().pop()}`;
const L = readFileSync(file, "utf8").trim().split("\n").map((l) => JSON.parse(l));
const connArg = args.find((a) => /^\d+$/.test(a));
const conn = connArg ? Number(connArg) : (L.filter((p) => p.name === "disconnect").pop()?.conn ?? L[L.length - 1].conn);
const reg = buildServerRegistry(BLOCK_STATES);
const shapes = buildBlockShapes(reg);
const store = new ChunkStore();
const SECTIONS = 24;
let kickT = Infinity;
for (const p of L) if (p.conn === conn && p.name === "disconnect") { kickT = p.t; console.log("kick:", Buffer.from(p.hex, "hex").toString("latin1").replace(/[^\x20-\x7e]/g, " ").trim()); }
if (kickT === Infinity) kickT = L.filter((p) => p.conn === conn).pop().t;
console.log(`${file} conn ${conn}`);
const name = (id: number) => reg.tryGet(id)?.name ?? `?${id}`;
const fmt = (h: AABB) => `[${h.minX.toFixed(3)},${h.minY.toFixed(3)},${h.minZ.toFixed(3)}..${h.maxX.toFixed(3)},${h.maxY.toFixed(3)},${h.maxZ.toFixed(3)}]`;
let sneakKey = false;
let last: [number, number, number] = [0, 0, 0];
const recent = (t: number) => t > kickT - 4000 && t <= kickT;
for (const p of L) {
  if (p.conn !== conn || p.state !== "play") continue;
  const b = Uint8Array.from(Buffer.from(p.hex, "hex"));
  const buf = Buffer.from(b);
  if (p.dir === "clientbound" && p.name === "level_chunk_with_light") {
    const c = decodeChunk(b, SECTIONS);
    const secs = c.sections.map((s) => (s.states ? Section.fromData(s.states) : Section.filled(s.single)));
    store.addColumn(new ChunkColumn(c.x, c.z, secs));
  } else if (p.dir === "clientbound" && p.name === "block_update") {
    const r = new Reader(b);
    const pos = r.position();
    store.setBlock(pos.x, pos.y, pos.z, r.varInt());
  } else if (p.dir === "clientbound" && p.name === "section_blocks_update") {
    const r = new Reader(b);
    const [sx, sy, sz] = decodeSectionPosition(r.i64());
    r.prefixedArray(() => { const e = decodeSectionBlock(r.varLong()); store.setBlock(sx * 16 + e.x, sy * 16 + e.y, sz * 16 + e.z, e.state); });
  } else if (p.dir === "serverbound" && p.name === "player_input") {
    const was = sneakKey;
    sneakKey = (b[0] & 32) !== 0;
    if (recent(p.t) && was !== sneakKey) console.log(p.t, `sneak key ${sneakKey ? "down" : "up"}`);
  } else if (p.dir === "clientbound" && p.name === "player_position" && recent(p.t)) {
    let o = 0;
    while (buf[o] & 0x80) o++;
    o++;
    console.log(p.t, `SERVER TELEPORT x=${buf.readDoubleBE(o).toFixed(4)} y=${buf.readDoubleBE(o + 8).toFixed(4)} z=${buf.readDoubleBE(o + 16).toFixed(4)}`);
  } else if (p.dir === "serverbound" && /^move_player_pos/.test(p.name) && p.t <= kickT) {
    const x = buf.readDoubleBE(0), y = buf.readDoubleBE(8), z = buf.readDoubleBE(16);
    last = [x, y, z];
    if (!recent(p.t)) continue;
    const e = 1e-6;
    const stand = collectBoxes(store, shapes, new AABB(x - 0.3 + e, y + e, z - 0.3 + e, x + 0.3 - e, y + 1.8 - e, z + 0.3 - e));
    const crouch = collectBoxes(store, shapes, new AABB(x - 0.3 + e, y + e, z - 0.3 + e, x + 0.3 - e, y + 1.5 - e, z + 0.3 - e));
    const ground = collectBoxes(store, shapes, new AABB(x - 0.3 + e, y - 0.05, z - 0.3 + e, x + 0.3 - e, y, z + 0.3 - e)).length > 0;
    console.log(
      p.t,
      sneakKey ? "sneak" : "     ",
      ground ? "ground" : "air   ",
      `x=${x.toFixed(4)} y=${y.toFixed(4)} z=${z.toFixed(4)}`,
      crouch.length ? `INSIDE(crouch) ${crouch.map(fmt).join(" ")}` : stand.length ? `standing-box hits ${stand.map(fmt).join(" ")}` : "clear",
    );
  }
}
const [lx, ly, lz] = last.map(Math.floor);
for (let y = ly - 1; y <= ly + 2; y++) for (let z = lz - 1; z <= lz + 1; z++) for (let x = lx - 1; x <= lx + 1; x++) {
  const id = store.getBlock(x, y, z);
  if (id !== AIR) console.log(`block ${x},${y},${z}: ${name(id)}`);
}
