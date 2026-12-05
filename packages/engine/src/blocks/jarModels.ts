/**
 * Block appearance from the game's own block model files, imported from the player's JAR
 * (assets/models/blocks.json: the blockstates/ and models/block/ folders as written by the game):
 *
 *   blockstate (variants or multipart, per state properties)
 *     -> model references { model, x, y, uvlock }
 *     -> model with parents resolved (textures merged, elements from the nearest model that has them)
 *     -> elements with "#variables" replaced by texture names
 *     -> baked quads (bakeModel), with the variant's rotation, uvlock, cullfaces and tint flags.
 *
 * Only appearance comes from here: collision, outline, solidity and render layer stay with the
 * block classification in serverBlocks.ts.
 */
import { bakeModel, type BakedQuad, type FaceName, type ModelElement, type ModelFace, type V3 } from "./model";

interface JsonFace {
  uv?: [number, number, number, number];
  texture: string;
  cullface?: string;
  rotation?: number;
  tintindex?: number;
}
interface JsonElement {
  from: V3;
  to: V3;
  rotation?: { origin: V3; axis?: "x" | "y" | "z"; angle?: number; rescale?: boolean; x?: number; y?: number; z?: number };
  shade?: boolean;
  shade_direction_override?: string;
  faces: Partial<Record<string, JsonFace>>;
}
interface JsonModel {
  parent?: string;
  /** A texture is a reference, or (26.x) { sprite, force_translucent }. */
  textures?: Record<string, string | { sprite: string; force_translucent?: boolean }>;
  elements?: JsonElement[];
  ambientocclusion?: boolean;
}
interface ModelRef {
  model: string;
  x?: number;
  y?: number;
  uvlock?: boolean;
  weight?: number;
}
type Condition = Record<string, string | boolean | number> | { OR: Condition[] } | { AND: Condition[] };
interface JsonBlockstate {
  variants?: Record<string, ModelRef | ModelRef[]>;
  multipart?: Array<{ when?: Condition; apply: ModelRef | ModelRef[] }>;
}
export interface JarBlockData {
  blockstates: Record<string, JsonBlockstate>;
  models: Record<string, JsonModel>;
  /** Random render offsets: block -> [type (1 XZ, 2 XYZ), max horizontal, max vertical] (from the game's code). */
  offsets?: Record<string, [number, number, number]>;
}

/** One weighted choice of model per selector, as the game's WeightedVariants (arrays in the JSON). */
export interface ModelSlot {
  weighted: boolean;
  refs: ModelRef[];
}

/**
 * The texture transform of a full cube face relative to the merged-face path's default UVs:
 * bit 2 = mirror u, bits 0-1 = quarter turns. Applied inside a W x H rectangle (all values >= 0).
 */
export function applyUvTransform(code: number, u: number, v: number, w: number, h: number): [number, number] {
  if (code & 4) u = w - u;
  switch (code & 3) {
    case 1: return [v, w - u];
    case 2: return [w - u, h - v];
    case 3: return [h - v, u];
    default: return [u, v];
  }
}

/** Default UV of a point on a full cube face, as the merged-face path lays textures out. */
function canonicalUv(dir: number, p: ArrayLike<number>, at: number): [number, number] {
  const x = p[at], y = p[at + 1], z = p[at + 2];
  switch (dir) {
    case 0: return [z, 16 - y];
    case 1: return [16 - z, 16 - y];
    case 4: return [16 - x, 16 - y];
    case 5: return [x, 16 - y];
    default: return [x, z];
  }
}

/**
 * Six (texture, transform) pairs (west, east, down, up, north, south) if the quads form one full
 * opaque cube whose faces are culled on their own side and use whole textures; else null.
 */
