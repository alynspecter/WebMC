import type { BlockStateTable } from "../blocks/serverBlocks";

/**
 * WebCraft's own block definitions: every block in registry order, with its state properties.
 * This is the project's self-contained source for global block-state IDs (no game files needed).
 *
 * How IDs are derived (the documented rule for Java Edition's flattened state palette):
 *  - blocks are numbered in registration order; air is block 0 and state 0;
 *  - each block's states are the cartesian product of its properties sorted by property name,
 *    the first property varying slowest and the last fastest;
 *  - boolean values are ordered [true, false], integers ascending, enums in declaration order.
 *
 * ACCURACY (see STATUS.md "Live check"): order and state counts were aligned with a live 26.3
 * server (block tags + a natural-terrain state histogram), and names with data/tags and
 * data/loot_table; all 1285 tagged server blocks match (tools/live/names.ts). The session
 * compares server block tags with this table at login (checkBlockTags) and reports any offset.
 */

type PropDef = readonly [name: string, values: readonly string[], def: string];
const BOOL = ["true", "false"] as const;
const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => String(a + i));
const bool = (name: string, def = "false"): PropDef => [name, BOOL, def];
const int = (name: string, a: number, b: number, def = a): PropDef => [name, range(a, b), String(def)];

const HFACING = ["north", "south", "west", "east"];
const FACING6 = ["north", "east", "south", "west", "up", "down"];
const ORIENTATION = ["down_east", "down_north", "down_south", "down_west", "up_east", "up_north", "up_south", "up_west", "west_up", "east_up", "north_up", "south_up"];
const WALL_SIDE = ["none", "low", "tall"];
const WIRE_SIDE = ["up", "side", "none"];
const RAIL6 = ["north_south", "east_west", "ascending_east", "ascending_west", "ascending_north", "ascending_south"];

