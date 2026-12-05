import { BlockRegistry, type BlockProperties, type Box16, type BlockTextures } from "./registry";
import type { BakedQuad } from "./model";
import { blockHardness } from "./hardness";
import { geometryFor } from "./geometry";
import { stateTextures } from "./blockTextures";
import { JarModelResolver, type JarBlockData } from "./jarModels";

/**
 * Builds the engine registry from a server's global block-state table
 * (the self-contained table in data/blockDefs.ts). Registry id == state id.
 *
 * Shapes are classified from block names and state properties. Stage 1 coverage:
 *  - exact: full cubes, air variants, water/lava, cross plants, slabs, carpets, snow layers,
 *    farmland/dirt path, pressure plates, rails, redstone wire, trapdoors (closed), beds, chests.
 *  - approximate (marked in STATUS.md): fences/walls/panes/bars (center post only), doors
 *    (closed thin panel), stairs (full cube), signs/banners/buttons/levers (non-solid crosses),
 *    and every other non-cube block (rendered as a full cube).
 */
export type BlockStateTable = ReadonlyArray<readonly [string, Readonly<Record<string, string>> | null]>;

const AIRLIKE = new Set(["air", "cave_air", "void_air", "light", "structure_void", "moving_piston"]);
const INVISIBLE_SOLID = new Set(["barrier"]);

const CROSS = new RegExp(
  "^(" +
    [
      ".*_sapling", "short_grass", "tall_grass", "fern", "large_fern", "dead_bush", "bush", "firefly_bush",
      "short_dry_grass", "tall_dry_grass", "dandelion", "poppy", "blue_orchid", "allium", "azure_bluet",
      ".*_tulip", "oxeye_daisy", "cornflower", "lily_of_the_valley", "wither_rose", "torchflower", "torchflower_crop",
      "open_eyeblossom", "closed_eyeblossom", "pitcher_crop", "pitcher_plant", "sunflower", "lilac", "rose_bush", "peony",
      "brown_mushroom", "red_mushroom", "crimson_fungus", "warped_fungus", "crimson_roots", "warped_roots", "nether_sprouts",
      "sugar_cane", "wheat", "carrots", "potatoes", "beetroots", "sweet_berry_bush", "nether_wart", "cobweb",
      "seagrass", "tall_seagrass", "kelp", "kelp_plant", "hanging_roots", "weeping_vines", "weeping_vines_plant",
      "twisting_vines", "twisting_vines_plant", "cave_vines", "cave_vines_plant", "spore_blossom", "glow_berries",
      ".*_coral", ".*_coral_fan", ".*_coral_wall_fan", "torch", "wall_torch", "soul_torch", "soul_wall_torch",
      "redstone_torch", "redstone_wall_torch", "copper_torch", "copper_wall_torch", "fire", "soul_fire",
      "bamboo_sapling", "attached_.*_stem", "pumpkin_stem", "melon_stem", "mangrove_propagule", "pink_petals",
      "wildflowers", "leaf_litter", "cactus_flower", "big_dripleaf_stem", "small_dripleaf", "pale_hanging_moss",
      "frogspawn", "tripwire", "lever", ".*_button", ".*_sign", ".*_wall_sign", ".*_hanging_sign", ".*_wall_hanging_sign",
      ".*_banner", ".*_wall_banner", "ladder", "vine", "glow_lichen", "sculk_vein", "resin_clump", "scaffolding",
      "nether_portal", "end_rod", "lightning_rod", ".*_lightning_rod", "chain", ".*_chain", "iron_chain",
      "bubble_column", "red_shrub",
    ].join("|") +
    ")$",
);
const CUTOUT_CUBE = /(_leaves|^glass$|_glass$|^tinted_glass$|^spawner$|^trial_spawner$|^vault$|^mangrove_roots$|^honey_block$|^slime_block$|^ice$|^frosted_ice$|^beacon$|^conduit$|_grate$|^creaking_heart$|^copper_grate$)/;
const TRANSLUCENT_CUBE = /(^ice$|^frosted_ice$|_stained_glass$|^honey_block$|^slime_block$|^tinted_glass$)/;

