/**
 * Splits a sniff-proxy capture (--out) at the player's chat markers and lists the serverbound
 * packets (and selected clientbound ones) in each segment.
 * usage: tsx tools/live/segments.ts <capture.jsonl> [markerRegex] [--cb names|regex] [--moves]
 */
import { readFileSync } from "node:fs";
const [file, markerRe = "."] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const cbIdx = process.argv.indexOf("--cb");
const cbRe = cbIdx > 0 ? new RegExp(process.argv[cbIdx + 1]) : null;
const moves = process.argv.includes("--moves");
type P = { t: number; conn: number; dir: string; state: string; name: string; packetId: number; hex: string };
const lines = readFileSync(file, "utf8").trim().split("\n").map((l) => JSON.parse(l) as P);
const main = lines.filter((p) => p.state === "play");
let marker = "(start)";
let printing = false;
const SKIP = moves ? /^(client_tick_end|keep_alive|chunk_batch_received)$/ : /^(move_player|client_tick_end|keep_alive|chunk_batch_received|player_input)/;
const text = (hex: string) => Buffer.from(hex, "hex").toString("latin1").replace(/[^\x20-\x7e]/g, ".");
for (const p of main) {
  if (p.dir === "serverbound" && p.name === "chat") {
    const t = text(p.hex);
    marker = t.slice(1, t.indexOf("....&") > 0 ? t.indexOf("....&") : 60);
    printing = new RegExp(markerRe).test(marker);
    if (printing) console.log(`\n=== ${p.t} ${marker}`);
    continue;
  }
  if (!printing) continue;
  if (p.dir === "serverbound" && !SKIP.test(p.name)) console.log(`  ${p.t} C→S ${p.name} [${p.hex.length / 2}] ${p.hex.slice(0, 160)}`);
  if (p.dir === "clientbound" && cbRe?.test(p.name)) console.log(`  ${p.t} S→C ${p.name} [${p.hex.length / 2}] ${p.hex.slice(0, 160)}`);
}
