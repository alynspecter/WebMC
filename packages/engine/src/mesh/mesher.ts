import { sectionVisibility } from "../render/occlusion";
import { UNLOADED_BLOCK, type RenderTable } from "../blocks/registry";
import { JavaRandom, blockOffset, blockSeed, weightedIndex } from "../blocks/blockRandom";
import { applyUvTransform } from "../blocks/jarModels";

/**
 * Section mesher. Input: an 18^3 padded copy of a 16^3 section (1-block border from neighbors).
 * Output: packed vertices, 4 per quad, 4 x uint32 (16 bytes) per vertex:
 *   w0 = x | y<<16                          positions in 1/256 block, offset by one block (POS_BIAS)
 *   w1 = z | normal<<16 | ao<<24            ao 0..3 (3 = unoccluded)
 *   w2 = u | v<<16                          texture coords in 1/256 block (repeat per block)
 *   w3 = textureLayer | sky << 16 | block << 22   light in quarter levels (0..60), smooth per corner
 *   w4 = tint 0xRRGGBB | mode << 24              biome tint (mode 1 whole texture, 2 overlay pixels only)
 * The mesher itself works in 1/16 block (fractions allowed, so rotated model elements fit).
 * Quads are wound counter-clockwise seen from the front; index pattern per quad: 0,1,2, 0,2,3.
 * Normal codes 0..5 follow FACE order (W,E,D,U,N,S); 6 = non-directional (cross plants).
 */
export const PADDED = 18;
export const PADDED_VOLUME = PADDED * PADDED * PADDED;
export const UNITS = 16;
export const WORDS_PER_VERTEX = 5;
export const WORDS_PER_QUAD = 20;
/** Packed units per 1/16 block, and the offset that keeps slightly negative positions (model parts reaching out of the section) unsigned. */
export const PACK = 16;
export const POS_BIAS = 256;
/** Packed vertex light: sky | block << 6, each in quarter levels (60 = level 15). Default: open sky, no block light. */
export const FULL_LIGHT = 60;
const packLight = (sky4: number, block4: number) => sky4 | (block4 << 6);

const SHAPE_CUBE = 1;
const SHAPE_CROSS = 2;
const SHAPE_LIQUID = 3;
const SHAPE_BOX = 4;
const LAYER_TRANSLUCENT = 2;
const LAYER_INVISIBLE = 3;

export function paddedIndex(x: number, y: number, z: number): number {
  return ((y + 1) * PADDED + (z + 1)) * PADDED + (x + 1);
}

export interface SectionMesh {
  /** Opaque + cutout geometry (drawn with alpha test). */
  opaque: Uint32Array;
  opaqueQuads: number;
  translucent: Uint32Array;
  translucentQuads: number;
  /** Which faces see each other through the section (occlusion culling); see render/occlusion. */
  visibility: Uint8Array;
}

class QuadBuffer {
  data = new Uint32Array(WORDS_PER_QUAD * 64);
  quads = 0;
  /** Tint word written with every vertex (set before emitting a face). */
  tint = 0;

  reserve(): number {
    const need = (this.quads + 1) * WORDS_PER_QUAD;
    if (need > this.data.length) {
      const n = new Uint32Array(this.data.length * 2);
      n.set(this.data);
      this.data = n;
    }
    return this.quads++ * WORDS_PER_QUAD;
  }

  vertex(o: number, x: number, y: number, z: number, normal: number, u: number, v: number, ao: number, layer: number, light = FULL_LIGHT): void {
    const px = Math.round(x * PACK) + POS_BIAS, py = Math.round(y * PACK) + POS_BIAS, pz = Math.round(z * PACK) + POS_BIAS;
    const pu = Math.max(0, Math.round(u * PACK)), pv = Math.max(0, Math.round(v * PACK));
    this.data[o] = (px | (py << 16)) >>> 0;
    this.data[o + 1] = (pz | (normal << 16) | (ao << 24)) >>> 0;
    this.data[o + 2] = (pu | (pv << 16)) >>> 0;
    this.data[o + 3] = (layer | (light << 16)) >>> 0;
    this.data[o + 4] = this.tint;
  }

  result(): Uint32Array {
    return this.data.slice(0, this.quads * WORDS_PER_QUAD);
  }
}

// Axis vectors.
const AXIS: ReadonlyArray<readonly [number, number, number]> = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];

