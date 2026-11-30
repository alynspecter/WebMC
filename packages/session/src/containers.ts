import type { MerchantOffers } from "@webcraft/protocol";
import type { ItemStack, Writer } from "@webcraft/protocol";

/**
 * Container windows: menu types, click prediction and the click packet.
 *
 * Container Click layout (26.3, captured from the real client): VarInt window id, VarInt state id,
 * Short slot, Byte button, VarInt mode, Prefixed Array of (Short slot, Hashed Stack) changed slots,
 * Hashed Stack carried. Hashed Stack: Bool present, then VarInt item, VarInt count, Prefixed Array
 * of (VarInt component type, Int hash) added components, Prefixed Array of VarInt removed types.
 * The server treats the changed slots as the client's view and sends corrections for any slot that
 * differs, so predicting plain stacks and leaving the rest to the server stays in sync.
 */

/** menu registry, index = Open Screen menu type id (generic_9x3 = 2 confirmed live). */
export const MENU_TYPES = [
  "generic_9x1", "generic_9x2", "generic_9x3", "generic_9x4", "generic_9x5", "generic_9x6", "generic_3x3", "crafter_3x3",
  "anvil", "beacon", "blast_furnace", "brewing_stand", "crafting", "enchantment", "furnace", "grindstone", "hopper",
  "lectern", "loom", "merchant", "shulker_box", "smithing", "smoker", "cartography_table", "stonecutter",
] as const;

/** Slots belonging to the container itself (before the 36 player slots), by menu type. */
export const CONTAINER_SLOTS: Record<string, number> = {
  generic_9x1: 9, generic_9x2: 18, generic_9x3: 27, generic_9x4: 36, generic_9x5: 45, generic_9x6: 54, generic_3x3: 9,
  crafter_3x3: 10, anvil: 3, beacon: 1, blast_furnace: 3, brewing_stand: 5, crafting: 10, enchantment: 2, furnace: 3,
  grindstone: 3, hopper: 5, lectern: 1, loom: 4, merchant: 3, shulker_box: 27, smithing: 4, smoker: 3,
  cartography_table: 3, stonecutter: 2, inventory: 9,
};

/** Output slots whose click result depends on recipes (not predicted locally). */
export const RESULT_SLOTS: Record<string, number[]> = {
  inventory: [0], crafting: [0], furnace: [2], smoker: [2], blast_furnace: [2], anvil: [2], grindstone: [2],
  smithing: [3], stonecutter: [1], loom: [3], cartography_table: [2], merchant: [2], crafter_3x3: [9],
};

export interface Window {
  id: number;
  /** "inventory" for window 0, else a MENU_TYPES name. */
  menu: string;
  title: string;
  slots: Array<ItemStack | null>;
  stateId: number;
  /** Container properties (Set Container Property): furnace fuel/progress, brewing time, ... */
  data?: Record<number, number>;
  /** Merchant screens: the villager's offers (Merchant Offers) and the picked one. */
  trades?: MerchantOffers;
  selectedTrade?: number;
}

const MAX_1 = /(sword|pickaxe|_axe$|shovel|_hoe$|helmet|chestplate|leggings|boots|^bow$|crossbow|trident|shield|elytra|potion|water_bucket|lava_bucket|milk_bucket|powder_snow_bucket|_bucket$|_boat$|_raft$|minecart|saddle|totem|_bed$|music_disc|writable_book|written_book|enchanted_book|spyglass|brush|^mace$|horse_armor|nautilus_armor|fishing_rod|flint_and_steel|^shears$|on_a_stick|bundle$|harness$|^cake$|shulker_box$|_spear$)/;
const MAX_16 = /^(ender_pearl|snowball|egg|blue_egg|brown_egg|bucket|honey_bottle|armor_stand|.*_sign|.*_hanging_sign|.*_banner|wind_charge)$/;

/** Max stack size: the max_stack_size component when present, else by item kind. */
export function maxStack(stack: ItemStack, name: string): number {
  const c = stack.components.max_stack_size;
  if (typeof c === "number") return c;
  if (name === "bucket") return 16;
  if (MAX_1.test(name)) return 1;
  if (MAX_16.test(name)) return 16;
  return 64;
}

const sameItem = (a: ItemStack, b: ItemStack) =>
  a.item === b.item && JSON.stringify(a.components, (_k, v) => (typeof v === "bigint" ? `${v}` : v)) === JSON.stringify(b.components, (_k, v) => (typeof v === "bigint" ? `${v}` : v)) && a.removed.join() === b.removed.join();
const withCount = (s: ItemStack, count: number): ItemStack | null => (count > 0 ? { ...s, count } : null);
/**
 * Quick craft (drag) result: AbstractContainerMenu.getQuickCraftPlaceCount, type 0 (left drag)
 * splits the carried count evenly, type 1 (right drag) puts one in each slot; slots fill up to the
 * stack size and the rest stays on the cursor. Slots that cannot take the stack are skipped.
 */
