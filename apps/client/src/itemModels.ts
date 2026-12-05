import { bakeModel, missingTexture, type BakedQuad, type FaceName, type ModelElement, type V3 } from "@webcraft/engine";
import type { ItemStack } from "@webcraft/protocol";
import { potionColor } from "./potions";
import type { LoadedPack } from "./texturePack";

/**
 * Item icons drawn the way the game draws them, from its own files (imported from the player's JAR
 * into assets/models/items.json and blocks.json):
 *
 *   items/<id>.json (item model definition: model, tints, conditions, selects, specials)
 *     -> models/item/... or models/block/... with parents resolved
 *     -> "builtin/generated": the layer0..N textures stacked, layer i tinted by tint i
 *        elements: the 3D model turned by its display.gui transform, faces lit like the GUI
 *
 * Conditions and selects take their default branch (not in use, not broken, the GUI context).
 * "Special" models (chests, beds, banners, heads, shields...) are drawn by the game's code; the
 * caller handles them (see icons.ts).
 */
interface JsonFace {
  uv?: [number, number, number, number];
  texture: string;
  rotation?: number;
  tintindex?: number;
}
interface JsonElement {
  from: V3;
  to: V3;
  rotation?: { origin: V3; axis?: "x" | "y" | "z"; angle?: number; rescale?: boolean; x?: number; y?: number; z?: number };
  shade?: boolean;
  faces: Partial<Record<string, JsonFace>>;
}
export interface Display {
  rotation?: V3;
  translation?: V3;
  scale?: V3;
}
interface JsonModel {
  parent?: string;
  textures?: Record<string, string | { sprite: string }>;
  elements?: JsonElement[];
  display?: Record<string, Display>;
  gui_light?: "front" | "side";
}
/** One node of an item model definition (items/<id>.json "model"). */
export type Def = { type: string } & Record<string, unknown>;

export interface ItemModelData {
  items: Record<string, Def>;
  /** "item/stone", "block/stone" (block models come from blocks.json). */
  models: Record<string, JsonModel>;
}

/** What to draw for a stack: models with their tint colours (0xRRGGBB per tint index), or a special. */
export type IconPart = { kind: "model"; model: string; tints: number[] } | { kind: "special"; special: Def; base: string; transform?: Def };

let data: ItemModelData | null = null;
export function setItemModelData(d: ItemModelData | null): void {
  data = d;
}
export const hasItemModels = (): boolean => !!data;

const key = (ref: string) => ref.replace(/^minecraft:/, "");

// ---- Item model definitions ------------------------------------------------------------------

/** The parts to draw for an item, or null when the definition is unknown. */
export function iconParts(id: string, stack: ItemStack | null): IconPart[] | null {
  const def = data?.items[id];
  if (!def) return null;
  const out: IconPart[] = [];
  walk(def, stack, out, 0);
  return out;
}

function walk(d: Def | undefined, stack: ItemStack | null, out: IconPart[], depth: number): void {
  if (!d || depth > 16) return;
  switch (key(d.type)) {
    case "model":
      out.push({ kind: "model", model: key(String(d.model)), tints: ((d.tints as Def[] | undefined) ?? []).map((t) => tintColor(t, stack)) });
      return;
    case "composite":
      for (const m of (d.models as Def[]) ?? []) walk(m, stack, out, depth + 1);
      return;
    case "condition":
      walk(condition(d, stack) ? (d.on_true as Def) : (d.on_false as Def), stack, out, depth + 1);
      return;
    case "select": {
      const cases = (d.cases as Array<{ when: unknown; model: Def }>) ?? [];
      const prop = key(String(d.property));
      // The inventory is the "gui" display context; other selects (time, trim, charge...) use their fallback.
      const hit = prop === "display_context" ? cases.find((c) => (Array.isArray(c.when) ? c.when : [c.when]).includes("gui")) : undefined;
      walk(hit?.model ?? (d.fallback as Def), stack, out, depth + 1);
      return;
    }
    case "range_dispatch": {
      // Value 0 (no damage, no pull, ...): the last entry whose threshold is <= 0, else the fallback.
      const entries = ((d.entries as Array<{ threshold: number; model: Def }>) ?? []).filter((e) => e.threshold <= 0);
      walk(entries.length ? entries[entries.length - 1].model : (d.fallback as Def), stack, out, depth + 1);
      return;
    }
    case "special":
      out.push({ kind: "special", special: d.model as Def, base: key(String(d.base)), transform: d.transformation as Def | undefined });
      return;
    default:
      // empty, bundle/selected_item: nothing to draw.
      return;
  }
}

