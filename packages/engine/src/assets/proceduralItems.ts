/**
 * Original procedural 16x16 item icons, generated from item ids (the game's own item textures
 * are not used). A silhouette is chosen by item type (pickaxe, sword, ingot, food, ...) and colored
 * by material keywords (wooden, iron, diamond, ...). Every pixel is drawn here in code.
 */
import { TEX_SIZE } from "./proceduralTextures";

type RGB = [number, number, number];

const MATERIAL: Array<[RegExp, RGB]> = [
  [/^wooden_|^wood_/, [150, 112, 66]],
  [/^stone_/, [128, 128, 128]],
  [/^iron_|^chainmail_/, [214, 214, 214]],
  [/^golden_|^gold_/, [244, 206, 64]],
  [/^diamond_/, [86, 222, 214]],
  [/^netherite_/, [78, 70, 74]],
  [/^copper_/, [204, 116, 80]],
  [/^leather_/, [150, 92, 52]],
  [/^turtle_/, [80, 160, 70]],
];
const HANDLE: RGB = [122, 88, 50];

/** Silhouettes: "m" = material, "h" = handle/secondary, "." = empty. */
export const ITEM_SHAPES: Record<string, string[]> = {
  pickaxe: [
    "................",
    "...mmmmmmmmmm...",
    "..mmmmmmmmmmmm..",
    ".mm....hh....mm.",
    ".m.....hh.....m.",
    ".......hh.......",
    ".......hh.......",
    ".......hh.......",
    ".......hh.......",
    ".......hh.......",
    ".......hh.......",
    ".......hh.......",
    ".......hh.......",
    ".......hh.......",
    ".......hh.......",
    "................",
  ],
  axe: [
    "................",
    "......hhmmmm....",
    "......hhmmmmmm..",
    "......hhmmmmmmm.",
    "......hhmmmmmmm.",
    "......hhmmmmmm..",
    "......hhmmmm....",
    "......hh........",
    "......hh........",
    "......hh........",
    "......hh........",
    "......hh........",
    "......hh........",
    "......hh........",
    "......hh........",
    "................",
  ],
  shovel: [
    "................",
    "......mmmm......",
    ".....mmmmmm.....",
    ".....mmmmmm.....",
    ".....mmmmmm.....",
    "......mmmm......",
    ".......hh.......",
    ".......hh.......",
    ".......hh.......",
    ".......hh.......",
    ".......hh.......",
    ".......hh.......",
    "......hhhh......",
    "......h..h......",
    "......hhhh......",
    "................",
  ],
  hoe: [
    "................",
    "....mmmmmhh.....",
    "....mmmmmhh.....",
    "....mm...hh.....",
    ".........hh.....",
    ".........hh.....",
    ".........hh.....",
    ".........hh.....",
    ".........hh.....",
    ".........hh.....",
    ".........hh.....",
    ".........hh.....",
    ".........hh.....",
    ".........hh.....",
    ".........hh.....",
    "................",
  ],
  sword: [
    ".......mm.......",
    "......mmmm......",
    "......mmmm......",
    "......mmmm......",
    "......mmmm......",
    "......mmmm......",
    "......mmmm......",
    "......mmmm......",
    "......mmmm......",
    "......mmmm......",
    "...hhhhhhhhhh...",
    "...hhhhhhhhhh...",
    ".......hh.......",
    ".......hh.......",
    "......hhhh......",
    "................",
  ],
  ingot: [
    "................",
    "................",
    "................",
    "................",
    "................",
    "....mmmmmmmm....",
    "...mmmmmmmmmm...",
    "..mmmmmmmmmmmm..",
    "..mmmmmmmmmmmm..",
    "..mmmmmmmmmmmm..",
    "...hhhhhhhhhh...",
    "................",
    "................",
    "................",
    "................",
    "................",
  ],
  gem: [
    "................",
    "................",
    "......mmmm......",
    "....mmmmmmmm....",
    "...mmmmmmmmmm...",
    "..mmmmmmmmmmmm..",
    "..mmmmmmmmmmmm..",
    "...mmmmmmmmmm...",
    "....mmmmmmmm....",
    ".....mmmmmm.....",
    "......mmmm......",
    ".......mm.......",
    "................",
    "................",
    "................",
    "................",
  ],
  nugget: [
    "................", "................", "................", "................", "................",
    "......mmm.......", ".....mmmmm......", ".....mmmmm......", "......mmm.......",
    "................", "................", "................", "................", "................", "................", "................",
  ],
  helmet: [
    "................", "................", "................", "....mmmmmmmm....", "...mmmmmmmmmm...", "..mmmmmmmmmmmm..",
    "..mm........mm..", "..mm........mm..", "..mm........mm..", "................",
    "................", "................", "................", "................", "................", "................",
  ],
  chestplate: [
    "................", "..mmm......mmm..", ".mmmmmmmmmmmmmm.", ".mmmmmmmmmmmmmm.", ".mmmmmmmmmmmmmm.", "..mmmmmmmmmmmm..",
    "...mmmmmmmmmm...", "...mmmmmmmmmm...", "...mmmmmmmmmm...", "...mmmmmmmmmm...", "...mmmmmmmmmm...",
    "................", "................", "................", "................", "................",
  ],
  leggings: [
    "................", "...mmmmmmmmmm...", "...mmmmmmmmmm...", "...mmmm..mmmm...", "...mmmm..mmmm...", "...mmm....mmm...",
    "...mmm....mmm...", "...mmm....mmm...", "...mmm....mmm...", "...mmm....mmm...", "...mmm....mmm...",
    "................", "................", "................", "................", "................",
  ],
  boots: [
    "................", "................", "................", "................", "................", "................",
    "...mmm....mmm...", "...mmm....mmm...", "...mmm....mmm...", "..mmmm....mmmm..", "..mmmm....mmmm..",
    "................", "................", "................", "................", "................",
  ],
  stick: [
    "................", "............hh..", "...........hh...", "..........hh....", ".........hh.....", "........hh......",
    ".......hh.......", "......hh........", ".....hh.........", "....hh..........", "...hh...........", "..hh............",
    "................", "................", "................", "................",
  ],
  food_round: [
    "................", "................", "................", "......hh........", ".......h........", "....mmmmmmm.....",
    "...mmmmmmmmm....", "..mmmmmmmmmmm...", "..mmmmmmmmmmm...", "..mmmmmmmmmmm...", "..mmmmmmmmmmm...", "...mmmmmmmmm....",
    "....mmmmmmm.....", "................", "................", "................",
  ],
  food_long: [
    "................", "................", "................", "................", "................", "....mmmmmmmm....",
    "..mmmmmmmmmmmm..", ".mmmmmmmmmmmmmm.", ".mmmmmmmmmmmmmm.", "..mmmmmmmmmmmm..", "....mmmmmmmm....",
    "................", "................", "................", "................", "................",
  ],
  meat: [
    "................", "................", "................", "........mmm.....", "......mmmmmm....", ".....mmmmmmmm...",
    "....mmmmmmmmm...", "....mmmmmmmmm...", ".....mmmmmmm....", "......mmmmm.....", ".....hh.........", "....hh..........",
    "...hhh..........", "................", "................", "................",
  ],
  bucket: [
    "................", "................", "................", "...hhhhhhhhhh...", "...h........h...", "...mmmmmmmmmm...",
    "...mmmmmmmmmm...", "....mmmmmmmm....", "....mmmmmmmm....", "....mmmmmmmm....", ".....mmmmmm.....",
    "................", "................", "................", "................", "................",
  ],
  bow: [
    "................", "......mmmm......", ".....mm..h......", "....mm...h......", "...mm....h......", "...m.....h......",
    "..mm.....h......", "..m......h......", "..mm.....h......", "...m.....h......", "...mm....h......",
    "....mm...h......", ".....mm..h......", "......mmmm......", "................", "................",
  ],
  arrow: [
    "................", "............mm..", "...........mmm..", "..........hmm...", ".........hh.....", "........hh......",
    ".......hh.......", "......hh........", ".....hh.........", "....hh..........", "..hhh...........", "..hh............",
    "..h.............", "................", "................", "................",
  ],
  blob: [
    "................", "................", "................", ".....mmmmmm.....", "....mmmmmmmm....", "...mmmmmmmmmm...",
    "...mmmmmmmmmm...", "...mmmmmmmmmm...", "...mmmmmmmmmm...", "...mmmmmmmmmm...", "....mmmmmmmm....",
    ".....mmmmmm.....", "................", "................", "................", "................",
  ],
};

