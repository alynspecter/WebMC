/**
 * Headless live test against a real server: status ping, offline login, configuration, play,
 * chunk decoding through the real ServerSession, a few seconds of movement ticks, and a report.
 *
 * Usage: npx tsx tools/probe.ts <host> <port> [username=WebCraftProbe] [seconds=15]
 */
import { ChunkStore, buildServerRegistry, buildBlockShapes, chunkCoord, raycastBlocks, BLOCK_STATES, BLOCK_DEFAULTS } from "../packages/engine/src/index";
import { ProtocolConnection, queryStatus, decodeChunk, textToPlain, PROTOCOL_VERSION, Reader, readNetworkNbt, ITEMS, DATA_COMPONENT_TYPES } from "../packages/protocol/src/index";
import { connectTcp, nodeZlib } from "../packages/protocol/src/node";
import { ServerSession } from "../packages/session/src/index";

const [host, portStr, username = "WebCraftProbe", secs = "15"] = process.argv.slice(2);
if (!host || !portStr) {
  console.error("usage: npx tsx tools/probe.ts <host> <port> [username] [seconds]");
  process.exit(2);
}
const port = Number(portStr);
const t0 = Date.now();
let traceDig = !!process.env.POSCHECK;
const ts = () => `[${((Date.now() - t0) / 1000).toFixed(2)}s]`;

