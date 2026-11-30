/**
 * Main-thread cost of a captured session outside the render loop: replays the clientbound play
 * packets of a bridge capture through a real ServerSession, ChunkStore, LightEngine and
 * MeshManager (meshing itself is stubbed: it runs in workers in the app), and reports the time
 * spent per packet type, in the light engine, and in the mesh manager's per-frame dispatch
 * (which builds the padded section copies on the main thread).
 *
 * Usage: npx tsx tools/live/replayperf.ts [capture.jsonl] [maxPackets]
 */
import { readdirSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { ChunkStore, MeshManager, buildServerRegistry, buildBlockShapes, BLOCK_STATES, LightEngine, type SectionMesh } from "../../packages/engine/src/index";
import { Reader, Writer, decodeChunk, type ProtocolConnection } from "../../packages/protocol/src/index";
import { ServerSession } from "../../packages/session/src/serverSession";
import { captureLines } from "./lines";

const dir = "tools/live/data/captures";
const args = process.argv.slice(2);
const file = args.find((a) => a.endsWith(".jsonl")) ?? `${dir}/${readdirSync(dir).filter((f) => f.endsWith(".jsonl")).sort().pop()}`;
const maxPackets = Number(args.find((a) => /^\d+$/.test(a)) ?? Infinity);

const reg = buildServerRegistry(BLOCK_STATES);
const shapes = buildBlockShapes(reg);
const store = new ChunkStore();
const conn = {
  state: "play",
  registries: new Map([["minecraft:dimension_type", { names: ["minecraft:overworld"], data: [{ min_y: -64, height: 384 }] }]]),
  tags: new Map(),
  unhandled: new Map<string, number>(),
  send(_n: string, w: (w: Writer) => void = () => {}) {
    w(new Writer());
  },
  count() {},
} as unknown as ProtocolConnection;
const session = new ServerSession(conn, store, reg, shapes, { decode: async (b: Uint8Array, n: number) => decodeChunk(b, n) });

// Light engine time: wrap its block-change handler.
const lightProto = LightEngine.prototype as unknown as { onBlockChanged: (c: unknown) => void };
const origLight = lightProto.onBlockChanged;
let lightMs = 0, lightCalls = 0;
lightProto.onBlockChanged = function (c: unknown) {
  const t = performance.now();
  origLight.call(this, c);
  lightMs += performance.now() - t;
  lightCalls++;
};

const empty: SectionMesh = { opaque: new Uint32Array(0), opaqueQuads: 0, translucent: new Uint32Array(0), translucentQuads: 0, visibility: new Uint8Array(6) };
let jobs = 0;
const mm = new MeshManager(store, { mesh: async () => (jobs++, empty) }, { setSection() {}, removeColumn() {} }, reg.buildRenderTable(() => 0).opaque);
mm.maxInFlight = 2;

const byName = new Map<string, { n: number; ms: number }>();
let meshMs = 0, frames = 0, lastFrame = -1, first = -1, lastT = 0, packets = 0;
const flush = () => new Promise((r) => setImmediate(r));
for await (const p of captureLines(file, ['"dir":"clientbound"'])) {
  if (p.state !== "play" || !p.hex) continue;
  if (first < 0) first = p.t;
  // A 60 Hz "frame" between packets: the mesh manager dispatches (padded copies) as in the app.
  while (lastFrame < 0 || p.t - lastFrame >= 16.7) {
    lastFrame = lastFrame < 0 ? p.t : lastFrame + 16.7;
    await flush();
    const t = performance.now();
    mm.update(session.player.x, session.player.z);
    meshMs += performance.now() - t;
    frames++;
    if (p.t - lastFrame > 5000) lastFrame = p.t; // gaps (alt-tab): skip ahead
  }
  const body = Uint8Array.from(Buffer.from(p.hex, "hex"));
  const t = performance.now();
  const l0 = lightMs;
  session.handlePacket(p.name, 0, new Reader(body));
  // Work queued behind chunk decodes runs on later microtasks: let it finish and count it here.
  await flush();
  const ms = performance.now() - t - (lightMs - l0);
  const e = byName.get(p.name) ?? { n: 0, ms: 0 };
  e.n++;
  e.ms += ms;
  byName.set(p.name, e);
  lastT = p.t;
  if (++packets >= maxPackets) break;
}
const secs = (lastT - first) / 1000;
const rows = [...byName.entries()].sort((a, b) => b[1].ms - a[1].ms);
console.log(`${file}: ${packets} packets over ${secs.toFixed(0)} s of play, ${frames} frames simulated`);
console.log(`light engine: ${lightCalls} block changes, ${lightMs.toFixed(0)} ms (${(lightMs / Math.max(1, lightCalls)).toFixed(3)} ms each, ${(lightMs / secs).toFixed(1)} ms/s)`);
console.log(`mesh dispatch (padded copies): ${meshMs.toFixed(0)} ms (${(meshMs / secs).toFixed(1)} ms/s), ${jobs} jobs (${(jobs / secs).toFixed(0)}/s)`);
console.log("packets by total main-thread time (excluding light):");
for (const [n, e] of rows.slice(0, 18)) console.log(`  ${n.padEnd(28)} ${String(e.n).padStart(7)}  ${e.ms.toFixed(0).padStart(7)} ms  ${(e.ms / e.n).toFixed(3)} ms each  ${(e.ms / secs).toFixed(2)} ms/s`);
