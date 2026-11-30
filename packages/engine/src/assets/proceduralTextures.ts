/**
 * Original procedural 16x16 textures, generated from block names. These are NOT the game's
 * textures (which are not used): colors and patterns are chosen from keywords in the block id so
 * that materials are recognisable (stone is grey, oak is tan, ores are speckled, …).
 */
export const TEX_SIZE = 16;

type RGB = [number, number, number];

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DYES: Record<string, RGB> = {
  white: [233, 236, 236], orange: [240, 118, 19], magenta: [189, 68, 179], light_blue: [58, 175, 217], yellow: [248, 198, 39],
  lime: [112, 185, 25], pink: [237, 141, 172], gray: [62, 68, 71], light_gray: [142, 142, 134], cyan: [21, 137, 145],
  purple: [121, 42, 172], blue: [53, 57, 157], brown: [114, 71, 40], green: [84, 109, 27], red: [161, 39, 34], black: [20, 21, 25],
};
const WOODS: Record<string, [RGB, RGB]> = {
  // [planks, bark]
  oak: [[168, 135, 84], [104, 82, 50]], spruce: [[114, 84, 50], [58, 40, 24]], birch: [[196, 179, 123], [216, 214, 206]],
  jungle: [[162, 116, 80], [87, 67, 26]], acacia: [[170, 92, 50], [103, 96, 86]], dark_oak: [[66, 43, 20], [60, 47, 28]],
  mangrove: [[118, 54, 48], [84, 66, 40]], cherry: [[226, 178, 172], [55, 33, 44]], pale_oak: [[227, 217, 214], [88, 80, 76]],
  bamboo: [[194, 174, 82], [126, 140, 50]], crimson: [[115, 52, 79], [92, 25, 29]], warped: [[43, 105, 99], [57, 59, 74]],
};
const ORES: Record<string, RGB> = {
  coal: [36, 36, 36], iron: [216, 175, 147], copper: [226, 123, 84], gold: [252, 222, 70], redstone: [210, 20, 20],
  emerald: [40, 210, 100], lapis: [36, 76, 196], diamond: [100, 236, 226], quartz: [234, 228, 218],
};
const MATERIALS: Array<[RegExp, RGB]> = [
  [/deepslate/, [82, 82, 88]], [/blackstone/, [44, 38, 44]], [/basalt/, [80, 80, 86]], [/granite/, [152, 106, 86]],
  [/diorite/, [192, 192, 192]], [/andesite/, [134, 134, 136]], [/tuff/, [108, 109, 102]], [/calcite/, [222, 223, 218]],
  [/netherrack|nether_brick|crimson_nylium/, [112, 44, 44]], [/end_stone/, [221, 223, 160]], [/purpur/, [168, 124, 168]],
  [/prismarine/, [92, 160, 146]], [/red_sand/, [190, 102, 40]], [/sand/, [218, 205, 156]], [/gravel/, [132, 126, 124]],
  [/mud/, [62, 56, 58]], [/clay/, [160, 166, 178]], [/snow|powder_snow/, [244, 250, 252]], [/ice/, [150, 184, 250]],
  [/obsidian/, [22, 16, 34]], [/bedrock/, [86, 86, 86]], [/glowstone|shroomlight/, [232, 190, 108]], [/magma/, [140, 60, 20]],
  [/copper/, [192, 108, 80]], [/amethyst/, [138, 98, 196]], [/sculk/, [14, 40, 50]], [/moss/, [90, 110, 45]],
  [/dirt|coarse|rooted|farmland|podzol/, [126, 90, 62]], [/mycelium/, [112, 96, 110]], [/soul/, [82, 64, 52]],
  [/quartz/, [234, 228, 218]], [/iron/, [216, 216, 216]], [/gold/, [246, 208, 62]], [/diamond/, [98, 220, 214]],
  [/emerald/, [42, 196, 90]], [/lapis/, [38, 72, 180]], [/redstone/, [170, 24, 12]], [/netherite/, [66, 60, 62]],
  [/hay/, [196, 160, 40]], [/sponge/, [196, 192, 76]], [/melon/, [110, 150, 40]], [/pumpkin/, [214, 126, 30]],
  [/cactus/, [86, 130, 50]], [/tnt/, [200, 60, 40]], [/bone/, [226, 222, 200]], [/brick/, [150, 92, 76]],
  [/stone|cobble|furnace|smoker|dispenser|dropper|observer|piston/, [126, 126, 126]],
];

function clamp(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}

function findWood(name: string): [RGB, RGB] | null {
  const keys = Object.keys(WOODS).sort((a, b) => b.length - a.length);
  for (const k of keys) if (name.includes(k)) return WOODS[k];
  return null;
}

