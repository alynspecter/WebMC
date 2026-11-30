import type { BlockTextures } from "./registry";

/**
 * Texture names for blocks whose faces depend on their state (facing, age, half...), using the
 * file names of the included textures/block folder. Returns null when the default rules apply.
 */
type P = Readonly<Record<string, string>>;
const OPP: Record<string, string> = { north: "south", south: "north", west: "east", east: "west", up: "down", down: "up" };
const FACE_KEY: Record<string, keyof BlockTextures> = { north: "north", south: "south", west: "west", east: "east", up: "top", down: "bottom" };

/** Front texture on the facing side, back on the opposite, the rest `side` (top/bottom unless given). */
function oriented(facing: string, front: string, side: string, opts: { back?: string; top?: string; bottom?: string } = {}): BlockTextures {
  const t: BlockTextures = { west: side, east: side, north: side, south: side, top: opts.top ?? side, bottom: opts.bottom ?? opts.top ?? side };
  if (facing === "up" || facing === "down") {
    t.top = side; t.bottom = side;
  }
  t[FACE_KEY[facing]] = front;
  if (opts.back) t[FACE_KEY[OPP[facing]]] = opts.back;
  return t;
}

const AGE_STAGES: Record<string, number[]> = {
  carrots: [0, 0, 1, 1, 2, 2, 2, 3],
  potatoes: [0, 0, 1, 1, 2, 2, 2, 3],
  nether_wart: [0, 1, 1, 2],
};