/** DSL property keys → [real property name, values in order, default]. */
const PROPS: Record<string, PropDef> = {
  axis: ["axis", ["x", "y", "z"], "y"],
  axis_xz: ["axis", ["x", "z"], "x"],
  snowy: bool("snowy"),
  stage: int("stage", 0, 1),
  level: int("level", 0, 15),
  light_level: int("level", 0, 15, 15),
  cauldron_level: int("level", 1, 3),
  composter_level: int("level", 0, 8),
  dusted: int("dusted", 0, 3),
  wl: bool("waterlogged"),
  wl_true: bool("waterlogged", "true"),
  distance: int("distance", 1, 7, 7),
  scaffold_distance: int("distance", 0, 7, 7),
  persistent: bool("persistent"),
  facing: ["facing", HFACING, "north"],
  facing6: ["facing", FACING6, "north"],
  facing6_up: ["facing", FACING6, "up"],
  facing6_south: ["facing", FACING6, "south"],
  hopper_facing: ["facing", ["down", "north", "south", "west", "east"], "down"],
  triggered: bool("triggered"),
  instrument: ["instrument", ["harp", "basedrum", "snare", "hat", "bass", "flute", "bell", "guitar", "chime", "xylophone", "iron_xylophone", "cow_bell", "didgeridoo", "bit", "banjo", "pling", "zombie", "skeleton", "creeper", "dragon", "wither_skeleton", "piglin", "custom_head", "unknown_1", "unknown_2", "unknown_3", "unknown_4"], "harp"],
  // ^ 26.x: live histogram needs 200 more note_block states (4 instruments); their names and positions are unknown.
  note: int("note", 0, 24),
  powered: bool("powered"),
  occupied: bool("occupied"),
  bed_part: ["part", ["head", "foot"], "foot"],
  rail6: ["shape", RAIL6, "north_south"],
  rail10: ["shape", [...RAIL6, "south_east", "south_west", "north_west", "north_east"], "north_south"],
  extended: bool("extended"),
  short: bool("short"),
  piston_type: ["type", ["normal", "sticky"], "normal"],
  half_ul: ["half", ["upper", "lower"], "lower"],
  half_tb: ["half", ["top", "bottom"], "bottom"],
  unstable: bool("unstable"),
  age1: int("age", 0, 1),
  age2: int("age", 0, 2),
  age3: int("age", 0, 3),
  age4: int("age", 0, 4),
  age5: int("age", 0, 5),
  age7: int("age", 0, 7),
  age15: int("age", 0, 15),
  age25: int("age", 0, 25),
  east: bool("east"),
  north: bool("north"),
  south: bool("south"),
  west: bool("west"),
  up: bool("up"),
  down: bool("down"),
  east_t: bool("east", "true"),
  north_t: bool("north", "true"),
  south_t: bool("south", "true"),
  west_t: bool("west", "true"),
  up_t: bool("up", "true"),
  down_t: bool("down", "true"),
  heart_state: ["creaking_heart_state", ["uprooted", "dormant", "awake"], "uprooted"],
  natural: bool("natural"),
  stair_shape: ["shape", ["straight", "inner_left", "inner_right", "outer_left", "outer_right"], "straight"],
  chest_type: ["type", ["single", "left", "right"], "single"],
  wire_e: ["east", WIRE_SIDE, "none"],
  wire_n: ["north", WIRE_SIDE, "none"],
  wire_s: ["south", WIRE_SIDE, "none"],
  wire_w: ["west", WIRE_SIDE, "none"],
  power: int("power", 0, 15),
  moisture: int("moisture", 0, 7),
  lit: bool("lit"),
  lit_t: bool("lit", "true"),
  rotation: int("rotation", 0, 15),
  hinge: ["hinge", ["left", "right"], "left"],
  open: bool("open"),
  attached: bool("attached"),
  face: ["face", ["floor", "wall", "ceiling"], "wall"],
  layers: int("layers", 1, 8, 1),
  has_record: bool("has_record"),
  bites: int("bites", 0, 6),
  delay: int("delay", 1, 4, 1),
  locked: bool("locked"),
  in_wall: bool("in_wall"),
  bottle0: bool("has_bottle_0"),
  bottle1: bool("has_bottle_1"),
  bottle2: bool("has_bottle_2"),
  eye: bool("eye"),
  disarmed: bool("disarmed"),
  conditional: bool("conditional"),
  wall_e: ["east", WALL_SIDE, "none"],
  wall_n: ["north", WALL_SIDE, "none"],
  wall_s: ["south", WALL_SIDE, "none"],
  wall_w: ["west", WALL_SIDE, "none"],
  comparator_mode: ["mode", ["compare", "subtract"], "compare"],
  inverted: bool("inverted"),
  enabled_t: bool("enabled", "true"),
  slab_type: ["type", ["top", "bottom", "double"], "bottom"],
  eggs: int("eggs", 1, 4, 1),
  hatch: int("hatch", 0, 2),
  pickles: int("pickles", 1, 4, 1),
  bamboo_leaves: ["leaves", ["none", "small", "large"], "none"],
  drag_t: bool("drag", "true"),
  bottom: bool("bottom"),
  bottom_t: bool("bottom", "true"),
  has_book: bool("has_book"),
  bell_attachment: ["attachment", ["floor", "ceiling", "single_wall", "double_wall"], "floor"],
  hanging: bool("hanging"),
  signal_fire: bool("signal_fire"),
  structure_mode: ["mode", ["save", "load", "corner", "data"], "load"],
  test_mode: ["mode", ["start", "log", "fail", "accept"], "start"],
  potent_sulfur_state: ["potent_sulfur_state", ["wet", "unknown_1", "unknown_2", "unknown_3", "unknown_4"], "wet"],
  orientation: ["orientation", ORIENTATION, "north_up"],
  honey_level: int("honey_level", 0, 5),
  charges: int("charges", 0, 4),
  candles: int("candles", 1, 4, 1),
  sculk_phase: ["sculk_sensor_phase", ["inactive", "active", "cooldown"], "inactive"],
  bloom: bool("bloom"),
  can_summon: bool("can_summon"),
  shrieking: bool("shrieking"),
  thickness: ["thickness", ["tip_merge", "tip", "frustum", "middle", "base"], "tip"],
  vertical_direction: ["vertical_direction", ["up", "down"], "up"],
  berries: bool("berries"),
  flower_amount: int("flower_amount", 1, 4, 1),
  segment_amount: int("segment_amount", 1, 4, 1),
  tilt: ["tilt", ["none", "unstable", "partial", "full"], "none"],
  cracked: bool("cracked"),
  crafting: bool("crafting"),
  ominous: bool("ominous"),
  trial_state: ["trial_spawner_state", ["inactive", "waiting_for_players", "active", "waiting_for_reward_ejection", "ejecting_reward", "cooldown"], "inactive"],
  vault_state: ["vault_state", ["inactive", "active", "unlocking", "ejecting"], "inactive"],
  tip_t: bool("tip", "true"),
  hydration: int("hydration", 0, 3),
  side_chain: ["side_chain", ["unconnected", "right", "center", "left"], "unconnected"],
  golem_pose: ["copper_golem_pose", ["standing", "sitting", "running", "star"], "standing"],
  slot0: bool("slot_0_occupied"),
  slot1: bool("slot_1_occupied"),
  slot2: bool("slot_2_occupied"),
  slot3: bool("slot_3_occupied"),
  slot4: bool("slot_4_occupied"),
  slot5: bool("slot_5_occupied"),
};

// Property bundles shared by many blocks.
const FENCE = "east north south west wl";
const PANE = FENCE;
const WALL = "wall_e wall_n wall_s wall_w up_t wl";
const STAIRS = "facing half_tb stair_shape wl";
const SLAB = "slab_type wl";
const DOOR = "facing half_ul hinge open powered";
const TRAPDOOR = "facing half_tb open powered wl";
const GATE = "facing in_wall open powered";
const BUTTON = "face facing powered";
const SIGN = "rotation wl";
const WALL_SIGN = "facing wl";
const HANGING_SIGN = "attached rotation wl";
const LEAVES = "distance persistent wl";
const SIX = "down east north south up west";
const LICHEN = `${SIX} wl`;

export const COLORS = ["white", "orange", "magenta", "light_blue", "yellow", "lime", "pink", "gray", "light_gray", "cyan", "purple", "blue", "brown", "green", "red", "black"] as const;
const CORALS = ["tube", "brain", "bubble", "fire", "horn"];
const COPPER4 = ["", "exposed_", "weathered_", "oxidized_"];
/** copper, exposed, weathered, oxidized, then the waxed four. */
const copper8 = (base: string) => [...COPPER4.map((p) => `${p}${base}`), ...COPPER4.map((p) => `waxed_${p}${base}`)];

const L: string[] = [];
const add = (line: string) => void L.push(line);
// A property key "gapN" (N states, property "variant") is available for a block the server has but
// this table cannot name yet: it keeps every later state id correct. None is in use.
const each = (names: readonly string[], fmt: (n: string) => string) => names.forEach((n) => add(fmt(n)));