function findDye(name: string): RGB | null {
  const keys = Object.keys(DYES).sort((a, b) => b.length - a.length);
  for (const k of keys) if (name.startsWith(k + "_")) return DYES[k];
  return null;
}

function baseColor(name: string): RGB {
  const dye = findDye(name);
  if (dye) return dye;
  for (const [re, c] of MATERIALS) if (re.test(name)) return c;
  const wood = findWood(name);
  if (wood) return wood[0];
  const h = hashString(name);
  return [80 + (h & 127), 80 + ((h >> 8) & 127), 80 + ((h >> 16) & 127)];
}

class Canvas16 {
  readonly px = new Uint8ClampedArray(TEX_SIZE * TEX_SIZE * 4);
  set(x: number, y: number, c: RGB, a = 255): void {
    const i = (y * TEX_SIZE + x) * 4;
    this.px[i] = clamp(c[0]);
    this.px[i + 1] = clamp(c[1]);
    this.px[i + 2] = clamp(c[2]);
    this.px[i + 3] = a;
  }
  fillNoise(c: RGB, amount: number, r: () => number): void {
    for (let y = 0; y < 16; y++)
      for (let x = 0; x < 16; x++) {
        const n = (r() - 0.5) * amount;
        this.set(x, y, [c[0] + n, c[1] + n, c[2] + n]);
      }
  }
  clear(): void {
    this.px.fill(0);
  }
}

const shade = (c: RGB, f: number): RGB => [c[0] * f, c[1] * f, c[2] * f];

function plant(cv: Canvas16, name: string, r: () => number): void {
  cv.clear();
  const green: RGB = name.includes("dry") || name.includes("dead") ? [150, 120, 70] : name.includes("crimson") ? [150, 30, 40] : name.includes("warped") ? [30, 140, 130] : [70, 140, 50];
  const flower = /(tulip|poppy|rose|orchid|allium|bluet|daisy|cornflower|lily_of|dandelion|flower|petal|peony|lilac|blossom)/.test(name);
  const headColor: RGB =
    name.includes("poppy") || name.includes("red") || name.includes("rose") ? [210, 30, 30]
    : name.includes("dandelion") || name.includes("sunflower") || name.includes("yellow") ? [245, 215, 40]
    : name.includes("orchid") || name.includes("cornflower") || name.includes("blue") ? [60, 110, 230]
    : name.includes("allium") || name.includes("lilac") || name.includes("purple") ? [180, 90, 220]
    : name.includes("pink") || name.includes("peony") || name.includes("cherry") ? [240, 150, 190]
    : name.includes("orange") || name.includes("torchflower") ? [240, 130, 30]
    : [240, 240, 230];
  if (name.includes("torch")) {
    for (let y = 6; y < 16; y++) cv.set(7, y, [120, 90, 50]), cv.set(8, y, [100, 75, 40]);
    const flame: RGB = name.includes("soul") ? [90, 200, 230] : name.includes("redstone") ? [230, 40, 30] : [255, 210, 90];
    cv.set(7, 5, flame), cv.set(8, 5, flame), cv.set(7, 4, shade(flame, 1.1)), cv.set(8, 4, flame);
    return;
  }
  if (name.includes("mushroom") || name.includes("fungus")) {
    const cap: RGB = name.includes("red") ? [200, 30, 30] : name.includes("crimson") ? [160, 30, 40] : name.includes("warped") ? [30, 150, 130] : [150, 110, 80];
    for (let y = 9; y < 16; y++) cv.set(7, y, [220, 210, 190]), cv.set(8, y, [210, 200, 180]);
    for (let y = 5; y < 9; y++) for (let x = 4; x < 12; x++) if (y > 5 || (x > 4 && x < 11)) cv.set(x, y, shade(cap, 0.85 + r() * 0.3));
    return;
  }
  const blades = flower ? 2 : 6;
  for (let b = 0; b < blades; b++) {
    let x = 2 + Math.floor(r() * 12);
    const top = flower ? 6 : 2 + Math.floor(r() * 7);
    for (let y = 15; y >= top; y--) {
      cv.set(x, y, shade(green, 0.75 + r() * 0.4));
      if (r() < 0.25) x = Math.max(0, Math.min(15, x + (r() < 0.5 ? -1 : 1)));
    }
  }
  if (flower) for (let y = 3; y < 7; y++) for (let x = 6; x < 10; x++) if (r() < 0.85) cv.set(x, y, shade(headColor, 0.85 + r() * 0.3));
}

