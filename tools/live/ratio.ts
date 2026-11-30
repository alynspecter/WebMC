import { readFileSync } from "node:fs";
import { Reader } from "../../packages/protocol/src/buffer";
const stream = JSON.parse(readFileSync("tools/live/data/entity-stream.json", "utf8")) as Array<[number, string]>;
const last = new Map<number, { x: number; y: number; z: number; sx: number; sy: number; sz: number; n: number; bs: Set<number> }>();
const rows: string[] = [];
for (const [pid, hex] of stream) {
  const r = new Reader(Uint8Array.from(Buffer.from(hex, "hex")));
  const id = r.varInt();
  if (pid === 0x23) {
    r.u8(); if (r.end - r.pos > 33) r.u8();
    const x = r.f64(), y = r.f64(), z = r.f64();
    const l = last.get(id);
    if (l && l.n > 0 && Math.hypot(x - l.x, z - l.z) > 0.5) rows.push(`${id} n=${l.n} B=${[...l.bs].join("/")} actual ${(x - l.x).toFixed(3)},${(y - l.y).toFixed(3)},${(z - l.z).toFixed(3)} summed ${l.sx.toFixed(3)},${l.sy.toFixed(3)},${l.sz.toFixed(3)}`);
    last.set(id, { x, y, z, sx: 0, sy: 0, sz: 0, n: 0, bs: new Set() });
  } else if (pid === 0x36 || pid === 0x37) {
    const l = last.get(id); if (!l) continue;
    const f = r.u8(); let b = -1; if (f & 2) b = r.u8();
    l.bs.add(b); l.sx += r.i16() / 4096; l.sy += r.i16() / 4096; l.sz += r.i16() / 4096; l.n++;
  }
}
console.log(rows.slice(0, 25).join("\n"));
