import { readFileSync } from "node:fs";
import { BLOCK_STATES } from "../../packages/engine/src/data/blockDefs";
// usage: tsx live/range.ts <from> <to>  — histogram ids in range, in id order, with current names
const h = JSON.parse(readFileSync("tools/live/data/states.json", "utf8")) as Record<string, number>;
const [a, b] = process.argv.slice(2).map(Number);
for (const [k, n] of Object.entries(h).map(([k, v]) => [Number(k), v] as const).sort((x, y) => x[0] - y[0])) {
  if (k < a || k > b) continue;
  const s = BLOCK_STATES[k];
  console.log(String(k).padStart(6), String(n).padStart(9), s ? `${s[0]}${s[1] ? JSON.stringify(s[1]) : ""}` : "?");
}
