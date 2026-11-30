import { ProtocolError, Reader, Writer, varIntSize } from "./buffer";

/**
 * Packet framing (minecraft.wiki "Packet format", protocol 777).
 * Uncompressed:  Length VarInt (<= 3 bytes, <= 2^21-1) | Packet ID VarInt | Data
 * Compressed:    Packet Length VarInt | Data Length VarInt (0 = not compressed) | zlib(ID + Data)
 */
export const MAX_PACKET_LENGTH = (1 << 21) - 1;
export const MAX_UNCOMPRESSED_LENGTH = 1 << 23;

export interface Zlib {
  inflate(data: Uint8Array): Promise<Uint8Array>;
  deflate(data: Uint8Array): Promise<Uint8Array>;
}

/** zlib via the browser's Compression Streams API ("deflate" = RFC 1950 zlib format). */
export const streamZlib: Zlib = {
  inflate: (d) => pipeThrough(d, new DecompressionStream("deflate")),
  deflate: (d) => pipeThrough(d, new CompressionStream("deflate")),
};

async function pipeThrough(data: Uint8Array, stream: { writable: WritableStream<BufferSource>; readable: ReadableStream<Uint8Array> }): Promise<Uint8Array> {
  const writer = stream.writable.getWriter();
  void writer.write(data as Uint8Array<ArrayBuffer>);
  void writer.close();
  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = stream.readable.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.length;
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

export interface RawPacket {
  id: number;
  /** Packet body after the ID. */
  data: Uint8Array;
}

/**
 * Splits an inbound byte stream into frames. Frames are returned still compressed; call
 * `decodeFrame` in order, because a packet (Set Compression) can change how later frames decode.
 */
export class FrameSplitter {
  private buf = new Uint8Array(0);

  push(chunk: Uint8Array): Uint8Array[] {
    const merged = new Uint8Array(this.buf.length + chunk.length);
    merged.set(this.buf);
    merged.set(chunk, this.buf.length);
    const frames: Uint8Array[] = [];
    let pos = 0;
    for (;;) {
      // Read the length VarInt (max 3 bytes) without consuming if incomplete.
      let len = 0;
      let i = 0;
      let complete = false;
      for (; i < 3 && pos + i < merged.length; i++) {
        const b = merged[pos + i];
        len |= (b & 0x7f) << (7 * i);
        if ((b & 0x80) === 0) {
          complete = true;
          break;
        }
      }
      if (!complete) {
        if (i >= 3) throw new ProtocolError("Packet length VarInt longer than 3 bytes");
        break;
      }
      if (len > MAX_PACKET_LENGTH) throw new ProtocolError(`Packet length ${len} exceeds ${MAX_PACKET_LENGTH}`);
      const start = pos + i + 1;
      if (start + len > merged.length) break;
      frames.push(merged.slice(start, start + len));
      pos = start + len;
    }
    this.buf = merged.slice(pos);
    return frames;
  }

  get buffered(): number {
    return this.buf.length;
  }
}

export class PacketCodec {
  /** -1 = compression disabled. */
  threshold = -1;

  constructor(private readonly zlib: Zlib) {}

  async decodeFrame(frame: Uint8Array): Promise<RawPacket> {
    let body = frame;
    if (this.threshold >= 0) {
      const r = new Reader(frame);
      const dataLength = r.varInt();
      if (dataLength === 0) body = frame.subarray(r.pos);
      else {
        if (dataLength > MAX_UNCOMPRESSED_LENGTH * 4) throw new ProtocolError(`Uncompressed length ${dataLength} too large`);
        body = await this.zlib.inflate(frame.subarray(r.pos));
        if (body.length !== dataLength) throw new ProtocolError(`Inflated ${body.length} bytes, header said ${dataLength}`);
      }
    }
    const r = new Reader(body);
    const id = r.varInt();
    return { id, data: body.subarray(r.pos) };
  }

  /** Encodes a packet including the outer length prefix. */
  async encode(id: number, data: Uint8Array): Promise<Uint8Array> {
    const inner = new Writer(data.length + 5).varInt(id).bytes(data).toBytes();
    let payload: Uint8Array;
    if (this.threshold < 0) payload = inner;
    else if (inner.length < this.threshold) payload = new Writer(inner.length + 1).varInt(0).bytes(inner).toBytes();
    else {
      if (inner.length > MAX_UNCOMPRESSED_LENGTH) throw new ProtocolError("Serverbound packet exceeds 2^23 bytes");
      const z = await this.zlib.deflate(inner);
      payload = new Writer(z.length + 5).varInt(inner.length).bytes(z).toBytes();
    }
    if (payload.length > MAX_PACKET_LENGTH) throw new ProtocolError("Packet too large");
    return new Writer(payload.length + varIntSize(payload.length)).varInt(payload.length).bytes(payload).toBytes();
  }

  /** Synchronous encode for packets that are known to stay uncompressed (below threshold). */
  encodeSmallSync(id: number, data: Uint8Array): Uint8Array | null {
    const inner = new Writer(data.length + 5).varInt(id).bytes(data).toBytes();
    let payload: Uint8Array;
    if (this.threshold < 0) payload = inner;
    else if (inner.length < this.threshold) payload = new Writer(inner.length + 1).varInt(0).bytes(inner).toBytes();
    else return null;
    return new Writer(payload.length + 3).varInt(payload.length).bytes(payload).toBytes();
  }
}
