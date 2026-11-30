/**
 * Measures the item registry on a live server where the probe account is an operator: for each
 * item name, `/give <self> minecraft:<name>` and read the item id from the server's slot update,
 * then `/clear <self>`. Only the probe's own inventory is touched.
 *
 * usage: tsx tools/live/itemgive.ts <host> <port> [username=WebCraftProbe] [names-file]
 * Writes tools/live/data/item-ids.json ({ name: id }) and prints names the server rejected.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { ChunkStore, buildServerRegistry, buildBlockShapes, BLOCK_STATES, BLOCK_DEFAULTS } from "../../packages/engine/src/index";
import { ProtocolConnection, decodeChunk, ITEMS, DATA_COMPONENT_TYPES, Reader } from "../../packages/protocol/src/index";
import { connectTcp, nodeZlib } from "../../packages/protocol/src/node";
import { ServerSession } from "../../packages/session/src/index";

const [host, portStr, username = "WebCraftProbe", namesFile] = process.argv.slice(2);
const port = Number(portStr);
const names: string[] = namesFile && existsSync(namesFile) ? JSON.parse(readFileSync(namesFile, "utf8")) : ITEMS.map((n) => n.replace("minecraft:", "")).filter((n) => n !== "air");
const outFile = "tools/live/data/item-ids.json";
const found: Record<string, number> = existsSync(outFile) ? JSON.parse(readFileSync(outFile, "utf8")) : {};
const rejected: string[] = [];

const registry = buildServerRegistry(BLOCK_STATES);
const store = new ChunkStore();
let lastSlotItem: number | null = null;
let chatSeen = "";
const transport = await connectTcp(host, port);
let session!: ServerSession;
const conn = new ProtocolConnection(transport, nodeZlib, {
  playPacket: (name, id, r) => {
    if (name === "container_set_slot" || name === "set_player_inventory") {
      const c = new Reader(r.buf, r.pos, r.end);
      if (name === "container_set_slot") { c.varInt(); c.varInt(); c.i16(); } else c.varInt();
      const count = c.varInt();
      if (count > 0) lastSlotItem = c.varInt();
    }
    session.handlePacket(name, id, r);
  },
  reconfiguring: () => session.onReconfigure(),
  codeOfConduct: (_t, accept) => accept(),
  disconnected: (reason) => console.log(`disconnected: ${reason}`),
  log: () => {},
});
session = new ServerSession(conn, store, registry, buildBlockShapes(registry), { decode: async (b, n) => decodeChunk(b, n) }, {
  chat: (t) => (chatSeen = t),
  log: () => {},
}, { componentNames: DATA_COMPONENT_TYPES, itemNames: ITEMS, blockDefaults: BLOCK_DEFAULTS });
await conn.login({ host, port, username, timeoutMs: 30000 });
const idle = { forward: 0, strafe: 0, jump: false, sneak: false, sprint: false };
const tick = async (n: number) => {
  for (let i = 0; i < n; i++) {
    session.tick(idle, { yaw: 0, pitch: 0 });
    await new Promise((res) => setTimeout(res, 50));
  }
};
await tick(60);
session.chat(`/clear ${username}`);
await tick(10);
let done = 0;
for (const name of names) {
  if (conn.state === "closed") break;
  if (found[name] !== undefined) continue;
  lastSlotItem = null;
  chatSeen = "";
  session.chat(`/give ${username} minecraft:${name} 1`);
  for (let i = 0; i < 30 && lastSlotItem === null && !/Unknown item|Incorrect|expected/i.test(chatSeen); i++) await tick(1);
  if (lastSlotItem !== null) found[name] = lastSlotItem;
  else rejected.push(name);
  session.chat(`/clear ${username}`);
  await tick(3);
  if (++done % 50 === 0) {
    writeFileSync(outFile, JSON.stringify(found));
    console.log(`${done} given, ${Object.keys(found).length} ids known, ${rejected.length} rejected`);
  }
}
writeFileSync(outFile, JSON.stringify(found));
console.log(`done: ${Object.keys(found).length} ids known; rejected: ${rejected.join(" ") || "-"}`);
conn.disconnect("item probe finished");
process.exit(0);