const FOOD_COLORS: Array<[RegExp, RGB]> = [
  [/apple/, [200, 40, 40]],
  [/golden_carrot|golden_apple/, [244, 206, 64]],
  [/carrot/, [236, 132, 30]],
  [/potato|baked/, [212, 170, 90]],
  [/bread|cookie|pie/, [196, 140, 70]],
  [/melon/, [210, 60, 60]],
  [/berries/, [170, 30, 60]],
  [/beef|porkchop|mutton|chicken|rabbit/, [196, 90, 80]],
  [/cod|salmon|fish/, [150, 170, 190]],
];

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

function shapeFor(name: string): string {
  if (/_pickaxe$/.test(name)) return "pickaxe";
  if (/_axe$/.test(name)) return "axe";
  if (/_shovel$/.test(name)) return "shovel";
  if (/_hoe$/.test(name)) return "hoe";
  if (/_sword$/.test(name)) return "sword";
  if (/_ingot$|^brick$|^nether_brick$/.test(name)) return "ingot";
  if (/_nugget$/.test(name)) return "nugget";
  if (/^(diamond|emerald|amethyst_shard|quartz|lapis_lazuli|prismarine_crystals|echo_shard)$/.test(name)) return "gem";
  if (/_helmet$/.test(name)) return "helmet";
  if (/_chestplate$/.test(name)) return "chestplate";
  if (/_leggings$/.test(name)) return "leggings";
  if (/_boots$/.test(name)) return "boots";
  if (/^(stick|blaze_rod|breeze_rod|bamboo)$/.test(name)) return "stick";
  if (/bucket$/.test(name)) return "bucket";
  if (/^(bow|crossbow)$/.test(name)) return "bow";
  if (/arrow$/.test(name)) return "arrow";
  if (/^(bread|cookie|pumpkin_pie|baked_potato|potato|carrot|golden_carrot|dried_kelp)$/.test(name)) return "food_long";
  if (/(beef|porkchop|mutton|chicken|rabbit)$/.test(name)) return "meat";
  if (/(apple|melon_slice|berries|beetroot|cod|salmon|fish)$/.test(name)) return "food_round";
  return "blob";
}

