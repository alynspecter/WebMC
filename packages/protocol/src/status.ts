import { Reader, Writer } from "./buffer";
import { FrameSplitter, PacketCodec, type Zlib } from "./framing";
import { PACKET_IDS, PROTOCOL_VERSION } from "./ids";
import type { Transport } from "./connection";

export interface ServerStatus {
  /** Parsed status JSON (version, players, description, ...). */
  json: Record<string, unknown>;
  versionName: string;
  protocol: number;
  /** Ping/pong round trip, or status request→response time if the server closed before the pong. */
  latencyMs: number;
  /** False when the server (or a proxy in front of it) closed the connection instead of answering the ping. */
  pongReceived: boolean;
}

/**
 * Server list ping: Handshake (intent 1) → Status Request → Status Response → Ping → Pong.
 * Some hosting proxies close the connection right after the Status Response; that still counts as
 * a successful status query. Frames are processed strictly in order, and a close is only acted on
 * after every frame received before it has been processed.
 */
export function queryStatus(transport: Transport, zlib: Zlib, host: string, port: number, timeoutMs = 10000): Promise<ServerStatus> {
  const codec = new PacketCodec(zlib);
  const splitter = new FrameSplitter();
  return new Promise((resolve, reject) => {
    let json: Record<string, unknown> | null = null;
    let requestSent = 0;
    let responseAt = 0;
    let pingSent = 0;
    let finished = false;
    let chain: Promise<void> = Promise.resolve();
    const timer = setTimeout(() => done(json ? null : new Error("Status query timed out"), false), timeoutMs);
    const result = (pong: boolean): ServerStatus => {
      const v = (json?.version ?? {}) as { name?: string; protocol?: number };
      return { json: json!, versionName: v.name ?? "?", protocol: v.protocol ?? -1, latencyMs: pong ? Date.now() - pingSent : responseAt - requestSent, pongReceived: pong };
    };
    const done = (err: Error | null, pong: boolean) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      transport.onData = null;
      transport.onClose = null;
      transport.close("status done");
      if (err) reject(err);
      else resolve(result(pong));
    };
    const send = (id: number, w: Writer) => codec.encode(id, w.toBytes()).then((b) => transport.send(b));
    transport.onClose = (r) => {
      chain = chain.then(() => done(json ? null : new Error(`Connection closed during status query: ${r}`), false));
    };
    transport.onData = (bytes) => {
      let frames: Uint8Array[];
      try {
        frames = splitter.push(bytes);
      } catch (e) {
        done(e as Error, false);
        return;
      }
      for (const frame of frames) {
        chain = chain.then(async () => {
          if (finished) return;
          try {
            const p = await codec.decodeFrame(frame);
            const r = new Reader(p.data);
            if (p.id === PACKET_IDS.status.clientbound.status_response) {
              json = JSON.parse(r.string(32767)) as Record<string, unknown>;
              responseAt = Date.now();
              pingSent = Date.now();
              await send(PACKET_IDS.status.serverbound.ping_request, new Writer().i64(BigInt(pingSent)));
            } else if (p.id === PACKET_IDS.status.clientbound.pong_response) {
              done(null, true);
            }
          } catch (e) {
            done(e as Error, false);
          }
        });
      }
    };
    requestSent = Date.now();
    void send(PACKET_IDS.handshake.serverbound.intention, new Writer().varInt(PROTOCOL_VERSION).string(host, 255).u16(port).varInt(1))
      .then(() => send(PACKET_IDS.status.serverbound.status_request, new Writer()))
      .catch((e) => done(e as Error, false));
  });
}
