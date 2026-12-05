import { ProtocolError, Writer, type Reader } from "./buffer";
import { readNetworkNbt, type NbtValue } from "./nbt";

/**
 * Slot data (protocol 777, minecraft.wiki "Slot data"):
 *   Item Count VarInt; if > 0: Item ID VarInt, components-to-add count VarInt, components-to-remove
 *   count VarInt, then each added component as (type VarInt, data), then each removed type VarInt.
 * Component data formats differ per type; only the types below are implemented. Component type
 * numbers come from the `minecraft:data_component_type` registry (self-contained list in data/registries.ts), so
 * readers are keyed by name and no numeric IDs are hard-coded.
 */
export interface ItemStack {
  count: number;
  /** `minecraft:item` registry id. */
  item: number;
  /** Added components by name (decoded values; format depends on the component). */
  components: Record<string, unknown>;
  /** Removed default components (type ids). */
  removed: number[];
}

export class UnsupportedComponentError extends ProtocolError {
  constructor(readonly component: string) {
    super(`Item data component "${component}" is not supported yet; the rest of this packet cannot be read`);
  }
}

type ComponentReader = (r: Reader, ctx: SlotContext) => unknown;

export interface SlotContext {
  /** Index → name of the `minecraft:data_component_type` registry (without "minecraft:"). */
  componentNames: readonly string[];
}

const text = (r: Reader) => readNetworkNbt(r);
const idSet = (r: Reader): { tag: string } | { ids: number[] } => {
  const type = r.varInt();
  if (type === 0) return { tag: r.identifier() };
  const ids: number[] = [];
  for (let i = 0; i < type - 1; i++) ids.push(r.varInt());
  return { ids };
};
/** "ID or Sound Event": VarInt registry id + 1, or 0 followed by an inline sound event. */
const idOrSound = (r: Reader): number | { sound: string; range: number | null } => {
  const id = r.varInt();
  if (id !== 0) return id - 1;
  return { sound: r.identifier(), range: r.prefixedOptional(() => r.f32()) };
};
const enchants = (r: Reader) => r.prefixedArray(() => ({ id: r.varInt(), level: r.varInt() }), 1024);

/** Potion effect instance: type id, then details (amplifier, duration, flags, optional hidden effect). */
function effectDetails(r: Reader): unknown {
  return {
    amplifier: r.varInt(),
    duration: r.varInt(),
    ambient: r.bool(),
    showParticles: r.bool(),
    showIcon: r.bool(),
    hidden: r.prefixedOptional(() => effectDetails(r)),
  };
}
const effect = (r: Reader) => ({ id: r.varInt(), details: effectDetails(r) });
/** Consume effect (consumable / death_protection): VarInt type, then type-specific data. */
function consumeEffect(r: Reader): unknown {
  const type = r.varInt();
  switch (type) {
    case 0: return { type, effects: r.prefixedArray(() => effect(r), 256), probability: r.f32() }; // apply_effects
    case 1: return { type, effects: idSet(r) }; // remove_effects
    case 2: return { type }; // clear_all_effects
    case 3: return { type, diameter: r.f32() }; // teleport_randomly
    case 4: return { type, sound: idOrSound(r) }; // play_sound
    default: throw new ProtocolError(`Unknown consume effect type ${type}`);
  }
}
/** Holder: VarInt id + 1; 0 means an inline value, which is not decoded here. */
const holderId = (what: string) => (r: Reader) => {
  const h = r.varInt();
  if (h === 0) throw new UnsupportedComponentError(`${what} (inline definition)`);
  return h - 1;
};
/** EitherHolder: Bool (true = holder) then a holder, else a registry key. */
const eitherHolder = (what: string) => (r: Reader) => (r.bool() ? holderId(what)(r) : r.identifier());

