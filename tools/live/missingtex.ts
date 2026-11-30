/** Lists block texture names the registry uses that assets/textures/block cannot provide (after pack name mapping). */
import { readdirSync } from "node:fs";
import { buildServerRegistry, BLOCK_STATES, packCandidates } from "../../packages/engine/src/index";
const have = new Set(readdirSync("assets/textures/block").filter((f) => f.endsWith(".png")).map((f) => f.slice(0, -4)));
const reg = buildServerRegistry(BLOCK_STATES);
const missing = reg.textureNames().filter((n) => n && !packCandidates(n).some((c) => have.has(c)));
console.log(`${missing.length} of ${reg.textureNames().length} texture names have no file:`);
console.log(missing.join(" "));
