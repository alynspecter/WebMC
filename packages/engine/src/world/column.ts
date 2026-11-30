import { SECTION_COUNT, blockIndex, isValidY, MIN_Y } from "../core/coords";
import { AIR } from "../blocks/registry";
import { Section } from "./section";
import { ColumnLight } from "./light";

/** A 16x384x16 chunk column made of 24 sections. */
export class ChunkColumn {
  readonly cx: number;
  readonly cz: number;
  readonly sections: Section[];
  /** Set once any block changes after generation or receipt (used to retain player edits). */
  modified = false;
  /** Sky and block light (server data, then kept up to date by the LightEngine). */
  readonly light = new ColumnLight();
  /** Biome ids per section: 64 cells (4x4x4) or one id for the whole section. */
  readonly biomes: Array<Uint16Array | number> = [];

  constructor(cx: number, cz: number, sections?: Section[]) {
    this.cx = cx;
    this.cz = cz;
    if (sections && sections.length !== SECTION_COUNT) throw new Error(`Column needs ${SECTION_COUNT} sections`);
    this.sections = sections ?? Array.from({ length: SECTION_COUNT }, () => Section.filled(AIR));
  }

  /** lx, lz in 0..15; y is world Y. Returns AIR outside the height range. */
  getBlock(lx: number, y: number, lz: number): number {
    if (!isValidY(y)) return AIR;
    const ry = y - MIN_Y;
    return this.sections[ry >> 4].get(blockIndex(lx, ry & 15, lz));
  }

  setBlock(lx: number, y: number, lz: number, id: number): boolean {
    if (!isValidY(y)) return false;
    const ry = y - MIN_Y;
    return this.sections[ry >> 4].set(blockIndex(lx, ry & 15, lz), id);
  }

  /** Highest Y whose block satisfies `pred`, or null. */
  topY(lx: number, lz: number, pred: (id: number) => boolean): number | null {
    for (let s = SECTION_COUNT - 1; s >= 0; s--) {
      const sec = this.sections[s];
      if (sec.isEmpty) continue;
      for (let ly = 15; ly >= 0; ly--) {
        if (pred(sec.get(blockIndex(lx, ly, lz)))) return MIN_Y + s * 16 + ly;
      }
    }
    return null;
  }
}
