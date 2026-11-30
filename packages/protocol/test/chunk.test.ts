import { describe, expect, it } from "vitest";
import { Writer } from "../src/buffer";
import { decodeChunk } from "../src/chunk";

/** Test encoder for paletted containers, written independently from the decoder from the spec text. */
function writePaletted(w: Writer, values: number[], kind: "blocks" | "biomes", directBits: number): void {
  const distinct = [...new Set(values)];
  if (distinct.length === 1) {
    w.u8(0).varInt(distinct[0]);
    return;
  }
  const minBits = Math.max(1, Math.ceil(Math.log2(distinct.length)));
  const indirectMax = kind === "blocks" ? 8 : 3;
  let bits: number;
  let palette: number[] | null = null;
  if (minBits <= indirectMax) {
    bits = kind === "blocks" ? Math.max(4, minBits) : minBits;
    palette = distinct;
  } else bits = directBits;
  w.u8(bits);
  if (palette) {
    w.varInt(palette.length);
    for (const p of palette) w.varInt(p);
  }
  const perLong = Math.floor(64 / bits);
  const longs = Math.ceil(values.length / perLong);
  for (let l = 0; l < longs; l++) {
    let v = 0n;
    for (let k = 0; k < perLong; k++) {
      const i = l * perLong + k;
      if (i >= values.length) break;
      const e = palette ? palette.indexOf(values[i]) : values[i];
      v |= BigInt(e) << BigInt(k * bits);
    }
    w.i64(BigInt.asIntN(64, v));
  }
}

function chunkBody(cx: number, cz: number, sections: number[][], directBits = 16): Uint8Array {
  const data = new Writer();
  for (const s of sections) {
    data.i16(s.filter((v) => v !== 0).length).i16(0);
    writePaletted(data, s, "blocks", directBits);
    writePaletted(data, new Array(64).fill(3), "biomes", 7);
  }
  const d = data.toBytes();
  const w = new Writer().i32(cx).i32(cz);
  // heightmaps: one MOTION_BLOCKING entry with 37 longs (9 bits * 256 entries / 7 per long)
  w.varInt(1).varInt(4).varInt(37);
  for (let i = 0; i < 37; i++) w.i64(0n);
  w.varInt(d.length).bytes(d);
  w.varInt(0); // block entities
  // light data: four empty bitsets and two empty arrays
  w.varInt(0).varInt(0).varInt(0).varInt(0).varInt(0).varInt(0);
  return w.toBytes();
}

describe("chunk decoding", () => {
  it("decodes single-valued, indirect and direct sections", () => {
    const air = new Array(4096).fill(0);
    const stone = new Array(4096).fill(1);
    const mixed = Array.from({ length: 4096 }, (_, i) => [0, 1, 9, 10, 2000][i % 5]);
    const many = Array.from({ length: 4096 }, (_, i) => (i * 37) % 35723); // forces direct palette
    const sections = [stone, mixed, many, ...Array(21).fill(air)];
    const c = decodeChunk(chunkBody(-3, 12, sections), 24);
    expect(c.x).toBe(-3);
    expect(c.z).toBe(12);
    expect(c.sections).toHaveLength(24);
    expect(c.sections[0].states).toBeNull();
    expect(c.sections[0].single).toBe(1);
    expect([...c.sections[1].states!]).toEqual(mixed);
    expect([...c.sections[2].states!]).toEqual(many);
    expect(c.sections[23].single).toBe(0);
    expect(c.sections[1].blockCount).toBe(mixed.filter((v) => v !== 0).length);
  });

  it("decodes bit widths that do not divide 64 (padding at the top of each long)", () => {
    for (const bits of [5, 6, 7]) {
      const n = 2 ** (bits - 1) + 1; // needs exactly `bits` bits
      const vals = Array.from({ length: 4096 }, (_, i) => (i * 7) % n);
      const c = decodeChunk(chunkBody(0, 0, [vals, ...Array(23).fill(new Array(4096).fill(0))]), 24);
      expect([...c.sections[0].states!]).toEqual(vals);
    }
  });

  it("decodes the 15-bit direct format too (bpe is read from the packet)", () => {
    const many = Array.from({ length: 4096 }, (_, i) => i * 3);
    const c = decodeChunk(chunkBody(0, 0, [many, ...Array(23).fill(new Array(4096).fill(0))], 15), 24);
    expect([...c.sections[0].states!]).toEqual(many);
  });

  it("reports a clear error when the section count is wrong for the dimension", () => {
    const body = chunkBody(0, 0, Array(16).fill(new Array(4096).fill(0)));
    expect(() => decodeChunk(body, 24)).toThrow();
    expect(() => decodeChunk(chunkBody(0, 0, Array(24).fill(new Array(4096).fill(0))), 16)).toThrow(/bytes left/);
  });
});
