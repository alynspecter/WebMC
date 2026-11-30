/**
 * Binary reader/writer for the Java Edition protocol. Big-endian, as the protocol requires.
 * Type definitions follow minecraft.wiki "Java Edition protocol/Data types" (protocol 777).
 */
export class ProtocolError extends Error {}

const textDecoder = new TextDecoder();
const textEncoder = new TextEncoder();

export interface BlockPos {
  x: number;
  y: number;
  z: number;
}

export class Reader {
  readonly buf: Uint8Array;
  readonly view: DataView;
  pos: number;
  readonly end: number;

  constructor(buf: Uint8Array, start = 0, end = buf.length) {
    this.buf = buf;
    this.view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    this.pos = start;
    this.end = end;
  }

  get remaining(): number {
    return this.end - this.pos;
  }

  private need(n: number): void {
    if (this.pos + n > this.end) throw new ProtocolError(`Unexpected end of packet (need ${n} bytes, have ${this.remaining})`);
  }

  u8(): number {
    this.need(1);
    return this.buf[this.pos++];
  }
  i8(): number {
    this.need(1);
    return this.view.getInt8(this.pos++);
  }
  bool(): boolean {
    return this.u8() !== 0;
  }
  u16(): number {
    this.need(2);
    const v = this.view.getUint16(this.pos);
    this.pos += 2;
    return v;
  }
  i16(): number {
    this.need(2);
    const v = this.view.getInt16(this.pos);
    this.pos += 2;
    return v;
  }
  i32(): number {
    this.need(4);
    const v = this.view.getInt32(this.pos);
    this.pos += 4;
    return v;
  }
  u32(): number {
    this.need(4);
    const v = this.view.getUint32(this.pos);
    this.pos += 4;
    return v;
  }
  i64(): bigint {
    this.need(8);
    const v = this.view.getBigInt64(this.pos);
    this.pos += 8;
    return v;
  }
  f32(): number {
    this.need(4);
    const v = this.view.getFloat32(this.pos);
    this.pos += 4;
    return v;
  }
  f64(): number {
    this.need(8);
    const v = this.view.getFloat64(this.pos);
    this.pos += 8;
    return v;
  }

  /** VarInt: up to 5 bytes, two's complement 32-bit. */
  varInt(): number {
    let result = 0;
    for (let i = 0; i < 5; i++) {
      const b = this.u8();
      result |= (b & 0x7f) << (7 * i);
      if ((b & 0x80) === 0) return result | 0;
    }
    throw new ProtocolError("VarInt is too long");
  }

  /** VarLong: up to 10 bytes, two's complement 64-bit. */
  varLong(): bigint {
    let result = 0n;
    for (let i = 0; i < 10; i++) {
      const b = this.u8();
      result |= BigInt(b & 0x7f) << BigInt(7 * i);
      if ((b & 0x80) === 0) return BigInt.asIntN(64, result);
    }
    throw new ProtocolError("VarLong is too long");
  }

  bytes(n: number): Uint8Array {
    if (n < 0) throw new ProtocolError(`Negative length ${n}`);
    this.need(n);
    const v = this.buf.subarray(this.pos, this.pos + n);
    this.pos += n;
    return v;
  }

  rest(): Uint8Array {
    return this.bytes(this.remaining);
  }

  /** String (n): VarInt byte length + UTF-8. `max` counts UTF-16 units, as in the spec. */
  string(max = 32767): string {
    const len = this.varInt();
    if (len > max * 3) throw new ProtocolError(`String byte length ${len} exceeds limit for max ${max}`);
    const s = textDecoder.decode(this.bytes(len));
    if (s.length > max) throw new ProtocolError(`String length ${s.length} exceeds ${max}`);
    return s;
  }

  identifier(): string {
    return this.string(32767);
  }

  /** UUID as a 32-char lowercase hex string (no dashes). */
  uuid(): string {
    const b = this.bytes(16);
    let s = "";
    for (const x of b) s += x.toString(16).padStart(2, "0");
    return s;
  }

  /** Position: x 26 bits (MSB), z 26 bits, y 12 bits (LSB), all signed. */
  position(): BlockPos {
    const hi = this.u32();
    const lo = this.u32();
    const x = (hi | 0) >> 6;
    const zRaw = ((hi & 0x3f) << 20) | (lo >>> 12);
    const z = (zRaw << 6) >> 6;
    const y = ((lo & 0xfff) << 20) >> 20;
    return { x, y, z };
  }

  /** Angle: 1/256 of a full turn, returned in degrees. */
  angle(): number {
    return (this.u8() * 360) / 256;
  }