/**
 * `light` (optional): padded 18^3 light, sky << 4 | block per cell. Without it everything is lit
 * as open sky.
 */
export function meshSection(padded: Uint16Array, t: RenderTable, light?: Uint8Array, tints?: Uint32Array, origin: readonly [number, number, number] = [0, 0, 0]): SectionMesh {
  if (padded.length !== PADDED_VOLUME) throw new Error("padded section must be 18^3");
  const [ox, oy, oz] = origin;
  const rand = new JavaRandom();
  // Full-cube variant picked per cell (the game's weighted variants: rotated stone, sand, ...), cached.
  const cellVariant = new Int32Array(4096).fill(-1);
  const variantAt = (id: number, x: number, y: number, z: number): number => {
    const start = t.varStart[id], end = t.varStart[id + 1];
    if (end - start === 1) return start;
    const ci = (y << 8) | (z << 4) | x;
    let v = cellVariant[ci];
    if (v < 0) {
      let total = 0;
      for (let i = start; i < end; i++) total += t.varWeight[i];
      rand.setSeed(blockSeed(ox + x, oy + y - (t.seedBelow[id] ? 1 : 0), oz + z));
      cellVariant[ci] = v = weightedIndex(t.varWeight, start, end, rand.nextInt(total));
    }
    return v;
  };
  const opaqueBuf = new QuadBuffer();
  const transBuf = new QuadBuffer();
  // Translucent liquids go first in the section's translucent list: seen from above, water lies
  // under ice and glass, and with depth writes off the later quads blend over the earlier ones.
  const liquidBuf = new QuadBuffer();

  const isOpaque = (id: number): boolean => id === UNLOADED_BLOCK || t.opaque[id] === 1;
  const occludes = (x: number, y: number, z: number): number => (isOpaque(padded[paddedIndex(x, y, z)]) ? 1 : 0);

  /** Tint word for a texture's tint kind at a padded column (0 = untinted). */
  const tintWord = (kind: number, x: number, z: number): number => {
    if (!kind) return 0;
    const k = kind === 5 ? 0 : kind - 1; // overlay uses the grass colour
    const c = tints ? tints[((z + 1) * 18 + (x + 1)) * 4 + k] : [0x91bd59, 0x77ab2f, 0xa57c4c, 0x3f76e4][k];
    return ((c & 0xffffff) | ((kind === 5 ? 2 : 1) << 24)) >>> 0;
  };
  const maskTint = new Uint32Array(256);
  const mask = new Int32Array(256);
  const maskSky = new Int32Array(256);
  const maskBlock = new Int32Array(256);
  /** Light of a padded cell in quarter levels. */
  const skyAt = (x: number, y: number, z: number) => (light ? (light[paddedIndex(x, y, z)] >> 4) * 4 : 60);
  const blockAt = (x: number, y: number, z: number) => (light ? (light[paddedIndex(x, y, z)] & 15) * 4 : 0);
  /** A cell's own light, packed (boxes, models, plants, liquids). */
  const ownLight = (x: number, y: number, z: number) => packLight(skyAt(x, y, z), blockAt(x, y, z));
  const maskMeta = new Int32Array(256); // texture layer per mask cell (key also encodes it, kept for speed)
  const c = [0, 0, 0];

  for (let dir = 0; dir < 6; dir++) {
    const d = dir >> 1;
    const positive = (dir & 1) === 1;
    const sign = positive ? 1 : -1;
    const u = (d + 1) % 3;
    const v = (d + 2) % 3;
    const n = AXIS[d];
    const eu = AXIS[u];
    const ev = AXIS[v];

    for (let s = 0; s < 16; s++) {
      // 1. Build the face mask for this slice.
      for (let j = 0; j < 16; j++) {
        for (let i = 0; i < 16; i++) {
          c[d] = s;
          c[u] = i;
          c[v] = j;
          const mi = j * 16 + i;
          mask[mi] = 0;
          const id = padded[paddedIndex(c[0], c[1], c[2])];
          if (id === UNLOADED_BLOCK) continue;
          const shape = t.shape[id];
          if (shape !== SHAPE_CUBE) continue; // liquids are meshed per block below
          if (t.slotStart[id + 1] > t.slotStart[id]) continue; // model cubes drawn as quads below
          if (t.layer[id] === LAYER_INVISIBLE) continue;
          const nx = c[0] + n[0] * sign;
          const ny = c[1] + n[1] * sign;
          const nz = c[2] + n[2] * sign;
          const nid = padded[paddedIndex(nx, ny, nz)];
          if (isOpaque(nid)) continue;
          if (nid === id && t.opaque[id] === 0) continue; // glass/leaves self-culling
          const lowered = 0;
          let aoBits = 0xff; // all corners 3
          let skyKey = 0, blockKey = 0;
          {
            aoBits = 0;
            const cu = [-1, 1, 1, -1];
            const cv = [-1, -1, 1, 1];
            for (let k = 0; k < 4; k++) {
              const ux = eu[0] * cu[k], uy = eu[1] * cu[k], uz = eu[2] * cu[k];
              const vx = ev[0] * cv[k], vy = ev[1] * cv[k], vz = ev[2] * cv[k];
              const s1 = occludes(nx + ux, ny + uy, nz + uz);
              const s2 = occludes(nx + vx, ny + vy, nz + vz);
              const cc = occludes(nx + ux + vx, ny + uy + vy, nz + uz + vz);
              const ao = s1 && s2 ? 0 : 3 - (s1 + s2 + cc);
              aoBits |= ao << (k * 2);
              // Smooth light: average of the clear cells among the face cell, the two side cells and
              // the corner cell (the corner only when a side is clear), like vanilla smooth lighting.
              let sky = skyAt(nx, ny, nz) / 4, blk = blockAt(nx, ny, nz) / 4, n = 1;
              if (!s1) { sky += skyAt(nx + ux, ny + uy, nz + uz) / 4; blk += blockAt(nx + ux, ny + uy, nz + uz) / 4; n++; }
              if (!s2) { sky += skyAt(nx + vx, ny + vy, nz + vz) / 4; blk += blockAt(nx + vx, ny + vy, nz + vz) / 4; n++; }
              if (!cc && !(s1 && s2)) { sky += skyAt(nx + ux + vx, ny + uy + vy, nz + uz + vz) / 4; blk += blockAt(nx + ux + vx, ny + uy + vy, nz + uz + vz) / 4; n++; }
              skyKey |= Math.round((sky / n) * 4) << (k * 6);
              blockKey |= Math.round((blk / n) * 4) << (k * 6);
            }
          }
          let layer = t.faceTexture[id * 6 + dir];
          let uvT = 0;
          if (t.varStart[id + 1] > t.varStart[id]) {
            const vi = variantAt(id, c[0], c[1], c[2]);
            layer = t.varFace[vi * 6 + dir];
            uvT = t.varUv[vi * 6 + dir];
          }
          const translucent = t.layer[id] === LAYER_TRANSLUCENT ? 1 : 0;
          mask[mi] = (((((layer * 2 + translucent) * 8 + uvT) * 16 + lowered) * 256 + aoBits) + 1) | 0;
          maskMeta[mi] = layer;
          maskSky[mi] = skyKey;
          maskBlock[mi] = blockKey;
          maskTint[mi] = tintWord(t.faceTint[id * 6 + dir], c[0], c[2]);
        }
      }

      // 2. Greedy-merge equal keys into rectangles.
      for (let j = 0; j < 16; j++) {
        for (let i = 0; i < 16; ) {
          const key = mask[j * 16 + i];
          if (key === 0) {
            i++;
            continue;
          }
          const ks = maskSky[j * 16 + i], kb = maskBlock[j * 16 + i], kt = maskTint[j * 16 + i];
          const same = (m: number) => mask[m] === key && maskSky[m] === ks && maskBlock[m] === kb && maskTint[m] === kt;
          // Translucent faces (ice, glass) are not merged: nearby sections sort translucent quads by
          // their centres, and a large merged ice quad could sort behind the water under it.
          const mergeable = (((key - 1) >> 15) & 1) === 0;
          let w = 1;
          while (mergeable && i + w < 16 && same(j * 16 + i + w)) w++;
          let h = 1;
          outer: while (mergeable && j + h < 16) {
            for (let q = 0; q < w; q++) if (!same((j + h) * 16 + i + q)) break outer;
            h++;
          }
          const raw = key - 1;
          const aoBits = raw & 0xff;
          const lowered = (raw >> 8) & 15;
          const uvT = (raw >> 12) & 7;
          const translucent = (raw >> 15) & 1;
          const layer = maskMeta[j * 16 + i];
          const fb = translucent ? transBuf : opaqueBuf;
          fb.tint = kt;
          emitFace(fb, dir, d, u, v, s, i, j, w, h, aoBits, lowered, layer, ks, kb, uvT);
          for (let hh = 0; hh < h; hh++) for (let ww = 0; ww < w; ww++) mask[(j + hh) * 16 + i + ww] = 0;
          i += w;
        }
      }
    }
  }

  // Cross-shaped plants (two diagonal planes, both windings) and box shapes (slabs, carpets, ...).
  for (let y = 0; y < 16; y++)
    for (let z = 0; z < 16; z++)
      for (let x = 0; x < 16; x++) {
        const id = padded[paddedIndex(x, y, z)];
        if (id === UNLOADED_BLOCK) continue;
        const shape = t.shape[id];
        if (t.water[id] && t.waterId) {
          liquidBuf.tint = tintWord(4, x, z);
          emitLiquid(liquidBuf, padded, t, t.waterId, x, y, z, isOpaque, ownLight(x, y, z), id);
        }
        if (shape === SHAPE_LIQUID) {
          const lb = t.layer[id] === LAYER_TRANSLUCENT ? liquidBuf : opaqueBuf;
          lb.tint = tintWord(t.faceTint[id * 6 + 3], x, z);
          emitLiquid(lb, padded, t, id, x, y, z, isOpaque, ownLight(x, y, z));
          continue;
        }
        if (t.slotStart[id + 1] > t.slotStart[id]) {
          const buf = t.layer[id] === LAYER_TRANSLUCENT ? transBuf : opaqueBuf;
          // The game's random render offset (flowers, grass, bamboo, ...) in 1/16 units.
          let dx = 0, dy = 0, dz = 0;
          if (t.offType[id]) {
            const o = blockOffset(t.offType[id], t.offH[id], t.offV[id], ox + x, oz + z);
            dx = o[0] * UNITS;
            dy = o[1] * UNITS;
            dz = o[2] * UNITS;
          }
          let seeded = false;
          for (let sl = t.slotStart[id]; sl < t.slotStart[id + 1]; sl++) {
            let opt = t.slotOpt[sl];
            const optEnd = t.slotOpt[sl + 1];
            if (t.slotWeighted[sl] && optEnd - opt > 0) {
              // One random per block, seeded like the game, drawn in selector order.
              if (!seeded) {
                rand.setSeed(blockSeed(ox + x, oy + y - (t.seedBelow[id] ? 1 : 0), oz + z));
                seeded = true;
              }
              let total = 0;
              for (let i = opt; i < optEnd; i++) total += t.optWeight[i];
              opt = weightedIndex(t.optWeight, opt, optEnd, rand.nextInt(total));
            }
            for (let k = t.optQuad[opt], end = k + t.optLen[opt]; k < end; k++) {
              buf.tint = tintWord(t.quadMeta[k * 4 + 3], x, z);
              emitModelQuad(buf, padded, t, k, x, y, z, isOpaque, ownLight(x, y, z), dx, dy, dz);
            }
          }
          continue;
        }
        if (shape === SHAPE_BOX) {
          const bb = t.layer[id] === LAYER_TRANSLUCENT ? transBuf : opaqueBuf;
          bb.tint = tintWord(t.faceTint[id * 6 + 3], x, z);
          for (let k = t.boxStart[id]; k < t.boxStart[id + 1]; k++) emitBox(bb, padded, t, id, k, x, y, z, isOpaque, ownLight(x, y, z));
          continue;
        }
        if (shape !== SHAPE_CROSS) continue;
        const layer = t.faceTexture[id * 6 + 4];
        const lt = ownLight(x, y, z);
        opaqueBuf.tint = tintWord(t.faceTint[id * 6 + 4], x, z);
        const X = x * UNITS, Y = y * UNITS, Z = z * UNITS, E = UNITS;
        const planes: Array<[number, number, number, number]> = [
          [X, Z, X + E, Z + E],
          [X, Z + E, X + E, Z],
        ];
        for (const [x0, z0, x1, z1] of planes) {
          for (let side = 0; side < 2; side++) {
            const o = opaqueBuf.reserve();
            const a: [number, number] = side === 0 ? [x0, z0] : [x1, z1];
            const b: [number, number] = side === 0 ? [x1, z1] : [x0, z0];
            const W = WORDS_PER_VERTEX;
            opaqueBuf.vertex(o, a[0], Y, a[1], 6, 0, E, 3, layer, lt);
            opaqueBuf.vertex(o + W, b[0], Y, b[1], 6, E, E, 3, layer, lt);
            opaqueBuf.vertex(o + 2 * W, b[0], Y + E, b[1], 6, E, 0, 3, layer, lt);
            opaqueBuf.vertex(o + 3 * W, a[0], Y + E, a[1], 6, 0, 0, 3, layer, lt);
          }
        }
      }

  return {
    opaque: opaqueBuf.result(),
    opaqueQuads: opaqueBuf.quads,
    translucent: concatQuads(liquidBuf, transBuf),
    translucentQuads: liquidBuf.quads + transBuf.quads,
    visibility: sectionVisibility((x, y, z) => isOpaque(padded[paddedIndex(x, y, z)])),
  };
}

