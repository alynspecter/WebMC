/**
 * Per-position randomness of block rendering, matching the game (read from 26.3's code):
 *   - BlockState.getSeed(pos) = Mth.getSeed(x, y, z); double plants (and doors, beds) use the lower half.
 *   - The block renderer seeds its random (Java's 48-bit LCG, as SingleThreadedRandomSource) with
 *     that seed; each weighted model list then picks with nextInt(totalWeight).
 *   - Render offsets use Mth.getSeed(x, 0, z): XZ in ±maxHorizontal, XYZ also -maxVertical..0.
 */

const MASK48 = (1n << 48n) - 1n;
const MULT = 0x5deece66dn;

/** Mth.getSeed(int, int, int). */
export function blockSeed(x: number, y: number, z: number): bigint {
  let l = BigInt(Math.imul(x, 3129871)) ^ (BigInt(z) * 116129781n) ^ BigInt(y);
  l = BigInt.asIntN(64, l);
  l = BigInt.asIntN(64, l * l * 42317861n + l * 11n);
  return l >> 16n;
}

/** Java's LCG (java.util.Random / the game's SingleThreadedRandomSource). */
export class JavaRandom {
  private seed = 0n;
  constructor(seed: bigint = 0n) {
    this.setSeed(seed);
  }
  setSeed(seed: bigint): void {
    this.seed = (seed ^ MULT) & MASK48;
  }
  next(bits: number): number {
    this.seed = (this.seed * MULT + 0xbn) & MASK48;
    return Number(BigInt.asIntN(32, this.seed >> BigInt(48 - bits)));
  }
  nextInt(bound: number): number {
    if (bound <= 0) throw new Error("bound must be positive");
    if ((bound & (bound - 1)) === 0) return Number((BigInt(bound) * BigInt(this.next(31))) >> 31n);
    for (;;) {
      const i = this.next(31);
      const j = i % bound;
      // Java's retry test overflows 32-bit ints on purpose: (i - j + (bound - 1)) < 0.
      if (((i - j + (bound - 1)) | 0) >= 0) return j;
    }
  }
}

/** Index of the weighted entry at position r (0 <= r < total), entries in list order. */
export function weightedIndex(weights: ArrayLike<number>, start: number, end: number, r: number): number {
  for (let i = start; i < end; i++) {
    r -= weights[i];
    if (r < 0) return i;
  }
  return end - 1;
}

/** The game's render offset in blocks, [dx, dy, dz], for offset type 1 (XZ) or 2 (XYZ). */
export function blockOffset(type: number, maxH: number, maxV: number, x: number, z: number): [number, number, number] {
  const l = blockSeed(x, 0, z);
  const clamp = (v: number) => Math.max(-maxH, Math.min(maxH, v));
  const f = (shift: bigint) => Math.fround(Number((l >> shift) & 15n) / 15);
  const dx = clamp((f(0n) - 0.5) * 0.5);
  const dz = clamp((f(8n) - 0.5) * 0.5);
  const dy = type === 2 ? (f(4n) - 1) * Math.fround(maxV) : 0;
  return [dx, dy, dz];
}
