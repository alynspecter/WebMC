/** Offline movement stress test against fences and slabs with the real block table. */
import { ChunkStore, ChunkColumn, buildServerRegistry, buildBlockShapes, BLOCK_STATES, BLOCK_DEFINITIONS, BLOCK_IDS, PlayerMovement, AABB, collides } from "../../packages/engine/src/index";
const reg = buildServerRegistry(BLOCK_STATES);
const shapes = buildBlockShapes(reg);
const store = new ChunkStore();
for (let cx = -1; cx <= 1; cx++) for (let cz = -1; cz <= 1; cz++) store.addColumn(new ChunkColumn(cx, cz));
const stone = BLOCK_DEFINITIONS[BLOCK_IDS.stone].defaultState;
const fenceState = (n: boolean, s: boolean, e: boolean, w: boolean) => {
  const d = BLOCK_DEFINITIONS[BLOCK_IDS.oak_fence];
  for (let id = d.firstState; id < d.firstState + d.stateCount; id++) {
    const p = BLOCK_STATES[id][1]!;
    if (p.north === String(n) && p.south === String(s) && p.east === String(e) && p.west === String(w) && p.waterlogged === "false") return id;
  }
  throw new Error("no fence state");
};
for (let x = -8; x < 8; x++) for (let z = -8; z < 8; z++) store.setBlock(x, 63, z, stone);
// A fence line along x at z = 0 (connected east-west) and a corner post.
for (let x = -3; x <= 3; x++) store.setBlock(x, 64, 0, fenceState(false, false, x < 3, x > -3));
const topSlab = BLOCK_DEFINITIONS[BLOCK_IDS.oak_slab];
const topSlabId = topSlab.firstState; // type=top, waterlogged=true? find top/false
let slabTop = topSlab.firstState;
for (let id = topSlab.firstState; id < topSlab.firstState + topSlab.stateCount; id++) if (BLOCK_STATES[id][1]!.type === "top" && BLOCK_STATES[id][1]!.waterlogged === "false") slabTop = id;
void topSlabId;
// Low ceiling of top slabs at y 65 over x 5..7 (player can only crouch under it), with an edge at y 63 ending at x=7.
for (let x = 5; x <= 7; x++) for (let z = -2; z <= 2; z++) store.setBlock(x, 65, z, slabTop);
const shrink = (b: InstanceType<typeof AABB>) => new AABB(b.minX + 1e-4, b.minY + 1e-4, b.minZ + 1e-4, b.maxX - 1e-4, b.maxY - 1e-4, b.maxZ - 1e-4);
let bad = 0;
const run = (sx: number, sz: number, yaw: number, ticks: number, sneakFor = 0) => {
  const p = new PlayerMovement(shapes, () => false);
  p.setPosition(sx, 64, sz);
  p.yaw = yaw;
  for (let t = 0; t < ticks; t++) {
    p.tick(store, { forward: 1, strafe: 0, jump: t % 17 === 0, sneak: t < sneakFor, sprint: t % 2 === 0 });
    const vals = [p.x, p.y, p.z];
    if (vals.some((v) => !Number.isFinite(v))) { console.log("NON-FINITE", { sx, sz, yaw, t, vals }); bad++; return; }
    if (collides(store, shapes, shrink(p.box()))) { console.log("INSIDE BLOCK", { sx, sz, yaw, t, pos: vals.map((v) => v.toFixed(4)), sneaking: p.sneaking }); bad++; return; }
  }
};
for (let yaw = 0; yaw < 360; yaw += 15) for (const sx of [-0.5, 0.3, 0.5, 2.7]) for (const sz of [-1.5, 1.5]) run(sx, sz, yaw, 80);
// Sneak under the slab ceiling near the edge, then release sneak.
for (let yaw = 0; yaw < 360; yaw += 30) run(6.5, 0.5, yaw, 60, 30);
console.log("problems:", bad);