function condition(d: Def, stack: ItemStack | null): boolean {
  const prop = key(String(d.property));
  if (prop === "has_component") return !!stack && key(String(d.component)) in stack.components;
  if (prop === "damaged") return !!stack && typeof stack.components.damage === "number" && stack.components.damage > 0;
  // using_item, broken, carried, selected, fishing_rod/cast, view_entity, keybind_down...: false in the inventory.
  return false;
}

/** A tint source's colour for a stack (0xRRGGBB). */
function tintColor(t: Def, stack: ItemStack | null): number {
  const def = typeof t.default === "number" ? (t.default as number) & 0xffffff : 0xffffff;
  switch (key(t.type)) {
    case "constant":
      return (t.value as number) & 0xffffff;
    case "dye":
      return typeof stack?.components.dyed_color === "number" ? (stack.components.dyed_color as number) & 0xffffff : def;
    case "potion":
      return stack?.components.potion_contents ? potionColor(stack) : def;
    case "firework": {
      const colors = (stack?.components.firework_explosion as { colors?: number[] } | undefined)?.colors;
      if (!colors?.length) return def;
      let r = 0, g = 0, b = 0;
      for (const c of colors) {
        r += (c >> 16) & 255;
        g += (c >> 8) & 255;
        b += c & 255;
      }
      return (Math.round(r / colors.length) << 16) | (Math.round(g / colors.length) << 8) | Math.round(b / colors.length);
    }
    case "grass":
      return grassColor((t.temperature as number) ?? 0.5, (t.downfall as number) ?? 1);
    default:
      return def;
  }
}

let grassMap: Uint8ClampedArray | undefined;
/** GrassColor.get: the grass colormap at (1 - temperature, 1 - downfall x temperature). */
function grassColor(temperature: number, downfall: number): number {
  if (!grassMap) return 0x91bd59;
  const t = Math.max(0, Math.min(1, temperature));
  const d = Math.max(0, Math.min(1, downfall)) * t;
  const x = Math.floor((1 - t) * 255), y = Math.floor((1 - d) * 255);
  const i = (y * 256 + x) * 4;
  return (grassMap[i] << 16) | (grassMap[i + 1] << 8) | grassMap[i + 2];
}

// ---- Models ----------------------------------------------------------------------------------

interface Resolved {
  textures: Record<string, string>;
  elements: JsonElement[] | null;
  gui: Display | null;
  /** Every display context (gui, firstperson_righthand, thirdperson_lefthand, ...), parents merged. */
  display: Record<string, Display>;
  /** The chain ends in builtin/generated: a flat item from its layer textures. */
  generated: boolean;
  frontLight: boolean;
}
const resolved = new Map<string, Resolved | null>();

export function resolveModel(name: string, depth = 0): Resolved | null {
  const k = key(name);
  if (resolved.has(k)) return resolved.get(k)!;
  let out: Resolved | null = null;
  if (k === "builtin/generated") out = { textures: {}, elements: null, gui: null, display: {}, generated: true, frontLight: true };
  else {
    const m = data?.models[k];
    if (m && depth < 32) {
      const parent = m.parent ? resolveModel(m.parent, depth + 1) : null;
      const own: Record<string, string> = {};
      for (const [t, v] of Object.entries(m.textures ?? {})) own[t] = typeof v === "string" ? v : v.sprite;
      out = {
        textures: { ...(parent?.textures ?? {}), ...own },
        elements: m.elements ?? parent?.elements ?? null,
        gui: m.display?.gui ?? parent?.gui ?? null,
        display: { ...(parent?.display ?? {}), ...(m.display ?? {}) },
        generated: !m.elements && !!parent?.generated,
        frontLight: m.gui_light ? m.gui_light === "front" : (parent?.frontLight ?? false),
      };
    }
  }
  resolved.set(k, out);
  return out;
}

