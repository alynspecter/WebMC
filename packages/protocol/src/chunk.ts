import { ProtocolError, Reader } from "./buffer";
import { readNetworkNbt } from "./nbt";

/**
 * Chunk Data and Update Light (level_chunk_with_light, play 0x2E) decoding, per minecraft.wiki
 * "Chunk format" and "Packets" (protocol 777):
 *   Chunk X Int, Chunk Z Int, Heightmaps (Prefixed Array of {Type VarInt, Data Prefixed Array of Long}),
 *   Data (Prefixed Array of Byte = sections bottom→top, count from dimension height),
 *   Block Entities (Prefixed Array of {Packed XZ u8, Y Short, Type VarInt, Data NBT}), Light Data.
 * Section: Block count Short, Fluid count Short, Block states (paletted, 4096), Biomes (paletted, 64).
 * Paletted container: Bits Per Entry u8; 0 = single value (VarInt, empty data);
 *   blocks 1..8 / biomes 1..3 = indirect (Prefixed Array of VarInt palette); larger = direct.
 *   The data array has NO length prefix since 1.21.5: longs = ceil(entries / floor(64 / bpe)).
 * Entries never span two longs; entry i of a long occupies bits [i*bpe, i*bpe+bpe) from the LSB.
 */
export interface DecodedSection {
  blockCount: number;
  /** Global block-state IDs, index (y<<8)|(z<<4)|x; null when the whole section is `single`. */
  states: Uint16Array | null;
  single: number;
  /** Biome ids (worldgen/biome registry) per 4x4x4 cell, index (y<<4)|(z<<2)|x; null when uniform (`biome`). */
  biomes: Uint16Array | null;
  biome: number;
}

export interface DecodedChunk {
  x: number;
  z: number;
  sections: DecodedSection[];
  blockEntityCount: number;
  /** Block entities: position within the column (x, z 0..15; world y), type id, NBT data. */
  blockEntities: Array<{ x: number; y: number; z: number; type: number; nbt: unknown }>;
  light: LightData;
}

/**
 * Light Data (chunk packets and Update Light). Bit i of each mask is section i - 1 counted from
 * the world bottom (bit 0 is the section below the world, the last bit the one above it).
 * `sky`/`block` hold a 2048-byte nibble array for every set bit of the matching mask, in bit
 * order; the "empty" masks mark sections whose light is all zero.
 */
export interface LightData {
  skyMask: bigint[];
  blockMask: bigint[];
  emptySkyMask: bigint[];
  emptyBlockMask: bigint[];
  sky: Uint8Array[];
  block: Uint8Array[];
}

/**
 * 26.3 encodes the light masks as a VarInt byte count followed by little-endian bytes (live
 * captures: the number of set bits matches the arrays that follow), not as longs.
 */
function readByteBitSet(r: Reader): bigint[] {
  const n = r.varInt();
  if (n < 0 || n > 1024) throw new ProtocolError(`Bad light mask length ${n}`);
  const out: bigint[] = [];
  for (let i = 0; i < n; i++) {
    const v = BigInt(r.u8());
    out[i >> 3] = (out[i >> 3] ?? 0n) | (v << BigInt((i & 7) * 8));
  }
  return out;
}

export function readLightData(r: Reader): LightData {
  const skyMask = readByteBitSet(r), blockMask = readByteBitSet(r), emptySkyMask = readByteBitSet(r), emptyBlockMask = readByteBitSet(r);
  const arrays = () => r.prefixedArray(() => {
    const n = r.varInt();
    if (n !== 2048) throw new ProtocolError(`Light array of ${n} bytes (expected 2048)`);
    return r.bytes(2048).slice();
  }, 4096);
  const sky = arrays();
  const block = arrays();
  return { skyMask, blockMask, emptySkyMask, emptyBlockMask, sky, block };
}

/** Update Light: chunk X and Z (VarInts), then Light Data. */
export function decodeLightUpdate(body: Uint8Array): { x: number; z: number; light: LightData } {
  const r = new Reader(body);
  const x = r.varInt(), z = r.varInt();
  return { x, z, light: readLightData(r) };
}

