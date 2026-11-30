import { captureLines } from "./lines";
const f = process.argv[2];
let n = 0; const sums: Record<string, number> = {}; let maxFrame = 0; const fpsLow: number[] = [];
for await (const p of captureLines(f, ['"dir":"client"'])) {
  const d = p.data as any;
  if (p.name === "spike" && d.parts.total > 50) { n++; for (const [k, v] of Object.entries(d.parts)) if (k !== "ticks") sums[k] = (sums[k] ?? 0) + (v as number); }
  if (p.name === "fps") { maxFrame = Math.max(maxFrame, d.maxFrameMs); if (d.fps < 40 && d.fps > 0) fpsLow.push(d.fps); }
}
console.log({ slowFrames: n, avgParts: Object.fromEntries(Object.entries(sums).map(([k, v]) => [k, Math.round(v / Math.max(1, n))])), maxFrame, secondsUnder40: fpsLow.length });
