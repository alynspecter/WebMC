import { font } from "./font";
import { potionName } from "./potions";
import { textToPlain, type ItemStack } from "@webcraft/protocol";
import type { ServerSession } from "@webcraft/session";

/**
 * Vanilla item properties the client needs for display (durability bar, tooltips). Values are the
 * vanilla defaults for each item (Item.Properties / ToolMaterial / ArmorMaterial); a stack's own
 * max_damage component overrides the durability.
 */
const TIERS: Record<string, { dur: number; sword: number; axe: [number, number]; pick: number; shovel: number; hoe: number }> = {
  wooden: { dur: 59, sword: 4, axe: [7, 0.8], pick: 2, shovel: 2.5, hoe: 1 },
  stone: { dur: 131, sword: 5, axe: [9, 0.8], pick: 3, shovel: 3.5, hoe: 2 },
  copper: { dur: 190, sword: 5, axe: [9, 0.8], pick: 3, shovel: 3.5, hoe: 2 },
  iron: { dur: 250, sword: 6, axe: [9, 0.9], pick: 4, shovel: 4.5, hoe: 3 },
  golden: { dur: 32, sword: 4, axe: [7, 1.0], pick: 2, shovel: 2.5, hoe: 1 },
  diamond: { dur: 1561, sword: 7, axe: [9, 1.0], pick: 5, shovel: 5.5, hoe: 4 },
  netherite: { dur: 2031, sword: 8, axe: [10, 1.0], pick: 6, shovel: 6.5, hoe: 4 },
};
/** Armor: durability multiplier and defense per piece [boots, leggings, chestplate, helmet], toughness, knockback resistance. */
const ARMOR: Record<string, { mul: number; def: [number, number, number, number]; tough: number; kb: number }> = {
  leather: { mul: 5, def: [1, 2, 3, 1], tough: 0, kb: 0 },
  copper: { mul: 11, def: [1, 3, 4, 2], tough: 0, kb: 0 },
  chainmail: { mul: 15, def: [1, 4, 5, 2], tough: 0, kb: 0 },
  iron: { mul: 15, def: [2, 5, 6, 2], tough: 0, kb: 0 },
  golden: { mul: 7, def: [1, 3, 5, 2], tough: 0, kb: 0 },
  diamond: { mul: 33, def: [3, 6, 8, 3], tough: 2, kb: 0 },
  netherite: { mul: 37, def: [3, 6, 8, 3], tough: 3, kb: 0.1 },
};
const PIECES = ["boots", "leggings", "chestplate", "helmet"] as const;
const PIECE_BASE = [13, 15, 16, 11];
const SLOT_TEXT = ["When on Feet:", "When on Legs:", "When on Body:", "When on Head:"];
const OTHER_DURABILITY: Record<string, number> = {
  bow: 384, crossbow: 465, trident: 250, shield: 336, fishing_rod: 64, shears: 238, flint_and_steel: 64,
  carrot_on_a_stick: 25, warped_fungus_on_a_stick: 100, elytra: 432, mace: 500, brush: 64, turtle_helmet: 275, wolf_armor: 64,
};

interface Stats {
  durability: number;
  attack?: [number, number];
  armor?: { slot: number; defense: number; toughness: number; kb: number };
}

function stats(name: string): Stats | null {
  const m = /^(wooden|stone|copper|iron|golden|diamond|netherite)_(sword|axe|pickaxe|shovel|hoe)$/.exec(name);
  if (m) {
    const t = TIERS[m[1]];
    const attack: [number, number] =
      m[2] === "sword" ? [t.sword, 1.6] : m[2] === "axe" ? t.axe : m[2] === "pickaxe" ? [t.pick, 1.2] : m[2] === "shovel" ? [t.shovel, 1.0] : [1, t.hoe];
    return { durability: t.dur, attack };
  }
  const a = /^(leather|copper|chainmail|iron|golden|diamond|netherite)_(boots|leggings|chestplate|helmet)$/.exec(name);
  if (a) {
    const mat = ARMOR[a[1]];
    const i = PIECES.indexOf(a[2] as (typeof PIECES)[number]);
    return { durability: PIECE_BASE[i] * mat.mul, armor: { slot: i, defense: mat.def[i], toughness: mat.tough, kb: mat.kb } };
  }
  if (name === "turtle_helmet") return { durability: 275, armor: { slot: 3, defense: 2, toughness: 0, kb: 0 } };
  if (name === "trident") return { durability: 250, attack: [9, 1.1] };
  if (name === "mace") return { durability: 500, attack: [6, 0.6] };
  const d = OTHER_DURABILITY[name];
  return d ? { durability: d } : null;
}

