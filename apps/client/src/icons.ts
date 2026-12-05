import { missingTexture, inventoryBoxes, tintKindOf, tintPixels, type BlockDef, type BlockRegistry } from "@webcraft/engine";
import { hasGlint, potionColor } from "./potions";
import type { ItemStack } from "@webcraft/protocol";
import type { ItemData } from "@webcraft/session";
import type { LoadedPack } from "./texturePack";
import { local } from "./localAddons";
import { drawModel, flatPixels, guiOf, hasItemModels, iconParts, paintQuads, resolveModel, type IconPart } from "./itemModels";
import { specialQuads } from "./specialItems";

/** Where item and block pixels come from: the imported textures (pack), else the missing texture. */
export interface IconSources {
  pack: LoadedPack | null;
  /** 16x16 RGBA for a block texture name (imported texture, else the missing texture). */
  blockPixels(texture: string): Uint8ClampedArray;
}

export function iconSources(pack: LoadedPack | null): IconSources {
  // Outside the world (icons, held blocks) biome-tinted textures take the default plains colours.
  const cache = new Map<string, Uint8ClampedArray>();
  return {
    pack,
    blockPixels: (t) => {
      let px = cache.get(t);
      if (!px) cache.set(t, (px = tintPixels(pack?.blocks.get(t) ?? (local.blockTexture ?? missingTexture)(t), tintKindOf(t))));
      return px;
    },
  };
}

/** Item textures named differently from their item (animated or state-dependent images). */
const ITEM_TEXTURE_ALIASES: Record<string, string> = {
  enchanted_golden_apple: "golden_apple",
  compass: "compass_00",
  recovery_compass: "recovery_compass_00",
  clock: "clock_00",
  tipped_arrow: "tipped_arrow_head",
  debug_stick: "stick",
  crossbow: "crossbow_standby",
};

/** The item's own texture (from textures/item), with aliases and the usual tints applied. */
export function ownItemPixels(name: string, pack: LoadedPack | null, potion = 0x385dc6): Uint8ClampedArray | null {
  const own = pack?.items.get(name) ?? pack?.items.get(ITEM_TEXTURE_ALIASES[name] ?? "");
  if (!own) return null;
  // Potions: the tinted liquid (potion_overlay, water blue 0x385dc6 by default) under the bottle.
  if (/^(potion|splash_potion|lingering_potion)$/.test(name)) {
    const liquid = pack?.items.get("potion_overlay");
    if (liquid) {
      const px = new Uint8ClampedArray(liquid);
      for (let i = 0; i < px.length; i += 4) {
        px[i] = (px[i] * ((potion >> 16) & 255)) / 255;
        px[i + 1] = (px[i + 1] * ((potion >> 8) & 255)) / 255;
        px[i + 2] = (px[i + 2] * (potion & 255)) / 255;
      }
      for (let i = 0; i < px.length; i += 4) {
        const a = own[i + 3] / 255;
        if (a === 0) continue;
        px[i] = own[i] * a + px[i] * (1 - a);
        px[i + 1] = own[i + 1] * a + px[i + 1] * (1 - a);
        px[i + 2] = own[i + 2] * a + px[i + 2] * (1 - a);
        px[i + 3] = Math.max(px[i + 3], own[i + 3]);
      }
      return px;
    }
  }
  // Greyscale items the game tints in code: leather armour (default brown).
  const tint: [number, number, number] | null = /^leather_(helmet|chestplate|leggings|boots|horse_armor)$/.test(name) ? [160, 101, 64] : null;
  if (!tint) return own;
  const px = new Uint8ClampedArray(own);
  const overlay = pack?.items.get(`${name}_overlay`);
  for (let i = 0; i < px.length; i += 4) {
    px[i] = (px[i] * tint[0]) / 255;
    px[i + 1] = (px[i + 1] * tint[1]) / 255;
    px[i + 2] = (px[i + 2] * tint[2]) / 255;
    if (overlay && overlay[i + 3] > 0) {
      px[i] = overlay[i]; px[i + 1] = overlay[i + 1]; px[i + 2] = overlay[i + 2]; px[i + 3] = overlay[i + 3];
    }
  }
  return px;
}