function textureRef(ref: string, textures: Record<string, string>): string | null {
  // Faces name a texture variable, with or without the "#" (heavy_core writes "all").
  let r = !ref.startsWith("#") && ref in textures ? `#${ref}` : ref;
  for (let i = 0; i < 16 && r.startsWith("#"); i++) r = textures[r.slice(1)] ?? "";
  return r && !r.startsWith("#") ? key(r) : null;
}

/** 16x16 RGBA of a texture path ("block/stone", "item/arrow"); null when it was not imported. */
function texturePixels(path: string, pack: LoadedPack | null): Uint8ClampedArray | null {
  if (path.startsWith("block/")) return pack?.rawBlocks.get(path.slice(6)) ?? null;
  if (path.startsWith("item/")) return pack?.items.get(path.slice(5)) ?? null;
  return null;
}

const multiply = (px: Uint8ClampedArray, rgb: number, shade = 1) => {
  const out = new Uint8ClampedArray(px.length);
  out.set(px);
  const r = (((rgb >> 16) & 255) / 255) * shade, g = (((rgb >> 8) & 255) / 255) * shade, b = ((rgb & 255) / 255) * shade;
  for (let i = 0; i < out.length; i += 4) {
    out[i] *= r;
    out[i + 1] *= g;
    out[i + 2] *= b;
  }
  return out;
};

/** True when every texture a model needs exists (so the icon can be drawn without gaps). */
export function modelDrawable(model: string, pack: LoadedPack | null): boolean {
  const m = resolveModel(model);
  if (!m) return false;
  if (m.generated) return !!m.textures.layer0 && Object.keys(m.textures).filter((t) => /^layer\d+$/.test(t)).every((t) => !!texturePixels(key(m.textures[t]), pack));
  return !!m.elements?.length;
}

// ---- Drawing ---------------------------------------------------------------------------------

/** Draws a flat (generated) model into a 16x16 RGBA buffer: layers in order, layer i tinted by tint i. */
export function flatPixels(model: string, tints: number[], pack: LoadedPack | null): Uint8ClampedArray | null {
  const m = resolveModel(model);
  if (!m?.generated) return null;
  const out = new Uint8ClampedArray(16 * 16 * 4);
  for (let i = 0; ; i++) {
    const ref = m.textures[`layer${i}`];
    if (!ref) break;
    let px = texturePixels(key(ref), pack) ?? missingTexture();
    if (tints[i] !== undefined) px = multiply(px, tints[i]);
    for (let p = 0; p < out.length; p += 4) {
      const a = px[p + 3] / 255;
      if (!a) continue;
      out[p] = px[p] * a + out[p] * (1 - a);
      out[p + 1] = px[p + 1] * a + out[p + 1] * (1 - a);
      out[p + 2] = px[p + 2] * a + out[p + 2] * (1 - a);
      out[p + 3] = Math.max(out[p + 3], px[p + 3]);
    }
  }
  return out;
}

/** A texture for the painter: its pixels (any size) under a cache key. */
export interface TexSource {
  key: string;
  w: number;
  h: number;
  pixels: () => Uint8ClampedArray | null;
}
/** One textured quad: corners in block units centred on the model (x, y up, z), UVs in texture pixels. */
export interface PaintQuad {
  pos: V3[];
  uv: Array<[number, number]>;
  tex: TexSource;
  tint: number | null;
  /** Drawn at full brightness (shade: false). */
  unshaded?: boolean;
}

const texCanvases = new Map<string, HTMLCanvasElement>();
function texCanvas(src: TexSource, tint: number | null, shade: number): HTMLCanvasElement {
  const k = `${src.key}|${tint}|${shade}`;
  let cv = texCanvases.get(k);
  if (cv) return cv;
  const px = src.pixels();
  cv = document.createElement("canvas");
  if (px && px.length === src.w * src.h * 4) {
    cv.width = src.w;
    cv.height = src.h;
    cv.getContext("2d")!.putImageData(new ImageData(multiply(px, tint ?? 0xffffff, shade), src.w, src.h), 0, 0);
  } else {
    cv.width = cv.height = 16;
    cv.getContext("2d")!.putImageData(new ImageData(Uint8ClampedArray.from(missingTexture()), 16, 16), 0, 0);
  }
  texCanvases.set(k, cv);
  return cv;
}