const READERS: Record<string, ComponentReader> = {
  // Additions for 26.3 and components that used to stop item decoding.
  minimum_attack_charge: (r) => r.f32(),
  dye: (r) => r.varInt(),
  consumable: (r) => ({ seconds: r.f32(), animation: r.varInt(), sound: idOrSound(r), particles: r.bool(), effects: r.prefixedArray(() => consumeEffect(r), 256) }),
  death_protection: (r) => r.prefixedArray(() => consumeEffect(r), 256),
  potion_contents: (r) => ({
    potion: r.prefixedOptional(() => r.varInt()),
    color: r.prefixedOptional(() => r.i32()),
    effects: r.prefixedArray(() => effect(r), 256),
    name: r.prefixedOptional(() => r.string()),
  }),
  potion_duration_scale: (r) => r.f32(),
  suspicious_stew_effects: (r) => r.prefixedArray(() => ({ id: r.varInt(), duration: r.varInt() }), 256),
  trim: (r) => ({ material: holderId("trim material")(r), pattern: holderId("trim pattern")(r) }),
  provides_trim_material: eitherHolder("trim material"),
  instrument: eitherHolder("instrument"),
  jukebox_playable: eitherHolder("jukebox song"),
  ominous_bottle_amplifier: (r) => r.varInt(),
  base_color: (r) => r.varInt(),
  note_block_sound: (r) => r.identifier(),
  block_state: (r) => r.prefixedArray(() => [r.string(), r.string()], 256),
  container: (r, ctx) => r.prefixedArray(() => readSlot(r, ctx), 256),
  charged_projectiles: (r, ctx) => r.prefixedArray(() => readSlot(r, ctx), 256),
  pot_decorations: (r) => r.prefixedArray(() => r.varInt(), 4),
  lodestone_tracker: (r) => ({ target: r.prefixedOptional(() => ({ dimension: r.identifier(), pos: r.position() })), tracked: r.bool() }),
  firework_explosion: (r) => fireworkExplosion(r),
  fireworks: (r) => ({ flight: r.varInt(), explosions: r.prefixedArray(() => fireworkExplosion(r), 256) }),
  map_decorations: (r) => readNetworkNbt(r),
  debug_stick_state: (r) => readNetworkNbt(r),
  recipes: (r) => readNetworkNbt(r),
  container_loot: (r) => readNetworkNbt(r),
  bucket_entity_data: (r) => readNetworkNbt(r),
  banner_patterns: (r) => r.prefixedArray(() => ({ pattern: holderId("banner pattern")(r), color: r.varInt() }), 256),
  // Mob variant components: registry ids or enum values, one VarInt each.
  ...Object.fromEntries(
    ["villager/variant", "wolf/variant", "wolf/sound_variant", "wolf/collar", "fox/variant", "salmon/size", "parrot/variant", "tropical_fish/pattern",
      "tropical_fish/base_color", "tropical_fish/pattern_color", "mooshroom/variant", "rabbit/variant", "pig/variant", "pig/sound_variant", "cow/variant",
      "cow/sound_variant", "chicken/variant", "chicken/sound_variant", "zombie_nautilus/variant", "frog/variant", "horse/variant", "llama/variant",
      "axolotl/variant", "cat/variant", "cat/sound_variant", "cat/collar", "sheep/color", "shulker/color"].map((n) => [n, (r: Reader) => r.varInt()]),
  ),
  custom_data: (r) => readNetworkNbt(r),
  max_stack_size: (r) => r.varInt(),
  max_damage: (r) => r.varInt(),
  damage: (r) => r.varInt(),
  unbreakable: () => true,
  custom_name: text,
  item_name: text,
  item_model: (r) => r.identifier(),
  lore: (r) => r.prefixedArray(() => text(r), 256),
  rarity: (r) => r.varInt(),
  enchantments: enchants,
  stored_enchantments: enchants,
  attribute_modifiers: (r) =>
    r.prefixedArray(() => ({ attribute: r.varInt(), id: r.identifier(), value: r.f64(), operation: r.varInt(), slot: r.varInt() }), 1024),
  custom_model_data: (r) => ({
    floats: r.prefixedArray(() => r.f32()),
    flags: r.prefixedArray(() => r.bool()),
    strings: r.prefixedArray(() => r.string()),
    colors: r.prefixedArray(() => r.i32()),
  }),
  tooltip_display: (r) => ({ hideTooltip: r.bool(), hidden: r.prefixedArray(() => r.varInt()) }),
  repair_cost: (r) => r.varInt(),
  creative_slot_lock: () => true,
  enchantment_glint_override: (r) => r.bool(),
  intangible_projectile: (r) => readNetworkNbt(r),
  food: (r) => ({ nutrition: r.varInt(), saturation: r.f32(), canAlwaysEat: r.bool() }),
  use_remainder: (r, ctx) => readSlot(r, ctx),
  use_cooldown: (r) => ({ seconds: r.f32(), group: r.prefixedOptional(() => r.identifier()) }),
  damage_resistant: idSet,
  tool: (r) => ({
    rules: r.prefixedArray(() => ({ blocks: idSet(r), speed: r.prefixedOptional(() => r.f32()), correctForDrops: r.prefixedOptional(() => r.bool()) })),
    defaultMiningSpeed: r.f32(),
    damagePerBlock: r.varInt(),
    canDestroyBlocksInCreative: r.bool(),
  }),
  weapon: (r) => ({ damagePerAttack: r.varInt(), disableBlockingFor: r.f32() }),
  enchantable: (r) => r.varInt(),
  equippable: (r) => ({
    slot: r.varInt(),
    equipSound: idOrSound(r),
    model: r.prefixedOptional(() => r.identifier()),
    cameraOverlay: r.prefixedOptional(() => r.identifier()),
    allowedEntities: r.prefixedOptional(() => idSet(r)),
    dispensable: r.bool(),
    swappable: r.bool(),
    damageOnHurt: r.bool(),
    canBeSheared: r.bool(),
    shearingSound: idOrSound(r),
  }),
  repairable: idSet,
  glider: () => true,
  tooltip_style: (r) => r.identifier(),
  dyed_color: (r) => r.i32(),
  map_id: (r) => r.varInt(),
  map_post_processing: (r) => r.varInt(),
  bundle_contents: (r, ctx) => r.prefixedArray(() => readSlot(r, ctx), 256),
  writable_book_content: (r) => r.prefixedArray(() => ({ raw: r.string(1024), filtered: r.prefixedOptional(() => r.string(1024)) }), 100),
  written_book_content: (r) => ({
    title: r.string(32),
    filteredTitle: r.prefixedOptional(() => r.string(32)),
    author: r.string(),
    generation: r.varInt(),
    pages: r.prefixedArray(() => ({ raw: text(r), filtered: r.prefixedOptional(() => text(r)) }), 100),
    resolved: r.bool(),
  }),
};