/** Blocks whose top/bottom faces use a separate texture (tex name + "_top" / "_bottom"). */
const TOP_TEXTURE = /(_log$|_stem$|^basalt$|^polished_basalt$|_wood$|_hyphae$|^bone_block$|^hay_block$|_pillar$|^quartz_block$|^grass_block$|^mycelium$|^podzol$|_nylium$|sandstone$|^crafting_table$|^pumpkin$|^carved_pumpkin$|^jack_o_lantern$|^melon$|^tnt$|^bookshelf$|^chiseled_bookshelf$|^cactus$|^barrel$|^furnace$|^blast_furnace$|^smoker$|^dried_kelp_block$|^bamboo_block$|^stripped_bamboo_block$|^muddy_mangrove_roots$|^respawn_anchor$|^lodestone$|^target$|^smithing_table$|^fletching_table$|^cartography_table$|^loom$|^beehive$|^bee_nest$|^dispenser$|^dropper$|^observer$|^piston$|^sticky_piston$|^command_block$|^chain_command_block$|^repeating_command_block$|^jigsaw$|^scaffolding$|^sculk_catalyst$|^sculk_shrieker$|^deepslate$|^reinforced_deepslate$|^ancient_debris$|^crafter$|^suspicious_.*$|^creaking_heart$)/;
const NO_DISTINCT_BOTTOM = /(_log$|_stem$|_wood$|_hyphae$|^basalt$|^polished_basalt$|^bone_block$|^hay_block$|_pillar$|^quartz_block$|^cactus$|^melon$|^pumpkin$|^bookshelf$|^chiseled_bookshelf$|^dried_kelp_block$|^bamboo_block$|^stripped_bamboo_block$|^deepslate$|^ancient_debris$|^muddy_mangrove_roots$)/;

const LIGHT: Record<string, number> = {
  glowstone: 15, sea_lantern: 15, jack_o_lantern: 15, lantern: 15, beacon: 15, shroomlight: 15, lava: 15, fire: 15,
  end_rod: 14, torch: 14, wall_torch: 14, soul_lantern: 10, soul_torch: 10, soul_wall_torch: 10, redstone_torch: 7, magma_block: 3,
};