const blockTex = (path: string, pack: LoadedPack | null): TexSource => ({ key: path, w: 16, h: 16, pixels: () => texturePixels(path, pack) });

const baked = new Map<string, Array<BakedQuad & { tintIndex: number }>>();
function bakedQuads(model: string): Array<BakedQuad & { tintIndex: number }> {
  let q = baked.get(model);
  if (q) return q;
  const m = resolveModel(model);
  q = [];
  for (const e of m?.elements ?? []) {
    const faces: ModelElement["faces"] = {};
    let tintIndex = -1;
    for (const f of ["down", "up", "north", "south", "west", "east"] as FaceName[]) {
      const jf = e.faces[f];
      if (!jf) continue;
      const tex = textureRef(jf.texture, m!.textures);
      if (!tex) continue;
      faces[f] = { tex, uv: jf.uv, rot: jf.rotation, tint: jf.tintindex !== undefined, cull: null };
      if (jf.tintindex !== undefined) tintIndex = jf.tintindex;
    }
    const el: ModelElement = { from: e.from, to: e.to, faces };
    if (e.rotation) {
      const r = e.rotation;
      el.rotation = r.axis ? { origin: r.origin, axis: r.axis, angle: r.angle ?? 0, rescale: r.rescale } : { origin: r.origin, x: r.x, y: r.y, z: r.z };
    }
    if (e.shade === false) el.shade = false;
    for (const quad of bakeModel([el])) q.push({ ...quad, tintIndex: quad.tint ? Math.max(0, tintIndex) : -1 });
  }
  baked.set(model, q);
  return q;
}

const rad = (d: number) => (d * Math.PI) / 180;
/** JOML rotationXYZ(x, y, z) applied to a vector: Rx(Ry(Rz v)). */
function rotate(v: V3, r: V3): V3 {
  let [x, y, z] = v;
  const [ax, ay, az] = r.map(rad);
  [x, y] = [x * Math.cos(az) - y * Math.sin(az), x * Math.sin(az) + y * Math.cos(az)];
  [x, z] = [x * Math.cos(ay) + z * Math.sin(ay), -x * Math.sin(ay) + z * Math.cos(ay)];
  [y, z] = [y * Math.cos(ax) - z * Math.sin(ax), y * Math.sin(ax) + z * Math.cos(ax)];
  return [x, y, z];
}

/**
 * A model's display transform for holding it ("firstperson" or "thirdperson", right or left hand).
 * As in the game, a missing left-hand transform uses the right-hand one, and a left hand always
 * mirrors it (ItemTransform.apply negates the x translation and the y and z rotations).
 */
export function heldDisplay(model: string, view: "firstperson" | "thirdperson", left: boolean): { d: Display; mirror: boolean } | null {
  const m = resolveModel(model);
  if (!m) return null;
  const d = (left ? m.display[`${view}_lefthand`] : undefined) ?? m.display[`${view}_righthand`] ?? {};
  return { d, mirror: left };
}

/** The GUI transform of a model (display.gui), for callers that draw their own quads. */
export function guiOf(model: string): { gui: Display; frontLight: boolean } | null {
  const m = resolveModel(model);
  return m ? { gui: m.gui ?? {}, frontLight: m.frontLight } : null;
}

/** Draws a 3D model into a canvas of `size` pixels (the 16-pixel slot scaled up). */
export function drawModel(g: CanvasRenderingContext2D, model: string, tints: number[], pack: LoadedPack | null, size: number): void {
  const m = resolveModel(model);
  if (!m?.elements) return;
  const quads: PaintQuad[] = bakedQuads(model).map((q) => ({
    pos: [0, 1, 2, 3].map((i): V3 => [(q.pos[i * 3] - 8) / 16, (q.pos[i * 3 + 1] - 8) / 16, (q.pos[i * 3 + 2] - 8) / 16]),
    uv: [0, 1, 2, 3].map((i): [number, number] => [q.uv[i * 2], q.uv[i * 2 + 1]]),
    tex: blockTex(q.tex, pack),
    tint: q.tintIndex >= 0 ? (tints[q.tintIndex] ?? null) : null,
    unshaded: q.normal === 7,
  }));
  paintQuads(g, quads, m.gui ?? {}, m.frontLight, size);
}

