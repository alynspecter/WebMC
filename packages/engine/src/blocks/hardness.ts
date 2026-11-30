/**
 * Block hardness (destroy time) and "needs the correct tool to drop" flags, by block id without
 * namespace. Values are Java Edition's documented hardness values; tool *types* and tiers come
 * from the server's own block tags at runtime (mineable/*, incorrect_for_*_tool), so only these
 * two numbers per block live here.
 */
const EXACT: Record<string, number> = {
  air: 0, cave_air: 0, void_air: 0, light: -1, barrier: -1, bedrock: -1, end_portal: -1, end_gateway: -1, end_portal_frame: -1,
  nether_portal: -1, command_block: -1, chain_command_block: -1, repeating_command_block: -1, structure_block: -1, jigsaw: -1,
  structure_void: 0, moving_piston: -1, reinforced_deepslate: 55, test_block: -1, test_instance_block: -1,
  water: 100, lava: 100, bubble_column: 0,
  // Soils and loose blocks
  grass_block: 0.6, dirt: 0.5, coarse_dirt: 0.5, podzol: 0.5, mycelium: 0.6, rooted_dirt: 0.5, mud: 0.5, farmland: 0.6,
  dirt_path: 0.65, sand: 0.5, red_sand: 0.5, gravel: 0.6, clay: 0.6, soul_sand: 0.5, soul_soil: 0.5, suspicious_sand: 0.25,
  suspicious_gravel: 0.25, packed_mud: 1, muddy_mangrove_roots: 0.7, mangrove_roots: 0.7, moss_block: 0.1, moss_carpet: 0.1,
  pale_moss_block: 0.1, pale_moss_carpet: 0.1, snow: 0.1, snow_block: 0.2, powder_snow: 0.25, ice: 0.5, packed_ice: 0.5,
  blue_ice: 2.8, frosted_ice: 0.5, netherrack: 0.4, crimson_nylium: 0.4, warped_nylium: 0.4, magma_block: 0.5,
  // Stone family
  stone: 1.5, granite: 1.5, polished_granite: 1.5, diorite: 1.5, polished_diorite: 1.5, andesite: 1.5, polished_andesite: 1.5,
  cobblestone: 2, mossy_cobblestone: 2, smooth_stone: 2, stone_bricks: 1.5, mossy_stone_bricks: 1.5, cracked_stone_bricks: 1.5,
  chiseled_stone_bricks: 1.5, bricks: 2, mud_bricks: 1.5, deepslate: 3, cobbled_deepslate: 3.5, polished_deepslate: 3.5,
  deepslate_bricks: 3.5, cracked_deepslate_bricks: 3.5, deepslate_tiles: 3.5, cracked_deepslate_tiles: 3.5, chiseled_deepslate: 3.5,
  tuff: 1.5, calcite: 0.75, dripstone_block: 1.5, pointed_dripstone: 1.5, sulfur_spike: 1.5, sandstone: 0.8, red_sandstone: 0.8,
  chiseled_sandstone: 0.8, cut_sandstone: 0.8, chiseled_red_sandstone: 0.8, cut_red_sandstone: 0.8, smooth_sandstone: 2,
  smooth_red_sandstone: 2, end_stone: 3, end_stone_bricks: 3, purpur_block: 1.5, purpur_pillar: 1.5, prismarine: 1.5,
  prismarine_bricks: 1.5, dark_prismarine: 1.5, basalt: 1.25, polished_basalt: 1.25, smooth_basalt: 1.25, blackstone: 1.5,
  gilded_blackstone: 1.5, polished_blackstone: 2, nether_bricks: 2, red_nether_bricks: 2, cracked_nether_bricks: 2,
  chiseled_nether_bricks: 2, quartz_block: 0.8, quartz_bricks: 0.8, quartz_pillar: 0.8, chiseled_quartz_block: 0.8, smooth_quartz: 2,
  obsidian: 50, crying_obsidian: 50, respawn_anchor: 50, ancient_debris: 30, netherite_block: 50, terracotta: 1.25,
  amethyst_block: 1.5, budding_amethyst: 1.5, amethyst_cluster: 1.5, large_amethyst_bud: 1.5, medium_amethyst_bud: 1.5,
  small_amethyst_bud: 1.5, sculk: 0.2, sculk_vein: 0.2, sculk_sensor: 1.5, calibrated_sculk_sensor: 1.5, sculk_catalyst: 3,
  sculk_shrieker: 3, resin_block: 0, resin_clump: 0, resin_bricks: 1.5, chiseled_resin_bricks: 1.5, potent_sulfur: 1.5,
  // Ores and metal blocks
  coal_ore: 3, iron_ore: 3, copper_ore: 3, gold_ore: 3, redstone_ore: 3, emerald_ore: 3, lapis_ore: 3, diamond_ore: 3,
  nether_gold_ore: 3, nether_quartz_ore: 3, iron_block: 5, gold_block: 3, diamond_block: 5, emerald_block: 5, lapis_block: 3,
  redstone_block: 5, coal_block: 5, raw_iron_block: 5, raw_copper_block: 5, raw_gold_block: 5, iron_bars: 5, iron_door: 5,
  iron_trapdoor: 5, anvil: 5, chipped_anvil: 5, damaged_anvil: 5, heavy_core: 10, lantern: 3.5, soul_lantern: 3.5, iron_chain: 5,
  // Wood and plants
  bookshelf: 1.5, chiseled_bookshelf: 1.5, crafting_table: 2.5, chest: 2.5, trapped_chest: 2.5, barrel: 2.5, lectern: 2.5,
  cartography_table: 2.5, fletching_table: 2.5, smithing_table: 2.5, loom: 2.5, jukebox: 2, note_block: 0.8, composter: 0.6,
  beehive: 0.6, bee_nest: 0.3, campfire: 2, soul_campfire: 2, ladder: 0.4, scaffolding: 0, cactus: 0.4, melon: 1, pumpkin: 1,
  carved_pumpkin: 1, jack_o_lantern: 1, hay_block: 0.5, dried_kelp_block: 0.5, bamboo: 1, bamboo_sapling: 1, cocoa: 0.2,
  vine: 0.2, glow_lichen: 0.2, cobweb: 4, brown_mushroom_block: 0.2, red_mushroom_block: 0.2, mushroom_stem: 0.2, sponge: 0.6,
  wet_sponge: 0.6, honeycomb_block: 0.6, mangrove_propagule: 0, creaking_heart: 10, shelf_mushroom: 0.2, big_dripleaf: 0.1,
  big_dripleaf_stem: 0.1, chorus_plant: 0.4, chorus_flower: 0.4, shroomlight: 1, nether_wart_block: 1, warped_wart_block: 1,
  // Glass, light and misc
  glass: 0.3, tinted_glass: 0.3, glass_pane: 0.3, glowstone: 0.3, sea_lantern: 0.3, redstone_lamp: 0.3, beacon: 3, conduit: 3,
  ochre_froglight: 0.3, verdant_froglight: 0.3, pearlescent_froglight: 0.3, end_rod: 0, torch: 0, wall_torch: 0, soul_torch: 0,
  soul_wall_torch: 0, redstone_torch: 0, redstone_wall_torch: 0, copper_torch: 0, copper_wall_torch: 0, furnace: 3.5,
  blast_furnace: 3.5, smoker: 3.5, dispenser: 3.5, dropper: 3.5, observer: 3, hopper: 3, piston: 1.5, sticky_piston: 1.5,
  piston_head: 1.5, crafter: 1.5, brewing_stand: 0.5, cauldron: 2, water_cauldron: 2, lava_cauldron: 2, powder_snow_cauldron: 2,
  enchanting_table: 5, ender_chest: 22.5, spawner: 5, trial_spawner: 50, vault: 50, bell: 5, grindstone: 2, stonecutter: 3.5,
  lever: 0.5, daylight_detector: 0.2, target: 0.5, lodestone: 3.5, slime_block: 0, honey_block: 0, tnt: 0, dragon_egg: 3,
  cake: 0.5, sea_pickle: 0, decorated_pot: 0, flower_pot: 0, frogspawn: 0, turtle_egg: 0.5, sniffer_egg: 0.5, dried_ghast: 0,
  rail: 0.7, powered_rail: 0.7, detector_rail: 0.7, activator_rail: 0.7, redstone_wire: 0, repeater: 0, comparator: 0, tripwire: 0,
  tripwire_hook: 0, lightning_rod: 3, pale_hanging_moss: 0, hanging_roots: 0, spore_blossom: 0, pumpkin_stem: 0, melon_stem: 0, attached_pumpkin_stem: 0,
  attached_melon_stem: 0,
};

