import { BLOCK_IDS, COLORS } from "./blockDefs";

/**
 * Live check of the self-contained block table against a server: the server's Update Tags packet
 * lists block registry ids per tag. For tags whose members are well known, compare those ids with
 * the ids this table assigns. A mismatch means blocks are missing or out of order before that
 * point (every later state id would then be wrong too).
 */
const KNOWN_BLOCK_TAGS: Record<string, readonly string[]> = {
  "minecraft:wool": COLORS.map((c) => `${c}_wool`),
  "minecraft:wool_carpets": COLORS.map((c) => `${c}_carpet`),
  "minecraft:beds": COLORS.map((c) => `${c}_bed`),
  "minecraft:candles": ["candle", ...COLORS.map((c) => `${c}_candle`)],
  "minecraft:shulker_boxes": ["shulker_box", ...COLORS.map((c) => `${c}_shulker_box`)],
  "minecraft:anvil": ["anvil", "chipped_anvil", "damaged_anvil"],
  "minecraft:terracotta": ["terracotta", ...COLORS.map((c) => `${c}_terracotta`)],
  "minecraft:coral_blocks": ["tube_coral_block", "brain_coral_block", "bubble_coral_block", "fire_coral_block", "horn_coral_block"],
  "minecraft:banners": [...COLORS.map((c) => `${c}_banner`), ...COLORS.map((c) => `${c}_wall_banner`)],
};

export interface TagCheck {
  tag: string;
  ok: boolean;
  /** Server id minus table id of the lowest member (0 when ok). Null when the sets differ in size. */
  offset: number | null;
}

export function checkBlockTags(serverTags: ReadonlyMap<string, readonly number[]>): TagCheck[] {
  const out: TagCheck[] = [];
  for (const [tag, members] of Object.entries(KNOWN_BLOCK_TAGS)) {
    const server = serverTags.get(tag);
    if (!server) continue;
    const mine = members.map((m) => BLOCK_IDS[m]).sort((a, b) => a - b);
    const theirs = [...server].sort((a, b) => a - b);
    const ok = mine.length === theirs.length && mine.every((v, i) => v === theirs[i]);
    out.push({ tag, ok, offset: ok ? 0 : mine.length === theirs.length ? theirs[0] - mine[0] : null });
  }
  return out;
}

export function describeTagChecks(checks: readonly TagCheck[]): string {
  if (!checks.length) return "Block table check: the server sent none of the checked block tags.";
  const bad = checks.filter((c) => !c.ok);
  if (!bad.length) return `Block table check: ${checks.length}/${checks.length} checked block tags match this client's table.`;
  return `Block table check: ${bad.length}/${checks.length} block tags differ from this client's table (${bad
    .map((c) => `${c.tag.replace("minecraft:", "")} ${c.offset === null ? "size differs" : `off by ${c.offset > 0 ? "+" : ""}${c.offset}`}`)
    .join(", ")}). Blocks after that point may render as the wrong block.`;
}