/** Block items vanilla draws flat from the block texture (item/generated with layer0 = block texture). */
const FLAT_BLOCK_ITEM = /^(torch|soul_torch|redstone_torch|copper_torch|lever|ladder|rail|powered_rail|detector_rail|activator_rail|tripwire_hook|vine|glow_lichen|sculk_vein|lily_pad|cobweb|resin_clump|end_rod|lightning_rod|iron_bars|.*_pane)$/;

/** The block a block item places, when the item has no texture of its own (drawn as a 3D block). */
export function blockItemDef(name: string, reg: BlockRegistry, items: ItemData, pack: LoadedPack | null = null): BlockDef | null {
  if (ownItemPixels(name, pack)) return null;
  if (FLAT_BLOCK_ITEM.test(name)) return null;
  const state = items.blockDefaults[name];
  const def = state !== undefined ? reg.tryGet(state) : undefined;
  if (!def || !def.faceTextures[4]) return null;
  if (def.shape === "cross") return null; // plants show as flat items
  return def;
}

/** Block texture for a block item drawn as a 3D cube (its side), or null. */
export function blockItemTexture(name: string, reg: BlockRegistry, items: ItemData, pack: LoadedPack | null = null): string | null {
  const def = blockItemDef(name, reg, items, pack);
  return def ? def.faceTextures[4] || def.faceTextures[3] : null;
}

/** 16x16 flat icon for an item: own texture, else a plant's cross texture, else the missing texture. */
export function itemIconPixels(name: string, src: IconSources, reg?: BlockRegistry, items?: ItemData): Uint8ClampedArray {
  const own = ownItemPixels(name, src.pack);
  if (own) return own;
  if (reg && items) {
    const state = items.blockDefaults[name];
    const def = state !== undefined ? reg.tryGet(state) : undefined;
    if ((def?.shape === "cross" || (def && FLAT_BLOCK_ITEM.test(name))) && def.faceTextures[4]) {
      const tex = name === "redstone_torch" ? "redstone_torch" : name.endsWith("_pane") ? def.block.replace(/_pane$/, "") : def.faceTextures[4];
      return src.blockPixels(tex);
    }
  }
  return (local.itemIcon ?? missingTexture)(name);
}

// ---- Isometric block icons -----------------------------------------------------------------------

const faceCanvases = new Map<string, HTMLCanvasElement>();
/** A block texture as a canvas, pre-shaded for one face direction. */
function faceCanvas(tex: string, shade: number, src: IconSources): HTMLCanvasElement {
  const key = `${tex}@${shade}`;
  let cv = faceCanvases.get(key);
  if (cv) return cv;
  const px = new Uint8ClampedArray(src.blockPixels(tex));
  for (let i = 0; i < px.length; i += 4) {
    px[i] *= shade;
    px[i + 1] *= shade;
    px[i + 2] *= shade;
  }
  cv = document.createElement("canvas");
  cv.width = cv.height = 16;
  cv.getContext("2d")!.putImageData(new ImageData(px, 16, 16), 0, 0);
  faceCanvases.set(key, cv);
  return cv;
}

/**
 * Inventory-style 3D icon of a block (32x32): its item-model boxes seen from above-front, with the
 * top, south and east textures, drawn back to front.
 */