// ---- Registration order ------------------------------------------------------------------------
add("air");
each(["stone", "granite", "polished_granite", "diorite", "polished_diorite", "andesite", "polished_andesite"], (n) => n);
add("grass_block snowy");
add("dirt");
add("coarse_dirt");
add("podzol snowy");
add("cobblestone");
each(["oak", "spruce", "birch", "jungle", "acacia", "cherry", "dark_oak"], (w) => `${w}_planks`);
add("pale_oak_wood axis");
add("pale_oak_planks");
add("mangrove_planks");
add("poplar_planks"); // 26.x poplar wood (data/tags + live histogram)
add("bamboo_planks");
add("bamboo_mosaic");
each(["oak", "spruce", "birch", "jungle", "acacia", "cherry", "dark_oak", "pale_oak"], (w) => `${w}_sapling stage`);
add("mangrove_propagule age4 hanging stage wl");
add("poplar_sapling stage");
add("bedrock");
add("water level");
add("lava level");
add("sand");
add("suspicious_sand dusted");
add("red_sand");
add("gravel");
add("suspicious_gravel dusted");
each(["gold_ore", "deepslate_gold_ore", "iron_ore", "deepslate_iron_ore", "coal_ore", "deepslate_coal_ore", "nether_gold_ore"], (n) => n);
each(["oak", "spruce", "birch", "jungle", "acacia", "cherry", "dark_oak", "pale_oak", "mangrove", "poplar"], (w) => `${w}_log axis`);
add("mangrove_roots wl");
add("muddy_mangrove_roots axis");
add("bamboo_block axis");
each(["spruce", "birch", "jungle", "acacia", "cherry", "dark_oak", "pale_oak", "oak", "mangrove"], (w) => `stripped_${w}_log axis`);
add("stripped_poplar_log axis");
add("stripped_bamboo_block axis");
each(["oak", "spruce", "birch", "jungle", "acacia", "cherry", "dark_oak", "mangrove", "poplar"], (w) => `${w}_wood axis`); // poplar: 26.x (live tags)
each(["oak", "spruce", "birch", "jungle", "acacia", "cherry", "dark_oak", "pale_oak", "mangrove", "poplar"], (w) => `stripped_${w}_wood axis`); // poplar: 26.x (live tags)
each(["oak", "spruce", "birch", "jungle", "acacia", "cherry", "dark_oak", "pale_oak", "mangrove", "red_poplar", "orange_poplar", "yellow_poplar", "azalea", "flowering_azalea"], (w) => `${w}_leaves ${LEAVES}`); // poplar order: data/tags/block/leaves.json order (assumed)
each(["sponge", "wet_sponge", "glass", "lapis_ore", "deepslate_lapis_ore", "lapis_block"], (n) => n);
add("dispenser facing6 triggered");
each(["sandstone", "chiseled_sandstone", "cut_sandstone"], (n) => n);
add("note_block instrument note powered");
each(COLORS, (c) => `${c}_bed facing occupied bed_part`);
add("straw_bed facing occupied bed_part"); // data/tags signature: server block 135
add("powered_rail powered rail6 wl");
add("detector_rail powered rail6 wl");
add("sticky_piston extended facing6");
add("cobweb");
add("short_grass");
add("fern");
add("dead_bush");
add("bush");
add("red_shrub"); // data/tags signature: server block 144
add("short_dry_grass");
add("tall_dry_grass");
add("seagrass");
add("tall_seagrass half_ul");
add("piston extended facing6");
add("piston_head facing6 short piston_type");
each(COLORS, (c) => `${c}_wool`);
// 26.x: wool stairs and slabs (live tags wool_stairs 167..182, wool_slabs 183..198; names assumed).
each(COLORS, (c) => `${c}_wool_stairs ${STAIRS}`);
each(COLORS, (c) => `${c}_wool_slab ${SLAB}`);
add("moving_piston facing6 piston_type");
each(["dandelion", "golden_dandelion", "torchflower", "poppy", "blue_orchid", "allium", "azure_bluet", "red_tulip", "orange_tulip", "white_tulip", "pink_tulip", "oxeye_daisy", "cornflower", "wither_rose", "lily_of_the_valley", "brown_mushroom", "red_mushroom", "gold_block", "iron_block", "bricks"], (n) => n);
add("tnt unstable");
add("bookshelf");
add("chiseled_bookshelf facing slot0 slot1 slot2 slot3 slot4 slot5");
// Live tags: 13 wooden_shelves (223..235). Order within the group assumed (wood order).
each(["oak", "spruce", "birch", "jungle", "acacia", "cherry", "dark_oak", "pale_oak", "mangrove", "poplar", "bamboo", "crimson", "warped"], (w) => `${w}_shelf facing powered side_chain wl`);
add("mossy_cobblestone");
add("obsidian");
add("torch");
add("wall_torch facing");
add(`fire age15 east north south up west`);
add("soul_fire");
add("spawner");
add("creaking_heart axis heart_state natural");
add(`oak_stairs ${STAIRS}`);
add("chest facing chest_type wl");
add("redstone_wire wire_e wire_n power wire_s wire_w");
each(["diamond_ore", "deepslate_diamond_ore", "diamond_block", "crafting_table"], (n) => n);
add("wheat age7");
add("farmland moisture");
add("furnace facing lit");
each(["oak", "spruce", "birch", "acacia", "cherry", "jungle", "dark_oak", "pale_oak", "mangrove", "poplar", "bamboo"], (w) => `${w}_sign ${SIGN}`);
add(`oak_door ${DOOR}`);
add("ladder facing wl");
add("rail rail10 wl");
add(`cobblestone_stairs ${STAIRS}`);
each(["oak", "spruce", "birch", "acacia", "cherry", "jungle", "dark_oak", "pale_oak", "mangrove", "poplar", "bamboo"], (w) => `${w}_wall_sign ${WALL_SIGN}`);
const HANGING_WOODS = ["oak", "spruce", "birch", "acacia", "cherry", "jungle", "dark_oak", "pale_oak", "crimson", "warped", "mangrove", "bamboo"];
each(HANGING_WOODS.flatMap((w) => (w === "bamboo" ? ["poplar", w] : [w])), (w) => `${w}_hanging_sign ${HANGING_SIGN}`);
// Live tags place the extra wall hanging sign between crimson and warped.
each(HANGING_WOODS.flatMap((w) => (w === "warped" ? ["poplar", w] : [w])), (w) => `${w}_wall_hanging_sign ${WALL_SIGN}`);
add(`lever ${BUTTON}`);
add("stone_pressure_plate powered");
add(`iron_door ${DOOR}`);
each(["oak", "spruce", "birch", "jungle", "acacia", "cherry", "dark_oak", "pale_oak", "mangrove", "poplar", "bamboo"], (w) => `${w}_pressure_plate powered`);
add("redstone_ore lit");
add("deepslate_redstone_ore lit");
add("redstone_torch lit_t");
add("redstone_wall_torch facing lit_t");
add(`stone_button ${BUTTON}`);
add("snow layers");
add("ice");
add("snow_block");
add("cactus age15");
add("cactus_flower");
add("clay");
add("sugar_cane age15");
add("jukebox has_record");
add(`oak_fence ${FENCE}`);
add("netherrack");
add("soul_sand");
add("soul_soil");
add("basalt axis");
add("polished_basalt axis");
add("soul_torch");
add("soul_wall_torch facing");
add("copper_torch");
add("copper_wall_torch facing");
add("glowstone");
add("nether_portal axis_xz");
add("carved_pumpkin facing");
add("jack_o_lantern facing");
add("cake bites");
add("repeater delay facing locked powered");
each(COLORS, (c) => `${c}_stained_glass`);
each(["oak", "spruce", "birch", "jungle", "acacia", "cherry", "dark_oak", "pale_oak", "mangrove", "poplar", "bamboo"], (w) => `${w}_trapdoor ${TRAPDOOR}`);
each(["stone_bricks", "mossy_stone_bricks", "cracked_stone_bricks", "chiseled_stone_bricks", "packed_mud", "mud_bricks"], (n) => n);
each(["stone", "cobblestone", "stone_bricks", "mossy_stone_bricks", "cracked_stone_bricks", "chiseled_stone_bricks"], (n) => `infested_${n}`);
add(`brown_mushroom_block down_t east_t north_t south_t up_t west_t`);
add(`red_mushroom_block down_t east_t north_t south_t up_t west_t`);
add(`mushroom_stem down_t east_t north_t south_t up_t west_t`);
add(`iron_bars ${PANE}`);
each(copper8("copper_bars"), (n) => `${n} ${PANE}`);
add("iron_chain axis wl");
each(copper8("copper_chain"), (n) => `${n} axis wl`);
add(`glass_pane ${PANE}`);
add("pumpkin");
add("melon");
add("attached_pumpkin_stem facing");
add("attached_melon_stem facing");
add("pumpkin_stem age7");
add("melon_stem age7");
add("vine east north south up west");
add(`glow_lichen ${LICHEN}`);
add(`resin_clump ${LICHEN}`);
add(`oak_fence_gate ${GATE}`);
add(`brick_stairs ${STAIRS}`);
add(`stone_brick_stairs ${STAIRS}`);
add(`mud_brick_stairs ${STAIRS}`);
add("mycelium snowy");
add("lily_pad");
add("resin_block");
add("resin_bricks");
add(`resin_brick_stairs ${STAIRS}`);
add(`resin_brick_slab ${SLAB}`);
add(`resin_brick_wall ${WALL}`);
add("chiseled_resin_bricks");
add("nether_bricks");
add(`nether_brick_fence ${FENCE}`);
add(`nether_brick_stairs ${STAIRS}`);
add("nether_wart age3");
add("enchanting_table");
add("brewing_stand bottle0 bottle1 bottle2");
add("cauldron");
add("water_cauldron cauldron_level");
add("lava_cauldron");
add("powder_snow_cauldron cauldron_level");
add("end_portal");
add("end_portal_frame eye facing");
add("end_stone");
add("dragon_egg");
add("redstone_lamp lit");
add("cocoa age2 facing");
add("shelf_mushroom facing wl"); // data/tags signature: server block 447; 8 states live, properties assumed
add(`sandstone_stairs ${STAIRS}`);
add("emerald_ore");
add("deepslate_emerald_ore");
add("ender_chest facing wl");
add("tripwire_hook attached facing powered");
add("tripwire attached disarmed east north powered south west");
add("emerald_block");
add(`spruce_stairs ${STAIRS}`);
add(`birch_stairs ${STAIRS}`);
add(`jungle_stairs ${STAIRS}`);
add("command_block conditional facing6");
add("beacon");
add(`cobblestone_wall ${WALL}`);
add(`mossy_cobblestone_wall ${WALL}`);
add("flower_pot");
each(
  ["torchflower", "oak_sapling", "spruce_sapling", "birch_sapling", "jungle_sapling", "acacia_sapling", "cherry_sapling", "dark_oak_sapling", "pale_oak_sapling", "mangrove_propagule", "poplar_sapling", "fern", "dandelion", "golden_dandelion", "poppy", "blue_orchid", "allium", "azure_bluet", "red_tulip", "orange_tulip", "white_tulip", "pink_tulip", "oxeye_daisy", "cornflower", "lily_of_the_valley", "wither_rose", "red_mushroom", "brown_mushroom", "dead_bush", "cactus"],
  (n) => `potted_${n}`,
);
add("carrots age7");
add("potatoes age7");
each(["oak", "spruce", "birch", "jungle", "acacia", "cherry", "dark_oak", "pale_oak", "mangrove", "poplar", "bamboo"], (w) => `${w}_button ${BUTTON}`);
each(["skeleton_skull", "wither_skeleton_skull", "zombie_head", "player_head", "creeper_head", "dragon_head", "piglin_head"], (n) => {
  const wall = n.replace(/_(skull|head)$/, "_wall_$1");
  return `${n} powered rotation\n${wall} facing powered`;
});
add("anvil facing");
add("chipped_anvil facing");
add("damaged_anvil facing");
add("trapped_chest facing chest_type wl");
add("light_weighted_pressure_plate power");
add("heavy_weighted_pressure_plate power");
add("comparator facing comparator_mode powered");
add("daylight_detector inverted power");
add("redstone_block");
add("nether_quartz_ore");
add("hopper enabled_t hopper_facing");
add("quartz_block");
add("chiseled_quartz_block");
add("quartz_pillar axis");
add(`quartz_stairs ${STAIRS}`);
add("activator_rail powered rail6 wl");
add("dropper facing6 triggered");
each(COLORS, (c) => `${c}_terracotta`);
each(COLORS, (c) => `${c}_stained_glass_pane ${PANE}`);
each(["acacia", "cherry", "dark_oak", "pale_oak", "mangrove", "poplar", "bamboo", "bamboo_mosaic"], (w) => `${w}_stairs ${STAIRS}`);
add("slime_block");
add("barrier wl");
add("light light_level wl");
add(`iron_trapdoor ${TRAPDOOR}`);
each(["prismarine", "prismarine_bricks", "dark_prismarine"], (n) => n);
each(["prismarine", "prismarine_brick", "dark_prismarine"], (n) => `${n}_stairs ${STAIRS}`);
each(["prismarine", "prismarine_brick", "dark_prismarine"], (n) => `${n}_slab ${SLAB}`);
add("sea_lantern");
add("hay_block axis");
each(COLORS, (c) => `${c}_carpet`);
add("terracotta");
add("coal_block");
add("packed_ice");
each(["sunflower", "lilac", "rose_bush", "peony", "tall_grass", "large_fern"], (n) => `${n} half_ul`);
each(COLORS, (c) => `${c}_banner rotation`);
each(COLORS, (c) => `${c}_wall_banner facing`);
each(["red_sandstone", "chiseled_red_sandstone", "cut_red_sandstone"], (n) => n);
add(`red_sandstone_stairs ${STAIRS}`);
each(
  ["oak", "spruce", "birch", "jungle", "acacia", "cherry", "dark_oak", "pale_oak", "mangrove", "poplar", "bamboo", "bamboo_mosaic", "stone", "smooth_stone", "sandstone", "cut_sandstone", "petrified_oak", "cobblestone", "brick", "stone_brick", "mud_brick", "nether_brick", "quartz", "red_sandstone"],
  (n) => `${n}_slab ${SLAB}`,
);
// Live tags: server block 677 is not a slab, 678 is; smooth_stone first is assumed.
add("smooth_stone");
add(`cut_red_sandstone_slab ${SLAB}`);
each(["smooth_sandstone", "smooth_quartz", "smooth_red_sandstone"], (n) => n);
const LATE_WOODS = ["spruce", "birch", "jungle", "acacia", "cherry", "dark_oak", "pale_oak", "mangrove", "poplar", "bamboo"];
each(LATE_WOODS, (w) => `${w}_fence_gate ${GATE}`);
each(LATE_WOODS, (w) => `${w}_fence ${FENCE}`);
each(LATE_WOODS, (w) => `${w}_door ${DOOR}`);
add("end_rod facing6_up");
add(`chorus_plant ${SIX}`);
add("chorus_flower age5");
add("purpur_block");
add(`purpur_slab ${SLAB}`); // live tags: after purpur_block, not in the slab run
add("purpur_pillar axis");
add(`purpur_stairs ${STAIRS}`);
add("end_stone_bricks");
add("torchflower_crop age1");
add("pitcher_crop age4 half_ul");
add("pitcher_plant half_ul");
add("beetroots age3");
add("dirt_path");
add("end_gateway");
add("repeating_command_block conditional facing6");
add("chain_command_block conditional facing6");
add("frosted_ice age3");
add("magma_block");
add("nether_wart_block");
add("red_nether_bricks");
add("bone_block axis");
add("structure_void");
add("observer facing6_south powered");
add("shulker_box facing6_up");
each(COLORS, (c) => `${c}_shulker_box facing6_up`);
each(COLORS, (c) => `${c}_glazed_terracotta facing`);
each(COLORS, (c) => `${c}_concrete`);
// 26.x: concrete stairs and slabs (live tags concrete_stairs 784..799, concrete_slabs 800..815; names assumed).
each(COLORS, (c) => `${c}_concrete_stairs ${STAIRS}`);
each(COLORS, (c) => `${c}_concrete_slab ${SLAB}`);
each(COLORS, (c) => `${c}_concrete_powder`);
add("kelp age25");
add("kelp_plant");
add("dried_kelp_block");
add("turtle_egg eggs hatch");
add("sniffer_egg hatch");
add("dried_ghast facing hydration wl");
each(CORALS, (c) => `dead_${c}_coral_block`);
each(CORALS, (c) => `${c}_coral_block`);
each(CORALS, (c) => `dead_${c}_coral wl_true`);
each(CORALS, (c) => `${c}_coral wl_true`);
each(CORALS, (c) => `dead_${c}_coral_fan wl_true`);
each(CORALS, (c) => `${c}_coral_fan wl_true`);
each(CORALS, (c) => `dead_${c}_coral_wall_fan facing wl_true`);
each(CORALS, (c) => `${c}_coral_wall_fan facing wl_true`);
add("sea_pickle pickles wl_true");
add("blue_ice");
add("conduit wl_true");
add("bamboo_sapling");
add("bamboo age1 bamboo_leaves stage");
add("potted_bamboo");
add("void_air");
add("cave_air");
add("bubble_column drag_t");
each(
  ["polished_granite", "smooth_red_sandstone", "mossy_stone_brick", "polished_diorite", "mossy_cobblestone", "end_stone_brick", "stone", "smooth_sandstone", "smooth_quartz", "granite", "andesite", "red_nether_brick", "polished_andesite", "diorite"],
  (n) => `${n}_stairs ${STAIRS}`,
);
each(
  ["polished_granite", "smooth_red_sandstone", "mossy_stone_brick", "polished_diorite", "mossy_cobblestone", "end_stone_brick", "smooth_sandstone", "smooth_quartz", "granite", "andesite", "red_nether_brick", "polished_andesite", "diorite"],
  (n) => `${n}_slab ${SLAB}`,
);
each(
  ["brick", "prismarine", "red_sandstone", "mossy_stone_brick", "granite", "stone_brick", "mud_brick", "nether_brick", "andesite", "red_nether_brick", "sandstone", "end_stone_brick", "diorite"],
  (n) => `${n}_wall ${WALL}`,
);
add("scaffolding bottom scaffold_distance wl");
add("loom facing");
add("barrel facing6 open");
add("smoker facing lit");
add("blast_furnace facing lit");
add("cartography_table");
add("fletching_table");
add("grindstone face facing");
add("lectern facing has_book powered");
add("smithing_table");
add("stonecutter facing");
add("bell bell_attachment facing powered");
add("lantern hanging wl");
add("soul_lantern hanging wl");
each(copper8("copper_lantern"), (n) => `${n} hanging wl`);
add("campfire facing lit_t signal_fire wl");
add("soul_campfire facing lit_t signal_fire wl");
add("sweet_berry_bush age3");
for (const w of ["warped", "crimson"]) {
  add(`${w}_stem axis`);
  add(`stripped_${w}_stem axis`);
  add(`${w}_hyphae axis`);
  add(`stripped_${w}_hyphae axis`);
  add(`${w}_nylium`);
  add(`${w}_fungus`);
  if (w === "warped") {
    add("warped_wart_block");
    add("warped_roots");
    add("nether_sprouts");
  }
}
add("shroomlight");
add("weeping_vines age25");
add("weeping_vines_plant");
add("twisting_vines age25");
add("twisting_vines_plant");
add("crimson_roots");
const NETHER = ["crimson", "warped"];
each(NETHER, (w) => `${w}_planks`);
each(NETHER, (w) => `${w}_slab ${SLAB}`);
each(NETHER, (w) => `${w}_pressure_plate powered`);
each(NETHER, (w) => `${w}_fence ${FENCE}`);
each(NETHER, (w) => `${w}_trapdoor ${TRAPDOOR}`);
each(NETHER, (w) => `${w}_fence_gate ${GATE}`);
each(NETHER, (w) => `${w}_stairs ${STAIRS}`);
each(NETHER, (w) => `${w}_button ${BUTTON}`);
each(NETHER, (w) => `${w}_door ${DOOR}`);
each(NETHER, (w) => `${w}_sign ${SIGN}`);
each(NETHER, (w) => `${w}_wall_sign ${WALL_SIGN}`);
add("structure_block structure_mode");
add("jigsaw orientation");
add("test_block test_mode");
add("test_instance_block");
add("composter composter_level");
add("target power");
add("bee_nest facing honey_level");
add("beehive facing honey_level");
each(["honey_block", "honeycomb_block", "netherite_block", "ancient_debris", "crying_obsidian"], (n) => n);
add("respawn_anchor charges");
each(["crimson_fungus", "warped_fungus", "crimson_roots", "warped_roots"], (n) => `potted_${n}`);
add("lodestone");
add("blackstone");
add(`blackstone_stairs ${STAIRS}`);
add(`blackstone_wall ${WALL}`);
add(`blackstone_slab ${SLAB}`);
each(["polished_blackstone", "polished_blackstone_bricks", "cracked_polished_blackstone_bricks", "chiseled_polished_blackstone"], (n) => n);
add(`polished_blackstone_brick_slab ${SLAB}`);
add(`polished_blackstone_brick_stairs ${STAIRS}`);
add(`polished_blackstone_brick_wall ${WALL}`);
add("gilded_blackstone");
add(`polished_blackstone_stairs ${STAIRS}`);
add(`polished_blackstone_slab ${SLAB}`);
add("polished_blackstone_pressure_plate powered");
add(`polished_blackstone_button ${BUTTON}`);
add(`polished_blackstone_wall ${WALL}`);
each(["chiseled_nether_bricks", "cracked_nether_bricks", "quartz_bricks"], (n) => n);
add("candle candles lit wl");
each(COLORS, (c) => `${c}_candle candles lit wl`);
add("candle_cake lit");
each(COLORS, (c) => `${c}_candle_cake lit`);
add("amethyst_block");
add("budding_amethyst");
each(["amethyst_cluster", "large_amethyst_bud", "medium_amethyst_bud", "small_amethyst_bud"], (n) => `${n} facing6_up wl`);
add("tuff");
add(`tuff_slab ${SLAB}`);
add(`tuff_stairs ${STAIRS}`);
add(`tuff_wall ${WALL}`);
add("polished_tuff");
add(`polished_tuff_slab ${SLAB}`);
add(`polished_tuff_stairs ${STAIRS}`);
add(`polished_tuff_wall ${WALL}`);
add("chiseled_tuff");
add("tuff_bricks");
add(`tuff_brick_slab ${SLAB}`);
add(`tuff_brick_stairs ${STAIRS}`);
add(`tuff_brick_wall ${WALL}`);
add("chiseled_tuff_bricks");
// 26.x sulfur and cinnabar families (names: data/loot_table + data/tags; order and sizes: live tags
// and histogram, 1239 and 1234 states). potent_sulfur's 5 states: only "wet" is named in data/.
add("sulfur");
add("potent_sulfur potent_sulfur_state");
add(`sulfur_slab ${SLAB}`);
add(`sulfur_stairs ${STAIRS}`);
add(`sulfur_wall ${WALL}`);
add("polished_sulfur");
add(`polished_sulfur_slab ${SLAB}`);
add(`polished_sulfur_stairs ${STAIRS}`);
add(`polished_sulfur_wall ${WALL}`);
add("sulfur_bricks");
add(`sulfur_brick_slab ${SLAB}`);
add(`sulfur_brick_stairs ${STAIRS}`);
add(`sulfur_brick_wall ${WALL}`);
add("chiseled_sulfur");
add("cinnabar");
add(`cinnabar_slab ${SLAB}`);
add(`cinnabar_stairs ${STAIRS}`);
add(`cinnabar_wall ${WALL}`);
add("polished_cinnabar");
add(`polished_cinnabar_slab ${SLAB}`);
add(`polished_cinnabar_stairs ${STAIRS}`);
add(`polished_cinnabar_wall ${WALL}`);
add("cinnabar_bricks");
add(`cinnabar_brick_slab ${SLAB}`);
add(`cinnabar_brick_stairs ${STAIRS}`);
add(`cinnabar_brick_wall ${WALL}`);
add("chiseled_cinnabar");
add("calcite");
add("tinted_glass");
add("powder_snow");
add("sculk_sensor power sculk_phase wl");
add("calibrated_sculk_sensor facing power sculk_phase wl");
add("sculk");
add(`sculk_vein ${LICHEN}`);
add("sculk_catalyst bloom");
add("sculk_shrieker can_summon shrieking wl");
// Live tags: 8 copper blocks (plain + waxed) precede copper_ore. Order within the 8 assumed.
each(["oxidized_copper", "weathered_copper", "exposed_copper", "copper_block", "waxed_copper_block", "waxed_weathered_copper", "waxed_exposed_copper", "waxed_oxidized_copper", "copper_ore", "deepslate_copper_ore", "oxidized_cut_copper", "weathered_cut_copper", "exposed_cut_copper", "cut_copper"], (n) => n);
each(["oxidized_", "weathered_", "exposed_", ""], (p) => `${p}chiseled_copper`);
each(["oxidized_", "weathered_", "exposed_", ""], (p) => `waxed_${p}chiseled_copper`);
// Live tags: waxed cut copper precedes all cut copper stairs; then stairs, waxed stairs, slabs, waxed slabs.
each(["waxed_oxidized_cut_copper", "waxed_weathered_cut_copper", "waxed_exposed_cut_copper", "waxed_cut_copper"], (n) => n);
each(["oxidized_", "weathered_", "exposed_", ""], (p) => `${p}cut_copper_stairs ${STAIRS}`);
each(["oxidized_", "weathered_", "exposed_", ""], (p) => `waxed_${p}cut_copper_stairs ${STAIRS}`);
each(["oxidized_", "weathered_", "exposed_", ""], (p) => `${p}cut_copper_slab ${SLAB}`);
each(["oxidized_", "weathered_", "exposed_", ""], (p) => `waxed_${p}cut_copper_slab ${SLAB}`);
const COPPER_DOOR_ORDER = ["", "exposed_", "oxidized_", "weathered_"];
each([...COPPER_DOOR_ORDER, ...COPPER_DOOR_ORDER.map((p) => `waxed_${p}`)], (p) => `${p}copper_door ${DOOR}`);
each([...COPPER_DOOR_ORDER, ...COPPER_DOOR_ORDER.map((p) => `waxed_${p}`)], (p) => `${p}copper_trapdoor ${TRAPDOOR}`);
each(copper8("copper_grate"), (n) => `${n} wl`);
each(copper8("copper_bulb"), (n) => `${n} lit powered`);
each(copper8("copper_chest"), (n) => `${n} facing chest_type wl`);
each(copper8("copper_golem_statue"), (n) => `${n} golem_pose facing wl`);
each(copper8("lightning_rod"), (n) => `${n} facing6_up powered wl`);
// Live tags: dripstone_block, then two speleothems. The second is taken to be sulfur_spike
// (texture sulfur_spike_up_tip_merge in textures/; same 20-state layout as pointed_dripstone,
// which the live state histogram confirms).
add("dripstone_block");
add("pointed_dripstone thickness vertical_direction wl");
add("sulfur_spike thickness vertical_direction wl");
add("cave_vines age25 berries");
add("cave_vines_plant berries");
add("spore_blossom");
add("azalea");
add("flowering_azalea");
add("moss_carpet");
add("pink_petals facing flower_amount");
add("wildflowers facing flower_amount");
add("leaf_litter facing segment_amount");
add("moss_block");
add("big_dripleaf facing tilt wl");
add("big_dripleaf_stem facing wl");
add("small_dripleaf facing half_ul wl");
add("hanging_roots wl");
add("rooted_dirt");
add("mud");
add("deepslate axis");
for (const d of ["cobbled_deepslate", "polished_deepslate", "deepslate_tile", "deepslate_brick"]) {
  add(d === "deepslate_tile" ? "deepslate_tiles" : d === "deepslate_brick" ? "deepslate_bricks" : d);
  add(`${d}_stairs ${STAIRS}`);
  add(`${d}_slab ${SLAB}`);
  add(`${d}_wall ${WALL}`);
}
each(["chiseled_deepslate", "cracked_deepslate_bricks", "cracked_deepslate_tiles"], (n) => n);
add("infested_deepslate axis");
each(["smooth_basalt", "raw_iron_block", "raw_copper_block", "raw_gold_block", "potted_azalea_bush", "potted_flowering_azalea_bush"], (n) => n);
each(["ochre", "verdant", "pearlescent"], (f) => `${f}_froglight axis`);
add("frogspawn");
add("reinforced_deepslate");
add("decorated_pot cracked facing wl");
add("crafter crafting orientation triggered");
add("trial_spawner ominous trial_state");
add("vault facing ominous vault_state");
add("heavy_core wl");
add("pale_moss_block");
add("pale_moss_carpet bottom_t wall_e wall_n wall_s wall_w");
add("pale_hanging_moss tip_t");
add("open_eyeblossom");
add("closed_eyeblossom");
add("potted_open_eyeblossom");
add("potted_closed_eyeblossom");
add("firefly_bush");
// 26.x drops: blocks not yet defined here would follow (or be inserted above). See STATUS.md.

