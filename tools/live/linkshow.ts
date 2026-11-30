import { readFileSync } from "node:fs";
import { decodeAddEntity, Reader, ENTITY_TYPES } from "../../packages/protocol/src/index";
const f = process.argv[2];
const ents = new Map<string, string>();
for (const line of readFileSync(f, "utf8").split("\n")) {
  if (!line.includes('"clientbound"') || !line.includes('"play"')) continue;
  const p = JSON.parse(line);
  const b = Uint8Array.from(Buffer.from(p.hex, "hex"));
  if (p.name === "add_entity") {
    const e = decodeAddEntity(new Reader(b));
    ents.set(`${p.conn}:${e.id}`, `${(ENTITY_TYPES as readonly string[])[e.type] ?? e.type}@${e.x.toFixed(2)},${e.y.toFixed(2)},${e.z.toFixed(2)}`);
  } else if (p.name === "0x66") {
    const v = Buffer.from(b);
    console.log(p.t, ents.get(`${p.conn}:${v.readInt32BE(0)}`), "held by", v.readInt32BE(4), ents.get(`${p.conn}:${v.readInt32BE(4)}`) ?? "(player/none)");
  }
}
