import { AABB } from "../physics/aabb";
import { UNLOADED_BLOCK, type BlockRegistry, type Box16 } from "./registry";
import type { CollisionShapes } from "../physics/collision";
import type { OutlineShapes } from "../physics/raycast";

const FULL = [new AABB(0, 0, 0, 1, 1, 1)];
/** Selection box for cross plants (smaller than a full block). */
const PLANT = [new AABB(0.125, 0, 0.125, 0.875, 0.8125, 0.875)];

export interface BlockShapes extends CollisionShapes, OutlineShapes {}

const toAabb = (b: Box16) => new AABB(b[0] / 16, b[1] / 16, b[2] / 16, b[3] / 16, b[4] / 16, b[5] / 16);

/** Collision and outline boxes derived from registry properties (one array per state, shared). */
export function buildBlockShapes(reg: BlockRegistry): BlockShapes {
  const collision: Array<readonly AABB[] | null> = [];
  const outline: Array<readonly AABB[] | null> = [];
  const cache = new Map<string, AABB[]>();
  const boxes = (list: readonly Box16[]): AABB[] => {
    const key = list.map((b) => b.join(",")).join("|");
    let v = cache.get(key);
    if (!v) cache.set(key, (v = key === "0,0,0,16,16,16" ? FULL : list.map(toAabb)));
    return v;
  };
  for (const d of reg.all()) {
    collision[d.id] = d.collision.length ? boxes(d.collision) : null;
    if (!d.targetable) outline[d.id] = null;
    else if (d.shape === "cross") outline[d.id] = PLANT;
    else if (d.shape === "box" && d.outline.length) outline[d.id] = boxes(d.outline.map((b) => [b[0], b[1], b[2], b[3], Math.min(16, b[4]), b[5]] as Box16));
    else outline[d.id] = FULL;
  }
  return {
    boxesFor: (id) => (id === UNLOADED_BLOCK ? FULL : (collision[id] ?? null)),
    outlineFor: (id) => (id === UNLOADED_BLOCK ? null : (outline[id] ?? null)),
  };
}
