/**
 * Packet-logging TCP proxy for OFFLINE-MODE servers (no encryption). Point a real Minecraft client
 * at the proxy; it forwards bytes unchanged and logs the packet names in both directions, so the
 * exact packet sequence the vanilla client sends (e.g. while mining) can be compared with ours.
 *
 * Usage: npx tsx tools/sniff-proxy.ts <server-host> <server-port> [listen-port=25599] [--all]
 * Then connect your client to localhost:<listen-port>. By default noisy clientbound packets
 * (entities, chunks, light, sounds) are hidden; --all shows everything. Bodies of interesting
 * serverbound packets are printed in hex.
 */
import { createServer, connect } from "node:net";
import { FrameSplitter, PacketCodec, PACKET_NAMES, Reader } from "../packages/protocol/src/index";
import { nodeZlib } from "../packages/protocol/src/node";

const [host, portStr, listenStr = "25599"] = process.argv.slice(2).filter((a, i, all) => !a.startsWith("--") && all[i - 1] !== "--out");
const showAll = process.argv.includes("--all");
// --out <file>: every packet in full as JSON lines {t, conn, dir, state, name, id, hex}, for offline analysis.
const outIdx = process.argv.indexOf("--out");
const outFile = outIdx >= 0 ? process.argv[outIdx + 1] : null;
const { appendFileSync } = await import("node:fs");
if (!host || !portStr) {
  console.error("usage: npx tsx tools/sniff-proxy.ts <server-host> <server-port> [listen-port] [--all] [--out capture.jsonl]");
  process.exit(2);
}
const NOISY = /^(move_entity|rotate_head|set_entity|entity_position_sync|add_entity|remove_entities|level_chunk|light_update|forget_level_chunk|sound|level_particles|level_event|update_attributes|entity_event|block_update|section_blocks_update|keep_alive|bundle_delimiter|set_time|damage_event|take_item_entity|update_mob_effect|player_info|teleport_entity|chunk_batch)/;
const INTERESTING = /^(player_action|use_item_on|use_item|punch|attack|interact|set_carried_item|player_input|player_command|swing|client_tick_end|move_player|player_loaded|accept_teleportation)/;
const t0 = Date.now();
const ts = () => `[${((Date.now() - t0) / 1000).toFixed(2)}]`;
const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join(" ");

let connId = 0;
createServer((client) => {
  const id = ++connId;
  const server = connect(Number(portStr), host);
  let state = "handshake";
  let threshold = -1;
  const decoders = { serverbound: new PacketCodec(nodeZlib), clientbound: new PacketCodec(nodeZlib) };
  const splitters = { serverbound: new FrameSplitter(), clientbound: new FrameSplitter() };
  let chain = Promise.resolve();
  let lastTickEnd = 0;
  let tickEnds = 0;

  const inspect = (dir: "serverbound" | "clientbound", bytes: Uint8Array) => {
    for (const frame of splitters[dir].push(bytes)) {
      chain = chain.then(async () => {
        decoders[dir].threshold = threshold;
        const p = await decoders[dir].decodeFrame(frame);
        const name = (PACKET_NAMES as Record<string, Record<string, Map<number, string>>>)[state]?.[dir]?.get(p.id) ?? `0x${p.id.toString(16)}`;
        const r = new Reader(p.data);
        // State tracking.
        if (state === "handshake" && name === "intention") {
          r.varInt(); r.string(); r.u16();
          state = r.varInt() === 1 ? "status" : "login";
        } else if (state === "login" && name === "login_compression") threshold = r.varInt();
        else if (state === "login" && name === "login_acknowledged") state = "configuration";
        else if (state === "configuration" && name === "finish_configuration" && dir === "serverbound") state = "play";
        else if (state === "play" && name === "configuration_acknowledged") state = "configuration";
        if (outFile) appendFileSync(outFile, JSON.stringify({ t: Date.now() - t0, conn: id, dir, state, name, packetId: p.id, hex: Buffer.from(p.data).toString("hex") }) + String.fromCharCode(10));
        // Logging.
        if (dir === "serverbound" && name === "client_tick_end") {
          tickEnds++;
          if (Date.now() - lastTickEnd > 5000) {
            console.log(`${ts()} #${id} C→S client_tick_end ×${tickEnds} so far`);
            lastTickEnd = Date.now();
          }
          return;
        }
        if (dir === "serverbound" && /^move_player/.test(name) && !showAll) return;
        if (dir === "clientbound" && !showAll && NOISY.test(name)) return;
        const arrow = dir === "serverbound" ? "C→S" : "S→C";
        const body = INTERESTING.test(name) || dir === "serverbound" ? ` [${p.data.length}b] ${hex(p.data.subarray(0, 48))}` : ` [${p.data.length}b]`;
        console.log(`${ts()} #${id} ${arrow} ${state}/${name}${body}`);
      }).catch((e) => console.log(`${ts()} #${id} (decode error ${dir}: ${(e as Error).message}; still forwarding)`));
    }
  };

  client.on("data", (d) => {
    server.write(d);
    inspect("serverbound", new Uint8Array(d));
  });
  server.on("data", (d) => {
    client.write(d);
    inspect("clientbound", new Uint8Array(d));
  });
  const close = () => {
    client.destroy();
    server.destroy();
  };
  client.on("close", close);
  server.on("close", close);
  client.on("error", close);
  server.on("error", (e) => {
    console.log(`${ts()} #${id} server error: ${e.message}`);
    close();
  });
  console.log(`${ts()} #${id} client connected → ${host}:${portStr}`);
}).listen(Number(listenStr), "127.0.0.1", () => console.log(`Sniff proxy on 127.0.0.1:${listenStr} → ${host}:${portStr} (offline-mode servers only)`));
