import { BLOCK_DEFINITIONS } from "../../packages/engine/src/data/blockDefs";
// usage: tsx live/ids.ts <name|regex> ...  — first state, count, default of matching blocks
for (const q of process.argv.slice(2)) {
  const re = new RegExp(`^(${q})$`);
  for (const b of BLOCK_DEFINITIONS) if (re.test(b.name)) console.log(b.name.padEnd(36), b.firstState, b.stateCount, b.defaultState);
}
