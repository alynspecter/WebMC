import { readFileSync } from "node:fs";
import { Reader } from "../../packages/protocol/src/buffer";
import { decodeAddEntity } from "../../packages/protocol/src/entities";
import { ENTITY_TYPES } from "../../packages/protocol/src/data/entities.generated";
const stream = JSON.parse(readFileSync("tools/live/data/entity-stream.json", "utf8")) as Array<[number, string]>;
const typeOf = new Map<number, string>();
let n = 0;
for (const [pid, hex] of stream) {
  const r = new Reader(Uint8Array.from(Buffer.from(hex, "hex")));
  if (pid === 0x01) { const a = decodeAddEntity(r); typeOf.set(a.id, ENTITY_TYPES[a.type]); continue; }
  if (pid !== 0x65) continue;
  const id = r.varInt();
  const t = typeOf.get(id);
  if (["painting", "item_frame", "glow_item_frame"].includes(t ?? "")) { console.log(t, hex.slice((hex.length - (r.end - r.pos) * 2)).replace(/(..)/g, "$1 ")); if (++n > 12) break; }
}
