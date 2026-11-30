import { readFileSync } from "node:fs";
import { BLOCK_DEFINITIONS } from "../../packages/engine/src/data/blockDefs";
const tags = JSON.parse(readFileSync("tools/live/data/tags.json", "utf8"))["minecraft:block"] as Record<string, number[]>;
const names = BLOCK_DEFINITIONS.map((b) => b.name);
const C = "white|orange|magenta|light_blue|yellow|lime|pink|gray|light_gray|cyan|purple|blue|brown|green|red|black";
const LIVE = "(tube|brain|bubble|fire|horn)";
const rules: Record<string, RegExp> = {
  wool: new RegExp(`^(${C})_wool$`), wool_carpets: new RegExp(`^(${C})_carpet$`), beds: /_bed$/, banners: /_banner$/,
  candles: /^(.*_)?candle$/, candle_cakes: /candle_cake$/, shulker_boxes: /shulker_box$/, anvil: /anvil$/,
  terracotta: new RegExp(`^((${C})_)?terracotta$`), coral_blocks: new RegExp(`^${LIVE}_coral_block$`),
  wall_corals: new RegExp(`^${LIVE}_coral_wall_fan$`), coral_plants: new RegExp(`^${LIVE}_coral$`),
  slabs: /_slab$/, stairs: /_stairs$/, walls: /_wall$/, doors: /_door$/, trapdoors: /_trapdoor$/, fences: /_fence$/,
  fence_gates: /_fence_gate$/, buttons: /_button$/, pressure_plates: /_pressure_plate$/,
  standing_signs: /^(?!.*(wall|hanging)).*_sign$/, wall_signs: /^(?!.*hanging).*_wall_sign$/,
  ceiling_hanging_signs: /^(?!.*wall).*_hanging_sign$/, wall_hanging_signs: /_wall_hanging_sign$/,
  flower_pots: /^(potted_.*|flower_pot)$/, rails: /^(powered_|detector_|activator_)?rail$/, leaves: /_leaves$/,
  saplings: /(_sapling$|^mangrove_propagule$|^azalea$|^flowering_azalea$)/, ice: /^(ice|packed_ice|blue_ice|frosted_ice)$/,
  cauldrons: /cauldron$/, campfires: /campfire$/, fire: /^(soul_)?fire$/, planks: /_planks$/, wooden_slabs: /^(oak|spruce|birch|jungle|acacia|cherry|dark_oak|pale_oak|mangrove|bamboo|crimson|warped)_slab$/,
  wooden_stairs: /^(oak|spruce|birch|jungle|acacia|cherry|dark_oak|pale_oak|mangrove|bamboo|crimson|warped)_stairs$/,
  wooden_doors: /^(oak|spruce|birch|jungle|acacia|cherry|dark_oak|pale_oak|mangrove|bamboo|crimson|warped)_door$/,
  wooden_trapdoors: /^(oak|spruce|birch|jungle|acacia|cherry|dark_oak|pale_oak|mangrove|bamboo|crimson|warped)_trapdoor$/,
  wooden_fences: /^(oak|spruce|birch|jungle|acacia|cherry|dark_oak|pale_oak|mangrove|bamboo|crimson|warped)_fence$/,
  wooden_buttons: /^(oak|spruce|birch|jungle|acacia|cherry|dark_oak|pale_oak|mangrove|bamboo|crimson|warped)_button$/,
  wooden_pressure_plates: /^(oak|spruce|birch|jungle|acacia|cherry|dark_oak|pale_oak|mangrove|bamboo|crimson|warped)_pressure_plate$/,
  iron_ores: /^(deepslate_)?iron_ore$/, gold_ores: /^(deepslate_|nether_)?gold_ore$/, copper_ores: /^(deepslate_)?copper_ore$/,
  coal_ores: /^(deepslate_)?coal_ore$/, diamond_ores: /^(deepslate_)?diamond_ore$/, emerald_ores: /^(deepslate_)?emerald_ore$/,
  lapis_ores: /^(deepslate_)?lapis_ore$/, redstone_ores: /^(deepslate_)?redstone_ore$/, beehives: /^(beehive|bee_nest)$/,
  crimson_stems: /^(stripped_)?crimson_(stem|hyphae)$/, warped_stems: /^(stripped_)?warped_(stem|hyphae)$/,
  bamboo_blocks: /^(stripped_)?bamboo_block$/, nylium: /_nylium$/, wart_blocks: /wart_block$/, portals: /^(nether_portal|end_portal|end_gateway)$/,
  stone_bricks: /^(mossy_|cracked_|chiseled_)?stone_bricks$/, small_flowers: /^(dandelion|torchflower|poppy|blue_orchid|allium|azure_bluet|.*_tulip|oxeye_daisy|cornflower|wither_rose|lily_of_the_valley|open_eyeblossom|closed_eyeblossom)$/,
  sand: /^(sand|red_sand|suspicious_sand)$/, oak_logs: /^(stripped_)?oak_(log|wood)$/, spruce_logs: /^(stripped_)?spruce_(log|wood)$/,
  birch_logs: /^(stripped_)?birch_(log|wood)$/, jungle_logs: /^(stripped_)?jungle_(log|wood)$/, acacia_logs: /^(stripped_)?acacia_(log|wood)$/,
  cherry_logs: /^(stripped_)?cherry_(log|wood)$/, dark_oak_logs: /^(stripped_)?dark_oak_(log|wood)$/, pale_oak_logs: /^(stripped_)?pale_oak_(log|wood)$/,
  mangrove_logs: /^(stripped_)?mangrove_(log|wood)$/, crops: /^(wheat|carrots|potatoes|beetroots|melon_stem|pumpkin_stem|torchflower_crop|pitcher_crop)$/,
  climbable: /^(ladder|vine|scaffolding|weeping_vines|weeping_vines_plant|twisting_vines|twisting_vines_plant|cave_vines|cave_vines_plant)$/,
  shelves: /_shelf$/, copper_chests: /copper_chest$/, lightning_rods: /lightning_rod$/, copper_golem_statues: /copper_golem_statue$/,
  lanterns: /lantern$/, chains: /chain$/, bars: /_bars$/,
};
const anchors = new Map<number, number>(); // my id -> server id
for (const [t, re] of Object.entries(rules)) {
  const srv = tags[`minecraft:${t}`];
  const mine = names.map((n, i) => [n, i] as const).filter(([n]) => re.test(n)).map(([, i]) => i);
  if (!srv) { console.log(`- ${t}: no server tag`); continue; }
  if (srv.length !== mine.length) { console.log(`- ${t}: size server ${srv.length} mine ${mine.length}`); continue; }
  const s = [...srv].sort((a, b) => a - b);
  mine.forEach((m, k) => anchors.set(m, s[k]));
}
const list = [...anchors].sort((a, b) => a[0] - b[0]);
let prev = 0;
for (const [m, s] of list) {
  const off = s - m;
  if (off !== prev) console.log(`offset ${prev} -> ${off} by ${names[m]} (mine ${m}, server ${s})`);
  prev = off;
}
// monotonic violation check
for (let i = 1; i < list.length; i++) if (list[i][1] < list[i - 1][1]) console.log(`ORDER: ${names[list[i - 1][0]]}@${list[i - 1][1]} before ${names[list[i][0]]}@${list[i][1]}`);
console.log("anchored", anchors.size, "of", names.length);
