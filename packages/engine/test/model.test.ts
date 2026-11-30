import { describe, expect, it } from "vitest";
import { bakeModel, boxUvFaces } from "../src/blocks/model";
import { buildServerRegistry } from "../src/blocks/serverBlocks";
import { meshSection, paddedIndex, PADDED_VOLUME, unpackVertex } from "../src/mesh/mesher";

describe("block models", () => {
  it("bakes a cube face with vanilla auto UVs, counter-clockwise from outside", () => {
    const [q] = bakeModel([{ from: [0, 0, 0], to: [16, 16, 16], faces: { south: { tex: "t" } } }]);
    // South face at z = 16: TL (0,16), BL (0,0), BR (16,0), TR (16,16).
    expect(q.pos).toEqual([0, 16, 16, 0, 0, 16, 16, 0, 16, 16, 16, 16]);
    expect(q.uv).toEqual([0, 0, 0, 16, 16, 16, 16, 0]);
    expect(q.cull).toBe(5);
    expect(q.normal).toBe(5);
  });

  it("turns models like a blockstate y rotation (90 = north face to east)", () => {
    const [q] = bakeModel([{ from: [0, 0, 0], to: [16, 16, 2], faces: { north: { tex: "t" } } }], { y: 90 });
    for (let i = 0; i < 4; i++) expect(q.pos[i * 3]).toBe(16);
    expect(q.normal).toBe(1); // east
  });

  it("tilts the wall torch away from the wall it hangs on", () => {
    const reg = buildServerRegistry([["air", null], ["wall_torch", { facing: "east" }], ["wall_torch", { facing: "north" }]]);
    const east = reg.get(1).quads;
    const cap = east.find((q) => q.normal === 7 && q.pos[1] > 10)!; // the up face of the stick
    // Facing east: the torch leans east (+x), its base against the west side of the block.
    expect(Math.min(...east.flatMap((q) => [q.pos[0], q.pos[3], q.pos[6], q.pos[9]]))).toBeLessThan(0.5);
    expect(cap.pos[0]).toBeGreaterThan(2);
    const north = reg.get(2).quads;
    // Facing north: base against the south side (z = 16), leaning toward -z.
    const capN = north.find((q) => q.normal === 7 && q.pos[1] > 10)!;
    expect(capN.pos[2]).toBeLessThan(14);
  });

  it("textures chests from the entity texture, one cropped layer per face", () => {
    const f = boxUvFaces("entity/chest/normal", 0, 19, 14, 10, 14);
    expect(f.up?.tex).toBe("crop:entity/chest/normal:28:19:14:14");
    expect(f.south?.tex).toBe("crop:entity/chest/normal:42:33:14:10");
    const reg = buildServerRegistry([["air", null], ["chest", { facing: "south", type: "single", waterlogged: "false" }]]);
    expect(reg.textureNames().some((n) => n.startsWith("crop:entity/chest/normal:"))).toBe(true);
    expect(reg.get(1).collision).toEqual([[1, 0, 1, 15, 14, 15]]);
  });

  it("meshes model quads, including parts reaching outside the block", () => {
    const reg = buildServerRegistry([["air", null], ["wall_torch", { facing: "east" }]]);
    const names = reg.textureNames();
    const table = reg.buildRenderTable((n) => names.indexOf(n));
    const a = new Uint16Array(PADDED_VOLUME);
    a[paddedIndex(0, 0, 0)] = 1;
    const m = meshSection(a, table);
    expect(m.opaqueQuads).toBe(reg.get(1).quads.length);
    const xs = Array.from({ length: m.opaqueQuads * 4 }, (_, v) => unpackVertex(m.opaque, v).x);
    // The side planes reach half a block into the wall (transparent there, as in vanilla); packing keeps them.
    expect(Math.min(...xs)).toBeLessThan(0);
    expect(Math.min(...xs)).toBeGreaterThan(-0.6);
  });
});
