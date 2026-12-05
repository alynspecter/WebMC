#!/usr/bin/env -S npx tsx
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { startBridge, type BridgeOptions, type BridgeTap } from "./bridge";
import { ensureAssets } from "./assets";

/**
 * Usage: npm run bridge [-- --config path/to/bridge.config.json] [-- --jar path/to/26.3.jar]
 * Config (all optional): { "listenPort": 8787, "token": "...", "allowedTargets": [] (empty: any server),
 *                          "allowedOrigins": ["http://localhost:5173"],
 *                          "minecraftJar": "path/to/26.3.jar" }
 */
const args = process.argv.slice(2);
const cfgIdx = args.indexOf("--config");
const cfgPath = resolve(cfgIdx >= 0 ? args[cfgIdx + 1] : "bridge.config.json");
let opts: BridgeOptions = {};
if (existsSync(cfgPath)) {
  opts = JSON.parse(readFileSync(cfgPath, "utf8")) as BridgeOptions;
  console.log(`Loaded ${cfgPath}`);
} else {
  console.log(`No ${cfgPath}; using defaults`);
}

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
console.log(`WebCraft bridge listening on ws://127.0.0.1:${bridge.port}`);
console.log(`Allowed targets: ${targets.join(", ")}`);
console.log(`Token: ${bridge.token}`);
console.log(`Open the client with: http://127.0.0.1:5173/#bridge=ws://127.0.0.1:${bridge.port}&token=${bridge.token}`);
console.log("(Keep this window open while you play. The client itself runs with: npm run dev, in a second terminal.)");

const stop = async () => {
  await bridge.close();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
