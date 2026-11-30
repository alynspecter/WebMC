import { describe, expect, it } from "vitest";
import { BlockRegistry, UNLOADED_BLOCK } from "../src/blocks/registry";
import { registerDefaultBlocks } from "../src/blocks/defaultBlocks";
import { meshSection, paddedIndex, PADDED_VOLUME, unpackVertex, type SectionMesh } from "../src/mesh/mesher";
import { buildPaddedSection, sectionIsTriviallyEmpty } from "../src/mesh/padded";
import { ChunkStore } from "../src/world/chunkStore";
import { ChunkColumn } from "../src/world/column";
import { FACE_NORMALS, sectionIndexForY } from "../src/core/coords";

const reg = registerDefaultBlocks(new BlockRegistry());
const texNames = reg.textureNames();
const table = reg.buildRenderTable((n) => texNames.indexOf(n));
const STONE = reg.id("stone");
const GLASS = reg.id("glass");
const WATER = reg.id("water");
const GRASS = reg.id("short_grass");

function padded(fill: (x: number, y: number, z: number) => number = () => 0): Uint16Array {
  const a = new Uint16Array(PADDED_VOLUME);
  for (let y = -1; y <= 16; y++) for (let z = -1; z <= 16; z++) for (let x = -1; x <= 16; x++) a[paddedIndex(x, y, z)] = fill(x, y, z);
  return a;
}

function quads(data: Uint32Array, count: number) {
  const out = [];
  for (let q = 0; q < count; q++) out.push([0, 1, 2, 3].map((k) => unpackVertex(data, q * 4 + k)));
  return out;
}