/** Max durability of a stack (its max_damage component, else the vanilla default), or 0. */
export function maxDurability(stack: ItemStack, name: string): number {
  const own = stack.components.max_damage;
  if (typeof own === "number") return own;
  return stats(name)?.durability ?? 0;
}

/**
 * Vanilla ItemRenderer durability bar: shown once damaged; 13 px wide, black 13x2 back, colour
 * hue from green (full) to red (broken).
 */
export function drawDurabilityBar(c: CanvasRenderingContext2D, stack: ItemStack, name: string, x: number, y: number): void {
  const damage = typeof stack.components.damage === "number" ? stack.components.damage : 0;
  const max = maxDurability(stack, name);
  if (damage <= 0 || max <= 0) return;
  const frac = Math.max(0, (max - damage) / max);
  const w = Math.round(13 - (damage * 13) / max);
  c.fillStyle = "#000";
  c.fillRect(x + 2, y + 13, 13, 2);
  c.fillStyle = `hsl(${Math.round(frac * 120)}, 100%, 50%)`;
  c.fillRect(x + 2, y + 13, Math.max(0, w), 1);
}

/** "Diamond Pickaxe" from "diamond_pickaxe". */
export function englishName(id: string): string {
  return id.split("_").map((w) => (w === "of" || w === "on" || w === "a" || w === "the" ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(" ");
}

export interface TooltipLine {
  text: string;
  color: string;
  italic?: boolean;
}

const ROMAN = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];
const RARITY_COLOR: Record<string, string> = { common: "#ffffff", uncommon: "#ffff55", rare: "#55ffff", epic: "#ff55ff" };
const UNCOMMON = /^(enchanted_book|experience_bottle|dragon_breath|elytra|creeper_head|dragon_head|piglin_head|player_head|skeleton_skull|wither_skeleton_skull|zombie_head|heart_of_the_sea|nether_star|totem_of_undying|trial_key|.*_smithing_template|music_disc_.*|golden_apple)$/;
const RARE = /^(beacon|conduit|end_crystal|enchanted_golden_apple_?|ominous_trial_key|heavy_core|mace|trident)$/;
const EPIC = /^(command_block|chain_command_block|repeating_command_block|structure_block|jigsaw|structure_void|barrier|light|debug_stick|dragon_egg|enchanted_golden_apple|knowledge_book)$/;

function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}

/** Enchantment line: "Efficiency V", "Mending" (max level 1), curses in red. */
function enchantLines(list: unknown, s: ServerSession): TooltipLine[] {
  if (!Array.isArray(list)) return [];
  const reg = s.registryData("minecraft:enchantment");
  return (list as Array<{ id: number; level: number }>).map((e) => {
    const id = (reg?.names[e.id] ?? `enchantment ${e.id}`).replace(/^minecraft:/, "");
    const data = reg?.data[e.id] as { max_level?: number; description?: unknown } | null | undefined;
    const curse = id.endsWith("_curse");
    const base = curse ? `Curse of ${englishName(id.replace(/_curse$/, ""))}` : englishName(id);
    const desc = data?.description ? textToPlain(data.description) : "";
    const label = desc && !desc.startsWith("enchantment.") ? desc : base;
    const maxLevel = data?.max_level ?? (/(mending|silk_touch|infinity|flame|channeling|multishot|aqua_affinity|_curse)$/.test(id) ? 1 : 5);
    const lvl = maxLevel === 1 && e.level === 1 ? "" : ` ${ROMAN[e.level] ?? e.level}`;
    return { text: `${label}${lvl}`, color: curse ? "#ff5555" : "#aaaaaa" };
  });
}

