import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { FrameSplitter, PacketCodec, PACKET_NAMES, Reader } from "@webcraft/protocol";
import { nodeZlib } from "@webcraft/protocol/node";
import type { BridgeTap } from "./bridge";

/**
 * Records every packet the bridge relays, in the sniff proxy's JSON-lines format
 * ({t, conn, dir, state, name, packetId, hex}), so tools/live/* can replay a real play session.
 * Only works for offline-mode servers (no encryption). One file per bridge run.
 */
export function captureTap(dir: string, log: (m: string) => void = console.log): { tap: BridgeTap; file: string } {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `bridge-${new Date().toISOString().replace(/[:.]/g, "-")}.jsonl`);
  const t0 = Date.now();
  const conns = new Map<number, Conn>();
  type Dir = "serverbound" | "clientbound";
  interface Conn {
    state: string;
    threshold: number;
    codec: Record<Dir, PacketCodec>;
    split: Record<Dir, FrameSplitter>;
    chain: Promise<void>;
  }
  const names = PACKET_NAMES as Record<string, Record<string, Map<number, string>>>;

  const tap: BridgeTap = (id, d, bytes) => {
    let c = conns.get(id);
    if (!c) {
      c = {
        state: "handshake",
        threshold: -1,
        codec: { serverbound: new PacketCodec(nodeZlib), clientbound: new PacketCodec(nodeZlib) },
        split: { serverbound: new FrameSplitter(), clientbound: new FrameSplitter() },
        chain: Promise.resolve(),
      };
      conns.set(id, c);
    }
    if (d === "telemetry") {
      // Client performance report: written as-is next to the packets ({dir: "client"}).
      let data: unknown = null;
      try {
        data = JSON.parse(Buffer.from(bytes).toString("utf8"));
      } catch {
        return;
      }
      appendFileSync(file, JSON.stringify({ t: Date.now() - t0, conn: id, dir: "client", state: "telemetry", name: (data as { kind?: string }).kind ?? "telemetry", data }) + "\n");
      return;
    }
    if (d === "close") {
      const cc = c;
      cc.chain = cc.chain.then(() => void conns.delete(id));
      return;
    }
    const cc = c;
    for (const frame of cc.split[d].push(new Uint8Array(bytes))) {
      cc.chain = cc.chain
        .then(async () => {
          cc.codec[d].threshold = cc.threshold;
          const p = await cc.codec[d].decodeFrame(frame);
          const name = names[cc.state]?.[d]?.get(p.id) ?? `0x${p.id.toString(16)}`;
          const state = cc.state;
          const r = new Reader(p.data);
          if (state === "handshake" && name === "intention") {
            r.varInt(); r.string(); r.u16();
            cc.state = r.varInt() === 1 ? "status" : "login";
          } else if (state === "login" && name === "login_compression") cc.threshold = r.varInt();
          else if (state === "login" && name === "login_acknowledged") cc.state = "configuration";
          else if (state === "configuration" && name === "finish_configuration" && d === "serverbound") cc.state = "play";
          else if (state === "play" && name === "configuration_acknowledged") cc.state = "configuration";
          appendFileSync(file, JSON.stringify({ t: Date.now() - t0, conn: id, dir: d, state, name, packetId: p.id, hex: Buffer.from(p.data).toString("hex") }) + "\n");
        })
        .catch((e: Error) => log(`[capture #${id}] decode error (${d}): ${e.message}; still relaying`));
    }
  };
  return { tap, file };
}
