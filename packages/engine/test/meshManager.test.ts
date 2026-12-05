import { describe, expect, it } from "vitest";
import { MeshManager, type MeshSink } from "../src/render/meshManager";
import { ChunkStore } from "../src/world/chunkStore";
import { ChunkColumn } from "../src/world/column";
import { Section } from "../src/world/section";
import { meshSection } from "../src/mesh/mesher";
import { BlockRegistry } from "../src/blocks/registry";
import { registerDefaultBlocks } from "../src/blocks/defaultBlocks";
import { sectionIndexForY } from "../src/core/coords";

const reg = registerDefaultBlocks(new BlockRegistry());
const names = reg.textureNames();
const table = reg.buildRenderTable((n) => names.indexOf(n));
const STONE = reg.id("stone");

function setup() {
  const store = new ChunkStore();
  const meshed: string[] = [];
  const removed: string[] = [];
  const sink: MeshSink = {
    setSection: (cx, sy, cz, m) => meshed.push(`${cx},${sy},${cz}:${m ? m.opaqueQuads : "empty"}`),
    removeColumn: (cx, cz) => removed.push(`${cx},${cz}`),
  };
  let jobs = 0;
  const mm = new MeshManager(store, { mesh: async (p) => (jobs++, meshSection(p, table)) }, sink, table.opaque);
  mm.maxInFlight = 1000;
  const flush = async () => {
    for (let i = 0; i < 20 && !mm.idle; i++) {
      mm.update(0, 0);
      await new Promise((r) => setTimeout(r, 0));
    }
  };
  const ground = (cx: number, cz: number) => {
    const col = new ChunkColumn(cx, cz);
    for (let s = 0; s < 8; s++) col.sections[s] = Section.filled(STONE); // y -64..63 solid stone
    return col;
  };
  return { store, mm, meshed, removed, flush, ground, jobs: () => jobs };
}

describe("MeshManager", () => {
  it("keeps the workers busy without waiting for frames (a loaded area appears at once)", async () => {
    const { store, mm, meshed, ground } = setup();
    mm.maxInFlight = 2; // few jobs at a time, as while playing
    for (let dx = -3; dx <= 3; dx++) for (let dz = -3; dz <= 3; dz++) store.addColumn(ground(dx, dz));
    // No update() calls at all (no frames): finished jobs start the next ones by themselves.
    for (let i = 0; i < 200 && !mm.idle; i++) await new Promise((r) => setTimeout(r, 0));
    expect(mm.idle).toBe(true);
    expect(new Set(meshed.map((m) => m.split(":")[0])).size).toBe(25 * 24); // the 5x5 inner columns, every section
  });

  it("limits main-thread preparation per frame to the budget", async () => {
    const { store, mm, ground } = setup();
    for (let dx = -3; dx <= 3; dx++) for (let dz = -3; dz <= 3; dz++) store.addColumn(ground(dx, dz));
    mm.budgetMs = 0; // budget used up: nothing new starts until the next frame resets it
    mm.update(0, 0);
    expect(mm.stats.inFlight).toBeLessThanOrEqual(mm.maxInFlight);
    mm.dispose();
  });

  it("waits for all 8 neighbors before meshing a column", async () => {
    const { store, meshed, flush, ground } = setup();
    store.addColumn(ground(0, 0));
    await flush();
    expect(meshed).toHaveLength(0);
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) if (dx || dz) store.addColumn(ground(dx, dz));
    await flush();
    const center = meshed.filter((m) => m.startsWith("0,") && m.includes(",0:"));
    expect(center).toHaveLength(24); // every section of column (0,0) resolved
    expect(center.filter((m) => !m.endsWith("empty"))).toEqual([`0,7,0:1`]); // only the surface section has faces (top)
  });

  it("re-meshes only the sections touching an edited block", async () => {
    const { store, meshed, flush, ground, jobs } = setup();
    for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) store.addColumn(ground(dx, dz));
    await flush();
    meshed.length = 0;
    const before = jobs();
    store.setBlock(5, 63, 5, 0); // interior of section 7 (y 48..63) at its top row → also section 8 above
    await flush();
    const sy = sectionIndexForY(63);
    expect(meshed.map((m) => m.split(":")[0]).sort()).toEqual([`0,${sy + 1},0`, `0,${sy},0`].sort());
    expect(jobs() - before).toBeLessThanOrEqual(2);

    meshed.length = 0;
    store.setBlock(15, 40, 15, 0); // corner of the column at a section-internal y → 4 columns
    await flush();
    const cols = new Set(meshed.map((m) => m.split(",").filter((_, i) => i !== 1).join(",").split(":")[0]));
    expect(cols).toEqual(new Set(["0,0", "1,0", "0,1", "1,1"]));
  });

  it("removes meshes when a column unloads and ignores edits there", async () => {
    const { store, removed, meshed, flush, ground } = setup();
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) store.addColumn(ground(dx, dz));
    await flush();
    store.removeColumn(0, 0);
    expect(removed).toEqual(["0,0"]);
    meshed.length = 0;
    store.setBlock(5, 63, 5, 0); // column gone → setBlock fails, nothing queued
    await flush();
    expect(meshed.filter((m) => m.startsWith("0,") && m.endsWith(",0:1"))).toHaveLength(0);
  });

  it("skips buried and empty sections without running a job", async () => {
    const { store, mm, flush, ground, jobs } = setup();
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) store.addColumn(ground(dx, dz));
    await flush();
    expect(jobs()).toBe(1); // only section 7 of the center column needed meshing...
    expect(mm.stats.skippedTrivial).toBeGreaterThan(20);
  });
});