/** Vanilla-style tooltip lines: name (rarity colour), enchantments, lore, attribute modifiers. */
export function itemTooltip(stack: ItemStack, s: ServerSession): TooltipLine[] {
  const id = s.itemName(stack) ?? "?";
  const comp = stack.components;
  const enchanted = Array.isArray(comp.enchantments) && comp.enchantments.length > 0;
  let rarity = typeof comp.rarity === "number" ? (["common", "uncommon", "rare", "epic"][comp.rarity] ?? "common") : EPIC.test(id) ? "epic" : RARE.test(id) ? "rare" : UNCOMMON.test(id) ? "uncommon" : "common";
  if (enchanted) rarity = rarity === "common" || rarity === "uncommon" ? "rare" : "epic";
  const custom = comp.custom_name;
  const itemName = comp.item_name;
  const name = custom ? textToPlain(custom) : itemName ? textToPlain(itemName) : (potionName(id, stack) ?? englishName(id));
  const lines: TooltipLine[] = [{ text: name, color: RARITY_COLOR[rarity], italic: !!custom }];
  lines.push(...enchantLines(comp.enchantments, s), ...enchantLines(comp.stored_enchantments, s));
  if (Array.isArray(comp.lore)) for (const l of comp.lore) lines.push({ text: textToPlain(l), color: "#aa00aa", italic: true });
  const st = stats(id);
  if (st?.attack) {
    lines.push({ text: "", color: "#fff" }, { text: "When in Main Hand:", color: "#aaaaaa" });
    lines.push({ text: ` ${fmt(st.attack[0])} Attack Damage`, color: "#00aa00" }, { text: ` ${fmt(st.attack[1])} Attack Speed`, color: "#00aa00" });
  } else if (st?.armor) {
    const a = st.armor;
    lines.push({ text: "", color: "#fff" }, { text: SLOT_TEXT[a.slot], color: "#aaaaaa" });
    lines.push({ text: `+${fmt(a.defense)} Armor`, color: "#5555ff" });
    if (a.toughness) lines.push({ text: `+${fmt(a.toughness)} Armor Toughness`, color: "#5555ff" });
    if (a.kb) lines.push({ text: `+${fmt(a.kb * 10)} Knockback Resistance`, color: "#5555ff" });
  }
  if (comp.unbreakable !== undefined) lines.push({ text: "Unbreakable", color: "#5555ff" });
  return lines;
}

/** Vanilla tooltip box: dark translucent fill, purple gradient border, 10 px line spacing (first line +2). */
export function drawTooltip(c: CanvasRenderingContext2D, lines: TooltipLine[], mx: number, my: number, maxW: number, maxH: number): void {
  c.save();
  c.textBaseline = "top";
  c.textAlign = "left";
  const width = Math.max(...lines.map((l) => font.width(l.text)));
  const height = lines.length * 10 + (lines.length > 1 ? 2 : 0) - 2;
  let x = mx + 12, y = my - 12;
  if (x + width + 4 > maxW) x = Math.max(4, mx - 16 - width);
  y = Math.max(4, Math.min(y, maxH - height - 4));
  c.fillStyle = "rgba(16,0,16,0.94)";
  c.fillRect(x - 3, y - 4, width + 6, height + 8);
  c.fillRect(x - 4, y - 3, width + 8, height + 6);
  const grad = c.createLinearGradient(0, y - 3, 0, y + height + 3);
  grad.addColorStop(0, "rgba(80,0,255,0.31)");
  grad.addColorStop(1, "rgba(40,0,127,0.31)");
  c.strokeStyle = grad;
  c.lineWidth = 1;
  c.strokeRect(x - 2.5, y - 2.5, width + 5, height + 5);
  let ty = y;
  lines.forEach((l, i) => {
    font.draw(c, l.text, x, ty, l.color);
    ty += i === 0 ? 12 : 10;
  });
  c.restore();
}