function fireworkExplosion(r: Reader): unknown {
  return { shape: r.varInt(), colors: r.prefixedArray(() => r.i32(), 256), fadeColors: r.prefixedArray(() => r.i32(), 256), trail: r.bool(), twinkle: r.bool() };
}

export const SUPPORTED_COMPONENTS: readonly string[] = Object.keys(READERS);

/** Reads one Slot. Returns null for an empty slot (count 0). */
export function readSlot(r: Reader, ctx: SlotContext): ItemStack | null {
  const count = r.varInt();
  if (count <= 0) return null;
  const item = r.varInt();
  const nAdd = r.varInt();
  const nRemove = r.varInt();
  if (nAdd < 0 || nAdd > 256 || nRemove < 0 || nRemove > 256) throw new ProtocolError(`Bad component counts ${nAdd}/${nRemove}`);
  const components: Record<string, unknown> = {};
  for (let i = 0; i < nAdd; i++) {
    const type = r.varInt();
    const full = ctx.componentNames[type];
    if (full === undefined) throw new ProtocolError(`Unknown data component type id ${type}`);
    const name = full.replace(/^minecraft:/, "");
    const reader = READERS[name];
    if (!reader) throw new UnsupportedComponentError(name);
    components[name] = reader(r, ctx);
  }
  const removed: number[] = [];
  for (let i = 0; i < nRemove; i++) removed.push(r.varInt());
  return { count, item, components, removed };
}

/**
 * Component writers for stacks the client makes itself (creative inventory). Only what the
 * creative tabs need: potions, enchanted books, ominous bottles and firework rockets.
 */
const WRITERS: Record<string, (w: Writer, v: any) => void> = {
  potion_contents: (w, v: { potion?: number | null }) => {
    w.bool(v.potion != null);
    if (v.potion != null) w.varInt(v.potion);
    w.bool(false).varInt(0).bool(false); // no custom colour, no custom effects, no custom name
  },
  stored_enchantments: (w, v: Array<{ id: number; level: number }>) => {
    w.varInt(v.length);
    for (const e of v) w.varInt(e.id).varInt(e.level);
  },
  enchantments: (w, v: Array<{ id: number; level: number }>) => WRITERS.stored_enchantments(w, v),
  ominous_bottle_amplifier: (w, v: number) => w.varInt(v),
  fireworks: (w, v: { flight: number }) => w.varInt(v.flight).varInt(0),
};

/** True when every component of the stack can be written by writeUntrustedSlot. */
export const writableStack = (s: ItemStack | null): boolean => !s || (s.removed.length === 0 && Object.keys(s.components).every((k) => k in WRITERS));

/**
 * Writes a Slot in the "untrusted" form the server reads from Set Creative Mode Slot
 * (ItemStack.OPTIONAL_UNTRUSTED_STREAM_CODEC): like readSlot's format, but each component's
 * data is prefixed with its length in bytes. Components without a writer are left out.
 */
export function writeUntrustedSlot(w: Writer, s: ItemStack | null, componentNames: readonly string[]): void {
  if (!s || s.count <= 0) {
    w.varInt(0);
    return;
  }
  const parts: Array<[number, Uint8Array]> = [];
  for (const [name, value] of Object.entries(s.components)) {
    const type = componentNames.findIndex((n) => n.replace(/^minecraft:/, "") === name);
    const write = WRITERS[name];
    if (type < 0 || !write) continue;
    const body = new Writer();
    write(body, value);
    parts.push([type, body.toBytes()]);
  }
  w.varInt(s.count).varInt(s.item).varInt(parts.length).varInt(0);
  for (const [type, body] of parts) w.varInt(type).varInt(body.length).bytes(body);
}

