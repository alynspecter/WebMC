import { SECTION_COUNT } from "../core/coords";
import { AIR, UNLOADED_BLOCK } from "../blocks/registry";
import type { ChunkStore } from "../world/chunkStore";
import { PADDED, PADDED_VOLUME, paddedIndex } from "./mesher";

/**
 * Copies section (cx, sy, cz) plus a 1-block border from its neighbors into an 18^3 array.
 * Below the world reads as UNLOADED (opaque, so no bottom faces are generated there).
 */
export function buildPaddedSection(store: ChunkStore, cx: number, sy: number, cz: number, out?: Uint16Array): Uint16Array {
  const arr = out ?? new Uint16Array(PADDED_VOLUME);
  const ry0 = sy * 16;
  const top = SECTION_COUNT * 16;
  const step = PADDED * PADDED;
  // One column lookup per (x, z), and each section's array read directly (no per-cell calls).
  for (let z = -1; z <= 16; z++) {
    for (let x = -1; x <= 16; x++) {
      const col = store.getColumn(cx + (x >> 4), cz + (z >> 4));
      const base = paddedIndex(x, -1, z);
      if (!col) {
        for (let y = 0; y < 18; y++) arr[base + y * step] = UNLOADED_BLOCK;
        continue;
      }
      const colIdx = ((z & 15) << 4) | (x & 15);
      let sec = -1, data: Uint16Array | null = null, uniform = 0;
      for (let y = 0; y < 18; y++) {
        const ry = ry0 + y - 1;
        let id: number;
        if (ry < 0) id = UNLOADED_BLOCK;
        else if (ry >= top) id = AIR;
        else {
          const s = ry >> 4;
          if (s !== sec) {
            sec = s;
            const section = col.sections[s];
            data = section.data;
            uniform = section.uniform;
          }
          id = data !== null ? data[((ry & 15) << 8) | colIdx] : uniform;
        }
        arr[base + y * step] = id;
      }
    }
  }
  return arr;
}

/** Light of the section plus its 1-block border, packed sky << 4 | block per cell (same layout as the blocks). */
export function buildPaddedLight(store: ChunkStore, cx: number, sy: number, cz: number, out?: Uint8Array): Uint8Array {
  const arr = out ?? new Uint8Array(PADDED_VOLUME);
  const ry0 = sy * 16;
  const top = SECTION_COUNT * 16;
  // Hot path of every mesh job: the nibble arrays of the (at most 3) sections are read directly
  // instead of two method calls per cell. Same values as ColumnLight.getSky / getBlock.
  for (let z = -1; z <= 16; z++) {
    for (let x = -1; x <= 16; x++) {
      const col = store.getColumn(cx + (x >> 4), cz + (z >> 4));
      const lx = x & 15, lz = z & 15;
      const base = paddedIndex(x, -1, z);
      if (!col) {
        for (let y = 0; y < 18; y++) arr[base + y * PADDED * PADDED] = 15 << 4;
        continue;
      }
      const light = col.light;
      const colIdx = (lz << 4) | lx;
      let sec = -999, skyA: Uint8Array | null = null, blockA: Uint8Array | null = null, implied = 0;
      for (let y = 0; y < 18; y++) {
        const ry = ry0 + y - 1;
        let sky: number, blk = 0;
        if (ry < 0) sky = 0;
        else if (ry >= top) sky = 15;
        else {
          const s = ry >> 4;
          if (s !== sec) {
            sec = s;
            skyA = light.sky[s];
            blockA = light.block[s];
            implied = skyA ? 0 : light.getSky(lx, ry, lz);
          }
          const i = ((ry & 15) << 8) | colIdx;
          sky = skyA ? (skyA[i >> 1] >> ((i & 1) << 2)) & 15 : implied;
          if (blockA) blk = (blockA[i >> 1] >> ((i & 1) << 2)) & 15;
        }
        arr[base + y * PADDED * PADDED] = (sky << 4) | blk;
      }
    }
  }
  return arr;
}

/**
 * True if the section can be skipped without meshing: all air, or a uniform opaque section whose
 * six neighbors are also uniform opaque (fully buried).
 */
export function sectionIsTriviallyEmpty(store: ChunkStore, cx: number, sy: number, cz: number, isOpaque: (id: number) => boolean): boolean {
  const col = store.getColumn(cx, cz);
  if (!col) return true;
  const sec = col.sections[sy];
  if (sec.isEmpty) return true;
  if (!sec.isUniform() || !isOpaque(sec.uniform)) return false;
  const neighborBuried = (ncx: number, nsy: number, ncz: number): boolean => {
    if (nsy < 0) return true;
    if (nsy >= SECTION_COUNT) return false;
    const nc = store.getColumn(ncx, ncz);
    if (!nc) return true; // unloaded reads as opaque
    const ns = nc.sections[nsy];
    return ns.isUniform() && (ns.uniform === UNLOADED_BLOCK || isOpaque(ns.uniform));
  };
  return (
    neighborBuried(cx - 1, sy, cz) &&
    neighborBuried(cx + 1, sy, cz) &&
    neighborBuried(cx, sy - 1, cz) &&
    neighborBuried(cx, sy + 1, cz) &&
    neighborBuried(cx, sy, cz - 1) &&
    neighborBuried(cx, sy, cz + 1)
  );
}

export { PADDED };