// ---- Expansion -----------------------------------------------------------------------------------

export interface BlockDefinition {
  name: string;
  /** Real property definitions, sorted by property name. */
  props: PropDef[];
  /** First global state id. */
  firstState: number;
  stateCount: number;
  defaultState: number;
}

function parse(line: string): { name: string; props: PropDef[] } {
  const [name, ...keys] = line.trim().split(/\s+/);
  const props = keys.map((k) => {
    const g = /^gap(\d+)$/.exec(k);
    const p = g ? ([`variant`, range(0, Number(g[1]) - 1), "0"] as PropDef) : PROPS[k];
    if (!p) throw new Error(`blockDefs: unknown property key "${k}" on ${name}`);
    return p;
  });
  props.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  for (let i = 1; i < props.length; i++) if (props[i][0] === props[i - 1][0]) throw new Error(`blockDefs: duplicate property ${props[i][0]} on ${name}`);
  return { name, props };
}

function build() {
  const blocks: BlockDefinition[] = [];
  const states: Array<readonly [string, Readonly<Record<string, string>> | null]> = [];
  const seen = new Set<string>();
  for (const line of L.flatMap((l) => l.split("\n"))) {
    const { name, props } = parse(line);
    if (seen.has(name)) throw new Error(`blockDefs: duplicate block ${name}`);
    seen.add(name);
    const firstState = states.length;
    let count = 1;
    for (const p of props) count *= p[1].length;
    let defaultOffset = 0;
    for (const p of props) defaultOffset = defaultOffset * p[1].length + p[1].indexOf(p[2]);
    for (let i = 0; i < count; i++) {
      if (props.length === 0) {
        states.push([name, null]);
        continue;
      }
      const rec: Record<string, string> = {};
      let rem = i;
      for (let j = props.length - 1; j >= 0; j--) {
        const vals = props[j][1];
        rec[props[j][0]] = vals[rem % vals.length];
        rem = Math.floor(rem / vals.length);
      }
      const ordered: Record<string, string> = {};
      for (const p of props) ordered[p[0]] = rec[p[0]];
      states.push([name, ordered]);
    }
    blocks.push({ name, props, firstState, stateCount: count, defaultState: firstState + defaultOffset });
  }
  return { blocks, states };
}

const built = build();

/** Every block in registry order (index = block registry id). */
export const BLOCK_DEFINITIONS: readonly BlockDefinition[] = built.blocks;
/** Global block-state table: index = state id. */
export const BLOCK_STATES: BlockStateTable = built.states;
/** Block id (no namespace) → default state id. */
export const BLOCK_DEFAULTS: Readonly<Record<string, number>> = Object.fromEntries(built.blocks.map((b) => [b.name, b.defaultState]));
/** Block id (no namespace) → block registry id (used by tags). */
export const BLOCK_IDS: Readonly<Record<string, number>> = Object.fromEntries(built.blocks.map((b, i) => [b.name, i]));
