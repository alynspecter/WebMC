import { MIN_Y } from "../core/coords";
import type { ChunkStore } from "./chunkStore";

/**
 * Biome tints (vanilla BiomeColors): grass, foliage, dry foliage and water colours per biome from
 * the server's worldgen/biome registry data (26.3: "effects" with "#rrggbb" or integer colours,
 * else the grass/foliage/dry_foliage colormaps at the biome's temperature and downfall), plus the
 * swamp and dark forest grass modifiers. Blended over 5x5 columns like the default biome blend.
 */
export const TINT_NONE = 0;
export const TINT_GRASS = 1;
export const TINT_FOLIAGE = 2;
export const TINT_DRY_FOLIAGE = 3;
export const TINT_WATER = 4;
/** Grass block sides: only the overlay pixels (alpha 252 in the texture) take the grass colour. */
export const TINT_GRASS_OVERLAY = 5;

/** Default colours (plains) when no biome data is known; also used for item icons. */
export const DEFAULT_TINTS = { grass: 0x91bd59, foliage: 0x77ab2f, dry: 0xa57c4c, water: 0x3f76e4 };

/** Tint kind of a block texture name (dynamic, per biome). */
export function tintKindOf(texture: string): number {
  if (/^(grass_block_top|short_grass|tall_grass_(top|bottom)|fern|large_fern_(top|bottom)|sugar_cane|bush|potted_fern)$/.test(texture)) return TINT_GRASS;
  if (texture === "grass_block_side") return TINT_GRASS_OVERLAY;
  if (/^(oak|jungle|acacia|dark_oak)_leaves$|^vine$/.test(texture)) return TINT_FOLIAGE;
  if (texture === "leaf_litter") return TINT_DRY_FOLIAGE;
  if (/^water_(still|flow)$/.test(texture)) return TINT_WATER;
  return TINT_NONE;
}

export interface Colormaps {
  grass?: Uint8ClampedArray;
  foliage?: Uint8ClampedArray;
  dry?: Uint8ClampedArray;
}

