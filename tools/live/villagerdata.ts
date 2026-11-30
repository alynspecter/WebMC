/** Prints raw Set Entity Data of villagers (to find the villager-data serializer layout). */
import { readFileSync, readdirSync } from "node:fs";
import { decodeAddEntity, Reader, ENTITY_TYPES } from "../../packages/protocol/src/index";
const dir = "tools/live/data/captures/";
let n = 0;
for (const f of readdirSync(dir)) {
  const ents = new Map<number, string>();
  for (const line of readFileSync(dir + f, "utf8").split("\n")) {
    if (!line.includes('"clientbound"') || !line.includes('"play"')) continue;
    const p = JSON.parse(line);
    const b = Uint8Array.from(Buffer.from(p.hex, "hex"));
    if (p.name === "add_entity") { const e = decodeAddEntity(new Reader(b)); ents.set(e.id, ENTITY_TYPES[e.type]); }
    else if (p.name === "set_entity_data") {
      const r = new Reader(b); const id = r.varInt();
      const t = ents.get(id);
      if ((t === "villager" || t === "zombie_villager" || t === "cow" || t === "mooshroom" || t === "axolotl") && n++ < 12) console.log(t, p.hex);
    }
  }
}