/** Shape, collision and layer for one block state. */
function classify(block: string, p: Readonly<Record<string, string>> | null): BlockProperties {
  const props = p ?? {};
  const base: BlockProperties = { name: "", block, properties: p, hardness: blockHardness(block), lightEmission: LIGHT[block] ?? 0 };
  if (AIRLIKE.has(block)) return { ...base, shape: "none", layer: "invisible", solid: false, replaceable: true, hardness: block === "light" ? -1 : 0 };
  if (INVISIBLE_SOLID.has(block)) return { ...base, shape: "none", layer: "invisible", solid: true, targetable: false };
  if (block === "water" || block === "bubble_column") return { ...base, block: "water", shape: "liquid", layer: "translucent", solid: false, replaceable: true, hardness: -1 };
  if (block === "lava") return { ...base, shape: "liquid", layer: "opaque", opaque: false, solid: false, replaceable: true, hardness: -1 };

  // Multi-box geometry from block-state properties (stairs, fences, walls, doors, ...).
  const g = geometryFor(block, p);
  if (g) {
    const translucent = /_stained_glass_pane$|^nether_portal$/.test(block);
    return {
      ...base,
      shape: "box",
      layer: translucent ? "translucent" : "cutout",
      boxes: g.render,
      boxShift: g.shift,
      outline: g.outline ?? g.render,
      collision: g.collision,
      solid: g.collision.length > 0,
      replaceable: false,
      textures: g.textures as BlockTextures | undefined,
      elements: g.elements,
      modelRot: g.modelRot,
    };
  }

  // Box shapes (exact for these blocks).
  const box = (b: Box16, solid = true, collision?: Box16[]): BlockProperties => ({ ...base, shape: "box", layer: "cutout", box: b, solid, collision: solid ? (collision ?? [b]) : [] });
  if (block.endsWith("_slab")) {
    if (props.type === "double") return { ...base, shape: "cube" };
    return box(props.type === "top" ? [0, 8, 0, 16, 16, 16] : [0, 0, 0, 16, 8, 16]);
  }
  if (block.endsWith("_carpet") || block === "moss_carpet" || block === "pale_moss_carpet") return box([0, 0, 0, 16, 1, 16]);
  if (block === "snow") {
    const layers = Number(props.layers ?? 1);
    return { ...box([0, 0, 0, 16, 2 * layers, 16], true, layers > 1 ? [[0, 0, 0, 16, 2 * (layers - 1), 16]] : []), replaceable: layers === 1, solid: layers > 1 };
  }
  if (block === "farmland" || block === "dirt_path") return box([0, 0, 0, 16, 15, 16]);
  if (block.endsWith("_pressure_plate")) return box([1, 0, 1, 15, 1, 15], false);
  if (/rail$/.test(block) || block === "redstone_wire") return box([0, 0, 0, 16, 1, 16], false);
  if (block === "repeater" || block === "comparator") return box([0, 0, 0, 16, 2, 16]);
  if (block === "daylight_detector") return box([0, 0, 0, 16, 6, 16]);
  if (block.endsWith("_bed")) return box([0, 0, 0, 16, 9, 16]);
  if (/(^chest$|^trapped_chest$|^ender_chest$)/.test(block)) return box([1, 0, 1, 15, 14, 15]);
  if (block === "enchanting_table") return box([0, 0, 0, 16, 12, 16]);
  if (block === "stonecutter") return box([0, 0, 0, 16, 9, 16]);
  if (block === "end_portal_frame") return box([0, 0, 0, 16, 13, 16]);
  if (block === "cake" || block.endsWith("_cake")) return box([1, 0, 1, 15, 8, 15]);
  if (block === "lily_pad") return box([1, 0, 1, 15, 1, 15]);
  if (block === "lantern" || block === "soul_lantern" || /copper_lantern$/.test(block)) return box([5, 0, 5, 11, 9, 11]);
  if (CROSS.test(block)) {
    const replaceable = /^(short_grass|tall_grass|fern|large_fern|dead_bush|seagrass|tall_seagrass|vine|glow_lichen|fire|soul_fire|short_dry_grass|tall_dry_grass|bush)$/.test(block);
    return { ...base, shape: "cross", layer: "cutout", solid: block === "scaffolding", replaceable };
  }
  // Full-looking cubes whose collision is 2 px lower (the player sinks in), as on the server.
  if (block === "soul_sand" || block === "mud") return { ...base, shape: "cube", collision: [[0, 0, 0, 16, 14, 16]] };
  if (TRANSLUCENT_CUBE.test(block)) return { ...base, shape: "cube", layer: "translucent", opaque: false };
  if (CUTOUT_CUBE.test(block)) return { ...base, shape: "cube", layer: "cutout", opaque: false };
  return { ...base, shape: "cube" };
}

function texturesFor(block: string, p: Readonly<Record<string, string>> | null): BlockTextures {
  if (block === "grass_block" && p?.snowy === "true") return { top: "snow", side: "grass_block_snow", bottom: "dirt" };
  if (!TOP_TEXTURE.test(block)) return { all: block };
  const top = `${block}_top`;
  const bottom = NO_DISTINCT_BOTTOM.test(block) ? top : block === "grass_block" || block === "mycelium" || block === "podzol" || block.endsWith("_nylium") ? (block.endsWith("_nylium") ? "netherrack" : "dirt") : `${block}_bottom`;
  const axis = p?.axis;
  if (axis === "x") return { west: top, east: top, top: block, bottom: block, north: block, south: block };
  if (axis === "z") return { north: top, south: top, top: block, bottom: block, west: block, east: block };
  // Soil blocks with a grassy/fungal top strip on their sides use a dedicated side texture.
  const side = /^(grass_block|mycelium|podzol|crimson_nylium|warped_nylium)$/.test(block) ? `${block}_side` : block;
  return { top, bottom, side };
}

function stateName(block: string, p: Readonly<Record<string, string>> | null): string {
  if (!p) return block;
  return `${block}[${Object.entries(p).map(([k, v]) => `${k}=${v}`).join(",")}]`;
}

/**
 * Per-face textures (icons, particles, breaking) for a block drawn from model quads: for each
 * direction, the texture of the largest quad facing that way, else the model's most used texture.
 * Using the model's own names keeps the texture array to what the game models need.
 */