function parseColor(v: unknown): number | null {
  if (typeof v === "number") return v & 0xffffff;
  if (typeof v === "bigint") return Number(v) & 0xffffff;
  if (typeof v === "string" && /^#?[0-9a-f]{6}$/i.test(v)) return parseInt(v.replace("#", ""), 16);
  return null;
}

/** Colormap lookup (Grass/FoliageColor.get): x = (1 - temp) * 255, y = (1 - downfall * temp) * 255. */
function sampleMap(map: Uint8ClampedArray | undefined, temp: number, downfall: number, fallback: number): number {
  if (!map) return fallback;
  const t = Math.max(0, Math.min(1, temp));
  const d = Math.max(0, Math.min(1, downfall)) * t;
  const x = Math.floor((1 - t) * 255), y = Math.floor((1 - d) * 255);
  const i = (y * 256 + x) * 4;
  return (map[i] << 16) | (map[i + 1] << 8) | map[i + 2];
}

/** [grass, foliage, dry foliage, water] per biome id. */
export function biomeColorTable(data: readonly unknown[], maps: Colormaps): Uint32Array {
  const out = new Uint32Array(Math.max(1, data.length) * 4);
  data.forEach((d, i) => {
    const b = (d ?? {}) as { temperature?: number; downfall?: number; effects?: Record<string, unknown> };
    const e = b.effects ?? {};
    const temp = typeof b.temperature === "number" ? b.temperature : 0.8;
    const down = typeof b.downfall === "number" ? b.downfall : 0.4;
    let grass = parseColor(e.grass_color) ?? sampleMap(maps.grass, temp, down, DEFAULT_TINTS.grass);
    if (e.grass_color_modifier === "swamp") grass = 0x6a7039;
    else if (e.grass_color_modifier === "dark_forest") grass = ((grass & 0xfefefe) + 0x28340a) >> 1;
    out[i * 4] = grass;
    out[i * 4 + 1] = parseColor(e.foliage_color) ?? sampleMap(maps.foliage, temp, down, DEFAULT_TINTS.foliage);
    out[i * 4 + 2] = parseColor(e.dry_foliage_color) ?? sampleMap(maps.dry, temp, down, DEFAULT_TINTS.dry);
    out[i * 4 + 3] = parseColor(e.water_color) ?? DEFAULT_TINTS.water;
  });
  return out;
}

/** Biome id at a block (4x4x4 cells), or -1 when unknown. */
function biomeAt(store: ChunkStore, x: number, y: number, z: number): number {
  const col = store.getColumn(x >> 4, z >> 4);
  if (!col) return -1;
  const ry = Math.max(0, y - MIN_Y);
  const sec = col.biomes[ry >> 4];
  if (sec === undefined) return -1;
  if (typeof sec === "number") return sec;
  return sec[(((ry & 15) >> 2) << 4) | (((z & 15) >> 2) << 2) | ((x & 15) >> 2)];
}

/**
 * Tints for one section's padded columns (18 x 18 x 4 colours: grass, foliage, dry, water),
 * each the average over the 5x5 columns around it at the section's middle height.
 */
export function buildPaddedTints(store: ChunkStore, cx: number, sy: number, cz: number, table: Uint32Array | null): Uint32Array {
  const out = new Uint32Array(18 * 18 * 4);
  const y = MIN_Y + sy * 16 + 8;
  const nB = table ? table.length / 4 : 0;
  // Biome of each column in a 22 x 22 window (padded area + blend radius 2).
  const ids = new Int32Array(22 * 22);
  for (let z = 0; z < 22; z++) for (let x = 0; x < 22; x++) ids[z * 22 + x] = table ? biomeAt(store, cx * 16 + x - 3, y, cz * 16 + z - 3) : -1;
  const def = [DEFAULT_TINTS.grass, DEFAULT_TINTS.foliage, DEFAULT_TINTS.dry, DEFAULT_TINTS.water];
  const colour = (id: number, k: number) => (id >= 0 && id < nB ? table![id * 4 + k] : def[k]);
  // One biome under the whole window (most sections): every cell gets its colours unblended.
  let same = true;
  for (let i = 1; i < ids.length && same; i++) same = ids[i] === ids[0];
  if (same) {
    for (let k = 0; k < 4; k++) {
      const c = colour(ids[0], k) & 0xffffff;
      for (let i = 0; i < 18 * 18; i++) out[i * 4 + k] = c;
    }
    return out;
  }
  // 5x5 box blur as two 1D passes (sums along x, then along z): the same integer sums, so the same
  // rounded averages as summing the 25 neighbours directly, with ~5x fewer operations.
  const rowR = new Int32Array(22 * 18), rowG = new Int32Array(22 * 18), rowB = new Int32Array(22 * 18);
  for (let k = 0; k < 4; k++) {
    for (let z = 0; z < 22; z++)
      for (let x = 0; x < 18; x++) {
        let r = 0, g = 0, b = 0;
        for (let dx = 0; dx < 5; dx++) {
          const c = colour(ids[z * 22 + x + dx], k);
          r += (c >> 16) & 255;
          g += (c >> 8) & 255;
          b += c & 255;
        }
        rowR[z * 18 + x] = r;
        rowG[z * 18 + x] = g;
        rowB[z * 18 + x] = b;
      }
    for (let z = 0; z < 18; z++)
      for (let x = 0; x < 18; x++) {
        let r = 0, g = 0, b = 0;
        for (let dz = 0; dz < 5; dz++) {
          const i = (z + dz) * 18 + x;
          r += rowR[i];
          g += rowG[i];
          b += rowB[i];
        }
        out[(z * 18 + x) * 4 + k] = (Math.round(r / 25) << 16) | (Math.round(g / 25) << 8) | Math.round(b / 25);
      }
  }
  return out;
}

/** Applies a tint colour to pixels (item icons and other places drawn outside the world). */
export function tintPixels(px: Uint8ClampedArray, kind: number): Uint8ClampedArray {
  if (kind === TINT_NONE) return px;
  const c = kind === TINT_FOLIAGE ? DEFAULT_TINTS.foliage : kind === TINT_DRY_FOLIAGE ? DEFAULT_TINTS.dry : kind === TINT_WATER ? DEFAULT_TINTS.water : DEFAULT_TINTS.grass;
  const out = new Uint8ClampedArray(px);
  for (let i = 0; i < out.length; i += 4) {
    if (kind === TINT_GRASS_OVERLAY) {
      if (out[i + 3] !== 252) continue;
      out[i + 3] = 255;
    }
    out[i] = (out[i] * ((c >> 16) & 255)) / 255;
    out[i + 1] = (out[i + 1] * ((c >> 8) & 255)) / 255;
    out[i + 2] = (out[i + 2] * (c & 255)) / 255;
  }
  return out;
}
