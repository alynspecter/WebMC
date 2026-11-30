import { UNLOADED_BLOCK } from "../blocks/registry";
import type { BlockAccess } from "../world/chunkStore";
import { AABB } from "./aabb";

/**
 * Per-block collision shapes. Stage 1 knows full cubes; non-cube shapes (slabs, stairs, fences)
 * get their real boxes in Stage 3. Unloaded columns and below-world are solid so the player can't
 * fall into chunks the server has not sent yet.
 */
export interface CollisionShapes {
  /** Boxes in block-local [0,1] coordinates, or null for no collision. */
  boxesFor(id: number): readonly AABB[] | null;
}

const FULL = [new AABB(0, 0, 0, 1, 1, 1)];

export function solidTableShapes(solid: Uint8Array): CollisionShapes {
  return {
    boxesFor(id) {
      if (id === UNLOADED_BLOCK) return FULL;
      return solid[id] === 1 ? FULL : null;
    },
  };
}

export function collectBoxes(world: BlockAccess, shapes: CollisionShapes, area: AABB): AABB[] {
  const out: AABB[] = [];
  const x0 = Math.floor(area.minX), x1 = Math.floor(area.maxX - 1e-7);
  const y0 = Math.floor(area.minY) - 1, y1 = Math.floor(area.maxY - 1e-7); // -1: tall shapes (fences) reach up
  const z0 = Math.floor(area.minZ), z1 = Math.floor(area.maxZ - 1e-7);
  for (let y = y0; y <= y1; y++)
    for (let z = z0; z <= z1; z++)
      for (let x = x0; x <= x1; x++) {
        const boxes = shapes.boxesFor(world.getBlock(x, y, z));
        if (!boxes) continue;
        for (const b of boxes) {
          const wb = b.offset(x, y, z);
          if (wb.intersects(area)) out.push(wb);
        }
      }
  if (world.extraBoxes) for (const b of world.extraBoxes(area)) if (b.intersects(area)) out.push(b);
  return out;
}

export interface MoveResult {
  dx: number;
  dy: number;
  dz: number;
  collidedX: boolean;
  collidedY: boolean;
  collidedZ: boolean;
  /** Box landed on something while moving down. */
  onGround: boolean;
  box: AABB;
}

/**
 * Moves `box` by (dx,dy,dz) against world collision, resolving Y first, then the larger
 * horizontal axis first (as the vanilla client does).
 */
export function moveBox(world: BlockAccess, shapes: CollisionShapes, box: AABB, dx: number, dy: number, dz: number): MoveResult {
  const boxes = collectBoxes(world, shapes, box.expandTowards(dx, dy, dz));
  let b = box;
  let ry = dy;
  for (const o of boxes) ry = b.clipY(o, ry);
  b = b.offset(0, ry, 0);
  let rx = dx;
  let rz = dz;
  const xFirst = Math.abs(dx) >= Math.abs(dz);
  if (xFirst) {
    for (const o of boxes) rx = b.clipX(o, rx);
    b = b.offset(rx, 0, 0);
    for (const o of boxes) rz = b.clipZ(o, rz);
    b = b.offset(0, 0, rz);
  } else {
    for (const o of boxes) rz = b.clipZ(o, rz);
    b = b.offset(0, 0, rz);
    for (const o of boxes) rx = b.clipX(o, rx);
    b = b.offset(rx, 0, 0);
  }
  return {
    dx: rx,
    dy: ry,
    dz: rz,
    collidedX: rx !== dx,
    collidedY: ry !== dy,
    collidedZ: rz !== dz,
    onGround: dy < 0 && ry !== dy,
    box: b,
  };
}

/** True if any collision box intersects `box`. */
export function collides(world: BlockAccess, shapes: CollisionShapes, box: AABB): boolean {
  return collectBoxes(world, shapes, box).length > 0;
}
