/** Finds the 26.3 Update Light packet id: unknown clientbound packets that parse exactly as chunk x, z + Light Data. */
import { readFileSync, readdirSync } from "node:fs";
import { Reader, readLightData } from "../../packages/protocol/src/index";
const files = ["tools/live/data/capture.jsonl", ...readdirSync("tools/live/data/captures").map((f) => `tools/live/data/captures/${f}`)];
const hits = new Map<string, number>(), names = new Map<string, number>();
for (const f of files) for (const line of readFileSync(f, "utf8").split("\n")) {
  if (!line.includes('"clientbound"') || !line.includes('"play"')) continue;
  const p = JSON.parse(line);
  names.set(p.name, (names.get(p.name) ?? 0) + 1);
  if (p.name === "level_chunk_with_light") continue;
  const b = Uint8Array.from(Buffer.from(p.hex, "hex"));
  try {
    const r = new Reader(b);
    r.varInt(); r.varInt();
    const l = readLightData(r);
    if (r.remaining === 0 && l.sky.length + l.block.length > 0) hits.set(p.name, (hits.get(p.name) ?? 0) + 1);
  } catch { /* not it */ }
}
console.log("parses as Update Light:", [...hits]);
console.log("light_update by current id:", names.get("light_update") ?? 0);