/** Generates RGBA pixels for a texture name (see BlockRegistry face texture names). */
export function generateTexture(name: string): Uint8ClampedArray {
  const cv = new Canvas16();
  const r = rng(hashString(name));
  const base = baseColor(name);
  const wood = findWood(name);

  if (name === "water" || name.includes("bubble_column")) {
    for (let y = 0; y < 16; y++)
      for (let x = 0; x < 16; x++) {
        const w = Math.sin((x + y * 0.5) * 0.8) * 10 + (r() - 0.5) * 12;
        cv.set(x, y, [50 + w, 90 + w, 210 + w], 170);
      }
  } else if (name === "lava") {
    for (let y = 0; y < 16; y++)
      for (let x = 0; x < 16; x++) {
        const w = Math.sin(x * 0.9 + Math.cos(y * 0.7) * 2) * 30 + (r() - 0.5) * 20;
        cv.set(x, y, [230 + w * 0.3, 100 + w, 20]);
      }
  } else if (/(sapling|grass$|fern|bush|tulip|poppy|rose|orchid|allium|bluet|daisy|cornflower|lily_of|dandelion|flower|mushroom|fungus|roots|sprouts|torch|vine|kelp|seagrass|petal|peony|lilac|blossom|wheat|carrots|potatoes|beetroots|cane|dry_grass|coral|propagule|stem$|crop|sculk_vein|lichen|moss$)/.test(name) && !name.endsWith("_block") && !/_stem$/.test(name.replace(/(pumpkin|melon)_stem/, "x"))) {
    plant(cv, name, r);
  } else if (/_ore$/.test(name)) {
    const host: RGB = name.startsWith("deepslate") ? [82, 82, 88] : name.startsWith("nether") ? [112, 44, 44] : [126, 126, 126];
    cv.fillNoise(host, 22, r);
    const key = Object.keys(ORES).find((k) => name.includes(k)) ?? "iron";
    const c = ORES[key];
    for (let k = 0; k < 6; k++) {
      const cx = 2 + Math.floor(r() * 12), cy = 2 + Math.floor(r() * 12);
      for (let i = 0; i < 3; i++) cv.set(cx + (i % 2), cy + (i >> 1), shade(c, 0.8 + r() * 0.4));
    }
  } else if (/_leaves$/.test(name)) {
    const c: RGB = name.includes("cherry") ? [235, 160, 190] : name.includes("birch") ? [110, 160, 70] : name.includes("spruce") ? [50, 95, 50] : name.includes("azalea") ? [100, 130, 50] : name.includes("pale") ? [140, 150, 130] : [60, 128, 40];
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) if (r() > 0.18) cv.set(x, y, shade(c, 0.7 + r() * 0.5));
  } else if (/glass/.test(name)) {
    const tint = findDye(name);
    const a = tint ? 150 : 0;
    const t = tint ?? [255, 255, 255];
    for (let y = 0; y < 16; y++)
      for (let x = 0; x < 16; x++) {
        const edge = x === 0 || y === 0 || x === 15 || y === 15;
        if (edge) cv.set(x, y, tint ? shade(t, 0.8) : [210, 225, 230], 255);
        else if (!tint && (x === y + 3 || x === y + 4) && x < 9) cv.set(x, y, [235, 245, 250], 200);
        else cv.set(x, y, t, a);
      }
  } else if (/planks|_door|trapdoor|fence|_sign|bookshelf|barrel|chest/.test(name) && wood) {
    const c = wood[0];
    for (let y = 0; y < 16; y++)
      for (let x = 0; x < 16; x++) {
        const seam = y % 4 === 3 || (x === ((Math.floor(y / 4) * 7) % 16) && true);
        cv.set(x, y, shade(c, seam ? 0.7 : 0.9 + (r() - 0.5) * 0.15));
      }
  } else if (/(_log|_wood|_stem|_hyphae)(_top)?$/.test(name) && wood) {
    const top = name.endsWith("_top");
    const stripped = name.startsWith("stripped");
    const bark = stripped ? wood[0] : wood[1];
    if (top) {
      for (let y = 0; y < 16; y++)
        for (let x = 0; x < 16; x++) {
          const d = Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5));
          const ring = d > 6.5 && !stripped ? bark : shade(wood[0], Math.floor(d) % 2 ? 0.85 : 1);
          cv.set(x, y, shade(ring, 0.95 + (r() - 0.5) * 0.1));
        }
    } else {
      for (let x = 0; x < 16; x++) {
        const col = 0.8 + r() * 0.35;
        for (let y = 0; y < 16; y++) cv.set(x, y, shade(bark, col + (r() - 0.5) * 0.12));
      }
      if (name.includes("birch") && !stripped) for (let k = 0; k < 6; k++) cv.set(Math.floor(r() * 15), Math.floor(r() * 16), [40, 40, 40]);
    }
  } else if (/brick/.test(name) || name.endsWith("_tiles")) {
    const mortar = shade(base, 1.45);
    for (let y = 0; y < 16; y++)
      for (let x = 0; x < 16; x++) {
        const row = Math.floor(y / 4);
        const off = row % 2 ? 4 : 0;
        const m = y % 4 === 0 || (x + off) % 8 === 0;
        cv.set(x, y, m ? mortar : shade(base, 0.9 + (r() - 0.5) * 0.2));
      }
  } else if (/cobble|mossy/.test(name)) {
    const pts = Array.from({ length: 9 }, () => [r() * 16, r() * 16, 0.8 + r() * 0.4]);
    for (let y = 0; y < 16; y++)
      for (let x = 0; x < 16; x++) {
        let best = 1e9, second = 1e9, bf = 1;
        for (const [px, py, f] of pts) {
          const d = (px - x) ** 2 + (py - y) ** 2;
          if (d < best) { second = best; best = d; bf = f; } else if (d < second) second = d;
        }
        const edge = Math.sqrt(second) - Math.sqrt(best) < 1.2;
        const c = name.includes("mossy") && r() < 0.3 ? ([80, 110, 50] as RGB) : base;
        cv.set(x, y, shade(c, edge ? 0.6 : bf));
      }
  } else if (name === "grass_block_top" || name.endsWith("_nylium_top") || name === "moss_block") {
    const c: RGB = name.startsWith("crimson") ? [150, 30, 40] : name.startsWith("warped") ? [30, 130, 120] : name === "moss_block" ? [90, 110, 45] : [96, 158, 58];
    cv.fillNoise(c, 34, r);
  } else if (name === "grass_block_side" || name === "grass_block_snow" || /_nylium_side$/.test(name) || name === "mycelium_side" || name === "podzol_side") {
    const soil: RGB = /nylium/.test(name) ? [112, 44, 44] : [126, 90, 62];
    const topC: RGB = name === "grass_block_snow" ? [244, 250, 252] : name.startsWith("crimson") ? [150, 30, 40] : name.startsWith("warped") ? [30, 130, 120] : name === "mycelium" ? [112, 96, 110] : name === "podzol" ? [100, 70, 30] : [96, 158, 58];
    cv.fillNoise(soil, 26, r);
    for (let x = 0; x < 16; x++) {
      const depth = 3 + Math.floor(r() * 2);
      for (let y = 0; y < depth; y++) cv.set(x, y, shade(topC, 0.85 + r() * 0.3));
    }
  } else if (/_wool$|_carpet$/.test(name)) {
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) cv.set(x, y, shade(base, 0.9 + ((x * 3 + y * 5) % 4) * 0.04 + (r() - 0.5) * 0.06));
  } else if (/concrete$|terracotta$/.test(name)) {
    const dull = name.includes("terracotta") ? 0.75 : 1;
    cv.fillNoise(shade(base, dull), 6, r);
  } else if (/_top$|_bottom$/.test(name)) {
    cv.fillNoise(shade(base, name.endsWith("_top") ? 1.08 : 0.92), 20, r);
    for (let i = 0; i < 16; i++) cv.set(i, 0, shade(base, 0.75)), cv.set(i, 15, shade(base, 0.75)), cv.set(0, i, shade(base, 0.75)), cv.set(15, i, shade(base, 0.75));
  } else if (name === "bedrock") {
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) cv.set(x, y, shade(base, r() < 0.5 ? 0.45 : 1.15));
  } else {
    // Generic material: noisy fill with a few darker blotches.
    cv.fillNoise(base, wood ? 16 : 26, r);
    for (let k = 0; k < 4; k++) {
      const x = Math.floor(r() * 15), y = Math.floor(r() * 15);
      cv.set(x, y, shade(base, 0.78));
      cv.set(x + 1, y, shade(base, 0.82));
    }
  }
  return cv.px;
}

/** Block-breaking overlay stages 0..9 (cracks, alpha only), original art. */
export function generateCrackTexture(stage: number): Uint8ClampedArray {
  const cv = new Canvas16();
  cv.clear();
  const r = rng(1234);
  const cracks = 2 + stage * 2;
  for (let c = 0; c < cracks; c++) {
    let x = 8 + Math.floor((r() - 0.5) * 6), y = 8 + Math.floor((r() - 0.5) * 6);
    const len = 3 + Math.floor(r() * (2 + stage));
    for (let i = 0; i < len; i++) {
      if (x >= 0 && x < 16 && y >= 0 && y < 16) cv.set(x, y, [30, 30, 30], 200);
      x += Math.floor(r() * 3) - 1;
      y += Math.floor(r() * 3) - 1;
    }
  }
  return cv.px;
}

/** True if any pixel has alpha < 255 (used to warn about cutout/translucent textures on opaque blocks). */
export function hasTransparency(px: Uint8ClampedArray): boolean {
  for (let i = 3; i < px.length; i += 4) if (px[i] < 255) return true;
  return false;
}