export function cubeFacesFromQuads(quads: readonly BakedQuad[]): Array<{ tex: string; uv: number }> | null {
  if (quads.length !== 6) return null;
  const out: Array<{ tex: string; uv: number } | undefined> = [];
  for (const q of quads) {
    const dir = q.normal;
    if (dir > 5 || q.cull !== dir || out[dir]) return null;
    const axis = dir >> 1, edge = dir & 1 ? 16 : 0;
    for (let i = 0; i < 4; i++) {
      if (q.pos[i * 3 + axis] !== edge) return null;
      for (let a = 0; a < 3; a++) if (a !== axis && q.pos[i * 3 + a] !== 0 && q.pos[i * 3 + a] !== 16) return null;
    }
    let found = -1;
    for (let code = 0; code < 8 && found < 0; code++) {
      let ok = true;
      for (let i = 0; i < 4 && ok; i++) {
        const [cu, cv] = canonicalUv(dir, q.pos, i * 3);
        const [tu, tv] = applyUvTransform(code, cu, cv, 16, 16);
        ok = tu === q.uv[i * 2] && tv === q.uv[i * 2 + 1];
      }
      if (ok) found = code;
    }
    if (found < 0) return null;
    out[dir] = { tex: q.tex, uv: found };
  }
  return out.length === 6 && out.every(Boolean) ? (out as Array<{ tex: string; uv: number }>) : null;
}

/** Model selectors for a block state: one slot per matching variant / multipart part, in order. */
export function modelSlots(data: JarBlockData, block: string, props: Readonly<Record<string, string>> | null): ModelSlot[] {
  const bs = data.blockstates[block];
  if (!bs) return [];
  const p = props ?? {};
  const slot = (r: ModelRef | ModelRef[]): ModelSlot => ({ weighted: Array.isArray(r), refs: Array.isArray(r) ? r : [r] });
  if (bs.variants) {
    for (const [key, ref] of Object.entries(bs.variants)) if (propsMatch(key, p)) return [slot(ref)];
    return [];
  }
  return (bs.multipart ?? []).filter((part) => condMatches(part.when, p)).map((part) => slot(part.apply));
}

/** "minecraft:block/stone" / "block/stone" -> "block/stone". */
const modelKey = (ref: string) => ref.replace(/^minecraft:/, "");
/** Texture reference -> the engine's texture name (block textures by bare name). */
function textureName(ref: string): string | null {
  const r = ref.replace(/^minecraft:/, "");
  if (r.startsWith("block/")) return r.slice(6);
  return null;
}

function propsMatch(key: string, props: Readonly<Record<string, string>>): boolean {
  if (key === "") return true;
  return key.split(",").every((kv) => {
    const [k, v] = kv.split("=");
    return props[k] === v;
  });
}

function condMatches(c: Condition | undefined, props: Readonly<Record<string, string>>): boolean {
  if (!c) return true;
  if ("OR" in c && Array.isArray(c.OR)) return (c.OR as Condition[]).some((x) => condMatches(x, props));
  if ("AND" in c && Array.isArray(c.AND)) return (c.AND as Condition[]).every((x) => condMatches(x, props));
  return Object.entries(c as Record<string, string | boolean | number>).every(([k, v]) => String(v).split("|").includes(props[k] ?? ""));
}

const pick = (r: ModelRef | ModelRef[]): ModelRef => (Array.isArray(r) ? r[0] : r);

/** Model references for a block state, first choice of each weighted list (empty if no blockstate file). */
export function modelRefs(data: JarBlockData, block: string, props: Readonly<Record<string, string>> | null): ModelRef[] {
  return modelSlots(data, block, props).map((s) => pick(s.refs));
}

const FACES: readonly FaceName[] = ["down", "up", "north", "south", "west", "east"];

/** A model with parents resolved into textures + elements (cached per model name). */
export class JarModelResolver {
  private readonly resolved = new Map<string, { elements: JsonElement[]; textures: Record<string, string> } | null>();
  private readonly baked = new Map<string, BakedQuad[]>();
  private readonly combined = new Map<string, BakedQuad[]>();

  constructor(readonly data: JarBlockData) {}

  private resolve(name: string, depth = 0): { elements: JsonElement[]; textures: Record<string, string> } | null {
    const key = modelKey(name);
    if (this.resolved.has(key)) return this.resolved.get(key)!;
    const m = this.data.models[key];
    let out: { elements: JsonElement[]; textures: Record<string, string> } | null = null;
    if (m && depth < 32) {
      const parent = m.parent ? this.resolve(m.parent, depth + 1) : null;
      const own: Record<string, string> = {};
      for (const [k, v] of Object.entries(m.textures ?? {})) own[k] = typeof v === "string" ? v : v.sprite;
      out = {
        elements: m.elements ?? parent?.elements ?? [],
        textures: { ...(parent?.textures ?? {}), ...own },
      };
    }
    this.resolved.set(key, out);
    return out;
  }

