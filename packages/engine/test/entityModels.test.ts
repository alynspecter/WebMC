import { describe, expect, it } from "vitest";
import { MODELS, buildModel, defaultSkin, lookFor, poseFor, ENTITY_FLOATS } from "../src/entity/models";

describe("entity models", () => {
  it("builds a humanoid 1.8 blocks tall with 36 vertices per box", () => {
    const v = buildModel(MODELS.player, poseFor(0, 0, 0, 0, 0), lookFor("player"));
    expect(v.length % ENTITY_FLOATS).toBe(0);
    expect(v.length / ENTITY_FLOATS).toBe(12 * 36); // head, body, 2 arms, 2 legs, each with an outer layer
    let top = -Infinity;
    for (let i = 1; i < v.length; i += ENTITY_FLOATS) top = Math.max(top, v[i]);
    expect(top).toBeCloseTo(2.03, 1); // head top 32 px (+hat 0.5)
  });
  it("lays quadruped bodies horizontal and keeps uvs in range", () => {
    const v = buildModel(MODELS.cow, {}, lookFor("cow"));
    for (let i = 0; i < v.length; i += ENTITY_FLOATS) {
      expect(v[i + 3]).toBeGreaterThanOrEqual(0);
      expect(v[i + 3]).toBeLessThanOrEqual(1);
    }
  });
  it("picks a default skin from the uuid", () => {
    const s = defaultSkin("b55ee4fe-b713-3d19-b4d5-e03740bf8d0e");
    expect(s.texture).toMatch(/^player\/(slim|wide)\//);
  });
});

describe("vanilla-space model conversion", () => {
  it("puts a player's right arm on the entity's right (local -x when facing -z... after the model flip)", () => {
    const v = buildModel(MODELS.player, {}, lookFor("player"));
    // Right arm cubes use uv (40,16): find any vertex with that uv and check its x sign.
    let rightX = 0, n = 0;
    for (let i = 0; i < v.length; i += ENTITY_FLOATS) if (Math.abs(v[i + 3] - 44 / 64) < 0.02 && Math.abs(v[i + 4] - 20 / 64) < 0.02) { rightX += v[i]; n++; }
    expect(n).toBeGreaterThan(0);
    expect(rightX / n).toBeGreaterThan(0.2); // model x -5 px → local +x after the renderer's x flip
  });
  it("stands models on the ground (feet at y=0)", () => {
    for (const name of ["player", "cow", "pig", "creeper", "chicken", "villager", "iron_golem"]) {
      const v = buildModel(MODELS[name], {}, lookFor(name === "player" ? "player" : name));
      let min = Infinity;
      for (let i = 1; i < v.length; i += ENTITY_FLOATS) min = Math.min(min, v[i]);
      expect(min, name).toBeGreaterThan(-0.05);
      expect(min, name).toBeLessThan(0.05);
    }
  });
});

describe("fast model building", () => {
  it("matches the reference builder for every model in random poses", async () => {
    const { buildModelReference } = await import("../src/entity/models");
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;
    for (const [name, model] of Object.entries(MODELS)) {
      for (let k = 0; k < 3; k++) {
        const pose = poseFor(rnd() * 10, Math.abs(rnd()), rnd() * 60, rnd() * 40, Math.abs(rnd()) * 100);
        const look = lookFor(name);
        const a = buildModel(model, pose, look);
        const b = buildModelReference(model, pose, look);
        expect(a.length, name).toBe(b.length);
        for (let i = 0; i < b.length; i++) if (Math.abs(a[i] - b[i]) > 1e-4) throw new Error(`${name}[${i}]: ${a[i]} vs ${b[i]}`);
      }
    }
  });
});
