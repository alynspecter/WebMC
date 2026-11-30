/**
 * Parses a live update_recipes body (tools/live/data/play-0x88.bin, from DUMP_RAW) into property
 * sets and stonecutter recipes with numeric item ids, and matches stonecutter recipes against
 * assets/data/recipe/*stonecutting*.json (names) to pin exact item ids.
 *
 * Format (protocol 777, minecraft.wiki "Update Recipes"): Prefixed Array of (Identifier, Prefixed
 * Array of VarInt) property sets; Prefixed Array of (Ingredient = ID Set, Slot Display) stonecutter
 * recipes (see readDisplay for the one display type observed).
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Reader } from "../../packages/protocol/src/buffer";

export interface LiveRecipes {
  propertySets: Map<string, number[]>;
  stonecutter: Array<{ ingredient: number[] | string; result: number | null; count: number }>;
}

type Display = { item?: number; count?: number } | null;
/**
 * Slot Display. Observed live in 26.3: stonecutter results use type 5 = item stack, laid out as
 * item VarInt, count VarInt, then component add/remove counts (both 0 here). Other type numbers
 * were not seen in this packet and are rejected rather than guessed.
 */
function readDisplay(r: Reader): Display {
  const type = r.varInt();
  if (type === 5) {
    const item = r.varInt();
    const count = r.varInt();
    const add = r.varInt();
    const rem = r.varInt();
    if (add || rem) throw new Error(`stonecutter result with components (${add}/${rem}) is not supported`);
    return { item, count };
  }
  throw new Error(`slot display type ${type} not seen before; layout unknown`);
}

export function parseRecipes(body: Uint8Array): LiveRecipes {
  const r = new Reader(body);
  const propertySets = new Map<string, number[]>();
  r.prefixedArray(() => propertySets.set(r.identifier(), r.prefixedArray(() => r.varInt(), 1 << 16)));
  const stonecutter = r.prefixedArray(() => {
    const t = r.varInt();
    const ingredient = t === 0 ? r.identifier() : Array.from({ length: t - 1 }, () => r.varInt());
    const d = readDisplay(r);
    return { ingredient, result: d?.item ?? null, count: d?.count ?? 0 };
  }, 1 << 16);
  if (r.pos !== r.end) throw new Error(`update_recipes: ${r.end - r.pos} trailing bytes`);
  return { propertySets, stonecutter };
}

/** assets/data/recipe stonecutting recipes: ingredient name(s) → result name. */
export function dataStonecutting(dir = "assets/data/recipe"): Array<{ ingredient: string[]; result: string; count: number }> {
  const out: Array<{ ingredient: string[]; result: string; count: number }> = [];
  for (const f of readdirSync(dir)) {
    if (!f.endsWith(".json")) continue;
    const j = JSON.parse(readFileSync(join(dir, f), "utf8"));
    if (j.type !== "minecraft:stonecutting") continue;
    const ing = Array.isArray(j.ingredient) ? j.ingredient : [j.ingredient];
    out.push({ ingredient: ing.map((x: string) => x.replace("minecraft:", "")), result: String(j.result.id).replace("minecraft:", ""), count: j.result.count ?? 1 });
  }
  return out;
}

if (process.argv[1]?.endsWith("recipes.ts")) {
  const live = parseRecipes(readFileSync("tools/live/data/play-0x88.bin"));
  console.log("property sets:", [...live.propertySets].map(([k, v]) => `${k}(${v.length})`).join(" "));
  console.log("stonecutter recipes:", live.stonecutter.length, "data stonecutting recipes:", dataStonecutting().length);
}
