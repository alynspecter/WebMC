/**
 * Block models as element lists, in the same terms as Java Edition block models: cuboids from/to
 * in 1/16 block, per-face texture and UV rectangle (pixels), optional face UV rotation, optional
 * element rotation about one axis, and a whole-model rotation like a blockstate variant's x/y.
 * The models themselves are written by hand per block (see geometry.ts); nothing is read from the
 * game. `bakeModel` turns them into quads for the mesher.
 */
export type V3 = [number, number, number];
export type FaceName = "west" | "east" | "down" | "up" | "north" | "south";
export const FACE_NAMES: readonly FaceName[] = ["west", "east", "down", "up", "north", "south"];

export interface ModelFace {
  tex: string;
  /** [u0, v0, u1, v1] in pixels; default: the element's extent projected on the face (vanilla auto-UV). */
  uv?: [number, number, number, number];
  /** Texture rotation in degrees (0, 90, 180, 270), clockwise like a model face "rotation". */
  rot?: number;
}

export interface ModelElement {
  from: V3;
  to: V3;
  faces: Partial<Record<FaceName, ModelFace>>;
  rotation?: { origin: V3; axis: "x" | "y" | "z"; angle: number; rescale?: boolean };
  /** false: no directional shading (torches, fire), like a model's "shade": false. */
  shade?: boolean;
}

export interface BakedQuad {
  /** 4 corners x (x, y, z) in 1/16 block, counter-clockwise seen from the front. */
  pos: number[];
  /** 4 corners x (u, v) in pixels. */
  uv: number[];
  tex: string;
  /** Shading code: FACE order 0..5, 7 = unshaded. */
  normal: number;
  /** Face direction (FACE order) when the quad lies on that block boundary (culled by an opaque neighbour), else -1. */
  cull: number;
}

/** Corners per face as seen from outside: top-left, bottom-left, bottom-right, top-right. */
function corners(f: FaceName, a: V3, b: V3): V3[] {
  const [x1, y1, z1] = a, [x2, y2, z2] = b;
  switch (f) {
    case "north": return [[x2, y2, z1], [x2, y1, z1], [x1, y1, z1], [x1, y2, z1]];
    case "south": return [[x1, y2, z2], [x1, y1, z2], [x2, y1, z2], [x2, y2, z2]];
    case "west": return [[x1, y2, z1], [x1, y1, z1], [x1, y1, z2], [x1, y2, z2]];
    case "east": return [[x2, y2, z2], [x2, y1, z2], [x2, y1, z1], [x2, y2, z1]];
    case "up": return [[x1, y2, z1], [x1, y2, z2], [x2, y2, z2], [x2, y2, z1]];
    case "down": return [[x1, y1, z2], [x1, y1, z1], [x2, y1, z1], [x2, y1, z2]];
  }
}

/** Vanilla default UVs (BlockElement.uvsByFace). */
function autoUv(f: FaceName, a: V3, b: V3): [number, number, number, number] {
  const [x1, y1, z1] = a, [x2, y2, z2] = b;
  switch (f) {
    case "down": return [x1, 16 - z2, x2, 16 - z1];
    case "up": return [x1, z1, x2, z2];
    case "north": return [16 - x2, 16 - y2, 16 - x1, 16 - y1];
    case "south": return [x1, 16 - y2, x2, 16 - y1];
    case "west": return [z1, 16 - y2, z2, 16 - y1];
    case "east": return [16 - z2, 16 - y2, 16 - z1, 16 - y1];
  }
}

const NORMALS: Record<FaceName, V3> = { west: [-1, 0, 0], east: [1, 0, 0], down: [0, -1, 0], up: [0, 1, 0], north: [0, 0, -1], south: [0, 0, 1] };

function rotateAxis(p: V3, axis: "x" | "y" | "z", deg: number, origin: V3, rescale: boolean): V3 {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r), s = Math.sin(r);
  const k = rescale ? 1 / Math.cos(r) : 1;
  const x = p[0] - origin[0], y = p[1] - origin[1], z = p[2] - origin[2];
  // Right-handed rotation (positive angle counter-clockwise looking down the axis toward the origin).
  if (axis === "x") return [origin[0] + x, origin[1] + (y * c - z * s) * k, origin[2] + (y * s + z * c) * k];
  if (axis === "y") return [origin[0] + (x * c + z * s) * k, origin[1] + y, origin[2] + (-x * s + z * c) * k];
  return [origin[0] + (x * c - y * s) * k, origin[1] + (x * s + y * c) * k, origin[2] + z];
}

/**
 * Whole-model rotation like a blockstate variant: x first, then y, clockwise in 90-degree steps
 * (y = 90 turns north to east), about the block centre.
 */
