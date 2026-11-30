import type { ItemStack } from "@webcraft/protocol";
import type { ServerSession } from "@webcraft/session";

/**
 * Items whose texture depends on the world (vanilla range_dispatch item models): compasses point at
 * their target, the clock shows the time of day. Returns the texture name to draw (e.g.
 * "compass_07"), or the item's own name.
 *
 * `holder` is the entity holding it: the player (hand, hotbar, inventory) or an item frame, with
 * its visual rotation in degrees (vanilla getVisualRotationYInDegrees).
 */
export function animatedItemTexture(name: string, stack: ItemStack | null, s: ServerSession, holder: { x: number; z: number; yaw: number }, now: number): string {
  if (name === "clock") {
    // ClockItemPropertyFunction: the day fraction in natural dimensions, else spinning.
    if (s.status.dimension !== "minecraft:overworld") return `clock_${pad(Math.floor(now / 50) % 64)}`;
    const t = s.status.timeOfDay / 24000;
    const d = frac(t - 0.25);
    const v = (d * 2 + (0.5 - Math.cos(d * Math.PI) / 2)) / 3;
    return `clock_${pad(Math.floor(frac(v) * 64 + 0.5) % 64)}`;
  }
  if (name !== "compass" && name !== "recovery_compass") return name;
  let target: { dimension: string; x: number; z: number } | null = null;
  const lode = stack?.components.lodestone_tracker as { target?: { dimension: string; pos: { x: number; z: number } } } | undefined;
  if (name === "recovery_compass") target = s.status.deathLocation;
  else if (lode?.target) target = { dimension: lode.target.dimension, ...lode.target.pos };
  else target = s.status.spawn;
  if (!target || target.dimension !== s.status.dimension) {
    // No target in this dimension: vanilla spins randomly; a steady spin reads the same.
    return `${name}_${pad(Math.floor(now / 60) % 32)}`;
  }
  // CompassAngleState.getRotationTowardsCompassTarget.
  const rot = frac(holder.yaw / 360);
  const toTarget = Math.atan2(target.z + 0.5 - holder.z, target.x + 0.5 - holder.x) / (Math.PI * 2);
  const v = frac(0.5 - (rot - 0.25 - toTarget));
  // items/compass.json: range_dispatch, scale 32, compass_16 at 0, compass_17 from 0.5, ...
  return `${name}_${pad((16 + Math.floor(v * 32 + 0.5)) % 32)}`;
}

function frac(v: number): number {
  return v - Math.floor(v);
}
function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** Item frame visual rotation (ItemFrame.getVisualRotationYInDegrees): direction and item rotation. */
export function frameRotation(direction: number, itemRotation: number): number {
  // Direction 3D ids: 0 down, 1 up, 2 north, 3 south, 4 west, 5 east; 2D data values: S 0, W 1, N 2, E 3.
  const twoD: Record<number, number> = { 3: 0, 4: 1, 2: 2, 5: 3 };
  const vertical = direction === 0 ? -90 : direction === 1 ? 90 : 0;
  return 180 + (twoD[direction] ?? 0) * 90 + itemRotation * 45 + vertical;
}