function quadFaceTextures(quads: readonly BakedQuad[]): BlockTextures {
  const best: Array<{ tex: string; area: number } | undefined> = [];
  const count = new Map<string, number>();
  for (const q of quads) {
    count.set(q.tex, (count.get(q.tex) ?? 0) + 1);
    if (q.normal > 5) continue;
    const p = q.pos;
    const ax = p[3] - p[0], ay = p[4] - p[1], az = p[5] - p[2], bx = p[9] - p[0], by = p[10] - p[1], bz = p[11] - p[2];
    const area = Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx);
    const cur = best[q.normal];
    if (!cur || area > cur.area) best[q.normal] = { tex: q.tex, area };
  }
  const common = [...count.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ?? "";
  const t = (i: number) => best[i]?.tex ?? common;
  return { west: t(0), east: t(1), bottom: t(2), top: t(3), north: t(4), south: t(5) };
}

/**
 * True when the model's quads close all six sides of the block (a full 16x16 face on each boundary),
 * so the block may hide its neighbours' faces. Shaped models (pointed dripstone, amethyst buds,
 * chorus plants, pots, ...) do not, and neighbours must keep their faces or the world shows through.
 */
function closesAllSides(quads: readonly BakedQuad[]): boolean {
  const closed = [false, false, false, false, false, false];
  for (const q of quads) {
    if (q.cull < 0) continue;
    const p = q.pos;
    let lo = [99, 99, 99], hi = [-99, -99, -99];
    for (let k = 0; k < 4; k++) for (let a = 0; a < 3; a++) {
      lo[a] = Math.min(lo[a], p[k * 3 + a]);
      hi[a] = Math.max(hi[a], p[k * 3 + a]);
    }
    const ext = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]].filter((e) => e >= 16 - 1e-4).length;
    if (ext >= 2) closed[q.cull] = true;
  }
  return closed.every(Boolean);
}

/**
 * Blocks kept on the hand-written path even with game models: the grass block (its side overlay is
 * composited into one texture with a tint marker) and redstone wire (colour per power level).
 */
const KEEP_HAND = /^(grass_block|redstone_wire)$/;

/**
 * `jar`: the game's block models from the player's JAR (assets/models/blocks.json). When given,
 * every block the game draws with a model takes its appearance from it; collision, outline and
 * render layer still come from the classification above. Without it (no import), the hand-written
 * shapes are used.
 */
export function buildServerRegistry(states: BlockStateTable, jar?: JarBlockData | null): BlockRegistry {
  const reg = new BlockRegistry();
  if (states[0]?.[0] !== "air") throw new Error("Block state 0 must be air");
  const resolver = jar ? new JarModelResolver(jar) : null;
  for (let i = 1; i < states.length; i++) {
    const [block, p] = states[i];
    let c = classify(block, p);
    if (resolver && c.shape !== "none" && c.shape !== "liquid" && !KEEP_HAND.test(block)) {
      const m = resolver.blockState(block, p);
      if (m && m.cubeVariants && c.shape === "cube") {
        // Full cubes stay on the merged-face path; variants (random rotations, mirrored stone, ...) and
        // per-face texture transforms are picked per cell there.
        const f = m.cubeVariants[0].faces;
        c = { ...c, textures: { west: f[0].tex, east: f[1].tex, bottom: f[2].tex, top: f[3].tex, north: f[4].tex, south: f[5].tex }, cubeVariants: m.cubeVariants };
      } else if (m) {
        c = { ...c, quads: m.quads, quadSlots: m.slots, elements: undefined, textures: quadFaceTextures(m.quads) };
        if (c.shape === "cube" && !closesAllSides(m.quads)) c = { ...c, opaque: false, layer: c.layer === "opaque" ? "cutout" : c.layer };
      }
      const off = jar?.offsets?.[block];
      if (m && off) c = { ...c, offset: off };
      if (m && p?.half === "upper") c = { ...c, seedBelow: true };
    }
    const def = reg.register({ ...c, name: stateName(block, p), textures: c.shape === "none" ? undefined : (c.textures ?? stateTextures(block, p) ?? texturesFor(c.block ?? block, p)) });
    if (def.id !== i) throw new Error(`Registry id ${def.id} does not match state id ${i}`);
  }
  return reg;
}