function colorFor(name: string, shape: string): { main: RGB; second: RGB } {
  for (const [re, c] of MATERIAL) if (re.test(name)) return { main: c, second: HANDLE };
  if (shape === "ingot" || shape === "nugget" || shape === "gem") {
    const m = name.match(/^(iron|gold|copper|netherite|diamond|emerald|amethyst|quartz|lapis|brick|nether)/)?.[1] ?? "";
    const table: Record<string, RGB> = {
      iron: [214, 214, 214], gold: [244, 206, 64], copper: [204, 116, 80], netherite: [78, 70, 74], diamond: [86, 222, 214],
      emerald: [40, 200, 90], amethyst: [160, 110, 220], quartz: [236, 230, 222], lapis: [40, 70, 190], brick: [170, 90, 70], nether: [90, 40, 40],
    };
    const c = table[m] ?? [180, 180, 180];
    return { main: c, second: [c[0] * 0.75, c[1] * 0.75, c[2] * 0.75] };
  }
  for (const [re, c] of FOOD_COLORS) if (re.test(name)) return { main: c, second: [90, 140, 50] };
  if (shape === "bucket") return { main: [190, 190, 196], second: [120, 120, 126] };
  if (shape === "bow") return { main: [150, 112, 66], second: [230, 230, 230] };
  if (shape === "arrow") return { main: [200, 200, 200], second: HANDLE };
  if (shape === "stick") return { main: HANDLE, second: name === "blaze_rod" ? [240, 180, 40] : HANDLE };
  const h = hash(name);
  return { main: [70 + (h & 127), 70 + ((h >> 8) & 127), 70 + ((h >> 16) & 127)], second: [90, 90, 90] };
}

/**
 * RGBA pixels for an item icon. Pixels on the silhouette's edge are darkened, and each pixel gets
 * slight deterministic noise and a top-left highlight, so shapes read clearly at small sizes.
 */
export function generateItemIcon(itemName: string): Uint8ClampedArray {
  const name = itemName.replace(/^minecraft:/, "");
  const shape = shapeFor(name);
  const rows = ITEM_SHAPES[shape];
  const { main, second } = colorFor(name, shape);
  const px = new Uint8ClampedArray(TEX_SIZE * TEX_SIZE * 4);
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= TEX_SIZE || y >= TEX_SIZE ? "." : rows[y][x]);
  let seed = hash(name);
  for (let y = 0; y < TEX_SIZE; y++)
    for (let x = 0; x < TEX_SIZE; x++) {
      const c = at(x, y);
      if (c === ".") continue;
      const base = c === "m" ? main : second;
      const edge = at(x - 1, y) === "." || at(x + 1, y) === "." || at(x, y - 1) === "." || at(x, y + 1) === ".";
      seed = Math.imul(seed ^ (seed >>> 13), 0x5bd1e995) >>> 0;
      const noise = ((seed & 255) / 255 - 0.5) * 0.12;
      const light = 1 + noise + (x + y < 14 ? 0.08 : -0.04) - (edge ? 0.35 : 0);
      const i = (y * TEX_SIZE + x) * 4;
      px[i] = base[0] * light;
      px[i + 1] = base[1] * light;
      px[i + 2] = base[2] * light;
      px[i + 3] = 255;
    }
  return px;
}

/** The silhouette category used for an item (exposed for tests and the debug overlay). */
export function itemIconShape(itemName: string): string {
  return shapeFor(itemName.replace(/^minecraft:/, ""));
}
