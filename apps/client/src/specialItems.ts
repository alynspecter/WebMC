import { buildModel, ENTITY_FLOATS, layerModel, type EntityLayersFile, type EntityModel, type V3 } from "@webcraft/engine";
import type { Def, PaintQuad, TexSource } from "./itemModels";

/**
 * Items the game draws with code instead of a model file ("special" item models): chests, shulker
 * boxes, banners, mob heads, the shield, the conduit, the decorated pot and copper golem statues.
 * They are drawn here from the same entity models the game uses (the layers extracted from the
 * player's JAR into assets/models/entity_layers.json) and their entity textures, placed by the item
 * definition's "transformation" the way the game places them.
 */

/** DyeColor texture colours (banner flags). */
const DYE: Record<string, number> = {
  white: 0xf9fffe, orange: 0xf9801d, magenta: 0xc74ebd, light_blue: 0x3ab3da, yellow: 0xfed83d, lime: 0x80c71f,
  pink: 0xf38baa, gray: 0x474f52, light_gray: 0x9d9d97, cyan: 0x169c9c, purple: 0x8932b8, blue: 0x3c44aa,
  brown: 0x835432, green: 0x5e7c16, red: 0xb02e26, black: 0x1d1d21,
};

/** Head kinds → layer and texture. */
const HEADS: Record<string, [string, string]> = {
  skeleton: ["skeleton_skull#main", "skeleton/skeleton"],
  wither_skeleton: ["wither_skeleton_skull#main", "skeleton/wither_skeleton"],
  zombie: ["zombie_head#main", "zombie/zombie"],
  creeper: ["creeper_head#main", "creeper/creeper"],
  piglin: ["piglin_head#main", "piglin/piglin"],
  dragon: ["dragon_skull#main", "enderdragon/dragon"],
};

const GOLEM_POSE: Record<string, string> = {
  sitting: "copper_golem_sitting#main",
  running: "copper_golem_running#main",
  star: "copper_golem_star#main",
  standing: "copper_golem#main",
};

/** Placement the game's renderer applies itself when the item definition gives no transformation. */
const OWN_TRANSFORM: Record<string, Record<string, unknown>> = {
  copper_golem_statue: { translation: [0.5, 1.5, 0.5] },
  shield: { scale: [1, -1, -1] },
};

const name = (ref: unknown) => String(ref ?? "").replace(/^minecraft:/, "");

