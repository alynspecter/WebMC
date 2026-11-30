/** Block entity data packets (0x06) in a capture, decoded: position, type, NBT. */
import { readFileSync } from "node:fs";
import { Reader, readNetworkNbt } from "../../packages/protocol/src/index";
const f = process.argv[2];
for (const line of readFileSync(f, "utf8").split("\n")) {
  if (!line.includes('"block_entity_data"')) continue;
  const p = JSON.parse(line);
  const r = new Reader(Uint8Array.from(Buffer.from(p.hex, "hex")));
  const pos = r.position();
  const type = r.varInt();
  const nbt = readNetworkNbt(r);
  console.log(p.t, pos, type, JSON.stringify(nbt, (_k, v) => (typeof v === "bigint" ? String(v) : v)).slice(0, 300));
}
