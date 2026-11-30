import { chunkCoord, columnKey, isValidY, localCoord, MIN_Y } from "../core/coords";
import { AIR, UNLOADED_BLOCK } from "../blocks/registry";
import { ChunkColumn } from "./column";
import type { AABB } from "../physics/aabb";

/** Read access to blocks; implemented by ChunkStore and by test fixtures. */
export interface BlockAccess {
  /** Block id; AIR above the world; UNLOADED_BLOCK below it or in unloaded columns. */
  getBlock(x: number, y: number, z: number): number;
  /** Collision that is not in the block states (opening shulker box lids), overlapping `area`. */
  extraBoxes?(area: AABB): AABB[];
}

export interface BlockChange {
  x: number;
  y: number;
  z: number;
  oldId: number;
  newId: number;
}

export interface ChunkStoreListener {
  columnLoaded?(column: ChunkColumn): void;
  columnUnloaded?(column: ChunkColumn): void;
  blockChanged?(change: BlockChange): void;
  /** Light changed in these sections (x/z chunk, store section index). */
  lightChanged?(sections: ReadonlyArray<readonly [number, number, number]>): void;
}

/**
 * The block world as the client sees it. In singleplayer the local simulation writes to it; in
 * multiplayer the protocol session will. The renderer and physics only read it.
 */
export class ChunkStore implements BlockAccess {
  private readonly columns = new Map<number, ChunkColumn>();
  private readonly listeners = new Set<ChunkStoreListener>();
  /** Biome colours from the server's biome registry ([grass, foliage, dry, water] per biome). */
  biomeTable: Uint32Array | null = null;
  /** Source of block-entity collision (set by the session). */
  dynamicBoxes: ((area: AABB) => AABB[]) | null = null;

  extraBoxes(area: AABB): AABB[] {
    return this.dynamicBoxes ? this.dynamicBoxes(area) : [];
  }

  addListener(l: ChunkStoreListener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  get columnCount(): number {
    return this.columns.size;
  }

  getColumn(cx: number, cz: number): ChunkColumn | undefined {
    return this.columns.get(columnKey(cx, cz));
  }

  hasColumn(cx: number, cz: number): boolean {
    return this.columns.has(columnKey(cx, cz));
  }

  allColumns(): IterableIterator<ChunkColumn> {
    return this.columns.values();
  }

  addColumn(col: ChunkColumn): void {
    if (this.columns.has(columnKey(col.cx, col.cz))) this.removeColumn(col.cx, col.cz);
    this.columns.set(columnKey(col.cx, col.cz), col);
    for (const l of this.listeners) l.columnLoaded?.(col);
  }

  removeColumn(cx: number, cz: number): ChunkColumn | undefined {
    const key = columnKey(cx, cz);
    const col = this.columns.get(key);
    if (!col) return undefined;
    this.columns.delete(key);
    for (const l of this.listeners) l.columnUnloaded?.(col);
    return col;
  }

  getBlock(x: number, y: number, z: number): number {
    if (y < MIN_Y) return UNLOADED_BLOCK;
    if (!isValidY(y)) return AIR;
    const col = this.columns.get(columnKey(chunkCoord(x), chunkCoord(z)));
    if (!col) return UNLOADED_BLOCK;
    return col.getBlock(localCoord(x), Math.floor(y), localCoord(z));
  }

  /** Sky light 0..15 (15 above the world and in unloaded columns, 0 below the world). */
  getSkyLight(x: number, y: number, z: number): number {
    if (y < MIN_Y) return 0;
    const col = this.columns.get(columnKey(chunkCoord(x), chunkCoord(z)));
    if (!col) return 15;
    return col.light.getSky(localCoord(x), Math.floor(y) - MIN_Y, localCoord(z));
  }

  /** Block light 0..15 (0 outside loaded columns and the world). */
  getBlockLight(x: number, y: number, z: number): number {
    const col = this.columns.get(columnKey(chunkCoord(x), chunkCoord(z)));
    if (!col) return 0;
    return col.light.getBlock(localCoord(x), Math.floor(y) - MIN_Y, localCoord(z));
  }

  setSkyLight(x: number, y: number, z: number, v: number): void {
    this.columns.get(columnKey(chunkCoord(x), chunkCoord(z)))?.light.setSky(localCoord(x), Math.floor(y) - MIN_Y, localCoord(z), v);
  }

  setBlockLight(x: number, y: number, z: number, v: number): void {
    this.columns.get(columnKey(chunkCoord(x), chunkCoord(z)))?.light.setBlock(localCoord(x), Math.floor(y) - MIN_Y, localCoord(z), v);
  }

  /** Tell listeners (the mesh manager) that light changed in these sections. */
  notifyLightChanged(sections: ReadonlyArray<readonly [number, number, number]>): void {
    if (!sections.length) return;
    for (const l of this.listeners) l.lightChanged?.(sections);
  }

  /** Returns false (and changes nothing) for unloaded columns, Y outside the world, or no-op writes. */
  setBlock(x: number, y: number, z: number, id: number): boolean {
    if (!isValidY(y)) return false;
    const col = this.columns.get(columnKey(chunkCoord(x), chunkCoord(z)));
    if (!col) return false;
    const fy = Math.floor(y);
    const lx = localCoord(x);
    const lz = localCoord(z);
    const oldId = col.getBlock(lx, fy, lz);
    if (!col.setBlock(lx, fy, lz, id)) return false;
    col.modified = true;
    const change: BlockChange = { x: Math.floor(x), y: fy, z: Math.floor(z), oldId, newId: id };
    for (const l of this.listeners) l.blockChanged?.(change);
    return true;
  }
}