function normalOf(q: ReturnType<typeof quads>[number]): [number, number, number] {
  const [a, b, c] = q;
  const e1 = [b.x - a.x, b.y - a.y, b.z - a.z];
  const e2 = [c.x - a.x, c.y - a.y, c.z - a.z];
  return [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
}

function totalArea(m: SectionMesh): number {
  let area = 0;
  for (const q of quads(m.opaque, m.opaqueQuads)) {
    const n = normalOf(q);
    area += Math.hypot(n[0], n[1], n[2]); // first triangle area*2 = quad area for rectangles
  }
  return area;
}

describe("mesher: culling and greedy merging", () => {
  it("emits nothing for an empty section", () => {
    const m = meshSection(padded(), table);
    expect(m.opaqueQuads + m.translucentQuads).toBe(0);
  });

  it("emits 6 faces for a single cube", () => {
    const m = meshSection(padded((x, y, z) => (x === 5 && y === 5 && z === 5 ? STONE : 0)), table);
    expect(m.opaqueQuads).toBe(6);
  });

  it("merges two adjacent cubes into 6 quads (hidden shared faces removed)", () => {
    const m = meshSection(padded((x, y, z) => ((x === 5 || x === 6) && y === 5 && z === 5 ? STONE : 0)), table);
    expect(m.opaqueQuads).toBe(6);
    expect(totalArea(m)).toBeCloseTo(10);
  });

  it("merges a 16x16 floor's top into a single quad", () => {
    const m = meshSection(padded((x, y, z) => (y === 0 && x >= 0 && x < 16 && z >= 0 && z < 16 ? STONE : 0)), table);
    const tops = quads(m.opaque, m.opaqueQuads).filter((q) => q[0].normal === 3);
    expect(tops).toHaveLength(1);
  });

  it("culls faces against opaque neighbors in the padding border (chunk boundary)", () => {
    // Fill the section's x=15 column and the neighbor's x=16 border with stone: no +X faces at x=15.
    const m = meshSection(padded((x, y, z) => (x >= 15 && y === 3 && z === 3 ? STONE : 0)), table);
    const east = quads(m.opaque, m.opaqueQuads).filter((q) => q[0].normal === 1);
    expect(east).toHaveLength(0);
    // Without the neighbor block, the east face appears.
    const m2 = meshSection(padded((x, y, z) => (x === 15 && y === 3 && z === 3 ? STONE : 0)), table);
    expect(quads(m2.opaque, m2.opaqueQuads).filter((q) => q[0].normal === 1)).toHaveLength(1);
  });

  it("treats UNLOADED as opaque (no faces toward unloaded/below-world)", () => {
    const m = meshSection(padded((x, y, z) => (y === -1 ? UNLOADED_BLOCK : x === 2 && y === 0 && z === 2 ? STONE : 0)), table);
    expect(quads(m.opaque, m.opaqueQuads).filter((q) => q[0].normal === 2)).toHaveLength(0);
    expect(m.opaqueQuads).toBe(5);
  });

  it("culls glass against glass but not stone against glass", () => {
    const m = meshSection(padded((x, y, z) => (y === 5 && z === 5 && (x === 5 || x === 6) ? GLASS : 0)), table);
    expect(m.opaqueQuads).toBe(6);
    const m2 = meshSection(padded((x, y, z) => (y === 5 && z === 5 ? (x === 5 ? GLASS : x === 6 ? STONE : 0) : 0)), table);
    expect(m2.opaqueQuads).toBe(11); // stone shows its face toward glass; glass face toward stone is hidden
  });
});

describe("mesher: geometry correctness", () => {
  it("winds every face counter-clockwise so the geometric normal matches the face normal", () => {
    const m = meshSection(padded((x, y, z) => (x === 7 && y === 7 && z === 7 ? STONE : 0)), table);
    for (const q of quads(m.opaque, m.opaqueQuads)) {
      const n = normalOf(q);
      const expected = FACE_NORMALS[q[0].normal];
      const len = Math.hypot(n[0], n[1], n[2]);
      expect(n.map((c) => Math.round(c / len))).toEqual([...expected]);
    }
  });

  it("places vertices on the block's faces in section-local block units", () => {
    const m = meshSection(padded((x, y, z) => (x === 3 && y === 4 && z === 5 ? STONE : 0)), table);
    const all = quads(m.opaque, m.opaqueQuads).flat();
    expect(Math.min(...all.map((v) => v.x))).toBe(3);
    expect(Math.max(...all.map((v) => v.x))).toBe(4);
    expect(Math.min(...all.map((v) => v.y))).toBe(4);
    expect(Math.max(...all.map((v) => v.z))).toBe(6);
  });

  it("tiles texture coordinates across merged quads and keeps side textures upright", () => {
    const m = meshSection(padded((x, y, z) => (z === 0 && x >= 0 && x < 4 && y >= 0 && y < 2 ? STONE : 0)), table);
    const north = quads(m.opaque, m.opaqueQuads).filter((q) => q[0].normal === 4);
    expect(north).toHaveLength(1);
    const q = north[0];
    expect(Math.max(...q.map((v) => v.u))).toBe(4);
    expect(Math.max(...q.map((v) => v.v))).toBe(2);
    for (const vtx of q) if (vtx.y === 2) expect(vtx.v).toBe(0); // top edge of the face = top of texture
  });

  it("uses the per-face texture layers from the registry", () => {
    const G = reg.id("grass_block");
    const m = meshSection(padded((x, y, z) => (x === 1 && y === 1 && z === 1 ? G : 0)), table);
    const byNormal = new Map(quads(m.opaque, m.opaqueQuads).map((q) => [q[0].normal, q[0].layer]));
    expect(byNormal.get(3)).toBe(texNames.indexOf("grass_block_top"));
    expect(byNormal.get(2)).toBe(texNames.indexOf("dirt"));
    expect(byNormal.get(0)).toBe(texNames.indexOf("grass_block_side"));
  });

  it("computes ambient occlusion from neighbors of the face", () => {
    // Floor block at (5,0,5) with a wall block at (6,1,5): the top face's +X corners are occluded.
    const m = meshSection(padded((x, y, z) => ((x === 5 && y === 0 && z === 5) || (x === 6 && y === 1 && z === 5) ? STONE : 0)), table);
    const top = quads(m.opaque, m.opaqueQuads).find((q) => q[0].normal === 3 && q.every((v) => v.y === 1 && v.x <= 6 && v.x >= 5 && Math.min(...q.map((w) => w.x)) === 5))!;
    for (const v of top) expect(v.ao).toBe(v.x === 6 ? 2 : 3);
  });
});

describe("mesher: liquids and plants", () => {
  it("draws a pool surface flat at the water height, in the translucent buffer", () => {
    // Water at (2,2,2) walled in by stone on all four sides: corners only see the water itself.
    const m = meshSection(padded((x, y, z) => (x === 2 && y === 2 && z === 2 ? WATER : y === 2 && Math.abs(x - 2) + Math.abs(z - 2) <= 2 ? STONE : 0)), table);
    expect(m.opaqueQuads).toBeGreaterThan(0);
    const top = quads(m.translucent, m.translucentQuads).filter((q) => q[0].normal === 3);
    expect(top.length).toBe(1); // drawn without face culling, so one quad serves both sides
    for (const v of top[0]) expect(v.y).toBe(2.875);
  });

  it("does not lower water that has water above it", () => {
    const m = meshSection(padded((x, y, z) => (x === 2 && (y === 2 || y === 3) && z === 2 ? WATER : 0)), table);
    const sides = quads(m.translucent, m.translucentQuads).filter((q) => q[0].normal === 0);
    const ys = sides.flatMap((q) => q.map((v) => v.y));
    expect(ys).toContain(2); // the lower block's side reaches all the way up to the upper block
    expect(ys).toContain(3);
    expect(Math.max(...ys)).toBeLessThan(4);
  });

  it("joins neighbouring water levels at shared corner heights (no steps or gaps)", async () => {
    const { buildServerRegistry } = await import("../src/blocks/serverBlocks");
    const sreg = buildServerRegistry([["air", null], ["stone", null], ["water", { level: "0" }], ["water", { level: "3" }]]);
    const names = sreg.textureNames();
    const st = sreg.buildRenderTable((n) => names.indexOf(n));
    // A channel along x: source at x=2, level 3 at x=3, stone walls at z=1 and z=3.
    const m = meshSection(padded((x, y, z) => (y === 2 && z === 2 && x === 2 ? 2 : y === 2 && z === 2 && x === 3 ? 3 : y === 2 && (z === 1 || z === 3) ? 1 : y === 1 ? 1 : 0)), st);
    const tops = quads(m.translucent, m.translucentQuads).filter((q) => q[0].normal === 3);
    const at = (x: number, z: number) => tops.flatMap((q) => q).filter((v) => v.x === x && v.z === z).map((v) => v.y);
    // The edge x = 3 (between the cells) has one height per corner, used by both cells' surfaces.
    for (const z of [2, 3]) {
      expect(at(3, z).length).toBeGreaterThanOrEqual(2); // both cells' surfaces
      expect(new Set(at(3, z)).size).toBe(1);
    }
    // And the surface slopes down from the source toward the flowing water.
    expect(at(2, 2)[0]).toBeGreaterThan(at(4, 2)[0]);
  });

  it("emits 4 quads (2 planes, both sides) for cross plants", () => {
    const m = meshSection(padded((x, y, z) => (x === 0 && y === 0 && z === 0 ? GRASS : 0)), table);
    expect(m.opaqueQuads).toBe(4);
  });
});

describe("padded section builder", () => {
  it("copies border blocks from neighboring columns and sections", () => {
    const st = new ChunkStore();
    for (let cx = -1; cx <= 1; cx++) for (let cz = -1; cz <= 1; cz++) st.addColumn(new ChunkColumn(cx, cz));
    st.setBlock(-1, 70, 5, STONE); // neighbor column (-1, 0), x = 15
    st.setBlock(16, 70, 5, GLASS); // neighbor column (1, 0), x = 0
    st.setBlock(3, 80, 3, STONE); // section above (y 80 is in next section)
    const sy = sectionIndexForY(70);
    const p = buildPaddedSection(st, 0, sy, 0);
    const ly = 70 - (-64 + sy * 16);
    expect(p[paddedIndex(-1, ly, 5)]).toBe(STONE);
    expect(p[paddedIndex(16, ly, 5)]).toBe(GLASS);
    expect(-64 + (sy + 1) * 16).toBe(80); // y=80 is the first row of the section above
    expect(p[paddedIndex(3, 16, 3)]).toBe(STONE);
  });

  it("detects trivially empty sections", () => {
    const st = new ChunkStore();
    for (let cx = -1; cx <= 1; cx++) for (let cz = -1; cz <= 1; cz++) {
      const col = new ChunkColumn(cx, cz);
      for (let s = 0; s < 10; s++) col.sections[s] = (col.sections[s].constructor as any).filled(STONE);
      st.addColumn(col);
    }
    const isOpaque = (id: number) => table.opaque[id] === 1;
    expect(sectionIsTriviallyEmpty(st, 0, 5, 0, isOpaque)).toBe(true); // buried
    expect(sectionIsTriviallyEmpty(st, 0, 9, 0, isOpaque)).toBe(false); // top exposed
    expect(sectionIsTriviallyEmpty(st, 0, 15, 0, isOpaque)).toBe(true); // air
  });
});
