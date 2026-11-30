import { readFileSync } from "node:fs";
import { Reader } from "../../packages/protocol/src/buffer";
import { decodeSetEquipment } from "../../packages/protocol/src/entities";
import { DATA_COMPONENT_TYPES, ITEMS } from "../../packages/protocol/src/data/registries";
const stream = JSON.parse(readFileSync("tools/live/data/entity-stream.json", "utf8")) as Array<[number, string]>;
for (const [pid, hex] of stream) {
  if (pid !== 0x68) continue;
  const r = new Reader(Uint8Array.from(Buffer.from(hex, "hex")));
  try { const e = decodeSetEquipment(r, { componentNames: DATA_COMPONENT_TYPES }); console.log("ok", r.pos === r.end, e.id, [...e.items].map(([s, i]) => `${s}:${i ? ITEMS[i.item] : "-"}`).join(" ")); }
  catch (err) { console.log("fail", (err as Error).message, hex.slice(0, 80)); }
}