/** Emit one merged face. (i,j) and (w,h) are in the face's (u,v) axes; s is the slice along d. */
function emitFace(
  buf: QuadBuffer,
  dir: number,
  d: number,
  u: number,
  v: number,
  s: number,
  i: number,
  j: number,
  w: number,
  h: number,
  aoBits: number,
  /** Liquid surface drop in 1/16 (0 = full height). */
  lowered: number,
  layer: number,
  /** Corner light (4 x 6 bits, quarter levels), same corner order as the AO bits. */
  skyKey = 0xf3cf3c,
  blockKey = 0,
  /** Texture transform (applyUvTransform code) for game-model cube faces. */
  uvT = 0,
): void {
  const positive = (dir & 1) === 1;
  let plane = (s + (positive ? 1 : 0)) * UNITS;
  if (lowered && dir === 3) plane -= lowered;
  // Corners in (u, v): p0 (i,j) p1 (i+w,j) p2 (i+w,j+h) p3 (i,j+h)
  const cu = [i, i + w, i + w, i];
  const cv = [j, j, j + h, j + h];
  const pos: number[][] = [];
  let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9, minZ = 1e9, maxZ = -1e9;
  for (let k = 0; k < 4; k++) {
    const p = [0, 0, 0];
    p[d] = plane;
    p[u] = cu[k] * UNITS;
    p[v] = cv[k] * UNITS;
    pos.push(p);
  }
  if (lowered && dir !== 2 && dir !== 3) {
    let top = -1;
    for (const p of pos) top = Math.max(top, p[1]);
    for (const p of pos) if (p[1] === top) p[1] -= lowered;
  }
  for (const p of pos) {
    minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]);
    minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]);
    minZ = Math.min(minZ, p[2]); maxZ = Math.max(maxZ, p[2]);
  }
  const ao = [aoBits & 3, (aoBits >> 2) & 3, (aoBits >> 4) & 3, (aoBits >> 6) & 3];
  // Winding: e_u x e_v = e_d, so p0..p3 is CCW seen from +d. Reverse for negative faces.
  let order = positive ? [0, 1, 2, 3] : [0, 3, 2, 1];
  // Pick the triangulation diagonal that keeps AO gradients symmetric.
  if (ao[order[0]] + ao[order[2]] < ao[order[1]] + ao[order[3]]) order = [order[1], order[2], order[3], order[0]];
  const o = buf.reserve();
  // Size of the face's texture rectangle (for transforms within it).
  let tw = 0, th = 0;
  if (uvT) for (const p of pos) {
    const [a, b] = texCoord(dir, p, minX, maxX, maxY, minZ, maxZ);
    tw = Math.max(tw, a);
    th = Math.max(th, b);
  }
  for (let k = 0; k < 4; k++) {
    const p = pos[order[k]];
    let [tu, tv] = texCoord(dir, p, minX, maxX, maxY, minZ, maxZ);
    if (uvT) [tu, tv] = applyUvTransform(uvT, tu, tv, tw, th);
    const c = order[k];
    buf.vertex(o + k * WORDS_PER_VERTEX, p[0], p[1], p[2], dir, tu, tv, ao[c], layer, packLight((skyKey >> (c * 6)) & 63, (blockKey >> (c * 6)) & 63));
  }
}

