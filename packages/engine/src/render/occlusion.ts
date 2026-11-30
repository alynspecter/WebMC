/**
 * Section occlusion culling ("cave culling"), the scheme vanilla's section occlusion graph and
 * Sodium's OcclusionCuller both use, written for this renderer:
 *
 * 1. Per section, which of its 6 faces can see each other through non-opaque blocks
 *    (`sectionVisibility`, a flood fill over the 16^3 cells, run in the mesh worker).
 * 2. A breadth-first walk over sections from the camera's section. A section is entered through
 *    one face and may leave through any face connected to it; the walk never turns back toward the
 *    camera (a direction is forbidden once its opposite has been taken on the way).
 *
 * Sections the walk cannot reach are hidden behind opaque terrain and are not drawn (nor are the
 * entities in them). The walk does not use the frustum, so its result only changes when the camera
 * enters another section or section contents change; the frustum test stays per frame.
 *
 * Face order everywhere: 0 -X, 1 +X, 2 -Y, 3 +Y, 4 -Z, 5 +Z; the opposite of face f is f ^ 1.
 */
import { SECTION_COUNT, sectionKey } from "../core/coords";

/** Visibility of one section: byte f = set of faces reachable from face f (bit g = face g). */
export type SectionVisibility = Uint8Array;

/** Every face sees every face (air, unloaded or not yet meshed). */
export const VIS_ALL: SectionVisibility = Uint8Array.of(63, 63, 63, 63, 63, 63);
/** No face sees another (solid stone). */
export const VIS_NONE: SectionVisibility = new Uint8Array(6);

/**
 * Flood fill of the non-opaque cells of a 16^3 section. `opaqueAt(x, y, z)` is true for cells
 * that fully block sight (full opaque cubes). Each connected group of open cells links all the
 * faces it touches.
 */
export function sectionVisibility(opaqueAt: (x: number, y: number, z: number) => boolean): SectionVisibility {
  const open = new Uint8Array(4096);
  let openCount = 0;
  for (let y = 0; y < 16; y++)
    for (let z = 0; z < 16; z++)
      for (let x = 0; x < 16; x++)
        if (!opaqueAt(x, y, z)) {
          open[(y << 8) | (z << 4) | x] = 1;
          openCount++;
        }
  const vis = new Uint8Array(6);
  if (openCount === 0) return vis;
  const seen = new Uint8Array(4096);
  const stack = new Int16Array(4096);
  for (let start = 0; start < 4096; start++) {
    if (!open[start] || seen[start]) continue;
    let top = 0;
    stack[top++] = start;
    seen[start] = 1;
    let faces = 0;
    while (top > 0) {
      const i = stack[--top];
      const x = i & 15, z = (i >> 4) & 15, y = i >> 8;
      if (x === 0) faces |= 1;
      if (x === 15) faces |= 2;
      if (y === 0) faces |= 4;
      if (y === 15) faces |= 8;
      if (z === 0) faces |= 16;
      if (z === 15) faces |= 32;
      if (x > 0 && open[i - 1] && !seen[i - 1]) { seen[i - 1] = 1; stack[top++] = i - 1; }
      if (x < 15 && open[i + 1] && !seen[i + 1]) { seen[i + 1] = 1; stack[top++] = i + 1; }
      if (z > 0 && open[i - 16] && !seen[i - 16]) { seen[i - 16] = 1; stack[top++] = i - 16; }
      if (z < 15 && open[i + 16] && !seen[i + 16]) { seen[i + 16] = 1; stack[top++] = i + 16; }
      if (y > 0 && open[i - 256] && !seen[i - 256]) { seen[i - 256] = 1; stack[top++] = i - 256; }
      if (y < 15 && open[i + 256] && !seen[i + 256]) { seen[i + 256] = 1; stack[top++] = i + 256; }
    }
    for (let f = 0; f < 6; f++) if (faces & (1 << f)) vis[f] |= faces;
  }
  return vis;
}

/** Reachable sections from the camera, recomputed only when needed. */
export class SectionOcclusion {
  private readonly vis = new Map<number, { cx: number; sy: number; cz: number; v: SectionVisibility }>();
  private lastCam = "";
  private dirty = true;
  private lastRun = 0;
  /** Result grid of the last walk: (2r+1) x SECTION_COUNT x (2r+1) around (x0, z0); 1 = reached. */
  private reached = new Uint8Array(0);
  private gx0 = 0;
  private gz0 = 0;
  private gw = 0;
  private walked = false;
  // Work arrays, reused between walks.
  private visGrid = new Uint8Array(0);
  private inFaces = new Uint8Array(0);
  private dirs = new Uint8Array(0);
  private queue = new Int32Array(0);
  /** Walk statistics for the debug overlay. */
  stats = { reachable: 0, ms: 0, runs: 0 };
  enabled = true;

  /** Visibility of a section (null: forget it, so it counts as open). */
  set(cx: number, sy: number, cz: number, v: SectionVisibility | null): void {
    const k = sectionKey(cx, sy, cz);
    const old = this.vis.get(k);
    if (v === null) {
      if (old) {
        this.vis.delete(k);
        this.dirty = true;
      }
      return;
    }
    if (old && old.v.every((b, i) => b === v[i])) return;
    this.vis.set(k, { cx, sy, cz, v });
    this.dirty = true;
  }