const RULES: Array<[RegExp, number]> = [
  [/^(.*_)?(sapling|flower|tulip|grass|fern|bush|shrub|sprouts|fungus|mushroom|petals|wildflowers|leaf_litter|eyeblossom|dandelion|poppy|orchid|allium|bluet|daisy|cornflower|rose|lily_of_the_valley|torchflower|pitcher_plant|pitcher_crop|seagrass|kelp|kelp_plant|coral|coral_fan|coral_wall_fan|vines|vines_plant|crop|wart|carrots|potatoes|beetroots|wheat|sugar_cane|lily_pad|dead_bush|crimson_roots|warped_roots)$/, 0],
  [/^potted_/, 0],
  [/_coral_block$/, 1.5],
  [/candle_cake$/, 0.5],
  [/candle$/, 0.1],
  [/_carpet$/, 0.1],
  [/_wool$/, 0.8],
  [/_bed$/, 0.2],
  [/_leaves$/, 0.2],
  [/_banner$/, 1],
  [/_sign$/, 1],
  [/_button$/, 0.5],
  [/_pressure_plate$/, 0.5],
  [/_stained_glass(_pane)?$/, 0.3],
  [/_glazed_terracotta$/, 1.4],
  [/_terracotta$/, 1.25],
  [/_concrete_powder$/, 0.5],
  [/_concrete(_stairs|_slab)?$/, 1.8],
  [/shulker_box$/, 2],
  [/^deepslate_.*_ore$/, 4.5],
  [/_shelf$/, 2],
  [/copper_(door|trapdoor)$/, 3],
  [/(copper|copper_block|cut_copper|chiseled_copper|copper_grate|copper_bulb)$/, 3],
  [/copper_(bars|chain)$/, 5],
  [/copper_lantern$/, 3.5],
  [/copper_chest$/, 3],
  [/copper_golem_statue$/, 3],
  [/lightning_rod$/, 3],
  [/_(door|trapdoor)$/, 3],
  [/_(log|wood|stem|hyphae|planks|fence|fence_gate|bamboo_block|mosaic)$/, 2],
  [/^stripped_/, 2],
  [/_froglight$/, 0.3],
  [/^infested_deepslate$/, 1.5],
  [/^infested_cobblestone$/, 1],
  [/^infested_/, 0.75],
  [/^(sulfur|cinnabar)/, 1.5],
  [/^polished_(sulfur|cinnabar)|^chiseled_(sulfur|cinnabar)|_(sulfur|cinnabar)_bricks$/, 1.5],
];