  /** Follows "#var" references to a texture name (null if unresolved or not a block texture). */
  private texture(ref: string, textures: Record<string, string>): string | null {
    // With or without the "#": heavy_core's faces say "all".
    let r = !ref.startsWith("#") && ref in textures ? `#${ref}` : ref;
    for (let i = 0; i < 16 && r.startsWith("#"); i++) r = textures[r.slice(1)] ?? "";
    return r && !r.startsWith("#") ? textureName(r) : null;
  }

  /** Elements of a model in the engine's format (empty if the model has no geometry). */
  elements(name: string): ModelElement[] {
    const m = this.resolve(name);
    if (!m) return [];
    const out: ModelElement[] = [];
    for (const e of m.elements) {
      const faces: Partial<Record<FaceName, ModelFace>> = {};
      for (const f of FACES) {
        const jf = e.faces[f];
        if (!jf) continue;
        const tex = this.texture(jf.texture, m.textures);
        if (!tex) continue;
        faces[f] = {
          tex,
          uv: jf.uv,
          rot: jf.rotation,
          tint: jf.tintindex !== undefined,
          cull: (jf.cullface === "bottom" ? "down" : jf.cullface === "top" ? "up" : (jf.cullface as FaceName | undefined)) ?? null,
        };
      }
      if (!Object.keys(faces).length) continue;
      const el: ModelElement = { from: e.from, to: e.to, faces };
      if (e.rotation) {
        const r = e.rotation;
        el.rotation = r.axis ? { origin: r.origin, axis: r.axis, angle: r.angle ?? 0, rescale: r.rescale } : { origin: r.origin, x: r.x, y: r.y, z: r.z };
      }
      if (e.shade === false) el.shade = false;
      if (e.shade_direction_override) el.shadeDir = e.shade_direction_override as FaceName;
      out.push(el);
    }
    return out;
  }

  /** Baked quads for one model reference (cached). */
  quadsFor(ref: ModelRef): BakedQuad[] {
    const key = `${modelKey(ref.model)}|${ref.x ?? 0}|${ref.y ?? 0}|${ref.uvlock ? 1 : 0}`;
    let q = this.baked.get(key);
    if (!q) this.baked.set(key, (q = bakeModel(this.elements(ref.model), { x: ref.x, y: ref.y, uvlock: ref.uvlock })));
    return q;
  }

  /**
   * Appearance of a block state: the quads of the first choice of each selector (icons, texture
   * names), every selector as weighted options (picked per position when drawn), and when every
   * choice is a full cube, its faces as (texture, transform) per variant for the merged-face path.
   * null when the game draws the block in code (no model geometry).
   */
  blockState(
    block: string,
    props: Readonly<Record<string, string>> | null,
  ): { quads: BakedQuad[]; parts: BakedQuad[][]; slots: Array<{ weighted: boolean; options: Array<{ weight: number; quads: BakedQuad[] }> }>; cubeVariants: Array<{ weight: number; faces: Array<{ tex: string; uv: number }> }> | null } | null {
    const sel = modelSlots(this.data, block, props);
    if (!sel.length) return null;
    const slots = sel.map((sl) => ({ weighted: sl.weighted, options: sl.refs.map((r) => ({ weight: r.weight ?? 1, quads: this.quadsFor(r) })) }));
    const parts = slots.map((sl) => sl.options[0].quads);
    // The same array for the same model combination, so states can share it.
    let quads: BakedQuad[];
    if (parts.length === 1) quads = parts[0];
    else {
      const key = sel.map((sl) => { const r = sl.refs[0]; return `${modelKey(r.model)}|${r.x ?? 0}|${r.y ?? 0}|${r.uvlock ? 1 : 0}`; }).join("+");
      let q = this.combined.get(key);
      if (!q) this.combined.set(key, (q = parts.flat()));
      quads = q;
    }
    if (!quads.length) return null;
    let cubeVariants: Array<{ weight: number; faces: Array<{ tex: string; uv: number }> }> | null = null;
    if (slots.length === 1) {
      const faces = slots[0].options.map((o) => cubeFacesFromQuads(o.quads));
      if (faces.every(Boolean)) cubeVariants = slots[0].options.map((o, i) => ({ weight: o.weight, faces: faces[i]! }));
    }
    return { quads, parts, slots, cubeVariants };
  }
}
