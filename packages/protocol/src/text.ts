import type { NbtValue } from "./nbt";

/** Removes legacy § formatting codes (colors, bold, ...), still used in MOTDs and plugin messages. */
export function stripFormatting(s: string): string {
  return s.replace(/§[0-9a-fk-orx]/gi, "");
}

/**
 * Text Component → plain string. Text Components arrive as NBT (string tag for plain text, compound
 * otherwise); login disconnect reasons arrive as JSON. Translatable components use the small
 * English table below (the game's language files are not used); other keys show as key [args].
 */
export function textToPlain(c: unknown): string {
  return stripFormatting(rawText(c));
}

function rawText(c: unknown): string {
  if (c === null || c === undefined) return "";
  if (typeof c === "string") return c;
  if (typeof c === "number" || typeof c === "bigint" || typeof c === "boolean") return String(c);
  if (Array.isArray(c)) return c.map(rawText).join("");
  if (typeof c === "object") {
    const o = c as Record<string, unknown>;
    let s = "";
    if (typeof o.text === "string") s += o.text;
    // NBT text components wrap non-compound list elements (numbers, strings) as { "": value }.
    else if (o[""] !== undefined && typeof o[""] !== "object") s += String(o[""]);
    if (typeof o.translate === "string") {
      const args = Array.isArray(o.with) ? (o.with as unknown[]).map(rawText) : [];
      const fallback = typeof o.fallback === "string" ? o.fallback : null;
      const known = EN_US[o.translate];
      s += known !== undefined ? formatTranslation(known, args) : fallback ?? registryName(o.translate) ?? (args.length ? `${o.translate} [${args.join(", ")}]` : o.translate);
    }
    if (Array.isArray(o.extra)) s += (o.extra as unknown[]).map(rawText).join("");
    return s;
  }
  return "";
}

/**
 * Names of entities, blocks and items missing from the table ("entity.minecraft.zombie_villager"):
 * the id in title case ("Zombie Villager"), which is what the English names almost always are.
 */
function registryName(key: string): string | null {
  const m = /^(entity|block|item)\.minecraft\.([a-z0-9_]+)$/.exec(key);
  if (!m) return null;
  return m[2].split("_").map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w)).join(" ");
}

export function jsonTextToPlain(json: string): string {
  try {
    return textToPlain(JSON.parse(json));
  } catch {
    return json;
  }
}

export type TextComponent = NbtValue;

/** Fills %s and %1$s-style placeholders (Java format strings as the language files use them). */
export function formatTranslation(fmt: string, args: string[]): string {
  let next = 0;
  return fmt.replace(/%(?:(\d+)\$)?([sd%])/g, (_m, idx: string | undefined, kind: string) => {
    if (kind === "%") return "%";
    const i = idx ? Number(idx) - 1 : next++;
    return args[i] ?? "";
  });
}

/** Plain-text rendering of a translation key, with the English text where it is known. */
export function translate(key: string, args: string[] = []): string {
  const known = EN_US[key];
  return known !== undefined ? formatTranslation(known, args) : key;
}

/** English text for keys servers commonly send (container titles, chat formats, joins, deaths). */
export const EN_US: Record<string, string> = {
  "container.chest": "Chest",
  "container.chestDouble": "Large Chest",
  "container.enderchest": "Ender Chest",
  "container.shulkerBox": "Shulker Box",
  "container.barrel": "Barrel",
  "container.furnace": "Furnace",
  "container.blast_furnace": "Blast Furnace",
  "container.smoker": "Smoker",
  "container.crafting": "Crafting",
  "container.inventory": "Inventory",
  "container.dispenser": "Dispenser",
  "container.dropper": "Dropper",
  "container.hopper": "Item Hopper",
  "container.brewing": "Brewing Stand",
  "container.enchant": "Enchant",
  "container.repair": "Repair & Name",
  "container.grindstone_title": "Repair & Disenchant",
  "container.stonecutter": "Stonecutter",
  "container.cartography_table": "Cartography Table",
  "container.loom": "Loom",
  "container.upgrade": "Upgrade Gear",
  "container.beacon": "Beacon",
  "container.crafter": "Crafter",
  "container.shelf": "Shelf",
  "container.minecart": "Minecart",
  "entity.minecraft.villager": "Villager",
  "entity.minecraft.wandering_trader": "Wandering Trader",
  "chat.type.text": "<%s> %s",
  "chat.type.text.narrate": "%s says %s",
  "chat.type.announcement": "[%s] %s",
  "chat.type.emote": "* %s %s",
  "chat.type.team.text": "%s <%s> %s",
  "chat.type.team.sent": "-> %s <%s> %s",
  "chat.type.admin": "[%s: %s]",
  "commands.message.display.incoming": "%s whispers to you: %s",
  "commands.message.display.outgoing": "You whisper to %s: %s",
  "multiplayer.player.joined": "%s joined the game",
  "multiplayer.player.joined.renamed": "%s (formerly known as %s) joined the game",
  "multiplayer.player.left": "%s left the game",
  "multiplayer.disconnect.invalid_player_movement": "Invalid move player packet received",
  "multiplayer.disconnect.kicked": "Kicked by an operator",
  "multiplayer.disconnect.server_shutdown": "Server closed",
  "multiplayer.disconnect.idling": "You have been idle for too long!",
  "multiplayer.disconnect.flying": "Flying is not enabled on this server",
  "commands.gamemode.success.self": "Set own game mode to %s",
  "gameMode.survival": "Survival Mode",
  "gameMode.creative": "Creative Mode",
  "gameMode.adventure": "Adventure Mode",
  "gameMode.spectator": "Spectator Mode",
  "commands.give.success.single": "Gave %s %s to %s",
  "commands.teleport.success.entity.single": "Teleported %s to %s",
  "commands.teleport.success.location.single": "Teleported %s to %s, %s, %s",
  "commands.time.set": "Set the time to %s",
  "commands.weather.set.clear": "Set the weather to clear",
  "commands.weather.set.rain": "Set the weather to rain",
  "commands.weather.set.thunder": "Set the weather to rain & thunder",
  "commands.kill.success.single": "Killed %s",
  "command.unknown.command": "Unknown or incomplete command, see below for error",
  "command.context.here": "<--[HERE]",
  "death.attack.generic": "%1$s died",
  "death.attack.player": "%1$s was slain by %2$s",
  "death.attack.mob": "%1$s was slain by %2$s",
  "death.attack.arrow": "%1$s was shot by %2$s",
  "death.attack.explosion.player": "%1$s was blown up by %2$s",
  "death.attack.explosion": "%1$s blew up",
  "death.attack.fall": "%1$s hit the ground too hard",
  "death.fell.accident.generic": "%1$s fell from a high place",
  "death.attack.drown": "%1$s drowned",
  "death.attack.lava": "%1$s tried to swim in lava",
  "death.attack.inFire": "%1$s went up in flames",
  "death.attack.onFire": "%1$s burned to death",
  "death.attack.starve": "%1$s starved to death",
  "death.attack.cactus": "%1$s was pricked to death",
  "death.attack.outOfWorld": "%1$s fell out of the world",
  "death.attack.inWall": "%1$s suffocated in a wall",
  "death.attack.magic": "%1$s was killed by magic",
  "death.attack.genericKill": "%1$s was killed",
  "death.attack.hotFloor": "%1$s discovered the floor was lava",
  "death.attack.freeze": "%1$s froze to death",
  "death.attack.sweetBerryBush": "%1$s was poked to death by a sweet berry bush",
};
