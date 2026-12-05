/**
 * Potions for item icons and names: the minecraft:potion registry order (index = id in the
 * potion_contents component) and the effect colours, read from Potions.<clinit> and
 * MobEffects.<clinit> in the 26.3 JAR. Each entry: base name (for "Potion of ..."), effects.
 */
import type { ItemStack } from "@webcraft/protocol";
import { englishName } from "./itemInfo";

const P = (base: string, ...effects: string[]): [string, string[]] => [base, effects];
export const POTIONS: ReadonlyArray<[string, string[]]> = [
  P("water"), P("mundane"), P("thick"), P("awkward"),
  P("night_vision", "night_vision"), P("night_vision", "night_vision"),
  P("invisibility", "invisibility"), P("invisibility", "invisibility"),
  P("leaping", "jump_boost"), P("leaping", "jump_boost"), P("leaping", "jump_boost"),
  P("fire_resistance", "fire_resistance"), P("fire_resistance", "fire_resistance"),
  P("swiftness", "speed"), P("swiftness", "speed"), P("swiftness", "speed"),
  P("slowness", "slowness"), P("slowness", "slowness"), P("slowness", "slowness"),
  P("turtle_master", "slowness", "resistance"), P("turtle_master", "slowness", "resistance"), P("turtle_master", "slowness", "resistance"),
  P("water_breathing", "water_breathing"), P("water_breathing", "water_breathing"),
  P("healing", "instant_health"), P("healing", "instant_health"),
  P("harming", "instant_damage"), P("harming", "instant_damage"),
  P("poison", "poison"), P("poison", "poison"), P("poison", "poison"),
  P("regeneration", "regeneration"), P("regeneration", "regeneration"), P("regeneration", "regeneration"),
  P("strength", "strength"), P("strength", "strength"), P("strength", "strength"),
  P("weakness", "weakness"), P("weakness", "weakness"),
  P("luck", "luck"),
  P("slow_falling", "slow_falling"), P("slow_falling", "slow_falling"),
  P("wind_charged", "wind_charged"), P("weaving", "weaving"), P("oozing", "oozing"), P("infested", "infested"),
];

/** Effect colours (MobEffect constructor), by effect name. */
export const EFFECT_COLORS: Readonly<Record<string, number>> = {
  speed: 3402751, slowness: 9154528, haste: 14270531, mining_fatigue: 4866583, strength: 16762624, instant_health: 16262179,
  instant_damage: 11101546, jump_boost: 16646020, nausea: 5578058, regeneration: 13458603, resistance: 9520880,
  fire_resistance: 16750848, water_breathing: 10017472, invisibility: 16185078, blindness: 2039587, night_vision: 12779366,
  hunger: 5797459, weakness: 4738376, poison: 8889187, wither: 7561558, health_boost: 16284963, absorption: 2445989,
  saturation: 16262179, glowing: 9740385, levitation: 13565951, luck: 5882118, unluck: 12624973, slow_falling: 15978425,
  conduit_power: 1950417, dolphins_grace: 8954814, bad_omen: 745784, hero_of_the_village: 4521796, darkness: 2696993,
  trial_omen: 1484454, raid_omen: 14565464, wind_charged: 12438015, weaving: 7891290, oozing: 10092451, infested: 9214860,
  breath_of_the_nautilus: 65518,
};
/** Effect names in minecraft:mob_effect registry order (ids in custom effect lists). */
const EFFECT_ORDER = Object.keys(EFFECT_COLORS);

/** Default liquid colour of a potion without effects (PotionContents.BASE_POTION_COLOR). */
const WATER = 0x385dc6;

interface PotionContents {
  potion?: number | null;
  color?: number | null;
  effects?: Array<{ id: number }>;
}

/** Liquid colour of a potion stack (custom colour, else the average of its effects' colours). */
export function potionColor(stack: ItemStack | null): number {
  const pc = stack?.components.potion_contents as PotionContents | undefined;
  if (!pc) return WATER;
  if (typeof pc.color === "number") return pc.color & 0xffffff;
  const effects = [...(typeof pc.potion === "number" ? (POTIONS[pc.potion]?.[1] ?? []) : []), ...(pc.effects ?? []).map((e) => EFFECT_ORDER[e.id] ?? "")];
  let r = 0, g = 0, b = 0, n = 0;
  for (const e of effects) {
    const c = EFFECT_COLORS[e];
    if (c === undefined) continue;
    r += (c >> 16) & 255;
    g += (c >> 8) & 255;
    b += c & 255;
    n++;
  }
  return n ? (Math.round(r / n) << 16) | (Math.round(g / n) << 8) | Math.round(b / n) : WATER;
}

/** English name of a potion-like item from its contents ("Splash Potion of Swiftness"), or null. */
export function potionName(id: string, stack: ItemStack): string | null {
  if (!/^(potion|splash_potion|lingering_potion|tipped_arrow)$/.test(id)) return null;
  const pc = stack.components.potion_contents as PotionContents | undefined;
  const base = typeof pc?.potion === "number" ? POTIONS[pc.potion]?.[0] : undefined;
  if (!base) return null;
  if (id === "tipped_arrow") return base === "water" ? "Arrow of Splashing" : /^(mundane|thick|awkward)$/.test(base) ? "Tipped Arrow" : `Arrow of ${englishName(base)}`;
  const kind = id === "potion" ? "Potion" : id === "splash_potion" ? "Splash Potion" : "Lingering Potion";
  if (base === "water") return id === "potion" ? "Water Bottle" : `${kind.split(" ")[0]} Water Bottle`;
  if (/^(mundane|thick|awkward)$/.test(base)) return `${englishName(base)} ${kind}`;
  return `${kind} of ${englishName(base)}`;
}

/** True when the item shows the enchantment glint (enchanted, or the glint override set). */
export function hasGlint(stack: ItemStack | null, id: string): boolean {
  if (!stack) return false;
  const c = stack.components;
  if (typeof c.enchantment_glint_override === "boolean") return c.enchantment_glint_override;
  return (Array.isArray(c.enchantments) && c.enchantments.length > 0) || (Array.isArray(c.stored_enchantments) && c.stored_enchantments.length > 0) || /^(enchanted_golden_apple|experience_bottle|nether_star|written_book|end_crystal|debug_stick)$/.test(id);
}
