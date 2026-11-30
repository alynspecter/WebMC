import { readFileSync } from "node:fs";
import { loadNamedTags, matchNames } from "./names";
const named = loadNamedTags("data/tags/item");
const dump = JSON.parse(readFileSync("tools/live/data/tags.json", "utf8"))["minecraft:item"] as Record<string, number[]>;
const { candidates, untagged } = matchNames(named, dump, 1653);
const groups = new Map<string, number[]>();
for (const [i, c] of candidates) { const k = c.join(","); (groups.get(k) ?? groups.set(k, []).get(k)!).push(i); }
let unique = 0, balanced = 0, unbalanced = 0, empty = 0;
for (const [k, ids] of groups) { const n = k ? k.split(",").length : 0; if (!n) empty += ids.length; else if (n === 1 && ids.length === 1) unique++; else if (n === ids.length) balanced += ids.length; else { unbalanced += ids.length; if (process.argv[2]) console.log(ids.length, "ids vs", n, "names:", k.slice(0, 120)); } }
console.log({ tagged: candidates.size, untagged: untagged.length, unique, balanced, unbalanced, emptySig: empty });
