import { ITEMS } from "../../packages/protocol/src/data/registries";
for (const i of process.argv.slice(2).map(Number)) console.log(i, ITEMS[i]);
