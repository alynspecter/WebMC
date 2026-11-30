import { describe, expect, it } from "vitest";
import { EntityTracker } from "../src/entities";

describe("entity tracker", () => {
  const add = { id: 7, uuid: "00000000-0000-0000-0000-000000000001", type: 1, x: 0, y: 64, z: 0, pitch: 0, yaw: 0, headYaw: 0, data: 0, velocity: [0, 0, 0] as [number, number, number] };
  it("glides to move targets and syncs, ignores itself", () => {
    const t = new EntityTracker(["minecraft:item", "minecraft:cow"]);
    t.selfId = 1;
    t.add({ ...add, id: 1 });
    t.add(add);
    expect(t.entities.size).toBe(1);
    expect(t.entities.get(7)!.type).toBe("cow");
    t.move({ id: 7, dx: 0.3, dy: 0, dz: 0, yaw: 90, pitch: 0, onGround: true });
    for (let i = 0; i < 3; i++) t.tick();
    expect(t.entities.get(7)!.x).toBeCloseTo(0.3);
    expect(t.entities.get(7)!.yaw).toBeCloseTo(90);
    t.sync({ id: 7, x: 5, y: 64, z: 5, yaw: 0, pitch: 0, onGround: true });
    for (let i = 0; i < 3; i++) t.tick();
    expect(t.entities.get(7)!.z).toBeCloseTo(5);
    t.remove([7]);
    expect(t.entities.size).toBe(0);
  });

  it("collected items fly to the collector for 3 ticks, then go (Take Item Entity + Remove)", () => {
    const t = new EntityTracker(["minecraft:item", "minecraft:cow"]);
    t.add({ ...add, type: 0, x: 0, y: 64, z: 0 });
    t.positionOf = () => [3, 64, 0];
    t.collect(7, 1);
    t.remove([7]);
    expect(t.entities.has(7)).toBe(true);
    t.tick();
    expect(t.entities.get(7)!.x).toBeCloseTo(1);
    t.tick();
    t.tick();
    expect(t.entities.get(7)!.x).toBeCloseTo(3);
    t.tick();
    expect(t.entities.has(7)).toBe(false);
  });

  it("a partial pickup leaves the rest of the stack in place", () => {
    const t = new EntityTracker(["minecraft:item"]);
    t.add({ ...add, type: 0, x: 0, y: 64, z: 0 });
    t.positionOf = () => [3, 64, 0];
    t.collect(7, 1);
    for (let i = 0; i < 4; i++) t.tick();
    expect(t.entities.get(7)!.x).toBe(0);
    expect(t.entities.get(7)!.pickup).toBeUndefined();
  });
});