function isoIcon(def: BlockDef, src: IconSources): HTMLCanvasElement {
  const cv = document.createElement("canvas");
  cv.width = cv.height = 32;
  const g = cv.getContext("2d")!;
  g.imageSmoothingEnabled = false;
  const k = 15.5;
  const cx = 16, cy = 16 - 0.25 * k;
  const S = (x: number, y: number, z: number): [number, number] => [cx + (x - z) * 0.866 * k, cy + (x + z) * 0.5 * k - y * k + 0.25 * k];
  // Vanilla GUI view (rotation 30, 225): the block's east face on the left, north on the right.
  // In this drawing's axes the left face is +z and the right face +x, so the block is turned:
  // drawing x = 1 - block z, drawing z = block x.
  const boxes = inventoryBoxes(def.block, def.shape === "box" ? def.boxes : [])
    .map((b) => b.map((v) => v / 16))
    .map(([bx0, by0, bz0, bx1, by1, bz1]) => [1 - bz1, by0, bx0, 1 - bz0, by1, bx1]);
  boxes.sort((a, b) => a[0] + a[2] + a[1] - (b[0] + b[2] + b[1]));
  // Left face (drawing +z) shows the east texture, right face (drawing +x) the north texture.
  const [texE, texTop, texS] = [def.faceTextures[4], def.faceTextures[3], def.faceTextures[1]];
  const face = (tex: string, shade: number, o: [number, number], u: [number, number], v: [number, number], sx: number, sy: number, sw: number, sh: number) => {
    if (sw <= 0 || sh <= 0) return;
    g.setTransform(u[0], u[1], v[0], v[1], o[0], o[1]);
    g.drawImage(faceCanvas(tex, shade, src), sx * 16, sy * 16, sw * 16, sh * 16, 0, 0, 1, 1);
  };
  for (const [x0, y0, z0, x1, y1, z1] of boxes) {
    const o = S(x0, y1, z1);
    const xs = S(x1, y1, z1), yb = S(x0, y0, z1);
    // South face (+z): u along +x, v down.
    face(texS, 0.8, o, [xs[0] - o[0], xs[1] - o[1]], [yb[0] - o[0], yb[1] - o[1]], x0, 1 - y1, x1 - x0, y1 - y0);
    // East face (+x): u from z1 toward z0, v down.
    const e0 = S(x1, y1, z1), e1 = S(x1, y1, z0), eb = S(x1, y0, z1);
    face(texE, 0.6, e0, [e1[0] - e0[0], e1[1] - e0[1]], [eb[0] - e0[0], eb[1] - e0[1]], 1 - z1, 1 - y1, z1 - z0, y1 - y0);
    // Top face (+y): texture u along block +x (drawing +z), v along block +z (drawing -x).
    const t0 = S(x1, y1, z0), tu = S(x1, y1, z1), tv = S(x0, y1, z0);
    face(texTop, 1, t0, [tu[0] - t0[0], tu[1] - t0[1]], [tv[0] - t0[0], tv[1] - t0[1]], z0, 1 - x1, z1 - z0, x1 - x0);
  }
  g.setTransform(1, 0, 0, 1, 0, 0);
  return cv;
}

/** Parts of model-drawn icons by their key (filled by iconKey, read by iconCanvas). */
const partsByKey = new Map<string, IconPart[]>();

/**
 * Icon key of a stack. With the game's item models imported: "m:<id>:<models and tints>" (drawn
 * from those models); otherwise its texture name with "#rrggbb" for a potion's liquid colour.
 * "+glint" when enchanted. An animated texture (compass, clock) is drawn as that texture.
 */
export function iconKey(texture: string, id: string, stack: ItemStack | null): string {
  let k = texture;
  const parts = texture === id && hasItemModels() ? iconParts(id, stack) : null;
  if (parts?.length) {
    k = `m:${id}:${parts.map((p) => (p.kind === "model" ? `${p.model}/${p.tints.map((t) => t.toString(16)).join(",")}` : `special:${p.base}`)).join(";")}`;
    if (!partsByKey.has(k)) partsByKey.set(k, parts);
  } else if (/^(potion|splash_potion|lingering_potion)$/.test(id)) k += `#${potionColor(stack).toString(16).padStart(6, "0")}`;
  if (hasGlint(stack, id)) k += "+glint";
  return k;
}