  removeColumn(cx: number, cz: number): void {
    for (let sy = 0; sy < SECTION_COUNT; sy++) this.set(cx, sy, cz, null);
  }

  clear(): void {
    this.vis.clear();
    this.dirty = true;
  }

  /** True if the section was reached by the last walk (always true when culling is off or before any walk). */
  isReachable(cx: number, sy: number, cz: number): boolean {
    if (!this.enabled || !this.walked) return true;
    if (sy < 0 || sy >= SECTION_COUNT) return true;
    const x = cx - this.gx0, z = cz - this.gz0;
    if (x < 0 || z < 0 || x >= this.gw || z >= this.gw) return false;
    return this.reached[(x * SECTION_COUNT + sy) * this.gw + z] === 1;
  }

  /**
   * Re-walk if the camera changed section, or if section contents changed (at most every 100 ms,
   * so a stream of new chunks does not walk every frame).
   */
  update(camCx: number, camSy: number, camCz: number, radius: number, now = performance.now()): void {
    if (!this.enabled) return;
    const cam = `${camCx},${camSy},${camCz},${radius}`;
    if (cam === this.lastCam && (!this.dirty || now - this.lastRun < 100)) return;
    this.lastCam = cam;
    this.dirty = false;
    this.lastRun = now;
    const t0 = performance.now();
    const n = this.walk(camCx, camSy, camCz, radius);
    this.walked = true;
    this.stats = { reachable: n, ms: performance.now() - t0, runs: this.stats.runs + 1 };
  }

  private walk(camCx: number, camSy: number, camCz: number, radius: number): number {
    const W = radius * 2 + 1, H = SECTION_COUNT, N = W * H * W;
    const x0 = camCx - radius, z0 = camCz - radius;
    if (this.reached.length !== N) {
      this.reached = new Uint8Array(N);
      this.visGrid = new Uint8Array(N * 6);
      this.inFaces = new Uint8Array(N);
      this.dirs = new Uint8Array(N);
      this.queue = new Int32Array(N);
    } else {
      this.reached.fill(0);
      this.inFaces.fill(0);
      this.dirs.fill(0);
    }
    this.gx0 = x0;
    this.gz0 = z0;
    this.gw = W;
    const reached = this.reached, visGrid = this.visGrid, inFaces = this.inFaces, dirs = this.dirs, queue = this.queue;
    // Sections without data (air, unloaded, not meshed yet) see through every face.
    visGrid.fill(63);
    for (const e of this.vis.values()) {
      const x = e.cx - x0, z = e.cz - z0;
      if (x < 0 || z < 0 || x >= W || z >= W) continue;
      visGrid.set(e.v, ((x * H + e.sy) * W + z) * 6);
    }
    const strideX = H * W, strideY = W;
    let head = 0, tail = 0;
    // inFaces bit 6 marks a start section, which looks out of every face. A cell is queued when
    // inFaces first becomes non-zero; later arrivals before it is processed add more ways in.
    const startSy = Math.max(0, Math.min(H - 1, camSy));
    if (camSy === startSy) {
      const i = (radius * H + startSy) * W + radius;
      inFaces[i] = 64;
      queue[tail++] = i;
    } else {
      // Camera above or below the world: every section of the nearest layer, entered from outside.
      const face = camSy > startSy ? 1 << 3 : 1 << 2;
      for (let x = 0; x < W; x++)
        for (let z = 0; z < W; z++) {
          const i = (x * H + startSy) * W + z;
          inFaces[i] = face;
          queue[tail++] = i;
        }
    }
    let count = 0;
    while (head < tail) {
      const i = queue[head++];
      reached[i] = 1;
      count++;
      const entered = inFaces[i], taken = dirs[i];
      let exits = 0;
      if (entered & 64) exits = 63;
      else {
        const o = i * 6;
        for (let f = 0; f < 6; f++) if (entered & (1 << f)) exits |= visGrid[o + f];
      }
      if (!exits) continue;
      const x = (i / strideX) | 0, rem = i - x * strideX, y = (rem / strideY) | 0, z = rem - y * strideY;
      for (let d = 0; d < 6; d++) {
        if (!(exits & (1 << d)) || taken & (1 << (d ^ 1))) continue; // never back toward the camera
        let j: number;
        if (d === 0) { if (x === 0) continue; j = i - strideX; }
        else if (d === 1) { if (x === W - 1) continue; j = i + strideX; }
        else if (d === 2) { if (y === 0) continue; j = i - strideY; }
        else if (d === 3) { if (y === H - 1) continue; j = i + strideY; }
        else if (d === 4) { if (z === 0) continue; j = i - 1; }
        else { if (z === W - 1) continue; j = i + 1; }
        if (reached[j]) continue;
        const faceIn = 1 << (d ^ 1);
        if (inFaces[j] === 0) queue[tail++] = j;
        inFaces[j] |= faceIn;
        dirs[j] |= taken | (1 << d);
      }
    }
    return count;
  }
}
