import { describe, expect, it } from "vitest";
import { Reader, Writer, bitSetHas } from "../src/buffer";
import { readNetworkNbt, writeNetworkNbt } from "../src/nbt";
import { FrameSplitter, PacketCodec } from "../src/framing";
import { nodeZlib } from "../src/node";
import { md5, offlineUuid } from "../src/md5";
import { textToPlain } from "../src/text";
import { decodeSectionBlock, decodeSectionPosition } from "../src/chunk";

const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join(" ");

describe("VarInt / VarLong (spec examples)", () => {
  const cases: Array<[number, string]> = [
    [0, "00"],
    [1, "01"],
    [2, "02"],
    [127, "7f"],
    [128, "80 01"],
    [255, "ff 01"],
    [25565, "dd c7 01"],
    [2097151, "ff ff 7f"],
    [2147483647, "ff ff ff ff 07"],
    [-1, "ff ff ff ff 0f"],
    [-2147483648, "80 80 80 80 08"],
  ];
  for (const [v, h] of cases) {
    it(`encodes and decodes ${v}`, () => {
      const b = new Writer().varInt(v).toBytes();
      expect(hex(b)).toBe(h);
      expect(new Reader(b).varInt()).toBe(v);
    });
  }

  it("rejects VarInts longer than 5 bytes", () => {
    expect(() => new Reader(new Uint8Array([0x80, 0x80, 0x80, 0x80, 0x80, 0x01])).varInt()).toThrow();
  });

  it("round-trips VarLong edge values", () => {
    for (const v of [0n, 1n, 2147483648n, -1n, 9223372036854775807n, -9223372036854775808n]) {
      expect(new Reader(new Writer().varLong(v).toBytes()).varLong()).toBe(v);
    }
    expect(hex(new Writer().varLong(-1n).toBytes())).toBe("ff ff ff ff ff ff ff ff ff 01");
  });
});

describe("other data types", () => {
  it("round-trips positions including negatives and extremes", () => {
    const pts = [
      { x: 0, y: 0, z: 0 },
      { x: -1, y: -64, z: -1 },
      { x: 18357644, y: 831, z: -20882616 },
      { x: 33554431, y: 2047, z: -33554432 },
      { x: -33554432, y: -2048, z: 33554431 },
    ];
    for (const p of pts) expect(new Reader(new Writer().position(p).toBytes()).position()).toEqual(p);
  });

  it("packs Position as x<<38 | z<<12 | y", () => {
    const b = new Writer().position({ x: 1, y: 2, z: 3 }).toBytes();
    const v = new DataView(b.buffer).getBigUint64(0);
    expect(v).toBe((1n << 38n) | (3n << 12n) | 2n);
  });

  it("round-trips strings, UUIDs, floats", () => {
    const w = new Writer().string("héllo §a wörld").uuid("069a79f4-44e9-4726-a5be-fca90e38aaf5").f64(-12.5).f32(0.25).bool(true);
    const r = new Reader(w.toBytes());
    expect(r.string()).toBe("héllo §a wörld");
    expect(r.uuid()).toBe("069a79f444e94726a5befca90e38aaf5");
    expect(r.f64()).toBe(-12.5);
    expect(r.f32()).toBe(0.25);
    expect(r.bool()).toBe(true);
    expect(r.remaining).toBe(0);
  });

  it("reads BitSets", () => {
    const r = new Reader(new Writer().varInt(2).i64(0b101n).i64(1n << 63n).toBytes());
    const bits = r.bitSet();
    expect(bitSetHas(bits, 0)).toBe(true);
    expect(bitSetHas(bits, 1)).toBe(false);
    expect(bitSetHas(bits, 2)).toBe(true);
    expect(bitSetHas(bits, 127)).toBe(true);
    expect(bitSetHas(bits, 200)).toBe(false);
  });

  it("throws on truncated packets instead of reading garbage", () => {
    expect(() => new Reader(new Uint8Array([0, 0])).i32()).toThrow(/Unexpected end/);
  });

  it("decodes section positions and section block entries", () => {
    const enc = (x: bigint, y: bigint, z: bigint) => BigInt.asIntN(64, ((x & 0x3fffffn) << 42n) | (y & 0xfffffn) | ((z & 0x3fffffn) << 20n));
    expect(decodeSectionPosition(enc(-3n, -4n, 7n))).toEqual([-3, -4, 7]);
    expect(decodeSectionPosition(enc(100000n, 19n, -100000n))).toEqual([100000, 19, -100000]);
    const entry = (BigInt(27000) << 12n) | (5n << 8n) | (9n << 4n) | 14n;
    expect(decodeSectionBlock(entry)).toEqual({ state: 27000, x: 5, z: 9, y: 14 });
  });
});