function rotateModel(p: V3, rx: number, ry: number): V3 {
  let q = p;
  if (rx) q = rotateAxis(q, "x", -rx, [8, 8, 8], false);
  if (ry) q = rotateAxis(q, "y", -ry, [8, 8, 8], false);
  return q;
}

function nearestFace(n: V3): { dir: number; exact: boolean } {
  const ax = Math.abs(n[0]), ay = Math.abs(n[1]), az = Math.abs(n[2]);
  let dir: number;
  let m: number;
  if (ax >= ay && ax >= az) { dir = n[0] < 0 ? 0 : 1; m = ax; }
  else if (ay >= az) { dir = n[1] < 0 ? 2 : 3; m = ay; }
  else { dir = n[2] < 0 ? 4 : 5; m = az; }
  return { dir, exact: m > 0.9999 };
}

export function bakeModel(elements: readonly ModelElement[], rot: { x?: number; y?: number } = {}): BakedQuad[] {
  const out: BakedQuad[] = [];
  const rx = rot.x ?? 0, ry = rot.y ?? 0;
  for (const el of elements) {
    for (const f of FACE_NAMES) {
      const face = el.faces[f];
      if (!face) continue;
      let pts = corners(f, el.from, el.to);
      let n: V3 = NORMALS[f];
      if (el.rotation) {
        const { axis, angle, origin, rescale } = el.rotation;
        pts = pts.map((p) => rotateAxis(p, axis, angle, origin, !!rescale));
        n = rotateAxis(n, axis, angle, [0, 0, 0], false);
      }
      pts = pts.map((p) => rotateModel(p, rx, ry));
      n = rotateModel([n[0] + 8, n[1] + 8, n[2] + 8], rx, ry).map((v) => v - 8) as V3;
      // Clean floating-point noise (e.g. 15.999999 after a 90-degree turn).
      pts = pts.map((p) => p.map((v) => Math.round(v * 1e4) / 1e4) as V3);
      const [u0, v0, u1, v1] = face.uv ?? autoUv(f, el.from, el.to);
      const uvs: Array<[number, number]> = [[u0, v0], [u0, v1], [u1, v1], [u1, v0]];
      const k = (((face.rot ?? 0) / 90) % 4 + 4) % 4;
      const pos: number[] = [];
      const uv: number[] = [];
      for (let i = 0; i < 4; i++) {
        pos.push(...pts[i]);
        uv.push(...uvs[(i + k) % 4]);
      }
      const near = nearestFace(n);
      let cull = -1;
      if (near.exact) {
        const axis = near.dir >> 1, edge = near.dir & 1 ? 16 : 0;
        if (pts.every((p) => p[axis] === edge)) cull = near.dir;
      }
      out.push({ pos, uv, tex: face.tex, normal: el.shade === false ? 7 : near.dir, cull });
    }
  }
  return out;
}

/** All six faces with one texture and auto UVs. */
export function allFaces(tex: string, except: FaceName[] = []): Partial<Record<FaceName, ModelFace>> {
  const o: Partial<Record<FaceName, ModelFace>> = {};
  for (const f of FACE_NAMES) if (!except.includes(f)) o[f] = { tex };
  return o;
}

/**
 * Faces of a cuboid with box-UV layout (entity-model texture: size w x h x d at texture offset
 * u, v), as vanilla ModelPart cubes lay them out, for a model drawn y-up without the entity flip
 * (block entities such as chests). Each face becomes a cropped texture "crop:<path>:x:y:w:h" so it
 * fits one 16x16 texture layer. ModelPart.Cube puts DOWN at (u+d, v), UP at (u+d+w, v), WEST at
 * (u, v+d), NORTH at (u+d, v+d), EAST at (u+d+w, v+d), SOUTH at (u+2d+w, v+d); drawn y-up, every
 * side face shows its region turned 180 degrees.
 */
export function boxUvFaces(path: string, u: number, v: number, w: number, h: number, d: number): Partial<Record<FaceName, ModelFace>> {
  const crop = (x: number, y: number, cw: number, ch: number): string => `crop:${path}:${x}:${y}:${cw}:${ch}`;
  return {
    down: { tex: crop(u + d, v, w, d), uv: [0, 0, w, d] },
    up: { tex: crop(u + d + w, v, w, d), uv: [0, d, w, 0] },
    west: { tex: crop(u, v + d, d, h), uv: [0, 0, d, h], rot: 180 },
    north: { tex: crop(u + d, v + d, w, h), uv: [0, 0, w, h], rot: 180 },
    east: { tex: crop(u + d + w, v + d, d, h), uv: [0, 0, d, h], rot: 180 },
    south: { tex: crop(u + d + w + d, v + d, w, h), uv: [0, 0, w, h], rot: 180 },
  };
}
