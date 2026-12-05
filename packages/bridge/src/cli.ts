#!/usr/bin/env -S npx tsx
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { lanAddresses, startBridge, type BridgeOptions, type BridgeTap } from "./bridge";
import { ensureAssets } from "./assets";
import { folderProblems, lanProblems } from "./lanCheck";

/**
 * Usage: npm run bridge [-- --config path/to/bridge.config.json] [-- --jar path/to/26.3.jar]
 * Config (all optional): { "listenPort": 8787, "token": "..." (empty: none needed), "allowedTargets": [] (empty: any server),
 *                          "lan": true (other PCs on the local network may connect too),
 *                          "allowedOrigins": ["http://localhost:5173"],
 *                          "minecraftJar": "path/to/26.3.jar" }
 */
const args = process.argv.slice(2);
const cfgIdx = args.indexOf("--config");
const cfgPath = resolve(cfgIdx >= 0 ? args[cfgIdx + 1] : "bridge.config.json");
let opts: BridgeOptions & { lan?: boolean } = {};
if (existsSync(cfgPath)) {
  opts = JSON.parse(readFileSync(cfgPath, "utf8")) as BridgeOptions;
  console.log(`Loaded ${cfgPath}`);
} else {
  console.log(`No ${cfgPath}; using defaults`);
}

// LAN mode: listen on every interface so other PCs on the local network can connect.
const lan = opts.lan === true || process.env.WEBCRAFT_LAN === "1";
if (lan) opts.listenHost ??= "0.0.0.0";

// Game assets (textures, data) come from the player's own 26.3 client JAR; imported on first run.
{
  const jarIdx = args.indexOf("--jar");
  const jar = jarIdx >= 0 ? args[jarIdx + 1] : ((opts as { minecraftJar?: string }).minecraftJar ?? null);
  try {
    const r = ensureAssets(process.cwd(), { jar, log: (s) => console.log(s) });
    (r.ok ? console.log : console.warn)(r.message);
  } catch (e) {
    console.warn(`Asset import failed: ${(e as Error).message}`);
  }
}

// Local developer add-on (src/local/, git-ignored, not published): packet capture to "captureDir".
const captureDir = (opts as { captureDir?: string }).captureDir;
if (captureDir) {
  const addon = "./local/capture";
  try {
    const { captureTap } = (await import(addon)) as { captureTap: (dir: string) => { tap: BridgeTap; file: string } };
    const c = captureTap(resolve(captureDir));
    opts.tap = c.tap;
    console.log(`Capturing packets to ${c.file}`);
  } catch {
    console.warn("captureDir is set but this bridge has no capture add-on; nothing is recorded.");
  }
}

let bridge: Awaited<ReturnType<typeof startBridge>>;
try {
  bridge = await startBridge(opts);
} catch (e) {
  const err = e as NodeJS.ErrnoException;
  if (err.code === "EADDRINUSE") {
    console.error(`Port ${opts.listenPort ?? 8787} is already in use: another bridge is probably still running.`);
    console.error(`Close it, or find it with:  Get-NetTCPConnection -LocalPort ${opts.listenPort ?? 8787} | Select OwningProcess`);
  } else console.error(`Bridge failed to start: ${err.message}`);
  process.exit(1);
}
const targets = opts.allowedTargets?.length ? opts.allowedTargets : ["any server"];
console.log(`WebCraft bridge listening on ws://127.0.0.1:${bridge.port}${lan ? " and on the local network" : ""}`);
console.log(`Allowed targets: ${targets.join(", ")}`);
console.log(bridge.token ? `Token: ${bridge.token}` : "Token: none needed");
const tokenPart = bridge.token ? `&token=${bridge.token}` : "";
console.log("");
console.log("=== How to connect ======================================================");
console.log(`This PC:   http://127.0.0.1:5173/#bridge=ws://127.0.0.1:${bridge.port}${tokenPart}`);
if (lan) {
  const ips = lanAddresses();
  if (!ips.length) console.warn("Other PCs: none can connect, this PC has no local network address (is it on Wi-Fi or a cable?).");
  for (const ip of ips) console.log(`Other PCs: http://${ip}:5173/#bridge=ws://${ip}:${bridge.port}${tokenPart}`);
  console.log("           (copy the whole line into the browser on the other PC; each player picks their own username)");
  console.log("           If the page does not load there, allow Node.js through the Windows firewall on this PC.");
} else {
  console.log('Other PCs: cannot connect, LAN mode is off. Set "lan": true in bridge.config.json, then restart');
  console.log("           the bridge AND the client (npm run dev), or run start-webcraft.bat again.");
}
console.log("=========================================================================");
console.log("");
console.log("(Keep this window open while you play. The client itself runs with: npm run dev, in a second terminal.)");

// Can this bridge be shared? Firewall, network address and folder permissions, with what to do.
{
  const problems = lan ? await lanProblems(process.cwd()) : folderProblems(process.cwd());
  if (problems.length) {
    console.warn("");
    console.warn("=== Problems found ======================================================");
    for (const p of problems) console.warn(`- ${p}`);
    console.warn("=========================================================================");
  } else if (lan) console.log("Checked: this PC has a network address, the firewall lets other PCs in, and the folders are writable.");
}

const stop = async () => {
  await bridge.close();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
