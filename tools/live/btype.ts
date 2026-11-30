import { readFileSync } from "node:fs";
import { Reader } from "../../packages/protocol/src/buffer";
import { decodeAddEntity } from "../../packages/protocol/src/entities";
import { ENTITY_TYPES } from "../../packages/protocol/src/data/entities.generated";
const stream = JSON.parse(readFileSync("tools/live/data/entity-stream.json", "utf8")) as Array<[number, string]>;
const typeOf = new Map<number, string>();
const tally = new Map<string, Map<string, number>>();
for (const [pid, hex] of stream) {
  const r = new Reader(Uint8Array.from(Buffer.from(hex, "hex")));
  if (pid === 0x01) { const a = decodeAddEntity(r); typeOf.set(a.id, ENTITY_TYPES[a.type]); continue; }
  if (pid !== 0x36 && pid !== 0x37) continue;
  const id = r.varInt(); const A = r.u8(); const key = A & 2 ? `A${A}B${r.u8()}` : `A${A}`;
  const t = typeOf.get(id) ?? "?";
  const m = tally.get(t) ?? tally.set(t, new Map()).get(t)!;
  m.set(key, (m.get(key) ?? 0) + 1);
}
for (const [t, m] of tally) console.log(t.padEnd(18), [...m].map(([k, v]) => `${k}:${v}`).join(" "));