/** What one special model draws: entity layers, each with its texture (under textures/entity) and tint. */
function layersOf(m: Def): Array<{ layer: string; tex: string; tint: number | null }> {
  switch (name(m.type)) {
    case "chest":
      return [{ layer: "chest#main", tex: `chest/${name(m.texture) || "normal"}`, tint: null }];
    case "shulker_box":
      return [{ layer: "shulker_box#main", tex: `shulker/${name(m.texture) || "shulker"}`, tint: null }];
    case "banner":
      return [
        { layer: "standing_banner#main", tex: "banner/banner_base", tint: null },
        { layer: "standing_banner#flag", tex: "banner/base", tint: DYE[name(m.color)] ?? 0xffffff },
      ];
    case "head": {
      const h = HEADS[name(m.kind)];
      return h ? [{ layer: h[0], tex: h[1], tint: null }] : [];
    }
    case "player_head":
      return [{ layer: "player_head#main", tex: "player/wide/steve", tint: null }];
    case "shield":
      return [{ layer: "shield#main", tex: "shield/shield_base_nopattern", tint: null }];
    case "conduit":
      return [{ layer: "conduit#shell", tex: "conduit/base", tint: null }];
    case "decorated_pot":
      return [
        { layer: "decorated_pot_base#main", tex: "decorated_pot/decorated_pot_base", tint: null },
        { layer: "decorated_pot_sides#main", tex: "decorated_pot/decorated_pot_side", tint: null },
      ];
    case "copper_golem_statue": {
      const tex = name(m.texture).replace(/^textures\/entity\//, "").replace(/\.png$/, "");
      return [{ layer: GOLEM_POSE[name(m.pose)] ?? "copper_golem#main", tex: tex || "copper_golem/copper_golem", tint: null }];
    }
    default:
      return [];
  }
}

let layers: EntityLayersFile["layers"] | null = null;
const models = new Map<string, EntityModel>();
const textures = new Map<string, { w: number; h: number; px: Uint8ClampedArray }>();

async function loadTexture(path: string): Promise<void> {
  try {
    const r = await fetch(`/textures/entity/${path}.png`);
    if (!r.ok) return;
    const bmp = await createImageBitmap(await r.blob());
    const cv = new OffscreenCanvas(bmp.width, bmp.height);
    const g = cv.getContext("2d")!;
    g.drawImage(bmp, 0, 0);
    textures.set(path, { w: bmp.width, h: bmp.height, px: g.getImageData(0, 0, bmp.width, bmp.height).data });
  } catch {
    // Missing texture: the painter shows the missing-texture checker.
  }
}

/**
 * Loads the entity models and textures the special items of these definitions need. Call once
 * after the item definitions are set; until then special items fall back to their base model.
 */
export async function loadSpecialItems(defs: Record<string, Def>): Promise<void> {
  const file = await fetch("/models/entity_layers.json")
    .then((r) => (r.ok ? (r.json() as Promise<EntityLayersFile>) : null))
    .catch(() => null);
  if (!file) return;
  const wanted = new Set<string>();
  const visit = (d: unknown): void => {
    if (!d || typeof d !== "object") return;
    const o = d as Def;
    if (name(o.type) === "special" && o.model) for (const l of layersOf(o.model as Def)) wanted.add(l.tex);
    for (const v of Object.values(o)) if (v && typeof v === "object") (Array.isArray(v) ? v.forEach(visit) : visit(v));
  };
  for (const d of Object.values(defs)) visit(d);
  await Promise.all([...wanted].map(loadTexture));
  layers = file.layers;
}

export const specialItemsReady = (): boolean => !!layers;

/** Quaternion [x, y, z, w] applied to v. */
function quat(q: number[] | undefined, v: V3): V3 {
  if (!q) return v;
  const [x, y, z, w] = q;
  // v + 2w(q×v) + 2 q×(q×v)
  const cx = y * v[2] - z * v[1], cy = z * v[0] - x * v[2], cz = x * v[1] - y * v[0];
  const dx = y * cz - z * cy, dy = z * cx - x * cz, dz = x * cy - y * cx;
  return [v[0] + 2 * (w * cx + dx), v[1] + 2 * (w * cy + dy), v[2] + 2 * (w * cz + dz)];
}

/** One layer of a special item: positions (blocks, centred), UVs (0..1), face shade, and its texture. */
interface SpecialLayer {
  tex: string;
  tint: number | null;
  /** ENTITY_FLOATS per vertex, 6 vertices (two triangles) per quad: x, y, z, u, v, shade. */
  verts: Float32Array;
}

/**
 * The geometry of a special item in the model space the display transforms expect (blocks,
 * centred): model pixels / 16, then the definition's transformation (translation · left rotation ·
 * scale · right rotation), then the -0.5 the item renderer applies to every model. Null when the
 * special is not known or its models are not loaded.
 */
function specialLayers(special: Def, transform: Def | undefined): SpecialLayer[] | null {
  if (!layers) return null;
  const parts = layersOf(special);
  if (!parts.length) return null;
  // The statue renderer lifts the model (pixels, y down, feet at 0) like an entity's 1.5-block lift;
  // the shield renderer turns its model over itself (scale 1, -1, -1).
  const t: Record<string, unknown> = transform ?? OWN_TRANSFORM[name(special.type)] ?? {};
  const tr = (t.translation as number[] | undefined) ?? [0, 0, 0];
  const sc = (t.scale as number[] | undefined) ?? [1, 1, 1];
  const place = (p: V3): V3 => {
    const r = quat(t.right_rotation as number[] | undefined, p);
    const l = quat(t.left_rotation as number[] | undefined, [r[0] * sc[0], r[1] * sc[1], r[2] * sc[2]]);
    return [l[0] + tr[0] - 0.5, l[1] + tr[1] - 0.5, l[2] + tr[2] - 0.5];
  };
  const out: SpecialLayer[] = [];
  for (const { layer, tex, tint } of parts) {
    const def = layers[layer];
    if (!def) continue;
    let model = models.get(layer);
    if (!model) models.set(layer, (model = layerModel(def)));
    // buildModel gives entity-local blocks (x and y flipped, lifted 1.5); undo that to get model pixels / 16.
    const v = new Float32Array(buildModel(model));
    for (let o = 0; o < v.length; o += ENTITY_FLOATS) {
      const p = place([-v[o], 1.5 - v[o + 1], v[o + 2]]);
      v[o] = p[0];
      v[o + 1] = p[1];
      v[o + 2] = p[2];
    }
    out.push({ tex, tint, verts: v });
  }
  return out;
}

/** The quads of a special item for the inventory painter (see specialLayers). */
export function specialQuads(special: Def, transform: Def | undefined): PaintQuad[] | null {
  const ls = specialLayers(special, transform);
  if (!ls) return null;
  const out: PaintQuad[] = [];
  for (const { tex, tint, verts: v } of ls) {
    const t = textures.get(tex);
    const src: TexSource = { key: `entity/${tex}`, w: t?.w ?? 16, h: t?.h ?? 16, pixels: () => t?.px ?? null };
    for (let i = 0; i < v.length; i += ENTITY_FLOATS * 6) {
      const pos: V3[] = [], uv: Array<[number, number]> = [];
      for (const c of [0, 1, 2, 5]) {
        const o = i + c * ENTITY_FLOATS;
        pos.push([v[o], v[o + 1], v[o + 2]]);
        uv.push([v[o + 3] * src.w, v[o + 4] * src.h]);
      }
      out.push({ pos, uv, tex: src, tint });
    }
  }
  return out;
}

const meshCache = new Map<string, Array<{ verts: Float32Array; tex: string; tint: number | null }> | null>();
/**
 * The meshes of a special item for the 3D renderer (held in a hand, worn, dropped): one per entity
 * texture, vertices in the same centred item space as the other item meshes. Cached per definition.
 */
export function specialMeshes(special: Def, transform: Def | undefined): Array<{ verts: Float32Array; tex: string; tint: number | null }> | null {
  if (!layers) return null;
  const k = JSON.stringify([special, transform ?? null]);
  if (!meshCache.has(k)) meshCache.set(k, specialLayers(special, transform)?.map(({ verts, tex, tint }) => ({ verts, tex, tint })) ?? null);
  return meshCache.get(k)!;
}
