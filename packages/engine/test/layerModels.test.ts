import { describe, expect, it } from "vitest";
import { LOOKS, MODELS, buildModel, ENTITY_FLOATS } from "../src/entity/models";
import { entityTextureFor, layerModel, registerLayerModels, type EntityLayersFile } from "../src/entity/layerModels";

// A creeper-shaped layer in the extracted JSON format (model space, pixels).
const leg = (x: number, z: number) => ({ name: "", pose: [x, 18, z], cubes: [{ o: [-2, 0, -2] as [number, number, number], s: [4, 6, 4] as [number, number, number], uv: [0, 16] as [number, number] }], children: [] });
const file: EntityLayersFile = {
  version: 1,
  layers: {
    "test_mob#main": {
      tex: [64, 32],
      parts: [
        { name: "head", pose: [0, 6, 0], cubes: [{ o: [-4, -8, -4], s: [8, 8, 8], uv: [0, 0] }], children: [] },
        { name: "body", pose: [0, 6, 0], cubes: [{ o: [-4, 0, -2], s: [8, 12, 4], uv: [16, 16] }], children: [] },
        { ...leg(-2, 4), name: "right_hind_leg" },
        { ...leg(2, 4), name: "left_hind_leg" },
        { ...leg(-2, -4), name: "right_front_leg" },
        { ...leg(2, -4), name: "left_front_leg" },
      ],
    },
    "scaled#main": { tex: [16, 16], parts: [{ name: "x", pose: [0, 0, 0, 0, 0, 0, 2, 2, 2], cubes: [{ o: [0, 0, 0], s: [1, 1, 1], uv: [0, 0], faces: [1] }], children: [] }] },
  },
};

describe("extracted entity models", () => {
  it("converts layers: pivots, roles, scale and visible faces", () => {
    const m = layerModel(file.layers["test_mob#main"]);
    expect(m.texW).toBe(64);
    expect(m.parts.map((p) => p.role)).toEqual(["head", "body", "legBR", "legBL", "legFR", "legFL"]);
    // Same size as a creeper: 6 boxes of 36 vertices, standing on the ground, 1.625 blocks tall.
    const v = buildModel(m);
    expect(v.length / ENTITY_FLOATS).toBe(6 * 36);
    let minY = Infinity, maxY = -Infinity;
    for (let i = 1; i < v.length; i += ENTITY_FLOATS) (minY = Math.min(minY, v[i])), (maxY = Math.max(maxY, v[i]));
    expect(minY).toBeCloseTo(0, 5);
    expect(maxY).toBeCloseTo(1.625, 5);
    const s = layerModel(file.layers["scaled#main"]);
    expect(s.parts[0].scale).toEqual([2, 2, 2]);
    expect(buildModel(s).length / ENTITY_FLOATS).toBe(6); // one visible face
  });

  it("registers models only for types without a hand-made model, with a texture guess", () => {
    const before = LOOKS.creeper;
    const added = registerLayerModels(file, ["minecraft:test_mob", "minecraft:creeper", "minecraft:no_layer"], new Set(["test_mob/test_mob"]));
    expect(added).toEqual(["test_mob"]);
    expect(LOOKS.test_mob.model).toBe("layer:test_mob#main");
    expect(LOOKS.test_mob.texture).toBe("test_mob/test_mob");
    expect(MODELS["layer:test_mob#main"]).toBeDefined();
    expect(LOOKS.creeper).toBe(before);
    delete LOOKS.test_mob;
  });

  it("guesses textures the way the game names them", () => {
    const have = new Set(["bee/bee", "silverfish", "enderdragon/dragon", "boat/oak", "chest_boat/spruce", "parrot/parrot_red_blue", "frog/frog_cold"]);
    expect(entityTextureFor("bee", have)).toBe("bee/bee");
    expect(entityTextureFor("silverfish", have)).toBe("silverfish");
    expect(entityTextureFor("ender_dragon", have)).toBe("enderdragon/dragon");
    expect(entityTextureFor("oak_boat", have)).toBe("boat/oak");
    expect(entityTextureFor("spruce_chest_boat", have)).toBe("chest_boat/spruce");
    expect(entityTextureFor("parrot", have)).toBe("parrot/parrot_red_blue");
    expect(entityTextureFor("frog", have)).toBe("frog/frog_cold"); // override missing: first in the folder
    expect(entityTextureFor("nothing", have)).toBeNull();
  });
});
