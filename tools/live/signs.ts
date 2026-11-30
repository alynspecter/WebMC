/** Prints sign block entities found in captured chunks (to see the 26.3 sign NBT). */
import { readFileSync, readdirSync } from "node:fs";
import { decodeChunk } from "../../packages/protocol/src/index";
const dir = "tools/live/data/captures/";
let n = 0;
for (const f of (process.argv[2] ? [process.argv[2]] : readdirSync(dir).reverse())) {
  for (const line of readFileSync(dir + f, "utf8").split("\n")) {
    if (!line.includes('"level_chunk_with_light"')) continue;
    const p = JSON.parse(line);
    const c = decodeChunk(Uint8Array.from(Buffer.from(p.hex, "hex")), 24);
    for (const be of c.blockEntities) {
      const nbt = be.nbt as Record<string, unknown>;
      if (!nbt || !("front_text" in nbt)) continue;
      if (n++ < 12) console.log(be.type, JSON.stringify(nbt, (_k, v) => (typeof v === "bigint" ? String(v) : v)));
    }
    if (n >= 12) process.exit(0);
  }
}
