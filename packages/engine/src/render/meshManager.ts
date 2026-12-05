import { MIN_Y, SECTION_COUNT, chunkCoord, columnKey, sectionKey, sectionsAffectedByBlock } from "../core/coords";
import type { ChunkStore, BlockChange } from "../world/chunkStore";
import type { ChunkColumn } from "../world/column";
import type { SectionMesh } from "../mesh/mesher";
import { buildPaddedLight, buildPaddedSection, sectionIsTriviallyEmpty } from "../mesh/padded";
import { buildPaddedTints } from "../world/biomes";
import { VIS_ALL, VIS_NONE } from "./occlusion";

/** Turns a padded section into a mesh (normally a worker pool; synchronous in tests). */
export interface MeshRunner {
  mesh(padded: Uint16Array, priority: number, light?: Uint8Array, tints?: Uint32Array, origin?: [number, number, number]): Promise<SectionMesh>;
}

/** Receives finished meshes (the WorldRenderer in the app; a recorder in tests). */
export interface MeshSink {
  /** `visibility` for sections without a mesh (all air: open, buried stone: closed). */
  setSection(cx: number, sy: number, cz: number, mesh: SectionMesh | null, visibility?: Uint8Array): void;
  removeColumn(cx: number, cz: number): void;
}

const PRIORITY_EDIT = 0;
const PRIORITY_LOAD = 10;

interface Pending {
  cx: number;
  sy: number;
  cz: number;
  priority: number;
}

export interface MeshManagerStats {
  pending: number;
  inFlight: number;
  meshedColumns: number;
  jobsDone: number;
  skippedTrivial: number;
  lastMeshMs: number;
}

/**
 * Keeps section meshes in sync with the ChunkStore.
 * - A column is meshed once it and its 8 neighbors are present (so culling/AO at borders is right).
 * - A block change re-meshes only the sections touching that block (1..8), never whole columns.
 * - At most one job per section is in flight; changes during a job re-queue it afterwards.
 * - Workers are kept busy: a finished job starts the next one at once instead of waiting for the
 *   next frame (frames only allowed a few jobs each, so a freshly loaded area took about a minute
 *   to appear, and a section showed up early only if a block change pushed it to the front).
 *   Preparing jobs (the padded copies) runs on the main thread and is limited to `budgetMs` per frame.
 */
export class MeshManager {
  private readonly meshed = new Set<number>();
  private readonly pending = new Map<number, Pending>();
  private readonly inFlight = new Set<number>();
  /** Failed mesh jobs per section (retried a few times). */
  private readonly failures = new Map<number, number>();
  private readonly isOpaque: (id: number) => boolean;
  private jobsDone = 0;
  private skipped = 0;
  private lastMeshMs = 0;
  maxInFlight = 8;
  /**
   * Main-thread time (ms) spent preparing jobs per frame (or per 16 ms when no frames run, as in a
   * background tab); the rest waits.
   */
  budgetMs = 8;
  private spent = 0;
  private windowStart = 0;
  private viewerX = 0;
  private viewerZ = 0;
  private kick: ReturnType<typeof setTimeout> | null = null;
  private disposeListener: () => void;
  /** Called when a job fails (worker error); for the debug console. */
  onError: ((e: Error) => void) | null = null;

  constructor(
    private readonly store: ChunkStore,
    private readonly runner: MeshRunner,
    private readonly sink: MeshSink,
    opaqueTable: Uint8Array,
  ) {
    this.isOpaque = (id) => id === 0xffff || opaqueTable[id] === 1;
    this.disposeListener = store.addListener({
      columnLoaded: (c) => this.onColumnLoaded(c),
      columnUnloaded: (c) => this.onColumnUnloaded(c),
      blockChanged: (ch) => this.onBlockChanged(ch),
      lightChanged: (secs) => {
        for (const [cx, sy, cz] of secs) if (sy >= 0 && sy < SECTION_COUNT && this.meshed.has(columnKey(cx, cz))) this.queue(cx, sy, cz, PRIORITY_EDIT);
      },
    });
  }

