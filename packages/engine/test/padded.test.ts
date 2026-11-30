import { describe, expect, it } from "vitest";
import { ChunkStore } from "../src/world/chunkStore";
import { ChunkColumn } from "../src/world/column";
import { Section } from "../src/world/section";
import { buildPaddedLight, buildPaddedSection } from "../src/mesh/padded";
import { UNLOADED_BLOCK } from "../src/blocks/registry";
import { buildPaddedTints, DEFAULT_TINTS } from "../src/world/biomes";
import { PADDED_VOLUME, paddedIndex } from "../src/mesh/mesher";
import { MIN_Y } from "../src/core/coords";

// The previous (straightforward) implementations, kept as references for the optimized ones.
function lightReference(store: ChunkStore, cx: number, sy: number, cz: number): Uint8Array {
  const arr = new Uint8Array(PADDED_VOLUME);
  const ry0 = sy * 16;
  for (let z = -1; z <= 16; z++)
    for (let x = -1; x <= 16; x++) {
      const col = store.getColumn(cx + (x >> 4), cz + (z >> 4));
      const lx = x & 15, lz = z & 15;
      for (let y = -1; y <= 16; y++) arr[paddedIndex(x, y, z)] = col ? (col.light.getSky(lx, ry0 + y, lz) << 4) | col.light.getBlock(lx, ry0 + y, lz) : 15 << 4;
    }
  return arr;
}

function biomeAt(store: ChunkStore, x: number, y: number, z: number): number {
  const col = store.getColumn(x >> 4, z >> 4);
  if (!col) return -1;
  const ry = Math.max(0, y - MIN_Y);
  const sec = col.biomes[ry >> 4];
  if (sec === undefined) return -1;
  if (typeof sec === "number") return sec;
  return sec[(((ry & 15) >> 2) << 4) | (((z & 15) >> 2) << 2) | ((x & 15) >> 2)];
}

function tintsReference(store: ChunkStore, cx: number, sy: number, cz: number, table: Uint32Array | null): Uint32Array {
  const out = new Uint32Array(18 * 18 * 4);
  const y = MIN_Y + sy * 16 + 8;
  const nB = table ? table.length / 4 : 0;
  const def = [DEFAULT_TINTS.grass, DEFAULT_TINTS.foliage, DEFAULT_TINTS.dry, DEFAULT_TINTS.water];
  for (let z = 0; z < 18; z++)
    for (let x = 0; x < 18; x++)
      for (let k = 0; k < 4; k++) {
        let r = 0, g = 0, b = 0;
        for (let dz = 0; dz < 5; dz++)
          for (let dx = 0; dx < 5; dx++) {
            const id = table ? biomeAt(store, cx * 16 + x + dx - 3, y, cz * 16 + z + dz - 3) : -1;
            const c = id >= 0 && id < nB ? table![id * 4 + k] : def[k];
            r += (c >> 16) & 255;
            g += (c >> 8) & 255;
            b += c & 255;
          }
        out[(z * 18 + x) * 4 + k] = (Math.round(r / 25) << 16) | (Math.round(g / 25) << 8) | Math.round(b / 25);
      }
  return out;
}

function world(seed: number): ChunkStore {
  let s = seed;
  const rnd = (n: number) => ((s = (s * 1103515245 + 12345) & 0x7fffffff) % n);
  const store = new ChunkStore();
  for (let cx = -1; cx <= 1; cx++)
    for (let cz = -1; cz <= 1; cz++) {
      if (cx === 1 && cz === -1) continue; // an unloaded neighbour
      const col = new ChunkColumn(cx, cz, Array.from({ length: 24 }, () => Section.filled(0)));
      // Some sections with explicit sky light, some implied from above; block light here and there.
      for (let i = 0; i < 400; i++) col.light.setSky(rnd(16), rnd(24 * 16), rnd(16), rnd(16));
      for (let i = 0; i < 400; i++) col.light.setBlock(rnd(16), rnd(24 * 16), rnd(16), rnd(16));
      for (let sy = 0; sy < 24; sy++) col.biomes[sy] = rnd(3) === 0 ? Uint8Array.from({ length: 64 }, () => rnd(4)) as never : rnd(4);
      store.addColumn(col);
    }
  return store;
}

function blocksReference(store: ChunkStore, cx: number, sy: number, cz: number): Uint16Array {
  const arr = new Uint16Array(PADDED_VOLUME);
  const by = MIN_Y + sy * 16;
  for (let z = -1; z <= 16; z++)
    for (let x = -1; x <= 16; x++) {
      const col = store.getColumn(cx + (x >> 4), cz + (z >> 4));
      for (let y = -1; y <= 16; y++) {
        const wy = by + y;
        arr[paddedIndex(x, y, z)] = !col || wy < MIN_Y ? UNLOADED_BLOCK : col.getBlock(x & 15, wy, z & 15);
      }
    }
  return arr;
}

describe("padded copies (optimized) match the reference", () => {
  it("blocks, with mixed, uniform and unloaded neighbours", () => {
    for (const seed of [6, 7]) {
      const store = world(seed);
      let s = seed;
      const rnd = (n: number) => ((s = (s * 1103515245 + 12345) & 0x7fffffff) % n);
      for (const col of store.allColumns()) for (let i = 0; i < 3000; i++) col.setBlock(rnd(16), MIN_Y + rnd(24 * 16), rnd(16), 1 + rnd(50));
      for (const sy of [0, 3, 11, 23]) expect([...buildPaddedSection(store, 0, sy, 0)]).toEqual([...blocksReference(store, 0, sy, 0)]);
    }
  });

  it("light, for sections at the bottom, middle and top of the world", () => {
    for (const seed of [1, 2, 3]) {
      const store = world(seed);
      for (const sy of [0, 1, 5, 12, 22, 23]) expect([...buildPaddedLight(store, 0, sy, 0)]).toEqual([...lightReference(store, 0, sy, 0)]);
    }
  });

  it("biome tints, blended and uniform", () => {
    const table = Uint32Array.from({ length: 16 }, (_, i) => (i * 0x1f3a5b + 0x204060) & 0xffffff);
    for (const seed of [4, 5]) {
      const store = world(seed);
      for (const sy of [0, 8, 23]) expect([...buildPaddedTints(store, 0, sy, 0, table)]).toEqual([...tintsReference(store, 0, sy, 0, table)]);
    }
    // One biome everywhere: the fast path.
    const flat = new ChunkStore();
    for (let cx = -1; cx <= 1; cx++) for (let cz = -1; cz <= 1; cz++) {
      const col = new ChunkColumn(cx, cz, Array.from({ length: 24 }, () => Section.filled(0)));
      for (let sy = 0; sy < 24; sy++) col.biomes[sy] = 2;
      flat.addColumn(col);
    }
    expect([...buildPaddedTints(flat, 0, 4, 0, table)]).toEqual([...tintsReference(flat, 0, 4, 0, table)]);
    expect([...buildPaddedTints(flat, 0, 4, 0, null)]).toEqual([...tintsReference(flat, 0, 4, 0, null)]);
  });
});