export function predictQuickCraft(w: Window, cursor: ItemStack, slots: number[], type: 0 | 1, name: (s: ItemStack) => string): ClickResult {
  const changed = new Map<number, ItemStack | null>();
  const max = maxStack(cursor, name(cursor));
  const ok = slots.filter((i) => i >= 0 && i < w.slots.length && !(RESULT_SLOTS[w.menu] ?? []).includes(i) && (!w.slots[i] || sameItem(w.slots[i]!, cursor)));
  if (!ok.length) return { changed, carried: cursor, predicted: false };
  const per = type === 0 ? Math.floor(cursor.count / ok.length) : 1;
  let left = cursor.count;
  for (const i of ok) {
    if (left <= 0 || per <= 0) break;
    const have = w.slots[i]?.count ?? 0;
    const put = Math.min(per, max - have, left);
    if (put <= 0) continue;
    changed.set(i, { ...cursor, count: have + put });
    left -= put;
  }
  return { changed, carried: withCount(cursor, left), predicted: true };
}

/** A stack the client can describe as a hashed stack (no components to hash). */
export const hashable = (s: ItemStack | null) => !s || (Object.keys(s.components).length === 0 && s.removed.length === 0);

export interface ClickResult {
  /** Predicted new contents of changed slots (window slot index → stack). */
  changed: Map<number, ItemStack | null>;
  carried: ItemStack | null;
  /** False when the outcome depends on the server (recipes, shift-click, unknown sizes). */
  predicted: boolean;
}

/**
 * Local prediction of a click (the vanilla rules for PICKUP, SWAP and THROW). Other modes and
 * result slots are left to the server (predicted = false: nothing changes until it answers).
 */
export function predictClick(w: Window, cursor: ItemStack | null, slot: number, button: number, mode: number, name: (s: ItemStack) => string): ClickResult {
  const changed = new Map<number, ItemStack | null>();
  const none: ClickResult = { changed, carried: cursor, predicted: false };
  if (mode === 0) {
    if (slot === -999) {
      if (!cursor) return none;
      return { changed, carried: button === 0 ? null : withCount(cursor, cursor.count - 1), predicted: true };
    }
    if (slot < 0 || slot >= w.slots.length || (RESULT_SLOTS[w.menu] ?? []).includes(slot)) return none;
    const s = w.slots[slot];
    if (!s && !cursor) return { changed, carried: null, predicted: true };
    if (!s && cursor) {
      const n = button === 0 ? cursor.count : 1;
      changed.set(slot, withCount(cursor, n));
      return { changed, carried: withCount(cursor, cursor.count - n), predicted: true };
    }
    if (s && !cursor) {
      const take = button === 0 ? s.count : Math.ceil(s.count / 2);
      changed.set(slot, withCount(s, s.count - take));
      return { changed, carried: withCount(s, take), predicted: true };
    }
    if (s && cursor) {
      if (sameItem(s, cursor)) {
        const max = maxStack(s, name(s));
        const room = Math.max(0, max - s.count);
        const move = Math.min(room, button === 0 ? cursor.count : 1);
        changed.set(slot, withCount(s, s.count + move));
        return { changed, carried: withCount(cursor, cursor.count - move), predicted: true };
      }
      changed.set(slot, cursor);
      return { changed, carried: s, predicted: true };
    }
  }
  if (mode === 2 && slot >= 0 && slot < w.slots.length) {
    // Swap with hotbar slot `button` (0-8) or the offhand (40).
    const containerSlots = w.slots.length - 36;
    const hb = button === 40 ? (w.menu === "inventory" ? 45 : -1) : w.menu === "inventory" ? 36 + button : containerSlots + 27 + button;
    if (hb < 0 || (RESULT_SLOTS[w.menu] ?? []).includes(slot)) return none;
    changed.set(slot, w.slots[hb]);
    changed.set(hb, w.slots[slot]);
    return { changed, carried: cursor, predicted: true };
  }
  if (mode === 4 && slot >= 0 && slot < w.slots.length && !cursor) {
    const s = w.slots[slot];
    if (!s || (RESULT_SLOTS[w.menu] ?? []).includes(slot)) return none;
    changed.set(slot, button === 0 ? withCount(s, s.count - 1) : null);
    return { changed, carried: cursor, predicted: true };
  }
  return none;
}

function writeHashed(w: Writer, s: ItemStack | null): void {
  if (!s) {
    w.bool(false);
    return;
  }
  w.bool(true).varInt(s.item).varInt(s.count).varInt(0).varInt(0);
}

/**
 * Container Click body. Only stacks without components are listed as changed (their hash would
 * be needed otherwise); the server corrects everything else.
 */
export const writeContainerClick = (windowId: number, stateId: number, slot: number, button: number, mode: number, r: ClickResult) => (w: Writer) => {
  w.varInt(windowId).varInt(stateId).i16(slot).i8(button).varInt(mode);
  const listed = r.predicted ? [...r.changed].filter(([, s]) => hashable(s)) : [];
  w.varInt(listed.length);
  for (const [i, s] of listed) {
    w.i16(i);
    writeHashed(w, s);
  }
  writeHashed(w, r.predicted && hashable(r.carried) ? r.carried : null);
};
