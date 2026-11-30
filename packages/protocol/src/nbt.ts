import { ProtocolError, Reader, Writer } from "./buffer";

/**
 * Network NBT (since 1.20.2): the root tag is written as [type byte][payload] with NO name.
 * UNVERIFIED against the 26.3 docs (the fetched pages did not state it); confirmed by tests
 * against a live server once one is available. TAG_End as root means "no value" (null).
 */
export type NbtValue =
  | number
  | bigint
  | string
  | NbtValue[]
  | Int8Array
  | Int32Array
  | BigInt64Array
  | { [key: string]: NbtValue };

export const TAG = {
  End: 0,
  Byte: 1,
  Short: 2,
  Int: 3,
  Long: 4,
  Float: 5,
  Double: 6,
  ByteArray: 7,
  String: 8,
  List: 9,
  Compound: 10,
  IntArray: 11,
  LongArray: 12,
} as const;

const MAX_DEPTH = 512;
const td = new TextDecoder();

/** NBT strings use "modified UTF-8" with a u16 length; plain UTF-8 decoding is correct for BMP text. */
function readNbtString(r: Reader): string {
  const len = r.u16();
  return td.decode(r.bytes(len));
}

function readPayload(r: Reader, type: number, depth: number): NbtValue {
  if (depth > MAX_DEPTH) throw new ProtocolError("NBT nested too deeply");
  switch (type) {
    case TAG.Byte:
      return r.i8();
    case TAG.Short:
      return r.i16();
    case TAG.Int:
      return r.i32();
    case TAG.Long:
      return r.i64();
    case TAG.Float:
      return r.f32();
    case TAG.Double:
      return r.f64();
    case TAG.ByteArray: {
      const n = r.i32();
      return new Int8Array(r.bytes(n).slice().buffer);
    }
    case TAG.String:
      return readNbtString(r);
    case TAG.List: {
      const t = r.u8();
      const n = r.i32();
      if (n < 0 || n > 1 << 24) throw new ProtocolError(`Bad NBT list length ${n}`);
      const out: NbtValue[] = [];
      for (let i = 0; i < n; i++) out.push(readPayload(r, t, depth + 1));
      return out;
    }
    case TAG.Compound: {
      const obj: { [k: string]: NbtValue } = {};
      for (;;) {
        const t = r.u8();
        if (t === TAG.End) return obj;
        const name = readNbtString(r);
        obj[name] = readPayload(r, t, depth + 1);
      }
    }
    case TAG.IntArray: {
      const n = r.i32();
      const a = new Int32Array(n);
      for (let i = 0; i < n; i++) a[i] = r.i32();
      return a;
    }
    case TAG.LongArray: {
      const n = r.i32();
      const a = new BigInt64Array(n);
      for (let i = 0; i < n; i++) a[i] = r.i64();
      return a;
    }
    default:
      throw new ProtocolError(`Unknown NBT tag type ${type}`);
  }
}

/** Reads one network NBT value (nameless root). Returns null for a TAG_End root. */
export function readNetworkNbt(r: Reader): NbtValue | null {
  const type = r.u8();
  if (type === TAG.End) return null;
  return readPayload(r, type, 0);
}

/** Writer for the subset the client sends (compounds of strings/ints/bytes) and for tests. */
export function writeNetworkNbt(w: Writer, value: NbtValue | null): void {
  if (value === null) {
    w.u8(TAG.End);
    return;
  }
  const type = tagOf(value);
  w.u8(type);
  writePayload(w, type, value);
}

function tagOf(v: NbtValue): number {
  if (typeof v === "string") return TAG.String;
  if (typeof v === "bigint") return TAG.Long;
  if (typeof v === "number") return Number.isInteger(v) ? TAG.Int : TAG.Double;
  if (Array.isArray(v)) return TAG.List;
  if (v instanceof Int8Array) return TAG.ByteArray;
  if (v instanceof Int32Array) return TAG.IntArray;
  if (v instanceof BigInt64Array) return TAG.LongArray;
  return TAG.Compound;
}

const te = new TextEncoder();
function writeNbtString(w: Writer, s: string): void {
  const b = te.encode(s);
  w.u16(b.length).bytes(b);
}

function writePayload(w: Writer, type: number, v: NbtValue): void {
  switch (type) {
    case TAG.String:
      return writeNbtString(w, v as string);
    case TAG.Long:
      w.i64(v as bigint);
      return;
    case TAG.Int:
      w.i32(v as number);
      return;
    case TAG.Double:
      w.f64(v as number);
      return;
    case TAG.ByteArray: {
      const a = v as Int8Array;
      w.i32(a.length).bytes(new Uint8Array(a.buffer, a.byteOffset, a.length));
      return;
    }
    case TAG.IntArray: {
      const a = v as Int32Array;
      w.i32(a.length);
      for (const x of a) w.i32(x);
      return;
    }
    case TAG.LongArray: {
      const a = v as BigInt64Array;
      w.i32(a.length);
      for (const x of a) w.i64(x);
      return;
    }
    case TAG.List: {
      const a = v as NbtValue[];
      const t = a.length ? tagOf(a[0]) : TAG.End;
      w.u8(t).i32(a.length);
      for (const x of a) writePayload(w, t, x);
      return;
    }
    case TAG.Compound: {
      for (const [k, x] of Object.entries(v as Record<string, NbtValue>)) {
        const t = tagOf(x);
        w.u8(t);
        writeNbtString(w, k);
        writePayload(w, t, x);
      }
      w.u8(TAG.End);
      return;
    }
  }
}
