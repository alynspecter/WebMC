/**
 * Exact item-id pins from the live stonecutter recipes, without assuming any packet order.
 * Each id starts with its tag-signature candidates (any untagged name if it is in no tag); every
 * live recipe narrows its result and ingredient ids to the data recipes that still fit (same
 * count, candidate result and ingredient). Pinned names are removed from other ids. Repeats until
 * nothing changes.
 */
import { readFileSync } from "node:fs";
import { parseRecipes, dataStonecutting } from "./recipes";
import { loadNamedTags, matchNames } from "./names";
import { addPropertySets } from "./propsets";

export function stonecutterPins(count: number, untaggedNames: Set<string>): { pins: Map<number, string>; open: number } {
  const named = loadNamedTags("assets/data/tags/item");
  const dump = JSON.parse(readFileSync("tools/live/data/tags.json", "utf8"))["minecraft:item"] as Record<string, number[]>;
  addPropertySets(named, dump);
  const { candidates } = matchNames(named, dump, count);
  const live = parseRecipes(readFileSync("tools/live/data/play-0x88.bin")).stonecutter;
  const data = dataStonecutting();
  const cand = new Map<number, Set<string>>();
  const get = (id: number) => cand.get(id) ?? cand.set(id, new Set(candidates.get(id) ?? untaggedNames)).get(id)!;
  for (let changed = true, round = 0; changed && round < 50; round++) {
    changed = false;
    for (const l of live) {
      if (typeof l.ingredient === "string" || l.result === null) continue;
      const ings = l.ingredient;
      const fit = data.filter((d) => d.count === l.count && d.ingredient.length === ings.length && get(l.result!).has(d.result) && ings.every((x) => d.ingredient.some((n) => get(x).has(n))));
      const narrow = (id: number, names: Set<string>) => {
        const c = get(id);
        for (const n of [...c]) if (!names.has(n)) { c.delete(n); changed = true; }
      };
      narrow(l.result, new Set(fit.map((d) => d.result)));
      if (ings.length === 1) narrow(ings[0], new Set(fit.map((d) => d.ingredient[0])));
    }
    // Uniqueness: a name pinned to one id cannot be another id's.
    const pinned = new Map<string, number>();
    for (const [id, c] of cand) if (c.size === 1) pinned.set([...c][0], id);
    for (const [id, c] of cand) {
      if (c.size <= 1) continue;
      for (const n of [...c]) if (pinned.has(n) && pinned.get(n) !== id) { c.delete(n); changed = true; }
    }
  }
  const pins = new Map<number, string>();
  let open = 0;
  for (const [id, c] of cand) {
    if (c.size === 1) pins.set(id, [...c][0]);
    else open++;
  }
  return { pins, open };
}

if (process.argv[1]?.endsWith("pins.ts")) {
  const { ITEMS } = await import("../../packages/protocol/src/data/registries");
  const named = loadNamedTags("assets/data/tags/item");
  const all = new Set<string>();
  for (const s of named.values()) for (const n of s) all.add(n);
  const untagged = new Set(ITEMS.map((n) => n.replace("minecraft:", "")).filter((n) => !all.has(n)));
  const { pins, open } = stonecutterPins(1653, untagged);
  console.log({ pins: pins.size, open });
  console.log([...pins].sort((a, b) => a[0] - b[0]).slice(0, 40).map(([i, n]) => `${i}=${n}`).join(" "));
}
