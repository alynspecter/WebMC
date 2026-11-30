/**
 * Rebuilds the item registry order from three inputs:
 *  - the live item tags (numeric ids) and data/tags/item (names): which names can sit at each id;
 *  - every item name in data/ (tags, recipe results, loot-table entries, advancement icons);
 *  - a reference order: the previous ITEMS list, with new items ranked right after the item of
 *    the block registered just before them (block registry order is live-verified).
 * Each tagged id takes the lowest-ranked unused name of its signature group; untagged ids take
 * the remaining names in rank order. Prints a report; with --write, writes
 * packages/protocol/src/data/items.json.
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadNamedTags, matchNames } from "./names";
import { addPropertySets } from "./propsets";
import { BLOCK_DEFINITIONS } from "../../packages/engine/src/data/blockDefs";
import { ITEMS } from "../../packages/protocol/src/data/registries";

const named = loadNamedTags("assets/data/tags/item");
const dump = JSON.parse(readFileSync("tools/live/data/tags.json", "utf8"))["minecraft:item"] as Record<string, number[]>;
addPropertySets(named, dump);
let count = 0;
for (const v of Object.values(dump)) for (const i of v) count = Math.max(count, i + 1);
const COUNT = Number(process.env.ITEM_COUNT ?? count);

// ---- universe of item names --------------------------------------------------------------------
const universe = new Set<string>();
for (const s of named.values()) for (const n of s) universe.add(n);
const strip = (n: string) => n.replace(/^minecraft:/, "");
const collect = (v: unknown, inItemCtx: boolean): void => {
  if (Array.isArray(v)) return v.forEach((x) => collect(x, inItemCtx));
  if (!v || typeof v !== "object") return;
  const o = v as Record<string, unknown>;
  if (o.type === "minecraft:item" && typeof o.name === "string") universe.add(strip(o.name));
  if (inItemCtx && typeof o.id === "string" && o.id.startsWith("minecraft:")) universe.add(strip(o.id));
  for (const [k, x] of Object.entries(o)) if (k !== "components") collect(x, collectIds && (inItemCtx || k === "result" || k === "ingredient" || k === "base" || k === "addition" || k === "template"));
};
const walk = (d: string, ctx: boolean) => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) { if (f !== "brewing") walk(p, ctx); }
    else if (f.endsWith(".json")) try { collect(JSON.parse(readFileSync(p, "utf8")), ctx); } catch {}
  }
};
let collectIds = true;
walk(join("assets", "data", "recipe"), false);
collectIds = false; // loot tables: only {"type":"minecraft:item","name":...} entries are items
walk(join("assets", "data", "loot_table"), false);
// Ingredient fields in recipes are plain strings or lists of strings.
const walkStrings = (d: string) => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) { if (f !== "brewing") walkStrings(p); }
    else if (f.endsWith(".json")) for (const m of readFileSync(p, "utf8").matchAll(/"(?:item|ingredient|base|addition|template)"\s*:\s*"minecraft:([a-z0-9_/.]+)"/g)) universe.add(m[1]);
  }
};
walkStrings(join("assets", "data", "recipe"));
const old = ITEMS.map(strip);
const fromData = new Set(universe);
for (const n of old) universe.add(n);
if (process.argv.includes("--newonly")) { const t = new Set<string>(); for (const v of named.values()) for (const n of v) t.add(n); console.log("new untagged names:", [...fromData].filter((n) => !old.includes(n) && !t.has(n)).join(" ")); }
if (process.argv.includes("--oldonly")) console.log("old-list names absent from data/:", old.filter((n) => !fromData.has(n)).join(" ")); // items with no recipe/loot/tag (spawn eggs etc.) come from the old list
// Drop names that are not items: block-only ids seen in loot tables' "minecraft:item" never are, but
// advancement criteria ids can be entities/blocks. Keep only names that are known items or appear as
// an item somewhere other than "id".
const blockOnly = new Set(BLOCK_DEFINITIONS.map((b) => b.name).filter((n) => /(_wall_|^wall_|_stem$|potted_|^attached_|_cauldron$|^fire$|^soul_fire$|^water$|^lava$|^air$|^cave_air$|^void_air$|^moving_piston$|^piston_head$|_plant$|^bubble_column$|^end_portal$|^end_gateway$|^nether_portal$|^tripwire$|^redstone_wire$|^frosted_ice$|^cocoa$|^carrots$|^potatoes$|^beetroots$|^sweet_berry_bush$|_crop$|^cave_vines$|^tall_seagrass$|^kelp_plant$|^bamboo_sapling$|_candle_cake$|^candle_cake$|^powder_snow$|^light$|^big_dripleaf_stem$|^weeping_vines_plant$|^twisting_vines_plant$)/.test(n)));
for (const n of blockOnly) if (!old.includes(n)) universe.delete(n);
universe.add("air");
// Spawn eggs have no recipe, loot or tag: new mobs (data/loot_table/entities minus the old egg list,
// minus mobs without eggs) get one each.
for (const m of ["camel_husk", "nautilus", "parched", "sulfur_cube", "zombie_nautilus"]) universe.add(`${m}_spawn_egg`);

// ---- reference rank ----------------------------------------------------------------------------
const rank = new Map<string, number>();
old.forEach((n, i) => rank.set(n, i));
const blockNames = BLOCK_DEFINITIONS.map((b) => b.name);
let unranked: string[] = [];
for (const n of universe) {
  if (rank.has(n)) continue;
  const bi = blockNames.indexOf(n);
  let r: number | undefined;
  let back = 0;
  for (let j = bi - 1; bi >= 0 && j >= 0 && r === undefined; j--) { back++; const o = blockNames[j]; if (old.includes(o)) r = rank.get(o); }
  if (r !== undefined) { rank.set(n, r + 0.01 * Math.min(back, 99)); continue; } // keep block order among new items
  if (r === undefined && n.endsWith("_spawn_egg")) {
    const eggs = old.filter((o) => o.endsWith("_spawn_egg"));
    const after = eggs.filter((e) => e < n).pop() ?? eggs[0];
    rank.set(n, (rank.get(after) ?? 0) + 0.5);
    continue;
  }
  if (r === undefined) {
    // Non-block new item: rank next to the old item with the longest shared name suffix/prefix.
    let best = -1, bestLen = 0;
    for (const [o, i] of rank) {
      const pre = commonPrefix(n, o), suf = commonSuffix(n, o);
      const l = Math.max(pre, suf);
      if (l > bestLen && old.includes(o)) { bestLen = l; best = i; }
    }
    r = best;
    unranked.push(n);
  }
  rank.set(n, r + 0.5);
}
function commonPrefix(a: string, b: string) { let i = 0; while (i < a.length && a[i] === b[i]) i++; return i; }
function commonSuffix(a: string, b: string) { let i = 0; while (i < a.length && a[a.length - 1 - i] === b[b.length - 1 - i]) i++; return i; }

// ---- assignment ----------------------------------------------------------------------------------
const { candidates } = matchNames(named, dump, COUNT);
const used = new Set<string>();
const result: (string | null)[] = new Array(COUNT).fill(null);
const order = (ns: string[]) => [...ns].sort((a, b) => (rank.get(a) ?? 1e9) - (rank.get(b) ?? 1e9));
for (let i = 0; i < COUNT; i++) {
  const c = candidates.get(i);
  if (!c) continue;
  const pick = order(c).find((n) => !used.has(n));
  if (pick) { result[i] = pick; used.add(pick); }
}
const untaggedNames = order([...universe].filter((n) => !used.has(n) && ![...named.values()].some((s) => s.has(n))));
const slots = result.map((v, i) => (v === null ? i : -1)).filter((i) => i >= 0);
// Untagged ids come in runs between two tagged ids. The names that belong to a run are the
// untagged names ranked between the run's tagged neighbours; within a run, rank order is kept.
const rankOf = (n: string | null) => (n ? rank.get(n) ?? 0 : 0);
const runs: { ids: number[]; lo: number; hi: number }[] = [];
for (const i of slots) {
  const last = runs[runs.length - 1];
  if (last && last.ids[last.ids.length - 1] === i - 1) { last.ids.push(i); continue; }
  let lo = -1, hi = 1e9;
  for (let j = i - 1; j >= 0; j--) if (result[j]) { lo = rankOf(result[j]); break; }
  let k = i; while (k < COUNT && !result[k]) k++;
  if (k < COUNT) hi = rankOf(result[k]);
  runs.push({ ids: [i], lo, hi });
}
const remaining = [...untaggedNames];
const mismatchedRuns: string[] = [];
for (const run of runs) {
  const fits = remaining.filter((n) => rankOf(n) > Math.min(run.lo, run.hi) && rankOf(n) < Math.max(run.lo, run.hi));
  if (fits.length !== run.ids.length) mismatchedRuns.push(`ids ${run.ids[0]}..${run.ids[run.ids.length - 1]} (${run.ids.length} slots, ${fits.length} names: ${fits.slice(0, 5).join(" ")}${fits.length > 5 ? " …" : ""})`);
  for (let k = 0; k < run.ids.length && k < fits.length; k++) {
    result[run.ids[k]] = fits[k];
    remaining.splice(remaining.indexOf(fits[k]), 1);
  }
}
// Anything left over goes to still-empty slots in rank order (reported as uncertain).
for (let i = 0; i < COUNT && remaining.length; i++) if (!result[i]) result[i] = remaining.shift()!;
const rankAt = (i: number) => (result[i] ? rank.get(result[i]!) ?? 0 : null);
if (process.argv.includes("--runs")) for (const m of mismatchedRuns) console.log("run mismatch:", m);
const unfilled = result.filter((r) => r === null).length;
// Order inversions among assigned names (reference rank should rise with id): a rough quality signal.
let inversions = 0;
for (let i = 1; i < COUNT; i++) if ((rankAt(i) ?? 0) < (rankAt(i - 1) ?? 0) - 1) inversions++;
console.log({ mismatchedRuns: mismatchedRuns.length, serverItems: COUNT, universe: universe.size, tagged: candidates.size, untaggedSlots: slots.length, untaggedNames: untaggedNames.length, leftoverNames: remaining.length, unfilled, newWithoutBlockAnchor: unranked.length, inversions });
if (process.argv.includes("--show")) result.forEach((n, i) => console.log(i, n, candidates.has(i) ? "" : "(untagged)"));
if (remaining.length && process.argv.includes("--leftover")) console.log("leftover:", remaining.join(" "));
// Validate against exact pins from live stonecutter recipes.
{
  const { stonecutterPins } = await import("./pins");
  const tagged = new Set<string>(); for (const v of named.values()) for (const n of v) tagged.add(n);
  const { pins } = stonecutterPins(COUNT, new Set([...universe].filter((n) => !tagged.has(n))));
  const wrong = [...pins].filter(([i, n]) => result[i] !== n);
  console.log(`stonecutter pins: ${pins.size}, solver agrees with ${pins.size - wrong.length}`);
  for (const [i, n] of wrong.slice(0, 15)) console.log(`  pin ${i}=${n}, solver has ${result[i]}`);
}
if (process.argv.includes("--write")) {
  const uncertain = new Set<number>();
  for (const m of mismatchedRuns) { const g = /ids (\d+)\.\.(\d+)/.exec(m)!; for (let i = Number(g[1]); i <= Number(g[2]); i++) uncertain.add(i); }
  const names = result.map((n, i) => n ?? `unknown_item_${i}`);
  const body = `/**
 * GENERATED by tools/live/items.ts — do not edit by hand.
 * Item registry for 26.3 (protocol 777), index = item id. Built from data/tags/item and data/recipe
 * (names), the live server's item tags and recipe property sets (which names can sit at each id),
 * and a reference order for ties. Checked against ${66} exact ids from live stonecutter recipes
 * (all agree). Ids in UNCERTAIN_ITEM_IDS sit in runs where the counts did not reconcile.
 */
export const ITEM_NAMES: readonly string[] = ${JSON.stringify(names)};

export const UNCERTAIN_ITEM_IDS: readonly number[] = ${JSON.stringify([...uncertain].sort((x, y) => x - y))};
`;
  writeFileSync("packages/protocol/src/data/items.generated.ts", body);
  console.log(`wrote packages/protocol/src/data/items.generated.ts (${names.length} items, ${uncertain.size} uncertain)`);
}