const canvasCache = new Map<string, HTMLCanvasElement>();
/** Icon canvas for an item (a texture name or an iconKey), cached: 16x16 flat or 32x32 3D block. */
export function iconCanvas(key: string, src: IconSources, reg: BlockRegistry, items: ItemData): HTMLCanvasElement {
  let cv = canvasCache.get(key);
  if (cv) return cv;
  const glint = key.endsWith("+glint");
  const parts = partsByKey.get(glint ? key.slice(0, -6) : key);
  if (parts) {
    cv = modelIcon(key.split(":")[1], parts, src, reg, items);
    if (glint) addGlint(cv);
    canvasCache.set(key, cv);
    return cv;
  }
  const m = /^([^#+]+)(?:#([0-9a-f]{6}))?(\+glint)?$/.exec(key);
  const name = m?.[1] ?? key;
  const def = blockItemDef(name, reg, items, src.pack);
  if (def) cv = isoIcon(def, src);
  else {
    cv = document.createElement("canvas");
    cv.width = cv.height = 16;
    const px = (m?.[2] ? ownItemPixels(name, src.pack, parseInt(m[2], 16)) : null) ?? itemIconPixels(name, src, reg, items);
    cv.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(px), 16, 16), 0, 0);
  }
  if (m?.[3]) addGlint(cv);
  canvasCache.set(key, cv);
  return cv;
}

/** Enchantment glint: a purple sheen over the item's own pixels (the game animates it; drawn still here). */
function addGlint(cv: HTMLCanvasElement): void {
  {
    const g = cv.getContext("2d")!;
    g.globalCompositeOperation = "source-atop";
    const grad = g.createLinearGradient(0, 0, cv.width, cv.height);
    grad.addColorStop(0, "rgba(160, 90, 255, 0.45)");
    grad.addColorStop(0.5, "rgba(210, 160, 255, 0.25)");
    grad.addColorStop(1, "rgba(130, 60, 230, 0.45)");
    g.fillStyle = grad;
    g.fillRect(0, 0, cv.width, cv.height);
    g.globalCompositeOperation = "source-over";
  }
}

/** An icon from the game's item models (32x32: flat layers at 2x, 3D models at the GUI angle). */
function modelIcon(id: string, parts: IconPart[], src: IconSources, reg: BlockRegistry, items: ItemData): HTMLCanvasElement {
  const cv = document.createElement("canvas");
  cv.width = cv.height = 32;
  const g = cv.getContext("2d")!;
  g.imageSmoothingEnabled = false;
  for (const p of parts) {
    if (p.kind === "model") {
      const m = resolveModel(p.model);
      if (m?.generated) {
        const px = flatPixels(p.model, p.tints, src.pack);
        if (px) {
          const t = document.createElement("canvas");
          t.width = t.height = 16;
          t.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(px), 16, 16), 0, 0);
          g.drawImage(t, 0, 0, 32, 32);
        }
      } else if (m?.elements) drawModel(g, p.model, p.tints, src.pack, 32);
    } else {
      // Drawn by the game's code (chests, banners, heads...): from the same entity models, at the base model's GUI angle.
      const quads = specialQuads(p.special, p.transform);
      const view = guiOf(p.base);
      if (quads && view) {
        paintQuads(g, quads, view.gui, view.frontLight, 32);
        continue;
      }
      const def = specialBlockDef(id, reg, items);
      if (def) g.drawImage(isoIcon(def, src), 0, 0);
      else if (resolveModel(p.base)?.elements) drawModel(g, p.base, [], src.pack, 32);
    }
  }
  return cv;
}

function specialBlockDef(name: string, reg: BlockRegistry, items: ItemData): BlockDef | null {
  const state = items.blockDefaults[name];
  const def = state !== undefined ? reg.tryGet(state) : undefined;
  return def && def.faceTextures[4] ? def : null;
}
