/**
 * Entity model geometry, read from the player's own game JAR at import time (like the textures):
 * the game's LayerDefinitions.createRoots() is run in a small bytecode interpreter
 * (jvm/interp.ts), and the resulting part trees are written as plain JSON to
 * assets/models/entity_layers.json. Nothing here is stored in the repository.
 *
 * JSON layout (model space: pixels, y down, origin 24 px above the feet, like the game's models):
 *   { version, layers: { "<model>#<layer>": { tex: [w, h], parts: Part[] } } }
 *   Part = { name, pose: [x, y, z, xRot, yRot, zRot, xScale, yScale, zScale], cubes: Cube[], children: Part[] }
 *   Cube = { o: [x, y, z], s: [w, h, d], uv: [u, v], mirror?, grow?: [x, y, z], ts?: [u, v], faces?: number[] }
 * Face indices: 0 down, 1 up, 2 west, 3 north, 4 east, 5 south (the game's cube face order).
 */
import { Jvm, JObject, NList, NMap, NSet, NVec3 } from "./jvm/interp";

export const ENTITY_LAYERS_VERSION = 1;

export interface LayerCube {
  o: [number, number, number];
  s: [number, number, number];
  uv: [number, number];
  mirror?: boolean;
  grow?: [number, number, number];
  ts?: [number, number];
  faces?: number[];
}
export interface LayerPart {
  name: string;
  pose: number[];
  cubes: LayerCube[];
  children: LayerPart[];
}
export interface LayerJson {
  tex: [number, number];
  parts: LayerPart[];
}
export interface EntityLayersFile {
  version: number;
  layers: Record<string, LayerJson>;
}

const FACE_INDEX: Record<string, number> = { DOWN: 0, UP: 1, WEST: 2, NORTH: 3, EAST: 4, SOUTH: 5 };
const r4 = (x: unknown) => Math.round(Number(x) * 1e4) / 1e4;

function cubeJson(c: JObject): LayerCube {
  const o = c.fields.origin as NVec3, d = c.fields.dimensions as NVec3;
  const uv = c.fields.texCoord as JObject, ts = c.fields.texScale as JObject | null;
  const g = c.fields.grow as JObject | null;
  const out: LayerCube = { o: [r4(o.x), r4(o.y), r4(o.z)], s: [r4(d.x), r4(d.y), r4(d.z)], uv: [r4(uv.fields.u), r4(uv.fields.v)] };
  if (c.fields.mirror) out.mirror = true;
  if (g && (g.fields.growX || g.fields.growY || g.fields.growZ)) out.grow = [r4(g.fields.growX), r4(g.fields.growY), r4(g.fields.growZ)];
  if (ts && (ts.fields.u !== 1 || ts.fields.v !== 1)) out.ts = [r4(ts.fields.u), r4(ts.fields.v)];
  const vf = c.fields.visibleFaces;
  if (vf instanceof NSet && vf.a.length < 6) out.faces = vf.a.map((f) => FACE_INDEX[String((f as JObject).fields.__name)]).filter((i) => i !== undefined).sort();
  return out;
}

function partJson(name: string, p: JObject): LayerPart {
  const pose = p.fields.partPose as JObject;
  const f = pose.fields;
  const pv = [f.x, f.y, f.z, f.xRot, f.yRot, f.zRot, f.xScale ?? 1, f.yScale ?? 1, f.zScale ?? 1].map(r4);
  // Trailing default scales are dropped to keep the file small.
  while (pv.length > 6 && pv[pv.length - 1] === 1) pv.pop();
  const ch = p.fields.children as NMap;
  return {
    name,
    pose: pv,
    cubes: ((p.fields.cubes as NList).a as JObject[]).map(cubeJson),
    children: ch.k.map((k, i) => partJson(String(k), ch.v[i] as JObject)),
  };
}

/**
 * Runs the game's layer definitions from the JAR's classes. `load` returns a class file's bytes
 * by internal name ("net/minecraft/...") or null.
 */
export function extractEntityLayers(load: (cls: string) => Uint8Array | null): { file: EntityLayersFile; missing: string[]; ms: number } {
  const t0 = Date.now();
  const vm = new Jvm(load);
  const roots = vm.callStatic("net/minecraft/client/model/geom/LayerDefinitions", "createRoots", "()Ljava/util/Map;");
  if (!(roots instanceof NMap)) throw new Error("LayerDefinitions.createRoots did not return a map");
  const layers: Record<string, LayerJson> = {};
  roots.k.forEach((k, i) => {
    if (!(k instanceof JObject)) return;
    const id = vm.str(k.fields.model).replace(/^minecraft:/, "");
    const def = roots.v[i] as JObject;
    const mesh = def.fields.mesh as JObject, mat = def.fields.material as JObject;
    const root = partJson("root", mesh.fields.root as JObject);
    // The root's own pose is identity in practice; keep its cubes as a part if it has any.
    const parts = root.cubes.length ? [root] : root.children;
    layers[`${id}#${String(k.fields.layer)}`] = { tex: [Number(mat.fields.xTexSize), Number(mat.fields.yTexSize)], parts };
  });
  return { file: { version: ENTITY_LAYERS_VERSION, layers }, missing: [...vm.missing.keys()], ms: Date.now() - t0 };
}