/** Whether bit `i` of a BitSet is set. */
export function maskBit(mask: bigint[], i: number): boolean {
  const w = mask[i >> 6];
  return w !== undefined && ((w >> BigInt(i & 63)) & 1n) === 1n;
}

function readPalettedContainer(r: Reader, entries: number, maxIndirectBits: number, out: Uint16Array | null): { single: number; data: Uint16Array | null } {
  const bpe = r.u8();
  if (bpe === 0) {
    return { single: r.varInt(), data: null };
  }
  let palette: number[] | null = null;
  if (bpe <= maxIndirectBits) palette = r.prefixedArray(() => r.varInt(), 4096);
  const perLong = Math.floor(64 / bpe);
  const longs = Math.ceil(entries / perLong);
  if (r.remaining < longs * 8) throw new ProtocolError(`Paletted data truncated (bpe ${bpe}, need ${longs} longs)`);
  const data = out ?? new Uint16Array(entries);
  const mask = bpe >= 32 ? 0xffffffff : (1 << bpe) - 1;
  let idx = 0;
  for (let l = 0; l < longs; l++) {
    const hi = r.u32();
    const lo = r.u32();
    for (let k = 0; k < perLong && idx < entries; k++, idx++) {
      const bit = k * bpe;
      let v: number;
      if (bit + bpe <= 32) v = (lo >>> bit) & mask;
      else if (bit >= 32) v = (hi >>> (bit - 32)) & mask;
      else v = ((lo >>> bit) | (hi << (32 - bit))) & mask;
      if (palette) {
        if (v >= palette.length) throw new ProtocolError(`Palette index ${v} out of range ${palette.length}`);
        v = palette[v];
      }
      data[idx] = v;
    }
  }
  return { single: 0, data };
}

/** Decodes the chunk body (everything after the packet ID). `sectionCount` = dimension height / 16. */
export function decodeChunk(body: Uint8Array, sectionCount: number): DecodedChunk {
  const r = new Reader(body);
  const x = r.i32();
  const z = r.i32();
  r.prefixedArray(() => {
    r.varInt();
    r.prefixedArray(() => r.i64(), 4096);
  }, 64);
  const size = r.varInt();
  if (size < 0 || size > r.remaining) throw new ProtocolError(`Bad chunk data size ${size}`);
  const sr = new Reader(body, r.pos, r.pos + size);
  r.pos += size;
  const sections: DecodedSection[] = [];
  for (let s = 0; s < sectionCount; s++) {
    const blockCount = sr.i16();
    sr.i16(); // fluid count
    const blocks = readPalettedContainer(sr, 4096, 8, null);
    const biomes = readPalettedContainer(sr, 64, 3, null);
    sections.push({ blockCount, states: blocks.data, single: blocks.single, biomes: biomes.data, biome: biomes.single });
  }
  if (sr.remaining !== 0) throw new ProtocolError(`${sr.remaining} bytes left after ${sectionCount} chunk sections (wrong dimension height?)`);
  const blockEntityCount = r.varInt();
  const blockEntities: DecodedChunk["blockEntities"] = [];
  for (let i = 0; i < blockEntityCount; i++) {
    const xz = r.u8();
    const y = r.i16();
    const type = r.varInt();
    blockEntities.push({ x: xz >> 4, z: xz & 15, y, type, nbt: readNetworkNbt(r) });
  }
  const light = readLightData(r);
  return { x, z, sections, blockEntityCount, blockEntities, light };
}

/** Section position long → [x, y, z] (22 / 20 / 22 bits). */
export function decodeSectionPosition(v: bigint): [number, number, number] {
  const sx = Number(v >> 42n);
  const sy = Number(BigInt.asIntN(20, v));
  const sz = Number(BigInt.asIntN(22, v >> 20n));
  return [sx, sy, sz];
}

/** Update Section Blocks entry: state << 12 | x << 8 | z << 4 | y. */
export function decodeSectionBlock(v: bigint): { state: number; x: number; y: number; z: number } {
  const n = Number(v & 0xfffn);
  return { state: Number(v >> 12n), x: (n >> 8) & 15, z: (n >> 4) & 15, y: n & 15 };
}