/**
 * A box-shaped block (1/16 extents from the render table): 6 faces, not merged. A face lying on the
 * block boundary is culled by an opaque neighbor. Texture coordinates are taken relative to the
 * block, so a slab shows the lower half of the texture, like a cut-out of the full block.
 */
function emitBox(buf: QuadBuffer, padded: Uint16Array, t: RenderTable, id: number, boxIndex: number, x: number, y: number, z: number, isOpaque: (id: number) => boolean, light: number): void {
  const b = t.boxes.subarray(boxIndex * 6, boxIndex * 6 + 6);
  const bx = x * UNITS, by = y * UNITS, bz = z * UNITS;
  // Texture shift: texture coordinates are taken as if the box sat at (box - shift).
  const sx = t.boxShift[boxIndex * 4], sy = t.boxShift[boxIndex * 4 + 1], sz = t.boxShift[boxIndex * 4 + 2];
  const rotTop = t.boxShift[boxIndex * 4 + 3] === 1;
  const min = [bx + b[0], by + b[1], bz + b[2]];
  const max = [bx + b[3], by + b[4], bz + b[5]];
  for (let dir = 0; dir < 6; dir++) {
    const d = dir >> 1;
    const positive = (dir & 1) === 1;
    const onBoundary = positive ? b[d + 3] === 16 : b[d] === 0;
    if (onBoundary) {
      const n = [0, 0, 0];
      n[d] = positive ? 1 : -1;
      if (isOpaque(padded[paddedIndex(x + n[0], y + n[1], z + n[2])])) continue;
    }
    const u = (d + 1) % 3;
    const v = (d + 2) % 3;
    const plane = positive ? max[d] : min[d];
    const cu = [min[u], max[u], max[u], min[u]];
    const cv = [min[v], min[v], max[v], max[v]];
    if (cu[0] === cu[1] || cv[0] === cv[2]) continue; // degenerate (zero-thickness) face
    const order = positive ? [0, 1, 2, 3] : [0, 3, 2, 1];
    const layer = t.faceTexture[id * 6 + dir];
    const o = buf.reserve();
    for (let k = 0; k < 4; k++) {
      const p = [0, 0, 0];
      p[d] = plane;
      p[u] = cu[order[k]];
      p[v] = cv[order[k]];
      let [tu, tv] = texCoord(dir, [p[0] - sx, p[1] - sy, p[2] - sz], bx, bx + UNITS, by + UNITS, bz, bz + UNITS);
      if (rotTop && dir >> 1 === 1) [tu, tv] = [tv, UNITS - tu];
      buf.vertex(o + k * WORDS_PER_VERTEX, p[0], p[1], p[2], dir, tu, tv, 3, layer, light);
    }
  }
}

