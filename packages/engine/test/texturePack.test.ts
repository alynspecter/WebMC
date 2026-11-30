import { describe, expect, it } from "vitest";
import { packCandidates, tintFor, isGreyscale, applyTint, compositeOver, resolvePackBlockTexture, GRASS_TINT } from "../src/assets/texturePack";

const solid = (r: number, g: number, b: number, a = 255) => {
  const px = new Uint8ClampedArray(16 * 16 * 4);
  for (let i = 0; i < px.length; i += 4) [px[i], px[i + 1], px[i + 2], px[i + 3]] = [r, g, b, a];
  return px;
};

describe("texture pack mapping", () => {
  it("maps variants to their material and special names", () => {
    expect(packCandidates("oak_slab")).toEqual(expect.arrayContaining(["oak_planks"]));
    expect(packCandidates("stone_brick_stairs")).toContain("stone_bricks");
    expect(packCandidates("cobblestone_wall")).toContain("cobblestone");
    expect(packCandidates("water")[1]).toBe("water_still");
    expect(packCandidates("oak_wood")).toContain("oak_log");
    expect(packCandidates("dirt")).toEqual(["dirt", "dirt_side"]);
    expect(packCandidates("crafting_table")).toContain("crafting_table_side");
    expect(packCandidates("oak_log_top")).toEqual(["oak_log_top"]);
  });

  it("knows which textures packs ship greyscale", () => {
    expect(tintFor("grass_block_top")).toEqual(GRASS_TINT);
    expect(tintFor("oak_leaves")).not.toBeNull();
    expect(tintFor("cherry_leaves")).toBeNull();
    expect(tintFor("water_still")).not.toBeNull();
    expect(tintFor("stone")).toBeNull();
  });
});

describe("tinting and compositing", () => {
  it("tints only greyscale images", () => {
    expect(isGreyscale(solid(128, 128, 128))).toBe(true);
    expect(isGreyscale(solid(80, 160, 40))).toBe(false);
    const grey = solid(255, 255, 255);
    applyTint(grey, GRASS_TINT);
    expect([grey[0], grey[1], grey[2]]).toEqual([...GRASS_TINT]);
  });

  it("composites an overlay with alpha", () => {
    const base = solid(100, 50, 0);
    const over = solid(0, 200, 0, 0);
    over.set([0, 200, 0, 255], 0); // only the first pixel is opaque
    compositeOver(base, over);
    expect([...base.subarray(0, 4)]).toEqual([0, 200, 0, 255]);
    expect([...base.subarray(4, 8)]).toEqual([100, 50, 0, 255]);
  });

  it("keeps biome-tinted textures greyscale, marks the grass side overlay, and falls back to null", () => {
    const pack: Record<string, Uint8ClampedArray> = {
      grass_block_top: solid(200, 200, 200),
      grass_block_side: solid(120, 80, 50),
      grass_block_side_overlay: solid(200, 200, 200),
      oak_planks: solid(160, 120, 70),
    };
    const load = (n: string) => pack[n] ?? null;
    // Grass is tinted per biome by the renderer, so the texture stays as it is.
    const top = resolvePackBlockTexture("grass_block_top", load)!;
    expect(top[0]).toBe(200);
    // The side gets the overlay composited, its pixels marked (alpha 252) for the overlay tint.
    const side = resolvePackBlockTexture("grass_block_side", load)!;
    expect(side[0]).toBe(200);
    expect(side[3]).toBe(252);
    expect(resolvePackBlockTexture("oak_stairs", load)![0]).toBe(160);
    expect(resolvePackBlockTexture("diamond_block", load)).toBeNull();
    expect(pack.grass_block_top[1]).toBe(200); // source images are not modified
  });
});
