/** Prints the light masks of captured chunk packets (which sections come with sky/block light). */
import { readFileSync } from "node:fs";
import { decodeChunk, decodeLightUpdate, maskBit } from "../../packages/protocol/src/index";
const f = process.argv[2] ?? "tools/live/data/capture.jsonl";
let n = 0, u = 0, bytesLeftErr = 0;
const bits = (m: bigint[]) => Array.from({ length: 26 }, (_, i) => (maskBit(m, i) ? "1" : ".")).join("");
for (const line of readFileSync(f, "utf8").split("\n")) {
  if (!line.includes('"clientbound"')) continue;
  const p = JSON.parse(line);
  const b = Uint8Array.from(Buffer.from(p.hex, "hex"));
  if (p.name === "level_chunk_with_light") {
    try {
      const c = decodeChunk(b, 24);
      if (n++ < 6) console.log(`chunk ${c.x},${c.z} sky ${bits(c.light.skyMask)} block ${bits(c.light.blockMask)} esky ${bits(c.light.emptySkyMask)} eblk ${bits(c.light.emptyBlockMask)} arrays ${c.light.sky.length}/${c.light.block.length}`);
    } catch (e) { bytesLeftErr++; if (bytesLeftErr < 3) console.log("decode error", (e as Error).message); }
  } else if (p.name === "light_update") {
    const l = decodeLightUpdate(b);
    if (u++ < 4) console.log(`update ${l.x},${l.z} sky ${bits(l.light.skyMask)} block ${bits(l.light.blockMask)} arrays ${l.light.sky.length}/${l.light.block.length}`);
  }
}
console.log({ chunks: n, updates: u, errors: bytesLeftErr });
