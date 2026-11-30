/**
 * Validates the entity-movement packet layouts against a live, ordered packet stream
 * (tools/live/data/entity-stream.json from `DUMP_ENTITY=... tsx tools/probe.ts`): positions from
 * add_entity plus summed move deltas must agree with the absolute positions in the following
 * entity_position_sync packets. Also checks that every packet of each id parses to its exact length.
 */
import { readFileSync } from "node:fs";
import { Reader } from "../../packages/protocol/src/buffer";
import { decodeAddEntity } from "../../packages/protocol/src/entities";

const stream = JSON.parse(readFileSync("tools/live/data/entity-stream.json", "utf8")) as Array<[number, string]>;
const bytes = (h: string) => Uint8Array.from(Buffer.from(h, "hex"));

type Layout = (r: Reader) => { id: number; dx: number; dy: number; dz: number };
/** H1: VarInt id, u8 flags (bit0 on ground; bit1 → one extra byte follows), i16 dx/dy/dz. */
const H1 = (rot: boolean): Layout => (r) => {
  const id = r.varInt();
  const f = r.u8();
  if (f & 2) r.u8();
  const dx = r.i16() / 4096, dy = r.i16() / 4096, dz = r.i16() / 4096;
  if (rot) { r.u8(); r.u8(); }
  return { id, dx, dy, dz };
};
function sync(r: Reader) {
  const id = r.varInt();
  r.u8(); if (r.end - r.pos > 33) r.u8();
  return { id, x: r.f64(), y: r.f64(), z: r.f64() };
}

function run(layoutPos: Layout, layoutPosRot: Layout) {
  const pos = new Map<number, [number, number, number]>();
  let checks = 0, good = 0, lenBad = 0;
  const errs: number[] = [];
  for (const [pid, hex] of stream) {
    const b = bytes(hex);
    const r = new Reader(b);
    try {
      if (pid === 0x01) { const a = decodeAddEntity(r); pos.set(a.id, [a.x, a.y, a.z]); if (r.pos !== r.end) lenBad++; }
      else if (pid === 0x36 || pid === 0x37) {
        const m = (pid === 0x36 ? layoutPos : layoutPosRot)(r);
        if (r.end - r.pos !== 0) lenBad++;
        const p = pos.get(m.id); if (p) { p[0] += m.dx; p[1] += m.dy; p[2] += m.dz; }
      } else if (pid === 0x23) {
        const s = sync(r);
        const p = pos.get(s.id);
        if (p) { checks++; const e = Math.hypot(p[0] - s.x, p[1] - s.y, p[2] - s.z); errs.push(e); if (e < 0.01) good++; }
        pos.set(s.id, [s.x, s.y, s.z]);
      }
    } catch { lenBad++; }
  }
  errs.sort((a, b) => a - b);
  return { checks, within1cm: good, medianErr: errs[errs.length >> 1]?.toFixed(5), lenMismatches: lenBad };
}

console.log("H1 (flags byte, optional extra byte, i16 deltas):", run(H1(false), H1(true)));
// Exact-length check for the remaining ids.
const lenCheck = (pid: number, parse: (r: Reader) => void) => {
  let ok = 0, bad = 0;
  for (const [p, hex] of stream) if (p === pid) { const r = new Reader(bytes(hex)); try { parse(r); r.pos === r.end ? ok++ : bad++; } catch { bad++; } }
  return { ok, bad };
};
console.log("0x39 move_entity_rot (id, flags, yaw, pitch):", lenCheck(0x39, (r) => { r.varInt(); r.u8(); r.u8(); r.u8(); }));
console.log("0x55 rotate_head (id, angle):", lenCheck(0x55, (r) => { r.varInt(); r.u8(); }));
console.log("0x4e remove_entities (prefixed varint array):", lenCheck(0x4e, (r) => { r.prefixedArray(() => r.varInt()); }));
console.log("0x67 set_entity_motion (id, LpVec3):", lenCheck(0x67, (r) => { r.varInt(); const a = r.u8(); if (a) { for (let i = 0; i < 5; i++) r.u8(); if (a & 4) r.varInt(); } }));
console.log("0x23 position_sync (id, 1-2 bytes, 3 f64, 1 byte, 2 f32, bool):", lenCheck(0x23, (r) => { r.varInt(); r.u8(); if (r.end - r.pos > 33) r.u8(); r.f64(); r.f64(); r.f64(); r.u8(); r.f32(); r.f32(); r.bool(); }));
console.log("0x01 add_entity:", lenCheck(0x01, (r) => void decodeAddEntity(r)));
