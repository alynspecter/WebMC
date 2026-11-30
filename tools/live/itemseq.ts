import { readFileSync } from "node:fs";
import { loadNamedTags, matchNames } from "./names";
const named = loadNamedTags("data/tags/item");
const dump = JSON.parse(readFileSync("tools/live/data/tags.json", "utf8"))["minecraft:item"] as Record<string, number[]>;
const { candidates } = matchNames(named, dump, 1653);
const [a, b] = process.argv.slice(2).map(Number);
for (let i = a; i <= b; i++) { const c = candidates.get(i); console.log(i, c ? (c.length <= 4 ? c.join(" ") : `${c.slice(0, 4).join(" ")} …${c.length}`) : "(untagged)"); }