export function stateTextures(block: string, p: P | null): BlockTextures | null {
  const props = p ?? {};
  const f = props.facing ?? "north";
  switch (block) {
    case "furnace": case "smoker": case "blast_furnace":
      return oriented(f, `${block}_front${props.lit === "true" ? "_on" : ""}`, `${block}_side`, { top: `${block}_top`, bottom: block === "smoker" ? "smoker_bottom" : `${block}_top` });
    case "dispenser": case "dropper":
      return oriented(f, f === "up" || f === "down" ? `${block}_front_vertical` : `${block}_front`, "furnace_side", { top: "furnace_top", back: f === "up" || f === "down" ? "furnace_top" : undefined });
    case "observer":
      return oriented(f, "observer_front", "observer_side", { back: props.powered === "true" ? "observer_back_on" : "observer_back", top: "observer_top" });
    case "piston": case "sticky_piston":
      return oriented(f, props.extended === "true" ? "piston_inner" : block === "sticky_piston" ? "piston_top_sticky" : "piston_top", "piston_side", { back: "piston_bottom" });
    case "piston_head":
      return oriented(f, props.type === "sticky" ? "piston_top_sticky" : "piston_top", "piston_side", { back: "piston_top" });
    case "carved_pumpkin": case "jack_o_lantern":
      return oriented(f, block, "pumpkin_side", { top: "pumpkin_top" });
    case "beehive": case "bee_nest": {
      const honey = props.honey_level === "5" ? "_honey" : "";
      return oriented(f, `${block}_front${honey}`, `${block}_side`, { top: block === "beehive" ? "beehive_end" : "bee_nest_top", bottom: block === "beehive" ? "beehive_end" : "bee_nest_bottom" });
    }
    case "loom": return oriented(f, "loom_front", "loom_side", { top: "loom_top", bottom: "loom_bottom" });
    case "lectern": return oriented(f, "lectern_front", "lectern_sides", { top: "lectern_top", bottom: "lectern_base" });
    case "command_block": case "chain_command_block": case "repeating_command_block": {
      const pre = block === "command_block" ? "command_block" : block;
      return oriented(f, `${pre}_front`, `${pre}_${props.conditional === "true" ? "conditional" : "side"}`, { back: `${pre}_back` });
    }
    case "barrel": return oriented(f, props.open === "true" ? "barrel_top_open" : "barrel_top", "barrel_side", { back: "barrel_bottom" });
    case "crafter": return { top: "crafter_top", bottom: "crafter_bottom", north: "crafter_north", south: "crafter_south", west: "crafter_west", east: "crafter_east" };
    case "cartography_table": return { top: "cartography_table_top", bottom: "dark_oak_planks", north: "cartography_table_side3", south: "cartography_table_side1", west: "cartography_table_side3", east: "cartography_table_side2" };
    case "fletching_table": return { top: "fletching_table_top", bottom: "birch_planks", north: "fletching_table_front", south: "fletching_table_front", west: "fletching_table_side", east: "fletching_table_side" };
    case "crafting_table": return { top: "crafting_table_top", bottom: "oak_planks", north: "crafting_table_front", south: "crafting_table_side", west: "crafting_table_front", east: "crafting_table_side" };
    case "bookshelf": return { top: "oak_planks", bottom: "oak_planks", side: "bookshelf" };
    case "wheat": return { all: `wheat_stage${props.age ?? 7}` };
    case "beetroots": return { all: `beetroots_stage${props.age ?? 3}` };
    case "carrots": case "potatoes": case "nether_wart": return { all: `${block}_stage${AGE_STAGES[block][Number(props.age ?? 0)] ?? 0}` };
    case "torchflower_crop": return { all: `torchflower_crop_stage${props.age ?? 0}` };
    case "sweet_berry_bush": return { all: `sweet_berry_bush_stage${props.age ?? 0}` };
    case "cocoa": return { all: `cocoa_stage${props.age ?? 0}` };
    case "bamboo": return { all: "bamboo_stalk" };
    case "bamboo_sapling": return { all: "bamboo_stage0" };
    case "pointed_dripstone": case "sulfur_spike": return { all: `${block}_${props.vertical_direction ?? "up"}_${props.thickness ?? "tip"}` };
    case "frosted_ice": return { all: `frosted_ice_${props.age ?? 0}` };
    case "suspicious_sand": case "suspicious_gravel": return { all: `${block}_${props.dusted ?? 0}` };
    case "respawn_anchor": return { top: Number(props.charges ?? 0) > 0 ? "respawn_anchor_top" : "respawn_anchor_top_off", bottom: "respawn_anchor_bottom", side: `respawn_anchor_side${props.charges ?? 0}` };
    case "trial_spawner": {
      const st = props.trial_spawner_state === "active" || props.trial_spawner_state === "waiting_for_players" ? "active" : "inactive";
      const om = props.ominous === "true" ? "_ominous" : "";
      return { top: `trial_spawner_top_${st}${om}`, bottom: "trial_spawner_bottom", side: `trial_spawner_side_${st}${om}` };
    }
    case "vault": {
      const on = props.vault_state === "active" || props.vault_state === "unlocking" ? "on" : "off";
      const om = props.ominous === "true" ? "_ominous" : "";
      return oriented(f, `vault_front_${on}${om}`, `vault_side_${on}${om}`, { top: `vault_top${om}`, bottom: `vault_bottom${om}` });
    }
    case "sniffer_egg": {
      const c = ["not_cracked", "slightly_cracked", "very_cracked"][Number(props.hatch ?? 0)] ?? "not_cracked";
      return { top: `sniffer_egg_${c}_top`, bottom: `sniffer_egg_${c}_bottom`, north: `sniffer_egg_${c}_north`, south: `sniffer_egg_${c}_south`, west: `sniffer_egg_${c}_west`, east: `sniffer_egg_${c}_east` };
    }
    case "dried_ghast": {
      const h = `dried_ghast_hydration_${props.hydration ?? 0}`;
      return { top: `${h}_top`, bottom: `${h}_bottom`, north: `${h}_north`, south: `${h}_south`, west: `${h}_west`, east: `${h}_east` };
    }
    case "test_block": return { all: `test_block_${props.mode ?? "start"}` };
    case "structure_block": return { all: `structure_block_${props.mode ?? "load"}` };
    case "jigsaw": return { top: "jigsaw_top", bottom: "jigsaw_bottom", side: "jigsaw_side" };
    case "redstone_wire": {
      const any = ["north", "south", "east", "west"].some((d) => props[d] && props[d] !== "none");
      const n = ["north", "south", "east", "west"].filter((d) => props[d] && props[d] !== "none").length;
      return { all: any && n <= 2 ? "redstone_dust_line0" : "redstone_dust_dot" };
    }
    case "water": return Number(props.level ?? 0) === 0 ? { top: "water_still", bottom: "water_still", side: "water_flow" } : { all: "water_flow" };
    case "lava": return Number(props.level ?? 0) === 0 ? { top: "lava_still", bottom: "lava_still", side: "lava_flow" } : { all: "lava_flow" };
    case "bamboo_fence": case "bamboo_fence_gate": return { all: "bamboo_planks" };
    case "redstone_lamp": return { all: props.lit === "true" ? "redstone_lamp_on" : "redstone_lamp" };
    case "fire": return { all: "fire_0" };
    case "soul_fire": return { all: "soul_fire_0" };
    case "campfire": case "soul_campfire": return { top: props.lit === "false" ? "campfire_log" : `${block}_log_lit`, side: "campfire_log", bottom: "campfire_log" };
    case "shelf_mushroom": return { all: "shelf_mushroom_stage0" };
    case "calibrated_sculk_sensor": return { top: "calibrated_sculk_sensor_top", bottom: "sculk_sensor_bottom", side: "calibrated_sculk_sensor_input_side" };
    case "hopper": return { top: "hopper_top", side: "hopper_outside", bottom: "hopper_outside" };
    case "cauldron": case "water_cauldron": case "lava_cauldron": case "powder_snow_cauldron": return { top: "cauldron_top", bottom: "cauldron_bottom", side: "cauldron_side" };
    case "anvil": case "chipped_anvil": case "damaged_anvil": return { top: `${block}_top`, side: "anvil", bottom: "anvil" };
    case "dried_kelp_block": return { top: "dried_kelp_top", bottom: "dried_kelp_bottom", side: "dried_kelp_side" };
    case "magma_block": return { all: "magma" };
    case "snow_block": return { all: "snow" };
    case "end_portal": case "end_gateway": return { all: "black_concrete" };
    case "candle_cake": case "white_candle_cake": return { top: "cake_top", bottom: "cake_bottom", side: "cake_side" };
    case "decorated_pot": return { all: "terracotta" };
    case "moss_carpet": return { all: "moss_block" };
    case "big_dripleaf_stem": return { all: "big_dripleaf_stem" };
    case "glass_pane": return { all: "glass", top: "glass_pane_top", bottom: "glass_pane_top" };
    case "light_weighted_pressure_plate": return { all: "gold_block" };
    case "heavy_weighted_pressure_plate": return { all: "iron_block" };
    case "smooth_sandstone": return { all: "sandstone_top" };
    case "smooth_red_sandstone": return { all: "red_sandstone_top" };
    case "smooth_quartz": return { all: "quartz_block_bottom" };
    case "chiseled_sandstone": case "cut_sandstone": return { top: "sandstone_top", bottom: "sandstone_top", side: block };
    case "chiseled_red_sandstone": case "cut_red_sandstone": return { top: "red_sandstone_top", bottom: "red_sandstone_top", side: block };
    case "creaking_heart": return { top: "creaking_heart_top", bottom: "creaking_heart_top", side: "creaking_heart" };
    case "lodestone": return { top: "lodestone_top", bottom: "lodestone_top", side: "lodestone_side" };
    case "target": return { top: "target_top", bottom: "target_top", side: "target_side" };
  }
  if (block === "candle" || /_candle$/.test(block)) return { all: props.lit === "true" ? `${block}_lit` : block };
  if (/_candle_cake$/.test(block)) return { top: "cake_top", bottom: "cake_bottom", side: "cake_side" };
  if (block === "pitcher_plant") return { all: `pitcher_crop_${props.half === "upper" ? "top" : "bottom"}_stage_4` };
  if (block === "pale_moss_carpet") return { all: "pale_moss_block" };
  if (/^(sunflower|lilac|rose_bush|peony|tall_grass|large_fern|tall_seagrass)$/.test(block)) return { all: `${block}_${props.half === "upper" ? "top" : "bottom"}` };
  if (/_stained_glass_pane$/.test(block)) { const g = block.replace("_pane", ""); return { all: g, top: `${g}_pane_top`, bottom: `${g}_pane_top` }; }
  if (/_coral_wall_fan$/.test(block)) return { all: block.replace("_wall_fan", "_fan") };
  if (/_carpet$/.test(block)) return { all: block.replace("_carpet", "_wool") };
  if (/^potted_/.test(block)) return { all: "flower_pot" };
  if (/_(skull|head)$/.test(block)) return { all: /wither/.test(block) ? "blackstone" : /skeleton/.test(block) ? "bone_block_side" : /zombie/.test(block) ? "green_terracotta" : /creeper/.test(block) ? "lime_terracotta" : /dragon/.test(block) ? "obsidian" : /piglin/.test(block) ? "pink_terracotta" : "brown_terracotta" };
  if (/copper_golem_statue$/.test(block)) { const b = block.replace(/^waxed_/, "").replace("_golem_statue", ""); return { all: b === "copper" ? "copper_block" : b } }
  return null;
}

