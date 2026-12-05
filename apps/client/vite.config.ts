import { defineConfig, type Plugin } from "vite";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { hostname, networkInterfaces } from "node:os";
import { resolve, normalize, sep } from "node:path";

/**
 * Textures imported from the player's own game JAR (npm run import-assets, or the bridge on first
 * start) into assets/textures. Served at /textures/, so client paths do not depend on the folder.
 */
const texturesDir = resolve(import.meta.dirname, "../../assets/textures");
/** Entity model layers extracted from the game JAR by the same import (assets/models). */
const modelsDir = resolve(import.meta.dirname, "../../assets/models");

/** Every PNG under textures/entity, as paths relative to it without ".png" (cow/cow, bat/bat, ...). */
function listEntityTextures(): string[] {
  const out: string[] = [];
  const walk = (dir: string, rel: string) => {
    if (!existsSync(dir)) return;
    for (const f of readdirSync(dir)) {
      const p = resolve(dir, f);
      if (statSync(p).isDirectory()) walk(p, `${rel}${f}/`);
      else if (f.endsWith(".png")) out.push(`${rel}${f.slice(0, -4)}`);
    }
  };
  walk(resolve(texturesDir, "entity"), "");
  return out.sort();
}

function listPngs(kind: "block" | "item"): string[] {
  const dir = resolve(texturesDir, kind);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".png"))
    .map((f) => f.slice(0, -4))
    .sort();
}

/** Mob variant textures (assets/data/<mob>_variant/*.json): registry -> variant name -> texture assets. */
function listVariants(): Record<string, Record<string, unknown>> {
  const dataDir = resolve(import.meta.dirname, "../../assets/data");
  const out: Record<string, Record<string, unknown>> = {};
  if (!existsSync(dataDir)) return out;
  for (const reg of readdirSync(dataDir)) {
    if (!/^[a-z_]+_variant$/.test(reg) || reg.endsWith("sound_variant") || reg === "painting_variant") continue;
    const dir = resolve(dataDir, reg);
    if (!statSync(dir).isDirectory()) continue;
    const entries: Record<string, unknown> = {};
    for (const f of readdirSync(dir)) {
      if (!f.endsWith(".json")) continue;
      try {
        const j = JSON.parse(readFileSync(resolve(dir, f), "utf8")) as Record<string, unknown>;
        entries[f.slice(0, -5)] = { asset: j.asset_id, baby: j.baby_asset_id, assets: j.assets, babyAssets: j.baby_assets, model: j.model };
      } catch {
        /* skip unreadable files */
      }
    }
    out[reg] = entries;
  }
  return out;
}

/** Block textures with a .png.mcmeta (animated), so the client fetches only those. */
function listAnimated(): string[] {
  const dir = resolve(texturesDir, "block");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".png.mcmeta"))
    .map((f) => f.slice(0, -".png.mcmeta".length))
    .sort();
}

function manifest(): string {
  return JSON.stringify({ name: "WebCraft textures", description: "assets/textures (imported from the game JAR)", block: listPngs("block"), item: listPngs("item"), entity: listEntityTextures(), variants: listVariants(), animated: listAnimated() });
}

/**
 * Serves assets/textures/ at /textures/ (plus a generated /textures/manifest.json) in dev and preview,
 * and copies every PNG under it into the build output.
 */
function texturesPlugin(): Plugin {
  const handler = (req: { url?: string }, res: { statusCode: number; setHeader(k: string, v: string): void; end(b?: string | Buffer): void }, next: () => void) => {
    if (req.url?.startsWith("/models/")) {
      const rel = decodeURIComponent(req.url.slice("/models/".length).split("?")[0]);
      const file = normalize(resolve(modelsDir, rel));
      if (!file.startsWith(modelsDir + sep) || !existsSync(file) || !file.endsWith(".json")) {
        res.statusCode = 404;
        res.end("not found");
        return;
      }
      res.setHeader("content-type", "application/json");
      res.end(readFileSync(file));
      return;
    }
    if (!req.url?.startsWith("/textures/")) return next();
    const rel = decodeURIComponent(req.url.slice("/textures/".length).split("?")[0]);
    if (rel === "manifest.json") {
      res.setHeader("content-type", "application/json");
      res.end(manifest());
      return;
    }
    const file = normalize(resolve(texturesDir, rel));
    if (!file.startsWith(texturesDir + sep) || !existsSync(file) || !/\.(png|mcmeta)$/.test(file)) {
      res.statusCode = 404;
      res.end("not found");
      return;
    }
    // Animated textures need their .png.mcmeta (frame timing) as well as the strip.
    res.setHeader("content-type", file.endsWith(".mcmeta") ? "application/json" : "image/png");
    res.end(readFileSync(file));
  };
  return {
    name: "webcraft-textures",
    configureServer: (s) => void s.middlewares.use(handler),
    configurePreviewServer: (s) => void s.middlewares.use(handler),
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "textures/manifest.json", source: manifest() });
      // Every PNG under textures/ (blocks, items, GUI sprites, entities...).
      const walk = (dir: string, rel: string) => {
        for (const f of readdirSync(dir)) {
          const p = resolve(dir, f);
          if (statSync(p).isDirectory()) walk(p, `${rel}${f}/`);
          else if (f.endsWith(".png") || f.endsWith(".mcmeta")) this.emitFile({ type: "asset", fileName: `textures/${rel}${f}`, source: readFileSync(p) });
        }
      };
      if (existsSync(texturesDir)) walk(texturesDir, "");
      if (existsSync(modelsDir)) for (const f of readdirSync(modelsDir)) if (f.endsWith(".json")) this.emitFile({ type: "asset", fileName: `models/${f}`, source: readFileSync(resolve(modelsDir, f)) });
    },
  };
}

