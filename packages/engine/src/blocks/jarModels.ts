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

/** Model references for a block state (empty if the block has no blockstate file). */
export function modelRefs(data: JarBlockData, block: string, props: Readonly<Record<string, string>> | null): ModelRef[] {
  const bs = data.blockstates[block];
  if (!bs) return [];
  const p = props ?? {};
  if (bs.variants) {
    for (const [key, ref] of Object.entries(bs.variants)) if (propsMatch(key, p)) return [pick(ref)];
    return [];
  }
  return (bs.multipart ?? []).filter((part) => condMatches(part.when, p)).map((part) => pick(part.apply));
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
    let r = ref;
    for (let i = 0; i < 16 && r.startsWith("#"); i++) r = textures[r.slice(1)] ?? "";
    return r ? textureName(r) : null;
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
   * Appearance of a block state: its quads, and when it is a plain unrotated full cube with one
   * texture per face, those six textures (west, east, down, up, north, south) so it can keep the
   * merged-face path. null when the game draws the block in code (no model geometry).
   */
  blockState(block: string, props: Readonly<Record<string, string>> | null): { quads: BakedQuad[]; parts: BakedQuad[][]; cubeFaces: string[] | null } | null {
    const refs = modelRefs(this.data, block, props);
    if (!refs.length) return null;
    // The same array for the same model combination, so states can share it (render table dedup).
    let quads: BakedQuad[];
    if (refs.length === 1) quads = this.quadsFor(refs[0]);
    else {
      const key = refs.map((r) => `${modelKey(r.model)}|${r.x ?? 0}|${r.y ?? 0}|${r.uvlock ? 1 : 0}`).join("+");
      let q = this.combined.get(key);
      if (!q) this.combined.set(key, (q = refs.flatMap((r) => this.quadsFor(r))));
      quads = q;
    }
    if (!quads.length) return null;
    return { quads, parts: refs.map((r) => this.quadsFor(r)), cubeFaces: refs.length === 1 ? this.plainCube(refs[0]) : null };
  }

  /** Six face textures if the reference is one full-block element, unrotated, default UVs, all faces culled. */
  private plainCube(ref: ModelRef): string[] | null {
    if (ref.x || ref.y) return null;
    const els = this.elements(ref.model);
    if (els.length !== 1) return null;
    const e = els[0];
    if (e.rotation || e.from.some((v) => v !== 0) || e.to.some((v) => v !== 16)) return null;
    const order: FaceName[] = ["west", "east", "down", "up", "north", "south"];
    const out: string[] = [];
    for (const f of order) {
      const face = e.faces[f];
      if (!face || face.rot || face.cull !== f) return null;
      if (face.uv && (face.uv[0] !== 0 || face.uv[1] !== 0 || face.uv[2] !== 16 || face.uv[3] !== 16)) return null;
      out.push(face.tex);
    }
    return out;
  }
}
