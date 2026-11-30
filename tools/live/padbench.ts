/**
 * Main-thread cost of preparing one mesh job (the padded 18^3 block, light and biome-tint copies
 * built by MeshManager before a section goes to a worker), on real chunks from a capture.
 * Usage: npx tsx tools/live/padbench.ts [capture.jsonl] [columns]
 */
import { readdirSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { ChunkStore, ChunkColumn, Section, buildPaddedSection, buildPaddedLight, buildPaddedTints, applyLightData } from "../../packages/engine/src/index";
import { decodeChunk } from "../../packages/protocol/src/index";
import { captureLines } from "./lines";

const dir = "tools/live/data/captures";
const args = process.argv.slice(2);
const file = args.find((a) => a.endsWith(".jsonl")) ?? `${dir}/${readdirSync(dir).filter((f) => f.endsWith(".jsonl")).sort().pop()}`;
const maxCols = Number(args.find((a) => /^\d+$/.test(a)) ?? 400);
const store = new ChunkStore();
let n = 0;
for await (const p of captureLines(file, ['"name":"level_chunk_with_light"'])) {
  if (p.dir !== "clientbound" || !p.hex) continue;
  const c = decodeChunk(Uint8Array.from(Buffer.from(p.hex, "hex")), 24);
  const col = new ChunkColumn(c.x, c.z, c.sections.map((s) => (s.states ? Section.fromData(s.states) : Section.filled(s.single))));
  if (c.light) applyLightData(col.light, c.light, c.sections.length, 1);
  store.addColumn(col);
  if (++n >= maxCols) break;
}
const cols = [...store.allColumns()];
const table = store.biomeTable;
function time(name: string, f: (cx: number, sy: number, cz: number) => unknown): number {
  let k = 0;
  const t = performance.now();
  for (const c of cols) for (let sy = 0; sy < 24; sy++) if (!c.sections[sy].isEmpty) (f(c.cx, sy, c.cz), k++);
  const per = (performance.now() - t) / k;
  console.log(`${name.padEnd(7)} ${per.toFixed(3)} ms per section (${k} sections)`);
  return per;
}
for (let r = 0; r < 3; r++) {
  console.log(`round ${r + 1}`);
  time("blocks", (x, y, z) => buildPaddedSection(store, x, y, z));
  time("light", (x, y, z) => buildPaddedLight(store, x, y, z));
  time("tints", (x, y, z) => buildPaddedTints(store, x, y, z, table));
}