  dispose(): void {
    this.disposeListener();
    this.disposed = true;
    if (this.kick) clearTimeout(this.kick);
    this.pending.clear();
  }
  private disposed = false;

  private neighborsLoaded(cx: number, cz: number): boolean {
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) if (!this.store.hasColumn(cx + dx, cz + dz)) return false;
    return true;
  }

  private onColumnLoaded(col: ChunkColumn): void {
    // A replaced column (re-sent chunk) must be re-meshed.
    this.meshed.delete(columnKey(col.cx, col.cz));
    for (let dz = -1; dz <= 1; dz++)
      for (let dx = -1; dx <= 1; dx++) {
        const cx = col.cx + dx, cz = col.cz + dz;
        if (dx !== 0 || dz !== 0) {
          // Neighbor already meshed: its border sections may now see different faces.
          if (this.meshed.has(columnKey(cx, cz))) {
            for (let sy = 0; sy < SECTION_COUNT; sy++) this.queue(cx, sy, cz, PRIORITY_LOAD);
            continue;
          }
        }
        if (this.store.hasColumn(cx, cz) && !this.meshed.has(columnKey(cx, cz)) && this.neighborsLoaded(cx, cz)) {
          this.meshed.add(columnKey(cx, cz));
          for (let sy = 0; sy < SECTION_COUNT; sy++) this.queue(cx, sy, cz, PRIORITY_LOAD);
        }
      }
  }

  private onColumnUnloaded(col: ChunkColumn): void {
    const k = columnKey(col.cx, col.cz);
    this.meshed.delete(k);
    for (let sy = 0; sy < SECTION_COUNT; sy++) this.pending.delete(sectionKey(col.cx, sy, col.cz));
    this.sink.removeColumn(col.cx, col.cz);
  }

  private onBlockChanged(ch: BlockChange): void {
    for (const [cx, sy, cz] of sectionsAffectedByBlock(ch.x, ch.y, ch.z)) {
      if (this.meshed.has(columnKey(cx, cz))) this.queue(cx, sy, cz, PRIORITY_EDIT);
    }
  }

  private queue(cx: number, sy: number, cz: number, priority: number): void {
    const k = sectionKey(cx, sy, cz);
    const existing = this.pending.get(k);
    if (existing) {
      if (priority < existing.priority) {
        existing.priority = priority;
        this.order = null;
      }
    } else {
      this.pending.set(k, { cx, sy, cz, priority });
      this.order = null;
    }
    // Nothing running (e.g. frames paused in a background tab): start the work without waiting for one.
    if (!this.inFlight.size && !this.kick) this.kick = setTimeout(() => {
      this.kick = null;
      this.dispatch();
    }, 0);
  }

  /** Pending keys sorted for dispatch; rebuilt only when the queue grows or the viewer changes chunk. */
  private order: number[] | null = null;
  private orderPos = 0;
  private orderChunk = "";

  /** Call once per frame: starts queued work, nearer sections first within a priority class. */
  update(viewerX: number, viewerZ: number): void {
    this.viewerX = viewerX;
    this.viewerZ = viewerZ;
    this.spent = 0;
    this.windowStart = performance.now();
    this.dispatch();
  }

  private dispatch(): void {
    const now = performance.now();
    if (now - this.windowStart > 16) {
      this.spent = 0;
      this.windowStart = now;
    }
    if (this.disposed || !this.pending.size || this.inFlight.size >= this.maxInFlight || this.spent >= this.budgetMs) {
      // Budget used up and no job left to start the next one: try again when the window ends.
      if (!this.disposed && this.pending.size && !this.inFlight.size && !this.kick) this.kick = setTimeout(() => {
        this.kick = null;
        this.dispatch();
      }, 16);
      return;
    }
    const pcx = chunkCoord(this.viewerX), pcz = chunkCoord(this.viewerZ);
    // Sorting thousands of queued sections every frame cost several ms while chunks streamed in.
    const chunk = `${pcx},${pcz}`;
    if (!this.order || chunk !== this.orderChunk) {
      const list = [...this.pending.values()];
      const d = (p: Pending) => Math.max(Math.abs(p.cx - pcx), Math.abs(p.cz - pcz));
      list.sort((a, b) => a.priority - b.priority || d(a) - d(b));
      this.order = list.map((p) => sectionKey(p.cx, p.sy, p.cz));
      this.orderPos = 0;
      this.orderChunk = chunk;
    }
    const order = this.order;
    while (this.orderPos < order.length) {
      if (this.inFlight.size >= this.maxInFlight || this.spent >= this.budgetMs) break;
      const k = order[this.orderPos];
      const p = this.pending.get(k);
      // Already dispatched, or re-queued while its job runs: try again on the next rebuild.
      if (!p || this.inFlight.has(k)) {
        this.orderPos++;
        if (p) this.order = null;
        continue;
      }
      this.orderPos++;
      this.pending.delete(k);
      if (!this.meshed.has(columnKey(p.cx, p.cz))) continue;
      if (sectionIsTriviallyEmpty(this.store, p.cx, p.sy, p.cz, this.isOpaque)) {
        this.skipped++;
        const sec = this.store.getColumn(p.cx, p.cz)?.sections[p.sy];
        this.sink.setSection(p.cx, p.sy, p.cz, null, !sec || sec.isEmpty ? VIS_ALL : VIS_NONE);
        continue;
      }
      const tPrep = performance.now();
      const padded = buildPaddedSection(this.store, p.cx, p.sy, p.cz);
      const light = buildPaddedLight(this.store, p.cx, p.sy, p.cz);
      const tints = buildPaddedTints(this.store, p.cx, p.sy, p.cz, this.store.biomeTable);
      this.inFlight.add(k);
      const t0 = performance.now();
      this.spent += t0 - tPrep;
      this.runner
        .mesh(padded, p.priority, light, tints, [p.cx * 16, MIN_Y + p.sy * 16, p.cz * 16])
        .then((mesh) => {
          this.lastMeshMs = performance.now() - t0;
          this.jobsDone++;
          if (this.meshed.has(columnKey(p.cx, p.cz))) this.sink.setSection(p.cx, p.sy, p.cz, mesh);
        })
        .catch((e: Error) => {
          if (e.message !== "cancelled") this.onError?.(e);
          // A lost job would leave the section blank until something in it changed: try again
          // (a few times for real errors, so a section that always fails cannot loop forever).
          const tries = (this.failures.get(k) ?? 0) + (e.message === "cancelled" ? 0 : 1);
          this.failures.set(k, tries);
          if (tries <= 3 && this.meshed.has(columnKey(p.cx, p.cz))) this.queue(p.cx, p.sy, p.cz, p.priority);
        })
        .finally(() => {
          this.inFlight.delete(k);
          // Keep the workers busy: start the next job now rather than on the next frame.
          this.dispatch();
        });
    }
    if (this.orderPos >= order.length && this.pending.size) this.order = null;
  }

  /** Re-mesh every meshed section (biome colours arrived, settings changed). */
  remeshAll(): void {
    for (const col of this.store.allColumns()) {
      if (!this.meshed.has(columnKey(col.cx, col.cz))) continue;
      for (let sy = 0; sy < SECTION_COUNT; sy++) this.queue(col.cx, sy, col.cz, PRIORITY_LOAD);
    }
  }

  /** Clear everything (dimension change / reconfiguration). */
  reset(): void {
    this.meshed.clear();
    this.order = null;
    this.pending.clear();
    this.failures.clear();
  }

  get stats(): MeshManagerStats {
    return { pending: this.pending.size, inFlight: this.inFlight.size, meshedColumns: this.meshed.size, jobsDone: this.jobsDone, skippedTrivial: this.skipped, lastMeshMs: this.lastMeshMs };
  }

  /** True when nothing is queued or running (tests, loading screen). */
  get idle(): boolean {
    return this.pending.size === 0 && this.inFlight.size === 0;
  }
}
