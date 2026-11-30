import { readFileSync } from "node:fs";
import { Reader } from "../../packages/protocol/src/buffer";
const stream = JSON.parse(readFileSync("tools/live/data/entity-stream.json", "utf8")) as Array<[number, string]>;
type Acc = { raw: number[][]; b: Set<number> };
const seg = new Map<number, { x: number; y: number; z: number; acc: Acc }>();
const fits: Record<string, { num: number[]; den: number[]; n: number }> = {};
for (const [pid, hex] of stream) {
  const r = new Reader(Uint8Array.from(Buffer.from(hex, "hex")));
  const id = r.varInt();
  if (pid === 0x23) {
    r.u8(); if (r.end - r.pos > 33) r.u8();
    const x = r.f64(), y = r.f64(), z = r.f64();
    const s = seg.get(id);
    if (s && s.acc.raw.length && s.acc.b.size === 1) {
      const key = `B${[...s.acc.b][0]}`;
      const f = (fits[key] ??= { num: [0, 0, 0], den: [0, 0, 0], n: 0 });
      const sum = [0, 1, 2].map((k) => s.acc.raw.reduce((a, v) => a + v[k], 0));
      const act = [x - s.x, y - s.y, z - s.z];
      for (let k = 0; k < 3; k++) { f.num[k] += sum[k] * act[k]; f.den[k] += sum[k] * sum[k]; }
      f.n++;
    }
    seg.set(id, { x, y, z, acc: { raw: [], b: new Set() } });
  } else if (pid === 0x36 || pid === 0x37) {
    const s = seg.get(id); if (!s) continue;
    const A = r.u8(); const B = A & 2 ? r.u8() : -1;
    s.acc.b.add(B);
    s.acc.raw.push([r.i16(), r.i16(), r.i16()]);
  }
}
for (const [k, f] of Object.entries(fits)) console.log(k, "segments", f.n, "best units per axis (1/x):", f.num.map((v, i) => (f.den[i] ? (f.den[i] / v).toFixed(1) : "-")).join("  "));
