/** Looks for the 26.3 Set Entity Link packet (two i32 entity ids) in captures: unknown-id clientbound play packets of 8 bytes whose ids are known entities. */
import { readFileSync, readdirSync } from "node:fs";
const files = ["tools/live/data/capture.jsonl", "tools/live/data/capture-webcraft.jsonl", ...readdirSync("tools/live/data/captures").map((f) => `tools/live/data/captures/${f}`)];
for (const f of files) {
  const ents = new Map<string, string>();
  const hits = new Map<string, number>();
  for (const line of readFileSync(f, "utf8").split("\n")) {
    if (!line.includes('"clientbound"') || !line.includes('"play"')) continue;
    const p = JSON.parse(line);
    const b = Buffer.from(p.hex, "hex");
    if (p.name === "add_entity") {
      let o = 0, v = 0, s = 0;
      do { v |= (b[o] & 0x7f) << s; s += 7; } while (b[o++] & 0x80);
      ents.set(`${p.conn}:${v}`, b.subarray(o + 16, o + 18).toString("hex"));
      continue;
    }
    if (b.length !== 8 || !/^0x/.test(p.name)) continue;
    const a = b.readInt32BE(0), h = b.readInt32BE(4);
    if (ents.has(`${p.conn}:${a}`) && (h === -1 || h === 0 || ents.has(`${p.conn}:${h}`))) hits.set(p.name, (hits.get(p.name) ?? 0) + 1);
  }
  console.log(f, [...hits]);
}
