/** Checks whether entity type ids are alphabetical by name, against live entity_type tags. */
import { readFileSync, readdirSync } from "node:fs";
import { loadNamedTags } from "./names";
const named = loadNamedTags("data/tags/entity_type");
const live = JSON.parse(readFileSync("tools/live/data/tags.json", "utf8"))["minecraft:entity_type"] as Record<string, number[]>;
let max = 0; for (const v of Object.values(live)) for (const i of v) max = Math.max(max, i);
const names = new Set<string>();
for (const s of named.values()) for (const n of s) names.add(n);
for (const f of readdirSync("data/loot_table/entities")) names.add(f.replace(/\.json$/, ""));
const extra = (process.env.EXTRA ?? "").split(",").filter(Boolean);
for (const e of extra) names.add(e);
const sorted = [...names].sort();
console.log("live max id", max, "(count", max + 1, ") names known", sorted.length);
let ok = 0, bad = 0;
for (const [t, ids] of Object.entries(live)) {
  const n = named.get(t); if (!n) continue;
  const mine = [...n].map((x) => sorted.indexOf(x)).sort((a, b) => a - b);
  const theirs = [...ids].sort((a, b) => a - b);
  if (mine.join() === theirs.join()) ok++; else { bad++; if (bad < 6) console.log("differs", t, "mine", mine.slice(0, 6).join(","), "live", theirs.slice(0, 6).join(","), [...n].slice(0, 4).join(" ")); }
}
console.log({ ok, bad });
if (process.argv[2]) console.log(sorted.join(" "));