async function main(): Promise<void> {
  const st = process.env.NO_STATUS ? { versionName: "-", protocol: PROTOCOL_VERSION, json: { description: "(status skipped)" }, latencyMs: 0, pongReceived: false } : await queryStatus(await connectTcp(host, port), nodeZlib, host, port);
  console.log(`${ts()} status: ${st.versionName} protocol ${st.protocol} (client ${PROTOCOL_VERSION}) · ${textToPlain(st.json.description)} · ${st.latencyMs} ms${st.pongReceived ? "" : " (server closed before pong)"}`);
  if (st.protocol !== PROTOCOL_VERSION) console.log(`${ts()} WARNING: protocol mismatch`);

  const registry = buildServerRegistry(BLOCK_STATES);
  const itemData = { componentNames: DATA_COMPONENT_TYPES, itemNames: ITEMS, blockDefaults: BLOCK_DEFAULTS };
  const showInventory = (label: string) => {
    const parts: string[] = [];
    session.inventory.forEach((st, i) => {
      if (st) parts.push(`[${i}] ${session.itemName(st)}×${st.count}${Object.keys(st.components).length ? ` {${Object.entries(st.components).map(([k, v]) => `${k}=${JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? `${x}` : x))}`).join(", ")}}` : ""}`);
    });
    console.log(`${ts()} INVENTORY ${label} (state ${session.inventoryStateId}${session.inventoryError ? `, ERROR ${session.inventoryError}` : ""}): ${parts.join("  ") || "(empty)"}`);
  };
  const shapes = buildBlockShapes(registry);
  const store = new ChunkStore();
  const transport = await connectTcp(host, port);
  const states2: string[] = [];
  let session!: ServerSession;
  const conn = new ProtocolConnection(transport, nodeZlib, {
    stateChanged: (s) => {
      states2.push(s);
      console.log(`${ts()} state → ${s}`);
    },
    playPacket: (name, id, r) => {
      // DUMP_RAW=<dir>: save raw bodies of update_advancements (0x85) and update_recipes (0x88) for offline analysis.
      if (process.env.DUMP_RAW && (id === 0x85 || id === 0x88)) (async () => (await import("node:fs")).writeFileSync(`${process.env.DUMP_RAW}/play-0x${id.toString(16)}.bin`, r.buf.subarray(r.pos, r.end)))();
      // DUMP_ENTITY=<file>: up to 400 bodies per candidate entity-packet id, as hex, for tools/live/entitycheck.ts.
      if (process.env.DUMP_ENTITY && [0x01, 0x02, 0x23, 0x36, 0x37, 0x38, 0x39, 0x46, 0x47, 0x4e, 0x55, 0x65, 0x66, 0x67, 0x68, 0x7f, 0x80].includes(id)) {
        const g = globalThis as unknown as { __ent?: Array<[number, string]> };
        const list = (g.__ent ??= []);
        if (list.length < 20000) list.push([id, Buffer.from(r.buf.subarray(r.pos, r.end)).toString("hex")]);
      }
      if (name === "player_position" && session.join) { const c = new Reader(r.buf, r.pos, r.end); const tid = c.varInt(); const x = c.f64(), y = c.f64(), z = c.f64(); c.f64(); c.f64(); c.f64(); c.f32(); c.f32(); const fl = c.i32(); const m = session.player; console.log(`${ts()} TELEPORT id=${tid} to ${x.toFixed(3)},${y.toFixed(3)},${z.toFixed(3)} flags=${fl} client was ${m.x.toFixed(3)},${m.y.toFixed(3)},${m.z.toFixed(3)} v=${m.vx.toFixed(3)},${m.vy.toFixed(3)},${m.vz.toFixed(3)} ground=${m.onGround} inLiquid=${m.inLiquid}`); }
      if (id === 0x22 && session.join) { const c = new Reader(r.buf, r.pos, r.end); const e = c.i32(); const st = c.i8(); if (e === session.join.entityId) console.log(`${ts()} OWN ENTITY_EVENT status=${st}${st >= 24 && st <= 28 ? ` (permission level ${st - 24})` : ""}`); }
      if (name === "system_chat" && process.env.RAWCHAT) { const c = new Reader(r.buf, r.pos, r.end); console.log(`${ts()} RAW ${JSON.stringify(readNetworkNbt(c), (k, v) => (typeof v === "bigint" ? `${v}n` : v))}`); }
      if ((id === 79 || id === 0x6a || id === 0x19) && session.join) { const c = new Reader(r.buf, r.pos, r.end); if (id === 0x6a) console.log(`${ts()} SET_HEALTH ${c.f32()}`); else { const e = c.varInt(); if (e === session.join.entityId) console.log(`${ts()} OWN ${id === 79 ? "REMOVE_EFFECT id=" + c.varInt() : "DAMAGE_EVENT"}`); } }
      if (id === 0x82) { const c = new Reader(r.buf, r.pos, r.end); console.log(`${ts()} TICKING_STATE rate=${c.f32()} frozen=${c.bool()}`); }
      if (id === 0x2c) { const c = new Reader(r.buf, r.pos, r.end); console.log(`${ts()} WORLD_BORDER center=${c.f64()},${c.f64()} oldD=${c.f64()} newD=${c.f64()}`); }
      if ((id === 134 || id === 135) && session.join) {
        const c = new Reader(r.buf, r.pos, r.end);
        const ent = c.varInt();
        if (ent === session.join.entityId) {
          if (id === 135) console.log(`${ts()} OWN EFFECT id=${c.varInt()} amp=${c.varInt()} dur=${c.varInt()}`);
          else { const attrs = c.prefixedArray(() => { const a = c.varInt(); const v = c.f64(); const mods = c.prefixedArray(() => `${c.identifier()}:${c.f64()}:${c.i8()}`); return `attr#${a}=${v}${mods.length ? "[" + mods.join(",") + "]" : ""}`; }); console.log(`${ts()} OWN ATTRIBUTES ${attrs.join(" ")}`); }
        }
      }
      if (traceDig && (name === "block_update" || name === "block_changed_ack" || name === "block_destruction")) {
        const c = new Reader(r.buf, r.pos, r.end);
        if (name === "block_update") { const p = c.position(); const st = c.varInt(); if (process.env.POSCHECK) { console.log(`POSCHECK ${registry.tryGet(store.getBlock(p.x, p.y, p.z))?.block} -> ${registry.tryGet(st)?.block}`); } else console.log(`${ts()} <- block_update ${p.x} ${p.y} ${p.z} = ${registry.tryGet(st)?.name}`); }
        else if (name === "block_changed_ack") console.log(`${ts()} <- block_changed_ack seq=${c.varInt()}`);
        else { const e = c.varInt(); const p = c.position(); console.log(`${ts()} <- block_destruction entity=${e} ${p.x} ${p.y} ${p.z} stage=${c.u8()}`); }
      }
      session.handlePacket(name, id, r);
    },
    reconfiguring: () => session.onReconfigure(),
    codeOfConduct: (text, accept) => {
      console.log(`${ts()} Code of Conduct received (${text.length} chars); acknowledging`);
      accept();
    },
    disconnected: (reason, byServer) => console.log(`${ts()} DISCONNECTED (${byServer ? "by server" : "client"}): ${reason}`),
    log: (l, m) => console.log(`${ts()} [conn ${l}] ${m}`),
  });
  session = new ServerSession(conn, store, registry, shapes, { decode: async (b, n) => decodeChunk(b, n) }, {
    chat: (t, o) => console.log(`${ts()} [${o ? "actionbar" : "chat"}] ${t}`),
    joined: (j) => console.log(`${ts()} joined: ${j.dimensionName} gm=${j.gameMode} view=${j.viewDistance} sim=${j.simulationDistance} entity=${j.entityId}`),
    died: () => console.log(`${ts()} died`),
    log: (l, m) => console.log(`${ts()} [session ${l}] ${m}`),
  }, itemData);
  await conn.login({ host, port, username, timeoutMs: 30000, intent: process.env.INTENT === "3" ? 3 : 2 });
  console.log(`${ts()} server brand: ${conn.serverBrand}`);
  console.log(`${ts()} profile ${conn.profile?.name} ${conn.profile?.uuid} · compression ${conn.compressionThreshold}`);
  console.log(`${ts()} registries: ${[...conn.registries.keys()].length} (${conn.registries.get("minecraft:dimension_type")?.names.join(", ")})`);

  const idle = { forward: 0, strafe: 0, jump: false, sneak: false, sprint: false };
  const walk = { ...idle, forward: 1, sprint: !!process.env.SPRINT, jump: !!process.env.JUMP };
  const total = Number(secs) * 20;
  let firstPlayingTick = -1;
  for (let i = 0; i < total && conn.state !== "closed"; i++) {
    await new Promise((r) => setTimeout(r, 50));
    const walkTicks = Number(process.env.WALK_TICKS ?? 40);
    const moving = !process.env.NO_WALK && firstPlayingTick >= 0 && i - firstPlayingTick > 20 && i - firstPlayingTick < 20 + walkTicks;
    session.tick(moving ? walk : idle, { yaw: session.player.yaw, pitch: session.player.pitch });
    if (session.playing && firstPlayingTick < 0) {
      firstPlayingTick = i;
      const p = session.player;
      console.log(`${ts()} playing at ${p.x.toFixed(2)} ${p.y.toFixed(2)} ${p.z.toFixed(2)} (chunk ${chunkCoord(p.x)},${chunkCoord(p.z)}) block below: ${registry.tryGet(store.getBlock(p.x, p.y - 1, p.z))?.name}`);
    }
  }
  // Interaction test (only with --interact): break the block under the player with empty-hand
  // timing, then check that the server's final state (after Acknowledge Block Change) is air.
  if (process.argv.includes("--interact") && session.playing) {
    let aim: { yaw: number; pitch: number } | null = null;
    const tickFor = async (n: number, each?: () => void) => {
      for (let i = 0; i < n && conn.state === "play"; i++) {
        each?.();
        session.tick(idle, aim ?? { yaw: session.player.yaw, pitch: 90 });
        await new Promise((r) => setTimeout(r, 50));
      }
    };
    if (process.env.RELOAD) { conn.send("player_loaded"); console.log(`${ts()} re-sent player_loaded`); await tickFor(10); }
    if (process.env.QUERY) { for (const q of process.env.QUERY.split(";")) { session.chat(q); await tickFor(15); } }
    if (process.env.GM_BEFORE) { session.chat(`/gamemode ${process.env.GM_BEFORE}`); await tickFor(30); console.log(`${ts()} game mode now ${session.status.gameMode}, instabuild=${session.status.instabuild}`); }
    await tickFor(10);
    const m = session.player;
    let hit = raycastBlocks(store, shapes, m.x, m.y + m.eyeHeight, m.z, 0, -1, 0, 4.5);
    if (process.env.AIM) {
      hit = null;
      const ex = m.x, ey = m.y + m.eyeHeight, ez = m.z;
      let best = 1e9;
      for (let dy = -3; dy <= 3; dy++) for (let dx = -4; dx <= 4; dx++) for (let dz = -4; dz <= 4; dz++) {
        const x = Math.floor(ex) + dx, y = Math.floor(ey) + dy, z = Math.floor(ez) + dz;
        const d = registry.tryGet(store.getBlock(x, y, z));
        if (!d || d.shape !== "cube" || !d.solid || d.hardness <= 0 || d.hardness > 1) continue;
        const vx = x + 0.5 - ex, vy = y + 0.5 - ey, vz = z + 0.5 - ez;
        const len = Math.hypot(vx, vy, vz);
        if (len > 4.2 || len < Number(process.env.AIM_MIN ?? 1.2)) continue;
        const h = raycastBlocks(store, shapes, ex, ey, ez, vx / len, vy / len, vz / len, 4.5);
        if (!h || h.x !== x || h.y !== y || h.z !== z) continue;
        if (len < best) { best = len; hit = h; aim = { yaw: (Math.atan2(-vx, vz) * 180) / Math.PI, pitch: (-Math.asin(vy / len) * 180) / Math.PI }; }
      }
    }
    if (process.env.INSTANT) {
      hit = null;
      outer: for (let dy = -3; dy <= 2; dy++) for (let dx = -3; dx <= 3; dx++) for (let dz = -3; dz <= 3; dz++) {
        const x = Math.floor(m.x) + dx, y = Math.floor(m.y) + dy, z = Math.floor(m.z) + dz;
        const id = store.getBlock(x, y, z);
        const d = registry.tryGet(id);
        if (d && d.hardness === 0 && d.shape === "cross") { hit = { x, y, z, face: 3, distance: 2, px: x + 0.5, py: y + 0.5, pz: z + 0.5, blockId: id }; break outer; }
      }
    }
    if (hit && registry.get(hit.blockId).block === "snow") hit = raycastBlocks(store, shapes, m.x, hit.y - 0.01, m.z, 0, -1, 0, 4.5);
    if (hit) console.log(`${ts()} interact: eye=${m.x.toFixed(2)},${(m.y + m.eyeHeight).toFixed(2)},${m.z.toFixed(2)} onGround=${m.onGround} block=${hit.x},${hit.y},${hit.z}`);
    if (!hit) console.log(`${ts()} interact: nothing below to break`);
    else {
      const name = registry.get(hit.blockId).name;
      console.log(`${ts()} interact: breaking ${name} at ${hit.x} ${hit.y} ${hit.z} (survival, empty-hand timing)`);
      let ticks = 0;
      traceDig = true;
      if (process.env.CARRIED) conn.send("set_carried_item", (w) => w.i16(0));
      while (!process.env.NO_DIG && store.getBlock(hit.x, hit.y, hit.z) === hit.blockId && ticks < 400 && conn.state === "play") {
        if (process.env.PUNCH) conn.send("punch");
        session.attackBlock(hit);
        if (process.env.SLOW_DIG && (session as any).dig) (session as any).dig.perTick = 1 / Number(process.env.SLOW_DIG);
        await tickFor(1);
        ticks++;
      }
      const predicted = store.getBlock(hit.x, hit.y, hit.z);
      await tickFor(Number(process.env.WAIT_TICKS ?? 20));
      const final = store.getBlock(hit.x, hit.y, hit.z);
      console.log(`${ts()} interact: finished after ${ticks} ticks; predicted=${registry.tryGet(predicted)?.name} serverFinal=${registry.tryGet(final)?.name} pendingPredictions=${session.predictions.size}`);
      console.log(`${ts()} interact: ${final === 0 ? "ACCEPTED by server" : "REJECTED/reverted by server"}`);
      if (process.env.VERIFY) { session.chat(`/execute if block ${hit.x} ${hit.y} ${hit.z} minecraft:air run tellraw @s \"SERVER_SAYS_AIR\"`); session.chat(`/execute unless block ${hit.x} ${hit.y} ${hit.z} minecraft:air run tellraw @s \"SERVER_SAYS_NOT_AIR\"`); await tickFor(20); }
    }
    if (process.env.USE_TEST) {
      traceDig = true;
      const bx = Math.floor(m.x), by = Math.floor(m.y) - 1, bz = Math.floor(m.z);
      console.log(`${ts()} use-test: use_item_on ${bx} ${by} ${bz} top face`);
      session.useOn({ x: bx, y: by, z: bz, face: 3, distance: 1.6, px: bx + 0.5, py: by + 1, pz: bz + 0.5, blockId: store.getBlock(bx, by, bz) }, false);
      await tickFor(20);
    }
    if (process.env.GIVE) {
      showInventory("before");
      for (const g of process.env.GIVE.split(";")) {
        session.chat(`/give ${username} ${g}`);
        await tickFor(10);
      }
      showInventory("after /give");
    }
    if (process.env.PLACE && hit) {
      const want = process.env.PLACE;
      const slot = session.inventory.findIndex((st, i) => i >= 36 && i <= 44 && session.itemName(st) === want);
      if (slot < 0) console.log(`${ts()} place: no ${want} in the hotbar`);
      else {
        if (process.env.FORCE_SLOT) conn.send("set_carried_item", (w) => w.i16(slot - 36));
        session.selectSlot(slot - 36);
        await tickFor(2);
        const place = session.placementPrediction(hit);
        console.log(`${ts()} place: holding ${session.itemName(session.heldItem)} (hotbar ${slot - 36}); using face ${hit.face} of ${hit.x},${hit.y},${hit.z}; local prediction: ${place ? `${registry.get(place.state).name} at ${place.x},${place.y},${place.z}` : "none"}`);
        const before = session.heldItem?.count;
        session.useOn(hit, false);
        const predictedNow = place ? store.getBlock(place.x, place.y, place.z) : -1;
        await tickFor(20);
        if (place) {
          const final = store.getBlock(place.x, place.y, place.z);
          console.log(`${ts()} place: shown immediately=${registry.tryGet(predictedNow)?.name} after server=${registry.tryGet(final)?.name}; held count ${before} → ${session.heldItem?.count}`);
          session.chat(`/execute if block ${place.x} ${place.y} ${place.z} minecraft:${want} run tellraw @s "SERVER_SAYS_PLACED"`);
          session.chat(`/execute unless block ${place.x} ${place.y} ${place.z} minecraft:${want} run tellraw @s "SERVER_SAYS_NOT_PLACED"`);
          await tickFor(20);
        }
      }
    }
    if (process.env.GM_AFTER) { session.chat(`/gamemode ${process.env.GM_AFTER}`); await tickFor(30); console.log(`${ts()} game mode restored to ${session.status.gameMode}`); }
    if (!process.env.NO_CHAT) session.chat("webcraft probe: chat test");
    await tickFor(20);
    if (!process.env.NO_CHAT) session.chat("/help");
    await tickFor(20);
    console.log(`${ts()} chat/command sent; connection state=${conn.state}`);
  }

  const p = session.player;
  const s = session.stats;
  if (process.env.DUMP_TAGS) {
    const out: Record<string, Record<string, number[]>> = {};
    for (const [reg, m] of conn.tags) out[reg] = Object.fromEntries(m);
    (await import("node:fs")).writeFileSync(process.env.DUMP_TAGS, JSON.stringify(out));
    console.log(`${ts()} tags written to ${process.env.DUMP_TAGS} (${conn.tags.size} registries)`);
  }
  if (process.env.DUMP_STATES) {
    // Raw state-id histogram of every loaded column, for checking block tables offline.
    const hist: Record<number, number> = {};
    const pc = { x: chunkCoord(session.player.x), z: chunkCoord(session.player.z) };
    for (let cx = pc.x - 12; cx <= pc.x + 12; cx++)
      for (let cz = pc.z - 12; cz <= pc.z + 12; cz++) {
        if (!store.hasColumn(cx, cz)) continue;
        for (let y = -64; y < 320; y++)
          for (let x = 0; x < 16; x++)
            for (let z = 0; z < 16; z++) {
              const id = store.getBlock(cx * 16 + x, y, cz * 16 + z);
              if (id) hist[id] = (hist[id] ?? 0) + 1;
            }
      }
    (await import("node:fs")).writeFileSync(process.env.DUMP_STATES, JSON.stringify(hist));
    console.log(`${ts()} state histogram written to ${process.env.DUMP_STATES} (${Object.keys(hist).length} distinct states)`);
  }
  if (process.env.DUMP_ENTITY) (await import("node:fs")).writeFileSync(process.env.DUMP_ENTITY, JSON.stringify((globalThis as unknown as { __ent?: unknown }).__ent ?? {}));
  {
    const types: Record<string, number> = {};
    for (const e of session.entities.entities.values()) types[e.type] = (types[e.type] ?? 0) + 1;
    console.log(`${ts()} entities tracked: ${session.entities.entities.size} ${JSON.stringify(types)}`);
    const near = [...session.entities.entities.values()].map((e) => ({ e, d: Math.hypot(e.x - session.player.x, e.y - session.player.y, e.z - session.player.z) })).sort((a, b) => a.d - b.d).slice(0, 6);
    for (const { e, d } of near) console.log(`   ${e.type} #${e.id} at ${e.x.toFixed(1)},${e.y.toFixed(1)},${e.z.toFixed(1)} (${d.toFixed(1)} m)${e.item ? ` item=${session.itemName(e.item)}` : ""}${e.equipment.get(0) ? ` holding=${session.itemName(e.equipment.get(0)!)}` : ""} block below: ${registry.tryGet(store.getBlock(Math.floor(e.x), Math.floor(e.y - 0.01), Math.floor(e.z)))?.block}`);
  }
  console.log(`${ts()} --- report ---`);
  console.log(`state=${conn.state} playing=${session.playing} pos=${p.x.toFixed(2)},${p.y.toFixed(2)},${p.z.toFixed(2)} onGround=${p.onGround}`);
  console.log(`chunks rx=${s.chunksReceived} unloaded=${s.chunksUnloaded} stored=${store.columnCount} decodeErrors=${s.decodeErrors} blockUpdates=${s.blockUpdates} teleports=${s.teleports} movePackets=${s.movePacketsSent}`);
  console.log(`health=${session.status.health} food=${session.status.food} gm=${session.status.gameMode} time=${session.status.timeOfDay} dim=${session.status.dimension}`);
  let unknownStates = 0;
  for (const col of store.allColumns()) for (const sec of col.sections) if (sec.isUniform() ? sec.uniform >= registry.size : sec.data!.some((v) => v >= registry.size)) unknownStates++;
  console.log(`sections with unknown block states: ${unknownStates}`);
  console.log(`not interpreted: ${[...conn.unhandled.entries()].sort((a, b) => b[1] - a[1]).map(([n, c]) => `${n}×${c}`).join(" ")}`);
  if (conn.state !== "closed") conn.disconnect("probe finished");
  setTimeout(() => process.exit(0), 300);
}

main().catch((e) => {
  console.error(`${ts()} FAILED: ${(e as Error).stack ?? e}`);
  process.exit(1);
});
