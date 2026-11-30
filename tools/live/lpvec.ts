import { readFileSync } from "node:fs";
import { Reader } from "../../packages/protocol/src/buffer";
import { decodeEntityMotion } from "../../packages/protocol/src/entities";
const stream = JSON.parse(readFileSync("tools/live/data/entity-stream.json", "utf8")) as Array<[number, string]>;
const ys: Record<string, number> = {};
let bad = 0, n = 0, maxH = 0;
for (const [p, h] of stream) {
  if (p !== 0x67) continue;
  const r = new Reader(Uint8Array.from(Buffer.from(h, "hex")));
  const m = decodeEntityMotion(r);
  if (r.pos !== r.end) bad++;
  n++;
  const k = m.velocity[1].toFixed(4);
  ys[k] = (ys[k] ?? 0) + 1;
  maxH = Math.max(maxH, Math.hypot(m.velocity[0], m.velocity[2]));
}
console.log({ n, lengthMismatches: bad, maxHorizontal: maxH.toFixed(3) });
console.log(Object.entries(ys).sort((a, b) => b[1] - a[1]).slice(0, 6));