/** Shape suffixes take their material's hardness (e.g. "oak_stairs" → "oak_planks"). */
function material(name: string): string | null {
  const m = /^(.*?)_(stairs|slab|wall)$/.exec(name);
  if (!m) return null;
  const b = m[1];
  const known = (n: string) => n in EXACT || RULES.some(([re]) => re.test(n));
  for (const cand of [b, `${b}s`, `${b}_planks`, b.replace(/_brick$/, "_bricks"), b.replace(/_tile$/, "_tiles"), `${b}_block`]) if (known(cand)) return cand;
  return b;
}

export function blockHardness(name: string): number {
  if (name in EXACT) return EXACT[name];
  for (const [re, h] of RULES) if (re.test(name)) return h;
  const mat = material(name);
  if (mat) return blockHardness(mat);
  return 1.5;
}

/**
 * Pickaxe-mineable blocks that drop without the correct tool (everything else in mineable/pickaxe
 * needs one). Snow, snow blocks and cobwebs also need their tool.
 */
const PICKAXE_NO_TOOL_NEEDED = new Set([
  "ice", "packed_ice", "blue_ice", "frosted_ice", "piston", "sticky_piston", "piston_head", "moving_piston", "stone_button",
  "polished_blackstone_button", "conduit", "rail", "powered_rail", "detector_rail", "activator_rail", "pointed_dripstone",
  "sulfur_spike", "budding_amethyst", "trial_spawner", "vault", "heavy_core", "decorated_pot",
]);

