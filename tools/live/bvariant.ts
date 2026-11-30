import { readFileSync } from "node:fs";
import { Reader } from "../../packages/protocol/src/buffer";
const stream = JSON.parse(readFileSync("tools/live/data/entity-stream.json", "utf8")) as Array<[number, string]>;
for (const mode of ["xyz", "xz", "none", "x_z_from_1_3"]) {
  const pos = new Map<number, number[]>(); const errs: number[] = []; let mixed = 0;
  const touched = new Set<number>();
  for (const [pid, hex] of stream) {
    const r = new Reader(Uint8Array.from(Buffer.from(hex, "hex"))); const id = r.varInt();
    if (pid === 0x23) { r.u8(); if (r.end - r.pos > 33) r.u8(); const s = [r.f64(), r.f64(), r.f64()]; const p = pos.get(id); if (p && touched.has(id)) { errs.push(Math.hypot(p[0] - s[0], p[1] - s[1], p[2] - s[2])); mixed++; } pos.set(id, s); touched.delete(id); }
    else if (pid === 0x36 || pid === 0x37) { const p = pos.get(id); if (!p) continue; const A = r.u8(); const B = A & 2 ? r.u8() : 3; const a = r.i16() / 4096, b = r.i16() / 4096, c = r.i16() / 4096;
      if (B === 3) { p[0] += a; p[1] += b; p[2] += c; continue; }
      touched.add(id);
      if (mode === "xyz") { p[0] += a; p[1] += b; p[2] += c; } else if (mode === "xz") { p[0] += a; p[2] += c; } }
  }
  errs.sort((x, y) => x - y);
  console.log(mode.padEnd(14), "segments with B1/B2:", mixed, "median err", errs[errs.length >> 1]?.toFixed(3), "p90", errs[Math.floor(errs.length * 0.9)]?.toFixed(3));
}
