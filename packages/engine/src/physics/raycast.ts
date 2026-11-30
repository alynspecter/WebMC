import { UNLOADED_BLOCK } from "../blocks/registry";
import type { BlockAccess } from "../world/chunkStore";
import type { AABB } from "./aabb";

export interface RayHit {
  x: number;
  y: number;
  z: number;
  /** Face hit, FACE order: 0 W, 1 E, 2 D, 3 U, 4 N, 5 S. */
  face: number;
  distance: number;
  /** Hit point in world coordinates. */
  px: number;
  py: number;
  pz: number;
  blockId: number;
}

export interface OutlineShapes {
  /** Selection boxes in block-local coordinates, or null if the crosshair passes through. */
  outlineFor(id: number): readonly AABB[] | null;
}

/** Ray vs box (slab method). Returns entry distance and face, or null. */
function rayBox(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, b: AABB, maxT: number): [number, number] | null {
  let tmin = 0, tmax = maxT, face = -1;
  const axes: Array<[number, number, number, number, number, number]> = [
    [ox, dx, b.minX, b.maxX, 0, 1],
    [oy, dy, b.minY, b.maxY, 2, 3],
    [oz, dz, b.minZ, b.maxZ, 4, 5],
  ];
  for (const [o, d, mn, mx, negFace, posFace] of axes) {
    if (Math.abs(d) < 1e-12) {
      if (o < mn || o > mx) return null;
      continue;
    }
    let t1 = (mn - o) / d, t2 = (mx - o) / d;
    let f = negFace;
    if (t1 > t2) {
      [t1, t2] = [t2, t1];
      f = posFace;
    }
    if (t1 > tmin) {
      tmin = t1;
      face = f;
    }
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }
  return face < 0 ? null : [tmin, face];
}

/**
 * Voxel traversal (Amanatides & Woo) from (ox,oy,oz) along unit direction (dx,dy,dz) up to maxDist.
 * Stops at unloaded blocks. Returns the first block whose outline the ray enters.
 */
export function raycastBlocks(world: BlockAccess, shapes: OutlineShapes, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDist: number): RayHit | null {
  let x = Math.floor(ox), y = Math.floor(oy), z = Math.floor(oz);
  const stepX = dx > 0 ? 1 : -1, stepY = dy > 0 ? 1 : -1, stepZ = dz > 0 ? 1 : -1;
  const tDeltaX = dx !== 0 ? Math.abs(1 / dx) : Infinity;
  const tDeltaY = dy !== 0 ? Math.abs(1 / dy) : Infinity;
  const tDeltaZ = dz !== 0 ? Math.abs(1 / dz) : Infinity;
  let tMaxX = dx !== 0 ? (dx > 0 ? x + 1 - ox : ox - x) * tDeltaX : Infinity;
  let tMaxY = dy !== 0 ? (dy > 0 ? y + 1 - oy : oy - y) * tDeltaY : Infinity;
  let tMaxZ = dz !== 0 ? (dz > 0 ? z + 1 - oz : oz - z) * tDeltaZ : Infinity;
  let t = 0;
  for (let i = 0; i < 1024 && t <= maxDist; i++) {
    const id = world.getBlock(x, y, z);
    if (id === UNLOADED_BLOCK) return null;
    const boxes = shapes.outlineFor(id);
    if (boxes) {
      let best: [number, number] | null = null;
      for (const b of boxes) {
        const hit = rayBox(ox, oy, oz, dx, dy, dz, b.offset(x, y, z), maxDist);
        if (hit && (!best || hit[0] < best[0])) best = hit;
      }
      if (best) {
        const [dist, face] = best;
        return { x, y, z, face, distance: dist, px: ox + dx * dist, py: oy + dy * dist, pz: oz + dz * dist, blockId: id };
      }
    }
    if (tMaxX < tMaxY && tMaxX < tMaxZ) {
      t = tMaxX;
      x += stepX;
      tMaxX += tDeltaX;
    } else if (tMaxY < tMaxZ) {
      t = tMaxY;
      y += stepY;
      tMaxY += tDeltaY;
    } else {
      t = tMaxZ;
      z += stepZ;
      tMaxZ += tDeltaZ;
    }
  }
  return null;
}