function concatQuads(a: QuadBuffer, b: QuadBuffer): Uint32Array {
  const out = new Uint32Array((a.quads + b.quads) * WORDS_PER_QUAD);
  out.set(a.data.subarray(0, a.quads * WORDS_PER_QUAD));
  out.set(b.data.subarray(0, b.quads * WORDS_PER_QUAD), a.quads * WORDS_PER_QUAD);
  return out;
}

/**
 * A liquid block, as vanilla LiquidBlockRenderer draws it: the surface corners are weighted
 * averages of the heights of the (up to) four cells sharing each corner, so neighbouring cells of
 * different levels meet without steps or gaps; no faces between cells of the same liquid; side
 * faces reach up to the corner heights. Sides and surface are drawn from both sides (seen from
 * inside the liquid too).
 */
function emitLiquid(buf: QuadBuffer, padded: Uint16Array, t: RenderTable, id: number, x: number, y: number, z: number, isOpaque: (id: number) => boolean, light: number, holder = -1): void {
  const at = (dx: number, dy: number, dz: number) => {
    const n = padded[paddedIndex(x + dx, y + dy, z + dz)];
    return dx === 0 && dy === 0 && dz === 0 && holder >= 0 ? holder : n;
  };
  /** The liquid in a cell: itself, still water for waterlogged blocks, or -1. */
  const fluidOf = (n: number) => (n === UNLOADED_BLOCK ? -1 : t.shape[n] === SHAPE_LIQUID ? n : t.water[n] ? t.waterId : -1);
  const same = (n: number) => {
    const f = fluidOf(n);
    return f >= 0 && t.layer[f] === t.layer[id];
  };
  /** Vanilla getHeight: same liquid -> its height (1 with the same liquid above), non-solid -> 0, solid -> -1 (ignored). */
  const height = (dx: number, dz: number): number => {
    const n = at(dx, 0, dz);
    if (same(n)) return same(at(dx, 1, dz)) ? 1 : (UNITS - t.liquidDrop[fluidOf(n)]) / UNITS;
    // "Solid" here is the game's collision-based flag (ice, glass, farmland, leaves count), not opacity.
    return n === UNLOADED_BLOCK || isOpaque(n) || t.legacySolid[n] ? -1 : 0;
  };
  const own = height(0, 0);
  const corner = (dx: number, dz: number): number => {
    const hA = height(dx, 0), hB = height(0, dz);
    if (hA >= 1 || hB >= 1) return 1;
    let sum = 0, weight = 0;
    const add = (h: number) => {
      if (h >= 0.8) { sum += h * 10; weight += 10; } else if (h >= 0) { sum += h; weight += 1; }
    };
    if (hA > 0 || hB > 0) {
      const d = height(dx, dz);
      if (d >= 1) return 1;
      add(d);
    }
    add(own);
    add(hB);
    add(hA);
    return weight ? sum / weight : own;
  };
  const above = at(0, 1, 0);
  const full = own >= 1;
  // Corner heights in 1/16 (NW, SW, SE, NE).
  const hNW = (full ? 1 : corner(-1, -1)) * UNITS, hSW = (full ? 1 : corner(-1, 1)) * UNITS;
  const hSE = (full ? 1 : corner(1, 1)) * UNITS, hNE = (full ? 1 : corner(1, -1)) * UNITS;
  const X = x * UNITS, Y = y * UNITS, Z = z * UNITS, E = UNITS;
  const layer = t.faceTexture[id * 6 + 3];
  const sideLayer = t.faceTexture[id * 6 + 4];
  // The translucent pass draws without face culling, so only opaque liquids (lava) need back faces.
  const backFaces = t.layer[id] !== LAYER_TRANSLUCENT;
  const quad = (pts: number[][], uvs: number[][], normal: number, tex: number, both: boolean) => {
    both = both && backFaces;
    const o = buf.reserve();
    for (let k = 0; k < 4; k++) buf.vertex(o + k * WORDS_PER_VERTEX, pts[k][0], pts[k][1], pts[k][2], normal, uvs[k][0], uvs[k][1], 3, tex, light);
    if (!both) return;
    const r = buf.reserve();
    for (let k = 0; k < 4; k++) {
      const q = 3 - k;
      buf.vertex(r + k * WORDS_PER_VERTEX, pts[q][0], pts[q][1], pts[q][2], normal, uvs[q][0], uvs[q][1], 3, tex, light);
    }
  };
  // Surface (counter-clockwise from above: NW, SW, SE, NE). Level water uses the still texture;
  // sloped water the flowing texture turned to point downhill (vanilla LiquidBlockRenderer UVs,
  // scaled so one block shows the whole 16x16 layer; +16 keeps the packed UVs positive).
  if (!same(above) && !(isOpaque(above) && full)) {
    const fx = hNW + hSW - (hNE + hSE), fz = hNW + hNE - (hSW + hSE);
    const pts = [[X, Y + hNW, Z], [X, Y + hSW, Z + E], [X + E, Y + hSE, Z + E], [X + E, Y + hNE, Z]];
    if (Math.abs(fx) < 0.05 && Math.abs(fz) < 0.05) quad(pts, [[0, 0], [0, E], [E, E], [E, 0]], 3, layer, true);
    else {
      const ang = Math.atan2(fz, fx) - Math.PI / 2;
      const s19 = Math.sin(ang) * 0.25, c20 = Math.cos(ang) * 0.25;
      const uv = (a: number, b: number) => [24 + 32 * a, 24 + 32 * b];
      quad(pts, [uv(-c20 - s19, -c20 + s19), uv(-c20 + s19, c20 + s19), uv(c20 + s19, c20 - s19), uv(c20 - s19, -c20 - s19)], 3, sideLayer, true);
    }
  }
  // Bottom.
  const below = at(0, -1, 0);
  if (!same(below) && !isOpaque(below)) quad([[X, Y, Z + E], [X, Y, Z], [X + E, Y, Z], [X + E, Y, Z + E]], [[0, 0], [0, E], [E, E], [E, 0]], 2, layer, false);
  // Sides: [dx, dz, normal, corners seen from outside (top-left, bottom-left, bottom-right, top-right) as [x, z, top height]].
  const sides: Array<[number, number, number, Array<[number, number, number]>]> = [
    [0, -1, 4, [[X + E, Z, hNE], [X + E, Z, 0], [X, Z, 0], [X, Z, hNW]]],
    [0, 1, 5, [[X, Z + E, hSW], [X, Z + E, 0], [X + E, Z + E, 0], [X + E, Z + E, hSE]]],
    [-1, 0, 0, [[X, Z, hNW], [X, Z, 0], [X, Z + E, 0], [X, Z + E, hSW]]],
    [1, 0, 1, [[X + E, Z + E, hSE], [X + E, Z + E, 0], [X + E, Z, 0], [X + E, Z, hNE]]],
  ];
  for (const [dx, dz, normal, c] of sides) {
    const n = at(dx, 0, dz);
    if (same(n) || isOpaque(n)) continue;
    // Against a translucent full block (ice, glass) the water side would only add a second layer.
    if (n !== UNLOADED_BLOCK && t.shape[n] === SHAPE_CUBE && t.layer[n] === LAYER_TRANSLUCENT) continue;
    // Sides sit one packing unit inside the block (vanilla insets them by 0.001) so they don't
    // z-fight with a neighbour's coplanar face (snow layers, slabs).
    const inset = 1 / 16;
    const pts = c.map(([px, pz, h]) => [px - dx * inset, Y + (h === 0 ? 0 : h), pz - dz * inset]);
    // Texture: upright, top of the texture at the block top.
    const uvs = [[0, E - c[0][2]], [0, E], [E, E], [E, E - c[3][2]]];
    quad(pts, uvs, normal, sideLayer, true);
  }
}

