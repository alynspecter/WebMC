/** Packets about other players in a capture: animate, block destruction, entity events, pose data. */
import { readFileSync } from "node:fs";
import { decodeAddEntity, Reader, ENTITY_TYPES } from "../../packages/protocol/src/index";
const f = process.argv[2];
const players = new Set<number>();
const counts = new Map<string, number>();
const samples: string[] = [];
for (const line of readFileSync(f, "utf8").split("\n")) {
  if (!line.includes('"clientbound"') || !line.includes('"play"')) continue;
  const p = JSON.parse(line);
  const b = Uint8Array.from(Buffer.from(p.hex, "hex"));
  if (p.name === "add_entity") { const e = decodeAddEntity(new Reader(b)); if (ENTITY_TYPES[e.type] === "player") players.add(e.id); continue; }
  if (!players.size || p.name === "level_chunk_with_light") continue;
  try {
    const r = new Reader(b);
    const id = p.name === "block_destruction" ? r.varInt() : r.varInt();
    if (!players.has(id)) continue;
    const k = `${p.name}${p.name === "0x2" ? ` anim ${b[b.length - 1]}` : ""}`;
    counts.set(k, (counts.get(k) ?? 0) + 1);
    if (samples.length < 15 && !/move_entity|rotate_head|set_entity_motion|entity_position_sync/.test(p.name)) samples.push(`${p.t} ${p.name} ${p.hex.slice(0, 40)}`);
  } catch { /* skip */ }
}
console.log([...players], [...counts]);
console.log(samples.join("\n"));
