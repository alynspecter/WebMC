/**
 * Entity models extracted from the player's game JAR (assets/models/entity_layers.json, written
 * by the bridge's importer) turned into this engine's EntityModel format, and registered for the
 * entity types that have no hand-made model yet.
 *
 * The extracted part trees use the same model space as the hand-made ones (pixels, y down, pivot +
 * Z·Y·X rotation), and part names are the game's ("head", "right_hind_leg", ...), which map onto
 * the roles the generic walk and look animation drives.
 */
import { LOOKS, MODELS, type Cube, type EntityLook, type EntityModel, type Part, type Role } from "./models";

interface LayerCube {
  o: [number, number, number];
  s: [number, number, number];
  uv: [number, number];
  mirror?: boolean;
  grow?: [number, number, number];
  ts?: [number, number];
  faces?: number[];
}
interface LayerPart {
  name: string;
  pose: number[];
  cubes: LayerCube[];
  children: LayerPart[];
}
export interface EntityLayersFile {
  version: number;
  layers: Record<string, { tex: [number, number]; parts: LayerPart[] }>;
}

/** The game's part names → animation roles. */
const ROLE_BY_NAME: Record<string, Role> = {
  head: "head",
  body: "body",
  right_arm: "armR",
  left_arm: "armL",
  right_leg: "legR",
  left_leg: "legL",
  right_front_leg: "legFR",
  left_front_leg: "legFL",
  right_hind_leg: "legBR",
  left_hind_leg: "legBL",
  right_wing: "wingR",
  left_wing: "wingL",
  tail: "tail",
};

function toPart(p: LayerPart): Part {
  const [x = 0, y = 0, z = 0, xr = 0, yr = 0, zr = 0, xs = 1, ys = 1, zs = 1] = p.pose;
  const part: Part = {
    at: [x, y, z],
    cubes: p.cubes.map((c): Cube => ({ o: c.o, s: c.s, uv: c.uv, mirror: c.mirror, grow: c.grow, faces: c.faces, ts: c.ts })),
  };
  if (xr || yr || zr) part.rot = [xr, yr, zr];
  if (xs !== 1 || ys !== 1 || zs !== 1) part.scale = [xs, ys, zs];
  const role = ROLE_BY_NAME[p.name];
  if (role) part.role = role;
  if (p.children.length) part.children = p.children.map(toPart);
  return part;
}

/** One extracted layer as an EntityModel. */
export function layerModel(layer: EntityLayersFile["layers"][string]): EntityModel {
  return { parts: layer.parts.map(toPart), texW: layer.tex[0], texH: layer.tex[1] };
}

/** Entity type → layer, where the layer is not simply "<type>#main". */
const LAYER_OF: Record<string, string> = {
  tropical_fish: "tropical_fish_small#main",
  pufferfish: "pufferfish_big#main",
  bamboo_raft: "boat/bamboo#main",
  bamboo_chest_raft: "chest_boat/bamboo#main",
};

/** Entity type → texture (under textures/entity, without .png), where the usual guesses fail. */
const TEXTURE_OF: Record<string, string> = {
  ender_dragon: "enderdragon/dragon",
  rabbit: "rabbit/rabbit_brown",
  frog: "frog/frog_temperate",
  parrot: "parrot/parrot_red_blue",
  elder_guardian: "guardian/guardian_elder",
  vex: "illager/vex",
  ravager: "illager/ravager",
  zoglin: "hoglin/zoglin",
  pufferfish: "fish/pufferfish",
  tropical_fish: "fish/tropical_a",
  giant: "zombie/zombie",
  armor_stand: "armorstand/armorstand",
  sulfur_cube: "sulfur_cube/sulfur_cube_outer",
  happy_ghast: "ghast/happy_ghast",
  minecart: "minecart/minecart",
  chest_minecart: "minecart/minecart",
  furnace_minecart: "minecart/minecart",
  hopper_minecart: "minecart/minecart",
  tnt_minecart: "minecart/minecart",
  spawner_minecart: "minecart/minecart",
  command_block_minecart: "minecart/minecart",
};

