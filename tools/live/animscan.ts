/** Shows the 26.3 Animate packets (0x02) with the entity type they refer to. */
import { readFileSync, readdirSync } from "node:fs";
import { decodeAddEntity, Reader, ENTITY_TYPES } from "../../packages/protocol/src/index";
const dir = "tools/live/data/captures/";
for (const f of readdirSync(dir)) {
  const ents = new Map<number, string>();
  for (const line of readFileSync(dir + f, "utf8").split("\n")) {
    if (!line.includes('"clientbound"') || !line.includes('"play"')) continue;
    const p = JSON.parse(line);
    const b = Uint8Array.from(Buffer.from(p.hex, "hex"));
    if (p.name === "add_entity") { const e = decodeAddEntity(new Reader(b)); ents.set(e.id, ENTITY_TYPES[e.type]); }
    else if (p.name === "0x2") { const r = new Reader(b); const id = r.varInt(); console.log(f.slice(7, 26), p.t, id, ents.get(id) ?? "(self/unknown)", "anim", r.u8()); }
  }
}