/** Simple name aliases for texture names without a file of their own. */
export function textureAliases(name: string): string[] {
  const out: string[] = [];
  const waxed = name.replace(/^waxed_/, "");
  if (waxed !== name) out.push(waxed, ...textureAliases(waxed));
  if (name === "copper" || name === "waxed_copper") out.push("copper_block");
  const infested = /^infested_(.*)$/.exec(name);
  if (infested) out.push(infested[1]);
  const wood = /^(.*)_(wood|hyphae)_top$/.exec(name);
  if (wood) out.push(`${wood[1]}_${wood[2] === "wood" ? "log" : "stem"}`, `${wood[1]}_${wood[2]}`);
  const nylium = /^(crimson|warped)_nylium_top$/.exec(name);
  if (nylium) out.push(`${nylium[1]}_nylium`);
  if (/_stem_top$/.test(name)) out.push(name.replace(/_top$/, ""));
  if (name === "furnace_bottom" || name === "blast_furnace_bottom") out.push(name.replace("_bottom", "_top"));
  if (name === "crafting_table_bottom" || name === "petrified_oak_slab") out.push("oak_planks");
  if (name === "quartz_slab" || name === "quartz_stairs") out.push("quartz_block_side");
  if (name === "smooth_quartz_slab" || name === "smooth_quartz_stairs") out.push("quartz_block_bottom");
  if (name === "smooth_sandstone_slab" || name === "smooth_sandstone_stairs") out.push("sandstone_top");
  if (name === "smooth_red_sandstone_slab" || name === "smooth_red_sandstone_stairs") out.push("red_sandstone_top");
  if (name === "purpur_slab" || name === "purpur_stairs") out.push("purpur_block");
  if (/^straw_wool$/.test(name)) out.push("hay_block_side");
  if (/_lantern$/.test(name)) out.push(name.replace(/^waxed_/, ""));
  return out;
}
