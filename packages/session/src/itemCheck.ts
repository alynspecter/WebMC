/**
 * Live check of the client's item table against the server's item tags (same idea as the block
 * tag check). When any checked tag disagrees, item ids cannot be trusted for names or for
 * placement prediction, so the session stops using them (the server stays authoritative).
 */
const COLORS = ["white", "orange", "magenta", "light_blue", "yellow", "lime", "pink", "gray", "light_gray", "cyan", "purple", "blue", "brown", "green", "red", "black"];
const KNOWN_ITEM_TAGS: Record<string, readonly string[]> = {
  "minecraft:wool": COLORS.map((c) => `${c}_wool`),
  "minecraft:wool_carpets": COLORS.map((c) => `${c}_carpet`),
  "minecraft:beds": COLORS.map((c) => `${c}_bed`),
  "minecraft:candles": ["candle", ...COLORS.map((c) => `${c}_candle`)],
  "minecraft:shulker_boxes": ["shulker_box", ...COLORS.map((c) => `${c}_shulker_box`)],
  "minecraft:banners": COLORS.map((c) => `${c}_banner`),
  "minecraft:anvil": ["anvil", "chipped_anvil", "damaged_anvil"],
};

export interface ItemTagResult {
  checked: number;
  mismatched: string[];
}

export function checkItemTags(itemNames: readonly string[], serverTags: ReadonlyMap<string, readonly number[]>): ItemTagResult {
  const index = new Map(itemNames.map((n, i) => [n.replace(/^minecraft:/, ""), i]));
  const out: ItemTagResult = { checked: 0, mismatched: [] };
  for (const [tag, members] of Object.entries(KNOWN_ITEM_TAGS)) {
    const server = serverTags.get(tag);
    if (!server) continue;
    out.checked++;
    const mine = members.map((m) => index.get(m) ?? -1).sort((a, b) => a - b);
    const theirs = [...server].sort((a, b) => a - b);
    if (mine.length !== theirs.length || mine.some((v, i) => v !== theirs[i])) out.mismatched.push(tag.replace("minecraft:", ""));
  }
  return out;
}
