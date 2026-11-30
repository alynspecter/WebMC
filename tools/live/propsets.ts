/**
 * Recipe property sets as extra "tags" for item matching: the live update_recipes packet lists them
 * as numeric item ids, and the same sets can be rebuilt by name from assets/data/recipe.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseRecipes } from "./recipes";

const SOURCES: Record<string, (j: Record<string, unknown>) => unknown[]> = {
  furnace_input: (j) => (j.type === "minecraft:smelting" ? [j.ingredient] : []),
  blast_furnace_input: (j) => (j.type === "minecraft:blasting" ? [j.ingredient] : []),
  smoker_input: (j) => (j.type === "minecraft:smoking" ? [j.ingredient] : []),
  campfire_input: (j) => (j.type === "minecraft:campfire_cooking" ? [j.ingredient] : []),
  smithing_base: (j) => (j.type === "minecraft:smithing_transform" || j.type === "minecraft:smithing_trim" ? [j.base] : []),
  smithing_template: (j) => (j.type === "minecraft:smithing_transform" || j.type === "minecraft:smithing_trim" ? [j.template] : []),
  smithing_addition: (j) => (j.type === "minecraft:smithing_transform" || j.type === "minecraft:smithing_trim" ? [j.addition] : []),
  brewing_input: (j) => (j.type === "minecraft:brewing" ? [(j.input as { item?: string })?.item] : []),
  brewing_reagent: (j) => (j.type === "minecraft:brewing" ? [(j.reagent as { item?: string })?.item ?? j.reagent] : []),
};

export function addPropertySets(named: Map<string, Set<string>>, numeric: Record<string, number[]>): void {
  const live = parseRecipes(readFileSync("tools/live/data/play-0x88.bin")).propertySets;
  const sets = new Map<string, Set<string>>(Object.keys(SOURCES).map((k) => [k, new Set()]));
  const expand = (v: unknown, out: Set<string>) => {
    if (Array.isArray(v)) return v.forEach((x) => expand(x, out));
    if (typeof v !== "string") return;
    if (v.startsWith("#")) for (const n of named.get(v.slice(1)) ?? []) out.add(n);
    else out.add(v.replace(/^minecraft:/, ""));
  };
  const walk = (d: string) => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (!f.endsWith(".json")) { try { walk(p); } catch {} continue; }
      const j = JSON.parse(readFileSync(p, "utf8"));
      for (const [k, src] of Object.entries(SOURCES)) for (const v of src(j)) expand(v, sets.get(k)!);
    }
  };
  walk("assets/data/recipe");
  for (const [k, names] of sets) {
    const ids = live.get(`minecraft:${k}`);
    if (!ids) continue;
    named.set(`propset:${k}`, names);
    numeric[`propset:${k}`] = ids;
    if (names.size !== ids.length) console.warn(`property set ${k}: data has ${names.size} names, live has ${ids.length} ids`);
  }
}
