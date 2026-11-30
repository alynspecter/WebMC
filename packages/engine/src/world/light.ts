import { SECTION_COUNT } from "../core/coords";

/**
 * Sky and block light of one chunk column, as nibble arrays per section (2048 bytes, index
 * y << 8 | z << 4 | x, low nibble first), the way the server sends them.
 *
 * Sections without data follow the vanilla client: block light 0; sky light taken from the
 * bottom layer of the next section above that has data, or 15 when there is none (open sky).
 */
export class ColumnLight {
  readonly sky: Array<Uint8Array | null> = new Array(SECTION_COUNT).fill(null);
  readonly block: Array<Uint8Array | null> = new Array(SECTION_COUNT).fill(null);

  static nibble(a: Uint8Array, i: number): number {
    return (a[i >> 1] >> ((i & 1) << 2)) & 15;
  }

  private static setNibble(a: Uint8Array, i: number, v: number): void {
    const s = (i & 1) << 2;
    a[i >> 1] = (a[i >> 1] & ~(15 << s)) | ((v & 15) << s);
  }

  /** ry: y within the column (0 .. SECTION_COUNT*16 - 1). */
  getSky(lx: number, ry: number, lz: number): number {
    if (ry < 0) return 0;
    let s = ry >> 4;
    if (s >= SECTION_COUNT) return 15;
    const a = this.sky[s];
    if (a) return ColumnLight.nibble(a, ((ry & 15) << 8) | (lz << 4) | lx);
    for (s++; s < SECTION_COUNT; s++) {
      const up = this.sky[s];
      if (up) return ColumnLight.nibble(up, (lz << 4) | lx);
    }
    return 15;
  }

  getBlock(lx: number, ry: number, lz: number): number {
    if (ry < 0 || ry >= SECTION_COUNT * 16) return 0;
    const a = this.block[ry >> 4];
    return a ? ColumnLight.nibble(a, ((ry & 15) << 8) | (lz << 4) | lx) : 0;
  }

  setSky(lx: number, ry: number, lz: number, v: number): void {
    const s = ry >> 4;
    if (s < 0 || s >= SECTION_COUNT) return;
    let a = this.sky[s];
    if (!a) {
      // Materialize the implicit values (per column, from the section above) before writing.
      a = new Uint8Array(2048);
      for (let z = 0; z < 16; z++)
        for (let x = 0; x < 16; x++) {
          const implicit = this.getSky(x, s * 16 + 16, z);
          for (let y = 0; y < 16; y++) ColumnLight.setNibble(a, (y << 8) | (z << 4) | x, implicit);
        }
      this.sky[s] = a;
    }
    ColumnLight.setNibble(a, ((ry & 15) << 8) | (lz << 4) | lx, v);
  }

  setBlock(lx: number, ry: number, lz: number, v: number): void {
    const s = ry >> 4;
    if (s < 0 || s >= SECTION_COUNT) return;
    let a = this.block[s];
    if (!a) {
      if (v === 0) return;
      a = this.block[s] = new Uint8Array(2048);
    }
    ColumnLight.setNibble(a, ((ry & 15) << 8) | (lz << 4) | lx, v);
  }
}

/** Light Data as decoded from a packet (see @webcraft/protocol readLightData). */
export interface LightArrays {
  skyMask: bigint[];
  blockMask: bigint[];
  emptySkyMask: bigint[];
  emptyBlockMask: bigint[];
  sky: Uint8Array[];
  block: Uint8Array[];
}

function bit(mask: bigint[], i: number): boolean {
  const w = mask[i >> 6];
  return w !== undefined && ((w >> BigInt(i & 63)) & 1n) === 1n;
}

/**
 * Applies Light Data to a column. Mask bit i is the dimension's section i - 1 (bit 0 is below the
 * world); `sectionOffset` maps the dimension's sections onto the store's.
 */
export function applyLightData(light: ColumnLight, d: LightArrays, sectionCount: number, sectionOffset: number): void {
  let si = 0, bi = 0;
  for (let i = 0; i < sectionCount + 2; i++) {
    const s = i - 1 + sectionOffset;
    const inWorld = i >= 1 && i <= sectionCount && s >= 0 && s < SECTION_COUNT;
    if (bit(d.skyMask, i)) {
      const a = d.sky[si++];
      if (inWorld && a) light.sky[s] = a;
    } else if (bit(d.emptySkyMask, i) && inWorld) light.sky[s] = new Uint8Array(2048);
    if (bit(d.blockMask, i)) {
      const a = d.block[bi++];
      if (inWorld && a) light.block[s] = a;
    } else if (bit(d.emptyBlockMask, i) && inWorld) light.block[s] = null;
  }
}

/** CPU copy of the shader lightmap (gl.ts LIGHT_GLSL): RGB multiplier for sky/block levels and the time-of-day factor. */
export function lightColor(sky: number, block: number, day: number): [number, number, number] {
  const curve = (l: number) => {
    const f = Math.max(0, Math.min(15, l)) / 15;
    return f / (4 - 3 * f);
  };
  const b = curve(block);
  const base = curve(sky) * day;
  return [base + b, base + b * (0.85 + 0.15 * b), base + b * (0.7 + 0.3 * b)].map((v) => {
    const x = Math.max(0, Math.min(1, v));
    const g = x + (1 - Math.pow(1 - x, 4) - x) * 0.5;
    return g + (0.75 - g) * 0.04;
  }) as [number, number, number];
}
