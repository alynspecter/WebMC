/**
 * Using an imported texture pack (assets/textures, imported from the game JAR by npm run import-assets) in place of the client's
 * procedural textures. Pure helpers (name mapping, tinting, compositing) so they can be tested;
 * image decoding happens in the app.
 *
 * Resource packs follow the usual conventions: grass/leaves/water images are greyscale and are
 * tinted at render time, and the grass block's side is a base image plus a greyscale overlay.
 */
import { textureAliases } from "../blocks/blockTextures";
import { tintKindOf } from "../world/biomes";

export type RGB = readonly [number, number, number];

export const GRASS_TINT: RGB = [145, 189, 89];
export const FOLIAGE_TINT: RGB = [119, 171, 47];
export const SPRUCE_TINT: RGB = [97, 153, 97];
export const BIRCH_TINT: RGB = [128, 167, 85];
export const WATER_TINT: RGB = [63, 118, 228];

/**
 * Pack file names to try, in order, for one of the client's texture names. Slabs, stairs, walls,
 * fences, buttons and pressure plates reuse their material's texture, as in the base game.
 */
export function packCandidates(name: string): string[] {
  if (name.startsWith("waxed_")) return [name, ...packCandidates(name.slice(6))];
  const out = [name];
  const add = (n: string) => {
    if (!out.includes(n)) out.push(n);
  };
  for (const a of textureAliases(name)) add(a);
  if (name === "water") add("water_still");
  if (name === "lava") add("lava_still");
  if (name === "short_grass") add("grass");
  const wood = name.match(/^(.*)_(wood|hyphae)$/);
  if (wood) add(`${wood[1]}_${wood[2] === "wood" ? "log" : "stem"}`);
  const variant = name.match(/^(.*?)_(slab|stairs|wall|fence_gate|fence|pressure_plate|button)$/);
  if (variant) {
    const base = variant[1];
    add(base);
    add(`${base}s`);
    add(`${base}_planks`);
    add(base.replace(/_brick$/, "_bricks"));
    add(base.replace(/^smooth_/, ""));
  }
  // Blocks whose side texture is named <block>_side in packs (crafting_table, furnace, ...).
  if (!name.endsWith("_side") && !name.endsWith("_top") && !name.endsWith("_bottom")) add(`${name}_side`);
  return out;
}

/** Biome-style tint for greyscale textures, or null if the texture is not tinted in packs. */
export function tintFor(packName: string): RGB | null {
  if (/^(grass_block_top|grass_block_side_overlay|short_grass|grass|tall_grass_(top|bottom)|fern|large_fern_(top|bottom)|sugar_cane|bush)$/.test(packName)) return GRASS_TINT;
  if (packName === "leaf_litter") return [165, 124, 76];
  if (packName === "spruce_leaves") return SPRUCE_TINT;
  if (packName === "birch_leaves") return BIRCH_TINT;
  if (/^(oak|jungle|acacia|dark_oak|mangrove)_leaves$|^vine$|^lily_pad$/.test(packName)) return FOLIAGE_TINT;
  if (/^water_(still|flow)$/.test(packName)) return WATER_TINT;
  // Redstone dust is greyscale and tinted red in code by the game.
  if (/^redstone_dust_/.test(packName)) return [220, 30, 20];
  return null;
}

/** True when the visible pixels are (nearly) grey, i.e. the pack expects a tint. */
export function isGreyscale(px: Uint8ClampedArray): boolean {
  let sat = 0;
  let n = 0;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] < 16) continue;
    const r = px[i], g = px[i + 1], b = px[i + 2];
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    sat += max === 0 ? 0 : (max - min) / max;
    n++;
  }
  return n > 0 && sat / n < 0.12;
}

/** Multiplies RGB by the tint (in place). */
export function applyTint(px: Uint8ClampedArray, tint: RGB): void {
  for (let i = 0; i < px.length; i += 4) {
    px[i] = (px[i] * tint[0]) / 255;
    px[i + 1] = (px[i + 1] * tint[1]) / 255;
    px[i + 2] = (px[i + 2] * tint[2]) / 255;
  }
}

/** Alpha-composites `overlay` onto `base` (in place). Both RGBA, same size. */
export function compositeOver(base: Uint8ClampedArray, overlay: Uint8ClampedArray): void {
  for (let i = 0; i < base.length; i += 4) {
    const a = overlay[i + 3] / 255;
    if (a === 0) continue;
    base[i] = overlay[i] * a + base[i] * (1 - a);
    base[i + 1] = overlay[i + 1] * a + base[i + 1] * (1 - a);
    base[i + 2] = overlay[i + 2] * a + base[i + 2] * (1 - a);
    base[i + 3] = Math.max(base[i + 3], overlay[i + 3]);
  }
}

/**
 * Final 16x16 pixels for one of the client's block texture names from decoded pack images
 * (`load(packName)` returns 16x16 RGBA or null). Returns null if the pack has nothing suitable.
 */
/** Vanilla RedStoneWireBlock colour for a power level (0 dark red .. 15 bright red). */
export function redstonePowerColor(power: number): RGB {
  const f = power / 15;
  const r = f * 0.6 + (f > 0 ? 0.4 : 0.3);
  const g = Math.max(0, Math.min(1, f * f * 0.7 - 0.5));
  const b = Math.max(0, Math.min(1, f * f * 0.6 - 0.7));
  return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
}

export function resolvePackBlockTexture(name: string, load: (packName: string) => Uint8ClampedArray | null): Uint8ClampedArray | null {
  // Redstone dust by power: "<texture>@p<power>".
  const powered = /^(.*)@p(\d+)$/.exec(name);
  if (powered) {
    const img = load(powered[1]);
    if (!img) return null;
    const px = new Uint8ClampedArray(img);
    applyTint(px, redstonePowerColor(Number(powered[2])));
    return px;
  }
  for (const cand of packCandidates(name)) {
    const img = load(cand);
    if (!img) continue;
    const px = new Uint8ClampedArray(img);
    // Biome-tinted textures (grass, foliage, dry foliage, water) stay greyscale: the renderer
    // tints them per biome. Fixed tints (spruce, birch, lily pad, redstone) are applied here.
    const tint = tintKindOf(cand) ? null : tintFor(cand);
    if (tint && isGreyscale(px)) applyTint(px, tint);
    if (cand === "grass_block_side") {
      const overlay = load("grass_block_side_overlay");
      if (overlay) {
        compositeOver(px, overlay);
        for (let i = 0; i < px.length; i += 4) if (overlay[i + 3] > 0 && px[i + 3] > 0) px[i + 3] = 252;
      }
    }
    return px;
  }
  return null;
}
