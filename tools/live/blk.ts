import { readFileSync } from "node:fs";
import { BLOCK_DEFINITIONS as B } from "../../packages/engine/src/data/blockDefs";
// usage: tsx live/blk.ts <fromBlockIdx> <toBlockIdx> [offset] — mine names next to server tags at idx+offset
const b = JSON.parse(readFileSync("tools/live/data/tags.json", "utf8"))["minecraft:block"] as Record<string, number[]>;
const by: Record<number, string[]> = {};
for (const [t, ids] of Object.entries(b)) for (const i of ids) (by[i] ??= []).push(t.replace("minecraft:", ""));
const skip = /mineable|needs_|incorrect_for|sword|replaceable_by|enderman|dragon|wither|blocks_motion|causes_suffo|entities_can|dolphin|ice_melts|occludes|dampens|fluid_flow|lava_fire|heightmap|teleport|shears|washed_away|_spawnable|_on$|supports_|grows/;
const [a, z, off = "0"] = process.argv.slice(2).map(Number);
for (let i = a; i <= z; i++) console.log(String(i).padStart(5), (B[i]?.name ?? "-").padEnd(34), (by[i + Number(off)] ?? []).filter((t) => !skip.test(t)).join(" "));