export function requiresCorrectTool(name: string, inPickaxeTag: boolean): boolean {
  if (name === "snow" || name === "snow_block" || name === "cobweb") return true;
  return inPickaxeTag && !PICKAXE_NO_TOOL_NEEDED.has(name);
}

export type ToolType = "pickaxe" | "axe" | "shovel" | "hoe" | "sword" | "shears";
export interface ToolInfo {
  type: ToolType;
  /** Tier name used by the server's incorrect_for_<tier>_tool tags, or null (shears). */
  tier: string | null;
  speed: number;
}

const TIER_SPEED: Record<string, number> = { wooden: 2, stone: 4, copper: 5, iron: 6, diamond: 8, netherite: 9, golden: 12 };

/** Tool category and mining speed from an item id ("iron_pickaxe"), or null for non-tools. */
export function toolInfo(item: string): ToolInfo | null {
  if (item === "shears") return { type: "shears", tier: null, speed: 1 };
  const m = /^(wooden|stone|copper|iron|golden|diamond|netherite)_(pickaxe|axe|shovel|hoe|sword)$/.exec(item);
  if (!m) return null;
  return { type: m[2] as ToolType, tier: m[1] === "golden" ? "gold" : m[1], speed: TIER_SPEED[m[1]] };
}

export interface MiningContext {
  hardness: number;
  /** Block is in the server's mineable/<tool type> tag for the held tool. */
  toolMatches: boolean;
  /** Block is in the server's incorrect_for_<tier>_tool tag for the held tool's tier. */
  tierTooLow: boolean;
  requiresTool: boolean;
  tool: ToolInfo | null;
  /** Special speeds independent of tags (shears on leaves/wool, swords on cobweb). */
  special: number | null;
  efficiency: number;
  onGround: boolean;
  underwater: boolean;
}

/**
 * Break progress per tick (1 = instant), following the documented Java Edition formula:
 * speed = tool speed (when the tool matches) + efficiency² + 1; ÷5 under water, ÷5 in the air;
 * progress = speed / hardness / (30 when the drop is allowed, else 100).
 */
export function breakProgressPerTick(c: MiningContext): number {
  if (c.hardness < 0) return 0;
  if (c.hardness === 0) return 1;
  let speed = 1;
  if (c.special !== null) speed = c.special;
  else if (c.tool && c.toolMatches) speed = c.tool.speed;
  if (speed > 1 && c.efficiency > 0) speed += c.efficiency * c.efficiency + 1;
  if (c.underwater) speed /= 5;
  if (!c.onGround) speed /= 5;
  const canDrop = !c.requiresTool || (c.tool !== null && (c.toolMatches || c.special !== null) && !c.tierTooLow);
  return speed / c.hardness / (canDrop ? 30 : 100);
}

/** Special tool speeds that vanilla tools apply regardless of mineable tags. */
export function specialToolSpeed(tool: ToolInfo | null, block: string): number | null {
  if (!tool) return null;
  if (tool.type === "shears") {
    if (block === "cobweb" || block.endsWith("_leaves")) return 15;
    if (block.endsWith("_wool")) return 5;
    if (block === "vine" || block === "glow_lichen") return 2;
    return null;
  }
  if (tool.type === "sword" && block === "cobweb") return 15;
  return null;
}