export interface ContainerContent {
  windowId: number;
  stateId: number;
  /** Slots read before any failure; `complete` says whether all were read. */
  slots: Array<ItemStack | null>;
  carried: ItemStack | null;
  complete: boolean;
  error: string | null;
}

/** Set Container Content: Window ID VarInt, State ID VarInt, Prefixed Array of Slot, Carried Item Slot. */
export function decodeContainerContent(r: Reader, ctx: SlotContext): ContainerContent {
  const windowId = r.varInt();
  const stateId = r.varInt();
  const n = r.varInt();
  if (n < 0 || n > 1024) throw new ProtocolError(`Bad slot count ${n}`);
  const slots: Array<ItemStack | null> = [];
  try {
    for (let i = 0; i < n; i++) slots.push(readSlot(r, ctx));
    const carried = readSlot(r, ctx);
    return { windowId, stateId, slots, carried, complete: true, error: null };
  } catch (e) {
    if (!(e instanceof ProtocolError)) throw e;
    return { windowId, stateId, slots, carried: null, complete: false, error: e.message };
  }
}

/** Set Container Slot: Window ID VarInt, State ID VarInt, Slot Short, Slot Data. */
export function decodeContainerSlot(r: Reader, ctx: SlotContext): { windowId: number; stateId: number; slot: number; stack: ItemStack | null } {
  return { windowId: r.varInt(), stateId: r.varInt(), slot: r.i16(), stack: readSlot(r, ctx) };
}

/** Set Player Inventory Slot: Slot VarInt (player inventory index, not a window index), Slot Data. */
export function decodePlayerInventorySlot(r: Reader, ctx: SlotContext): { slot: number; stack: ItemStack | null } {
  return { slot: r.varInt(), stack: readSlot(r, ctx) };
}

export type { NbtValue };

/** Item Cost in a trade: VarInt item, VarInt count, then exact components (VarInt n, type + value each). */
export interface ItemCost {
  item: number;
  count: number;
  components: Record<string, unknown>;
}

function readItemCost(r: Reader, ctx: SlotContext): ItemCost {
  const item = r.varInt();
  const count = r.varInt();
  const n = r.varInt();
  if (n < 0 || n > 256) throw new ProtocolError(`Bad item cost component count ${n}`);
  const components: Record<string, unknown> = {};
  for (let i = 0; i < n; i++) {
    const type = r.varInt();
    const full = ctx.componentNames[type];
    if (full === undefined) throw new ProtocolError(`Unknown data component type id ${type}`);
    const name = full.replace(/^minecraft:/, "");
    const reader = READERS[name];
    if (!reader) throw new UnsupportedComponentError(name);
    components[name] = reader(r, ctx);
  }
  return { item, count, components };
}

export interface MerchantOffer {
  costA: ItemCost;
  result: ItemStack | null;
  costB: ItemCost | null;
  outOfStock: boolean;
  uses: number;
  maxUses: number;
  xp: number;
  specialPrice: number;
  priceMultiplier: number;
  demand: number;
}

export interface MerchantOffers {
  windowId: number;
  offers: MerchantOffer[];
  villagerLevel: number;
  villagerXp: number;
  showProgress: boolean;
  canRestock: boolean;
}

/**
 * Merchant Offers (0x35, from a live capture of the real client trading, 2026-11-29): VarInt window,
 * offers (VarInt count; cost A, result stack, optional cost B, out-of-stock bool, i32 uses, i32 max
 * uses, i32 xp, i32 special price, f32 price multiplier, i32 demand), VarInt level, VarInt xp,
 * bool show progress, bool can restock.
 */
export function decodeMerchantOffers(r: Reader, ctx: SlotContext): MerchantOffers {
  const windowId = r.varInt();
  const offers = r.prefixedArray(() => {
    const costA = readItemCost(r, ctx);
    const result = readSlot(r, ctx);
    const costB = r.bool() ? readItemCost(r, ctx) : null;
    return {
      costA, result, costB,
      outOfStock: r.bool(),
      uses: r.i32(), maxUses: r.i32(), xp: r.i32(), specialPrice: r.i32(),
      priceMultiplier: r.f32(), demand: r.i32(),
    };
  }, 256);
  return { windowId, offers, villagerLevel: r.varInt(), villagerXp: r.varInt(), showProgress: r.bool(), canRestock: r.bool() };
}