describe("network NBT", () => {
  it("round-trips a nameless root compound", () => {
    const value = { text: "hi", n: 5, big: 1n << 40n, list: ["a", "b"], nested: { color: "red", ints: new Int32Array([1, -2]) } };
    const w = new Writer();
    writeNetworkNbt(w, value);
    const bytes = w.toBytes();
    expect(bytes[0]).toBe(10); // compound tag type, then directly the payload (no root name)
    expect(bytes[1]).toBe(8); // first child tag type (string), not a u16 name length
    const back = readNetworkNbt(new Reader(bytes));
    expect(back).toEqual(value);
  });

  it("reads a TAG_End root as null and plain string tags", () => {
    expect(readNetworkNbt(new Reader(new Uint8Array([0])))).toBeNull();
    const w = new Writer();
    writeNetworkNbt(w, "Server closed");
    expect(textToPlain(readNetworkNbt(new Reader(w.toBytes())))).toBe("Server closed");
  });

  it("flattens text components", () => {
    expect(textToPlain({ text: "a", extra: [{ text: "b" }, "c"] })).toBe("abc");
    expect(textToPlain({ translate: "multiplayer.disconnect.kicked" })).toBe("Kicked by an operator");
    expect(textToPlain({ translate: "chat.type.text", with: ["Steve", "hi"] })).toBe("<Steve> hi");
    expect(textToPlain({ translate: "not.a.known.key", with: ["x"] })).toBe("not.a.known.key [x]");
  });
});

describe("framing and compression", () => {
  it("splits frames across arbitrary chunk boundaries", async () => {
    const codec = new PacketCodec(nodeZlib);
    const a = await codec.encode(0x10, new Uint8Array([1, 2, 3]));
    const b = await codec.encode(0x20, new Uint8Array(300).fill(7));
    const stream = new Uint8Array([...a, ...b]);
    for (const cut of [1, 2, 4, 5, 200, stream.length - 1]) {
      const s = new FrameSplitter();
      const frames = [...s.push(stream.subarray(0, cut)), ...s.push(stream.subarray(cut))];
      expect(frames).toHaveLength(2);
      const p1 = await codec.decodeFrame(frames[0]);
      const p2 = await codec.decodeFrame(frames[1]);
      expect(p1.id).toBe(0x10);
      expect([...p1.data]).toEqual([1, 2, 3]);
      expect(p2.id).toBe(0x20);
      expect(p2.data.length).toBe(300);
      expect(s.buffered).toBe(0);
    }
  });

  it("uses Data Length 0 below the threshold and zlib above it", async () => {
    const codec = new PacketCodec(nodeZlib);
    codec.threshold = 256;
    const small = await codec.encode(1, new Uint8Array(10));
    const sr = new Reader(small);
    expect(sr.varInt()).toBe(small.length - 1);
    expect(sr.varInt()).toBe(0); // uncompressed marker
    const big = await codec.encode(2, new Uint8Array(5000).fill(9));
    expect(big.length).toBeLessThan(200);
    const br = new Reader(big);
    br.varInt();
    expect(br.varInt()).toBe(5000 + 1); // uncompressed length of ID + data
    for (const frame of new FrameSplitter().push(new Uint8Array([...small, ...big]))) {
      const p = await codec.decodeFrame(frame);
      expect(p.id === 1 ? p.data.length === 10 : p.data.length === 5000 && p.data[4999] === 9).toBe(true);
    }
  });

  it("rejects length VarInts longer than 3 bytes", () => {
    expect(() => new FrameSplitter().push(new Uint8Array([0x80, 0x80, 0x80, 0x01]))).toThrow();
  });

  it("detects inflate size mismatches", async () => {
    const codec = new PacketCodec(nodeZlib);
    codec.threshold = 0;
    const z = await nodeZlib.deflate(new Uint8Array([1, 0]));
    const frame = new Writer().varInt(99).bytes(z).toBytes();
    await expect(codec.decodeFrame(frame)).rejects.toThrow(/header said/);
  });
});

describe("offline UUID", () => {
  it("implements MD5 correctly", () => {
    const h = (s: string) => hex(md5(new TextEncoder().encode(s))).replace(/ /g, "");
    expect(h("")).toBe("d41d8cd98f00b204e9800998ecf8427e");
    expect(h("abc")).toBe("900150983cd24fb0d6963f7d28e17f72");
    expect(h("The quick brown fox jumps over the lazy dog")).toBe("9e107d9d372bb6826bd81d3542a419d6");
  });

  it("produces a version-3 UUID", () => {
    const u = offlineUuid("Steve");
    expect(u).toMatch(/^[0-9a-f]{12}3[0-9a-f]{3}[89ab][0-9a-f]{15}$/);
  });
});