/** Renderer scale for the few mobs drawn larger than their model (ghast, giant, elder guardian). */
const SCALE_OF: Record<string, number> = { ghast: 4.5, giant: 6, elder_guardian: 2.35, happy_ghast: 4 };

/** Model size in blocks (max width over x/z, height) from its cubes, for hit boxes and labels. */
function modelExtent(model: EntityModel): { w: number; h: number } {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  const walk = (p: Part, ox: number, oy: number, oz: number) => {
    const ax = ox + p.at[0], ay = oy + p.at[1], az = oz + p.at[2];
    for (const c of p.cubes) {
      minX = Math.min(minX, ax + c.o[0]); maxX = Math.max(maxX, ax + c.o[0] + c.s[0]);
      minY = Math.min(minY, ay + c.o[1]); maxY = Math.max(maxY, ay + c.o[1] + c.s[1]);
      minZ = Math.min(minZ, az + c.o[2]); maxZ = Math.max(maxZ, az + c.o[2] + c.s[2]);
    }
    for (const ch of p.children ?? []) walk(ch, ax, ay, az);
  };
  for (const p of model.parts) walk(p, 0, 0, 0);
  if (!Number.isFinite(minX)) return { w: 0.6, h: 1 };
  return { w: Math.max(0.25, Math.min(4, Math.max(maxX - minX, maxZ - minZ) / 16)), h: Math.max(0.25, Math.min(6, (maxY - minY) / 16)) };
}

/** Texture for an entity type among the imported entity textures (null if none found). */
export function entityTextureFor(type: string, available: ReadonlySet<string>): string | null {
  const want = TEXTURE_OF[type];
  if (want && available.has(want)) return want;
  for (const c of [`${type}/${type}`, type]) if (available.has(c)) return c;
  // Boats: "oak_boat" → boat/oak, "oak_chest_boat" → chest_boat/oak.
  const boat = /^(.*?)_(chest_)?(boat|raft)$/.exec(type);
  if (boat) {
    const c = `${boat[2] ? "chest_boat" : "boat"}/${boat[1]}`;
    if (available.has(c)) return c;
  }
  // Otherwise the first texture in a folder named after the type.
  for (const t of available) if (t.startsWith(`${type}/`)) return t;
  return null;
}

/**
 * Registers extracted models for every entity type that has no hand-made model (a "box" look or
 * none). Hand-made models stay: they match the extracted geometry and carry extra rendering logic.
 * Returns the entity types that got an extracted model.
 */
export function registerLayerModels(file: EntityLayersFile, entityTypes: readonly string[], entityTextures: ReadonlySet<string>): string[] {
  const added: string[] = [];
  for (const full of entityTypes) {
    const type = full.replace(/^minecraft:/, "");
    const current = LOOKS[type];
    const babyLayer = file.layers[`${type}_baby#main`];
    if (babyLayer) MODELS[`layer:${type}_baby#main`] ??= layerModel(babyLayer);
    if (current && current.model !== "box") {
      if (babyLayer) current.baby = `layer:${type}_baby#main`;
      continue;
    }
    const boat = /^(.*?)_(chest_)?(boat|raft)$/.exec(type);
    const layerName = LAYER_OF[type] ?? (boat && boat[3] === "boat" ? `${boat[2] ? "chest_boat" : "boat"}/${boat[1]}#main` : `${type}#main`);
    const layer = file.layers[layerName];
    if (!layer) continue;
    const key = `layer:${layerName}`;
    const model = (MODELS[key] ??= layerModel(layer));
    const scale = SCALE_OF[type];
    const ext = modelExtent(model);
    const look: EntityLook = {
      model: key,
      texture: current?.texture && entityTextures.has(current.texture) ? current.texture : entityTextureFor(type, entityTextures),
      color: current?.color ?? [150, 150, 150],
      width: current && current.model !== "box" ? current.width : ext.w * (scale ?? 1),
      height: current && current.model !== "box" ? current.height : ext.h * (scale ?? 1),
      scale,
      baby: babyLayer ? `layer:${type}_baby#main` : undefined,
    };
    LOOKS[type] = look;
    added.push(type);
  }
  return added;
}
