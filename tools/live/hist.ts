import { readFileSync } from "node:fs";
import { BLOCK_STATES } from "../../packages/engine/src/data/blockDefs";
const h = JSON.parse(readFileSync("tools/live/data/states.json", "utf8")) as Record<string, number>;
const rows = Object.entries(h).map(([k, v]) => [Number(k), v] as const).sort((a, b) => b[1] - a[1]);
for (const [id, n] of rows.slice(0, Number(process.argv[2] ?? 70))) {
  const s = BLOCK_STATES[id];
  console.log(String(id).padStart(6), String(n).padStart(9), s ? `${s[0]}${s[1] ? JSON.stringify(s[1]) : ""}` : "?");
}