/**
 * LAN mode ("lan": true in bridge.config.json, or WEBCRAFT_LAN=1): serve the client on every
 * interface so other PCs on the local network can open it, like the bridge does.
 */
function lanMode(): boolean {
  if (process.env.WEBCRAFT_LAN === "1") return true;
  try {
    return (JSON.parse(readFileSync(resolve(import.meta.dirname, "../../bridge.config.json"), "utf8")) as { lan?: boolean }).lan === true;
  } catch {
    return false;
  }
}
const lan = lanMode();
const host = lan ? "0.0.0.0" : "127.0.0.1";
// IP addresses are always accepted; this PC's name is added for players who type it instead.
const allowedHosts = lan ? [hostname().toLowerCase(), `${hostname().toLowerCase()}.local`] : [];

/** This PC's IPv4 addresses on the local network (no loopback, no link-local). */
function lanAddresses(): string[] {
  const out: string[] = [];
  for (const list of Object.values(networkInterfaces()))
    for (const a of list ?? []) if (a.family === "IPv4" && !a.internal && !a.address.startsWith("169.254.")) out.push(a.address);
  return out;
}

/** Prints, once the client is up, the addresses this PC and other PCs open (with the bridge token). */
function connectInfoPlugin(): Plugin {
  const print = (port: number) => {
    let cfg: { token?: string; listenPort?: number } = {};
    try {
      cfg = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../bridge.config.json"), "utf8"));
    } catch {
      /* no config: defaults */
    }
    const bridgePort = cfg.listenPort ?? 8787;
    const token = cfg.token || null;
    const link = (h: string) => `http://${h}:${port}/#bridge=ws://${h}:${bridgePort}${token ? `&token=${token}` : ""}`;
    const lines = ["", "=== How to connect ======================================================", `This PC:   ${link("127.0.0.1")}`];
    if (lan) {
      const ips = lanAddresses();
      if (!ips.length) lines.push("Other PCs: none can connect, this PC has no local network address (is it on Wi-Fi or a cable?).");
      for (const ip of ips) lines.push(`Other PCs: ${link(ip)}`);
      lines.push("           (copy the whole line into the browser on the other PC; each player picks their own username)");
      lines.push("           If the page does not load there, allow Node.js through the Windows firewall on this PC.");
    } else {
      lines.push('Other PCs: cannot connect, LAN mode is off. Set "lan": true in bridge.config.json, then restart', "           the bridge AND this client, or run start-webcraft.bat again.");
    }
    lines.push("=========================================================================", "");
    console.log(lines.join("\n"));
  };
  type Listening = { once(e: "listening", f: () => void): unknown; address(): ReturnType<import("node:net").Server["address"]> };
  const hook = (server: { httpServer: Listening | null }, fallback: number) =>
    server.httpServer?.once("listening", () => {
      const addr = server.httpServer?.address();
      print(typeof addr === "object" && addr ? addr.port : fallback);
    });
  return {
    name: "webcraft-connect-info",
    configureServer: (s) => void hook(s, 5173),
    configurePreviewServer: (s) => void hook(s, 4173),
  };
}

export default defineConfig({
  plugins: [texturesPlugin(), connectInfoPlugin()],
  server: { port: 5173, strictPort: true, host, allowedHosts },
  preview: { port: 4173, strictPort: true, host, allowedHosts },
  worker: { format: "es" },
  build: { target: "es2022" },
});
