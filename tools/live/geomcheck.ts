import { buildServerRegistry, BLOCK_STATES } from "../../packages/engine/src/index";
const reg = buildServerRegistry(BLOCK_STATES);
for (const n of ["end_rod", "nether_portal", "end_portal", "end_portal_frame", "dragon_egg", "brewing_stand", "shelf_mushroom", "red_shrub", "bush"]) {
  const d = reg.all().find((x) => x.block === n);
  console.log(n, d?.shape, d?.layer, d?.quads.length, JSON.stringify(d?.collision));
}
