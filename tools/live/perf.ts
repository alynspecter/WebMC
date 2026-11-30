/**
 * Performance reports in a bridge capture: fps per second and every stutter ("spike": a frame more
 * than 80 ms after the last) with its breakdown. Streams the file.
 * Usage: npx tsx tools/live/perf.ts [capture.jsonl]
 */
import { readdirSync } from "node:fs";
import { captureLines } from "./lines";
const dir = "tools/live/data/captures";
const file = process.argv[2] ?? `${dir}/${readdirSync(dir).filter((f) => f.endsWith(".jsonl")).sort().pop()}`;
const fps: number[] = [];
const spikes: Array<Record<string, unknown>> = [];
const partTotals = new Map<string, number>();
for await (const p of captureLines(file, ['"dir":"client"'])) {
  if (p.name === "fps") fps.push(Number(p.data!.fps));
  if (p.name === "spike") {
    spikes.push({ t: p.t, ...p.data });
    const parts = p.data!.parts as Record<string, number>;
    const worst = Object.entries(parts).filter(([k]) => k !== "total" && k !== "ticks").sort((a, b) => b[1] - a[1])[0];
    if (worst) partTotals.set(worst[0], (partTotals.get(worst[0]) ?? 0) + 1);
  }
}
const v = [...fps].sort((a, b) => a - b);
console.log(`${file}: ${fps.length} seconds, fps min ${v[0]} p10 ${v[Math.floor(v.length * 0.1)]} median ${v[v.length >> 1]} max ${v[v.length - 1]}`);
console.log(`spikes: ${spikes.length}; worst part per spike:`, Object.fromEntries(partTotals));
const gaps = spikes.map((s) => Number(s.gapMs)).sort((a, b) => b - a);
console.log("largest gaps ms:", gaps.slice(0, 10).join(", "));
for (const s of spikes.sort((a, b) => Number(b.gapMs) - Number(a.gapMs)).slice(0, 12)) console.log(JSON.stringify(s));