  /** BitSet: VarInt count of longs, then longs. Returned as an array of 64-bit words. */
  bitSet(): bigint[] {
    const n = this.varInt();
    if (n < 0 || n > 1 << 16) throw new ProtocolError(`Bad BitSet length ${n}`);
    const out: bigint[] = [];
    for (let i = 0; i < n; i++) out.push(BigInt.asUintN(64, this.i64()));
    return out;
  }

  fixedBitSet(bits: number): Uint8Array {
    return this.bytes(Math.ceil(bits / 8));
  }

  prefixedOptional<T>(read: () => T): T | null {
    return this.bool() ? read() : null;
  }

  prefixedArray<T>(read: () => T, max = 1 << 20): T[] {
    const n = this.varInt();
    if (n < 0 || n > max) throw new ProtocolError(`Bad array length ${n}`);
    const out: T[] = new Array(n);
    for (let i = 0; i < n; i++) out[i] = read();
    return out;
  }
}

export function bitSetHas(words: bigint[], bit: number): boolean {
  const w = words[bit >> 6];
  return w !== undefined && ((w >> BigInt(bit & 63)) & 1n) === 1n;
}

export class Writer {
  private buf: Uint8Array;
  private view: DataView;
  length = 0;

  constructor(capacity = 64) {
    this.buf = new Uint8Array(capacity);
    this.view = new DataView(this.buf.buffer);
  }

  private ensure(n: number): void {
    if (this.length + n <= this.buf.length) return;
    let cap = this.buf.length * 2;
    while (cap < this.length + n) cap *= 2;
    const nb = new Uint8Array(cap);
    nb.set(this.buf.subarray(0, this.length));
    this.buf = nb;
    this.view = new DataView(nb.buffer);
  }

  u8(v: number): this {
    this.ensure(1);
    this.buf[this.length++] = v & 0xff;
    return this;
  }
  i8(v: number): this {
    return this.u8(v);
  }
  bool(v: boolean): this {
    return this.u8(v ? 1 : 0);
  }
  u16(v: number): this {
    this.ensure(2);
    this.view.setUint16(this.length, v);
    this.length += 2;
    return this;
  }
  i16(v: number): this {
    this.ensure(2);
    this.view.setInt16(this.length, v);
    this.length += 2;
    return this;
  }
  i32(v: number): this {
    this.ensure(4);
    this.view.setInt32(this.length, v);
    this.length += 4;
    return this;
  }
  u32(v: number): this {
    this.ensure(4);
    this.view.setUint32(this.length, v >>> 0);
    this.length += 4;
    return this;
  }
  i64(v: bigint): this {
    this.ensure(8);
    this.view.setBigInt64(this.length, BigInt.asIntN(64, v));
    this.length += 8;
    return this;
  }
  f32(v: number): this {
    this.ensure(4);
    this.view.setFloat32(this.length, v);
    this.length += 4;
    return this;
  }
  f64(v: number): this {
    this.ensure(8);
    this.view.setFloat64(this.length, v);
    this.length += 8;
    return this;
  }
  varInt(v: number): this {
    let x = v >>> 0;
    for (;;) {
      if ((x & ~0x7f) === 0) return this.u8(x);
      this.u8((x & 0x7f) | 0x80);
      x >>>= 7;
    }
  }
  varLong(v: bigint): this {
    let x = BigInt.asUintN(64, v);
    for (;;) {
      if ((x & ~0x7fn) === 0n) return this.u8(Number(x));
      this.u8(Number(x & 0x7fn) | 0x80);
      x >>= 7n;
    }
  }
  bytes(b: Uint8Array): this {
    this.ensure(b.length);
    this.buf.set(b, this.length);
    this.length += b.length;
    return this;
  }
  string(s: string, max = 32767): this {
    if (s.length > max) throw new ProtocolError(`String longer than ${max}`);
    const b = textEncoder.encode(s);
    return this.varInt(b.length).bytes(b);
  }
  /** UUID from 32 hex chars (dashes allowed). */
  uuid(hex: string): this {
    const h = hex.replace(/-/g, "");
    if (!/^[0-9a-fA-F]{32}$/.test(h)) throw new ProtocolError(`Bad UUID ${hex}`);
    for (let i = 0; i < 16; i++) this.u8(parseInt(h.substr(i * 2, 2), 16));
    return this;
  }
  position(p: BlockPos): this {
    const hi = ((p.x & 0x3ffffff) << 6) | ((p.z >> 20) & 0x3f);
    const lo = ((p.z & 0xfffff) << 12) | (p.y & 0xfff);
    return this.u32(hi >>> 0).u32(lo >>> 0);
  }
  toBytes(): Uint8Array {
    return this.buf.slice(0, this.length);
  }
}

export function varIntSize(v: number): number {
  let x = v >>> 0;
  let n = 1;
  while (x & ~0x7f) {
    x >>>= 7;
    n++;
  }
  return n;
}