/** One baked model quad (positions 1/16 block, UVs in pixels); culled on its block face by an opaque neighbour. */
function emitModelQuad(buf: QuadBuffer, padded: Uint16Array, t: RenderTable, k: number, x: number, y: number, z: number, isOpaque: (id: number) => boolean, light: number, dx = 0, dy = 0, dz = 0): void {
  const cull = t.quadMeta[k * 4 + 2];
  if (cull >= 0) {
    const d = cull >> 1, s = cull & 1 ? 1 : -1;
    const n = [0, 0, 0];
    n[d] = s;
    if (isOpaque(padded[paddedIndex(x + n[0], y + n[1], z + n[2])])) return;
  }
  const layer = t.quadMeta[k * 4];
  const normal = t.quadMeta[k * 4 + 1];
  const q = k * 20;
  const o = buf.reserve();
  for (let i = 0; i < 4; i++) {
    buf.vertex(o + i * WORDS_PER_VERTEX, x * UNITS + t.quadData[q + i * 3] + dx, y * UNITS + t.quadData[q + i * 3 + 1] + dy, z * UNITS + t.quadData[q + i * 3 + 2] + dz, normal, t.quadData[q + 12 + i * 2], t.quadData[q + 13 + i * 2], 3, layer, light);
  }
}

/** Texture coordinates (1/16 units) so that textures stay upright and unmirrored on every face. */
function texCoord(dir: number, p: number[], minX: number, maxX: number, maxY: number, minZ: number, maxZ: number): [number, number] {
  switch (dir) {
    case 0: return [p[2] - minZ, maxY - p[1]]; // west: viewer looks +X, right = +Z
    case 1: return [maxZ - p[2], maxY - p[1]]; // east: right = -Z
    case 4: return [maxX - p[0], maxY - p[1]]; // north: viewer looks +Z, right = -X
    case 5: return [p[0] - minX, maxY - p[1]]; // south: right = +X
    default: return [p[0] - minX, p[2] - minZ]; // up / down
  }
}

/** Unpack a vertex for tests and debugging. */
export function unpackVertex(data: Uint32Array, vertex: number): { x: number; y: number; z: number; normal: number; u: number; v: number; ao: number; layer: number; sky: number; blockLight: number } {
  const o = vertex * WORDS_PER_VERTEX;
  const w0 = data[o], w1 = data[o + 1], w2 = data[o + 2];
  const S = UNITS * PACK;
  return {
    x: ((w0 & 0xffff) - POS_BIAS) / S,
    y: ((w0 >>> 16) - POS_BIAS) / S,
    z: ((w1 & 0xffff) - POS_BIAS) / S,
    normal: (w1 >>> 16) & 0xff,
    ao: (w1 >>> 24) & 0xff,
    u: (w2 & 0xffff) / S,
    v: (w2 >>> 16) / S,
    layer: data[o + 3] & 0xffff,
    sky: ((data[o + 3] >>> 16) & 63) / 4,
    blockLight: ((data[o + 3] >>> 22) & 63) / 4,
  };
}
