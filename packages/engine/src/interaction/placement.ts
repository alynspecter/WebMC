import { FACE_NORMALS, isValidY } from "../core/coords";
import type { BlockRegistry } from "../blocks/registry";
import type { BlockAccess } from "../world/chunkStore";
import type { RayHit } from "../physics/raycast";
import type { AABB } from "../physics/aabb";

/** Protocol face numbering (Player Action / Use Item On): 0 -Y, 1 +Y, 2 -Z, 3 +Z, 4 -X, 5 +X. */
const ENGINE_TO_PROTOCOL_FACE = [4, 5, 0, 1, 2, 3];
export function protocolFace(engineFace: number): number {
  return ENGINE_TO_PROTOCOL_FACE[engineFace];
}

export interface PlacementTarget {
  x: number;
  y: number;
  z: number;
}

/**
 * Where a block would be placed when using an item on `hit`, for client-side prediction only. The
 * server decides the real result and corrects the client (see ServerSession reconciliation).
 * Returns null when placement is obviously impossible (out of world, occupied, intersects player).
 */
export function predictPlacement(world: BlockAccess, reg: BlockRegistry, hit: RayHit, placingSolid: boolean, playerBox: AABB): PlacementTarget | null {
  const hitDef = reg.tryGet(hit.blockId);
  let target: PlacementTarget;
  if (hitDef?.replaceable) target = { x: hit.x, y: hit.y, z: hit.z };
  else {
    const n = FACE_NORMALS[hit.face];
    target = { x: hit.x + n[0], y: hit.y + n[1], z: hit.z + n[2] };
  }
  if (!isValidY(target.y)) return null;
  const existing = reg.tryGet(world.getBlock(target.x, target.y, target.z));
  if (!existing || !existing.replaceable) return null;
  if (placingSolid) {
    const b = playerBox;
    const overlaps = b.minX < target.x + 1 && b.maxX > target.x && b.minY < target.y + 1 && b.maxY > target.y && b.minZ < target.z + 1 && b.maxZ > target.z;
    if (overlaps) return null;
  }
  return target;
}

/** Cursor position on the clicked face in block-local [0,1] coordinates (Use Item On). */
export function cursorOnFace(hit: RayHit): [number, number, number] {
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  return [clamp(hit.px - hit.x), clamp(hit.py - hit.y), clamp(hit.pz - hit.z)];
}