/**
 * Paints quads the way the GUI shows an item: turned by display.gui (rotation XYZ, then scale,
 * plus translation in 1/16 blocks), projected orthographically, back faces dropped, and painted
 * back to front, each with its texture mapped by an affine transform.
 */
export function paintQuads(g: CanvasRenderingContext2D, quads: PaintQuad[], gui: Display, frontLight: boolean, size: number): void {
  const rot = gui.rotation ?? [0, 0, 0];
  const sc = gui.scale ?? [1, 1, 1];
  const tr = gui.translation ?? [0, 0, 0];
  const k = size / 16;
  const view = (p: V3): V3 => {
    const v = rotate([p[0] * sc[0], p[1] * sc[1], p[2] * sc[2]], rot);
    return [v[0] + tr[0] / 16, v[1] + tr[1] / 16, v[2] + tr[2] / 16];
  };
  const list = quads.map((q) => {
    const v = q.pos.map(view);
    const pts = v.map((p): V3 => [size / 2 + p[0] * 16 * k, size / 2 - p[1] * 16 * k, p[2]]);
    // Facing: the screen-space winding (counter-clockwise from the front; screen y points down).
    const area = (pts[1][0] - pts[0][0]) * (pts[2][1] - pts[0][1]) - (pts[2][0] - pts[0][0]) * (pts[1][1] - pts[0][1]);
    const a = [v[1][0] - v[0][0], v[1][1] - v[0][1], v[1][2] - v[0][2]], b = [v[2][0] - v[0][0], v[2][1] - v[0][1], v[2][2] - v[0][2]];
    const n: V3 = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const len = Math.hypot(...n) || 1;
    return { q, pts, area, n: n.map((x) => x / len) as V3, depth: pts.reduce((s, p) => s + p[2], 0) / 4 };
  });
  list.sort((a, b) => a.depth - b.depth);
  for (const { q, pts, area, n } of list) {
    if (area >= -1e-6) continue; // back face (or edge-on)
    // GUI lighting: flat items lit from the front; blocks brightest on top, the left side lighter than the right.
    const shade = frontLight || q.unshaded ? 1 : n[1] > 0.5 ? 1 : n[1] < -0.5 ? 0.5 : n[0] < 0 ? 0.8 : 0.6;
    const img = texCanvas(q.tex, q.tint, shade);
    const [[u0, v0], [u1, v1], , [u3, v3]] = q.uv;
    const du1 = u1 - u0, dv1 = v1 - v0, du3 = u3 - u0, dv3 = v3 - v0;
    const det = du1 * dv3 - du3 * dv1;
    if (Math.abs(det) < 1e-9) continue;
    const dx1 = pts[1][0] - pts[0][0], dy1 = pts[1][1] - pts[0][1], dx3 = pts[3][0] - pts[0][0], dy3 = pts[3][1] - pts[0][1];
    const ta = (dx1 * dv3 - dx3 * dv1) / det, tc = (dx3 * du1 - dx1 * du3) / det;
    const tb = (dy1 * dv3 - dy3 * dv1) / det, td = (dy3 * du1 - dy1 * du3) / det;
    const te = pts[0][0] - ta * u0 - tc * v0, tf = pts[0][1] - tb * u0 - td * v0;
    g.save();
    // Clip to the quad, grown by a quarter pixel so neighbouring faces meet without seams.
    const cx = (pts[0][0] + pts[2][0]) / 2, cy = (pts[0][1] + pts[2][1]) / 2;
    g.beginPath();
    pts.forEach(([x, y], i) => {
      const l = Math.hypot(x - cx, y - cy) || 1;
      const gx = x + ((x - cx) / l) * 0.25, gy = y + ((y - cy) / l) * 0.25;
      if (i) g.lineTo(gx, gy);
      else g.moveTo(gx, gy);
    });
    g.closePath();
    g.clip();
    g.setTransform(ta, tb, tc, td, te, tf);
    g.drawImage(img, 0, 0);
    g.restore();
  }
}

/** Colormaps for the grass tint (set once the textures are loaded). */
export function setColormaps(grass: Uint8ClampedArray | undefined): void {
  grassMap = grass;
}
