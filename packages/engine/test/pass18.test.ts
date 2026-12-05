import { describe, expect, it } from "vitest";
import { buildServerRegistry, type BlockStateTable } from "../src/blocks/serverBlocks";
import type { JarBlockData } from "../src/blocks/jarModels";
import { meshSection, paddedIndex, PADDED_VOLUME, unpackVertex } from "../src/mesh/mesher";

const states: BlockStateTable = [
  ["air", null],
  ["water", { level: "0" }],
  ["ice", null],
  ["farmland", { moisture: "7" }],
  ["stone", null],
  ["pointed_dripstone", null],
];

/** Heights (1/16 block) of a liquid cell's surface corners. */
function surface(neighbour: number): number[] {
  const reg = buildServerRegistry(states);
  const t = reg.buildRenderTable(() => 1);
  const p = new Uint16Array(PADDED_VOLUME);
  p[paddedIndex(5, 5, 5)] = 1;
  p[paddedIndex(6, 5, 5)] = neighbour;
  p[paddedIndex(5, 5, 6)] = neighbour;
  // Stone on the other two sides: only the tested neighbours can lower corners.
  p[paddedIndex(4, 5, 5)] = 4;
  p[paddedIndex(5, 5, 4)] = 4;
  p[paddedIndex(4, 5, 4)] = 4;
  const m = meshSection(p, t);
  const ys: number[] = [];
  for (let k = 0; k < m.translucentQuads * 4; k++) {
    const v = unpackVertex(m.translucent, k);
    if (v.normal === 3) ys.push(Math.round((v.y % 1) * 16 * 100) / 100 || 16);
  }
  // Liquid quads come first in the translucent list: the first top quad is the water surface.
  return ys.slice(0, 4);
}

describe("liquid surfaces next to solid blocks (vanilla getHeight)", () => {
  it("a source beside ice or farmland stays level (still water, not flowing)", () => {
    const open = surface(0);
    expect(new Set(open).size).toBeGreaterThan(1); // beside air the corners drop: flowing
    for (const n of [2, 3, 4]) expect([n, ...new Set(surface(n))]).toEqual([n, 14]);
  });
});

describe("game-model blocks that do not fill their cell", () => {
  it("do not hide their neighbours' faces or block light", () => {
    const quad = (x0: number, z0: number, x1: number, z1: number) => ({ from: [x0, 0, z0] as [number, number, number], to: [x1, 16, z1] as [number, number, number], faces: { north: { texture: "#t" }, south: { texture: "#t" }, east: { texture: "#t" }, west: { texture: "#t" } } });
    const jar: JarBlockData = {
      blockstates: { pointed_dripstone: { variants: { "": { model: "minecraft:block/drip" } } }, stone: { variants: { "": { model: "minecraft:block/stone" } } } },
      models: {
        "block/drip": { textures: { t: "minecraft:block/pointed_dripstone" }, elements: [quad(4, 4, 12, 12)] },
        "block/stone": { textures: { t: "minecraft:block/stone" }, elements: [{ from: [0, 0, 0], to: [16, 16, 16], faces: Object.fromEntries(["down", "up", "north", "south", "west", "east"].map((f) => [f, { texture: "#t", cullface: f }])) }] },
      },
    };
    const reg = buildServerRegistry(states, jar);
    expect(reg.byName("pointed_dripstone").opaque).toBe(false);
    expect(reg.byName("stone").opaque).toBe(true);
  });
});
