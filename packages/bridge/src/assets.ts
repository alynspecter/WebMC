/**
 * Game assets for the client, imported from the player's own copy of the game.
 *
 * WebCraft does not ship Mojang's textures or data. On first start the bridge (or
 * `npm run import-assets`) reads the official 26.3 client JAR the player already has and copies
 * two trees into the project's `assets/` folder (which is never published):
 *
 *   assets/minecraft/textures/**  ->  assets/textures/**   (served to the client at /textures/)
 *   data/minecraft/**             ->  assets/data/**       (vanilla data, used by dev tools)
 *
 * Every textures directory also gets a `_list.json` ({"directories": [...], "files": [...]}),
 * the directory listing format the project's texture folder has always had.
 *
 * Entity model geometry is not stored as data in the JAR (the game builds it in code), so the
 * importer runs the game's own layer definitions from the JAR's classes in a small bytecode
 * interpreter and writes the resulting part trees to assets/models/entity_layers.json.
 *
 * The JAR is located from, in order: an explicit path (--jar, bridge.config.json "minecraftJar",
 * WEBCRAFT_MINECRAFT_JAR), then the launcher's default place for version 26.3.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, renameSync } from "node:fs";
import { homedir, platform } from "node:os";
import { dirname, join, resolve } from "node:path";
import { inflateRawSync } from "node:zlib";
import { extractEntityLayers } from "./entityModels";
import { extractBlockOffsets } from "./blockOffsets";
import { extractCreativeTabs } from "./creativeTabs";

export const GAME_VERSION = "26.3";

/** Where the imported assets live, relative to the project root. */
export const ASSETS_DIR = "assets";

/** Paths inside the JAR and where they go under assets/. */
const TREES: ReadonlyArray<{ from: string; to: string }> = [
  { from: "assets/minecraft/textures/", to: "textures" },
  { from: "data/minecraft/", to: "data" },
];

const STAMP = ".imported.json";

// ---- ZIP reading (JAR files are ZIP archives) ------------------------------------------------

export interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  size: number;
  localHeader: number;
}

/** Central-directory entries of a ZIP file (no ZIP64; client JARs are ~40 MB). */
export function zipEntries(zip: Buffer): ZipEntry[] {
  // End of central directory: signature 0x06054b50, within the last 64 KiB + 22 bytes.
  let eocd = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 65557); i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("not a ZIP/JAR file (no end of central directory)");
  const count = zip.readUInt16LE(eocd + 10);
  let p = zip.readUInt32LE(eocd + 16);
  if (count === 0xffff || p === 0xffffffff) throw new Error("ZIP64 archives are not supported");
  const out: ZipEntry[] = [];
  for (let i = 0; i < count; i++) {
    if (zip.readUInt32LE(p) !== 0x02014b50) throw new Error("corrupt ZIP central directory");
    const method = zip.readUInt16LE(p + 10);
    const compressedSize = zip.readUInt32LE(p + 20);
    const size = zip.readUInt32LE(p + 24);
    const nameLen = zip.readUInt16LE(p + 28), extraLen = zip.readUInt16LE(p + 30), commentLen = zip.readUInt16LE(p + 32);
    const localHeader = zip.readUInt32LE(p + 42);
    const name = zip.toString("utf8", p + 46, p + 46 + nameLen);
    out.push({ name, method, compressedSize, size, localHeader });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

/** The bytes of one entry (stored or deflated). */
export function zipRead(zip: Buffer, e: ZipEntry): Buffer {
  const h = e.localHeader;
  if (zip.readUInt32LE(h) !== 0x04034b50) throw new Error(`corrupt ZIP local header for ${e.name}`);
  const start = h + 30 + zip.readUInt16LE(h + 26) + zip.readUInt16LE(h + 28);
  const raw = zip.subarray(start, start + e.compressedSize);
  if (e.method === 0) return Buffer.from(raw);
  if (e.method === 8) return inflateRawSync(raw);
  throw new Error(`unsupported ZIP compression method ${e.method} for ${e.name}`);
}

// ---- Locating the JAR ------------------------------------------------------------------------

/** The launcher's default JAR path for the version on this OS. */
export function defaultJarPath(version = GAME_VERSION): string {
  const os = platform();
  const base =
    os === "win32"
      ? join(process.env.APPDATA ?? join(homedir(), "AppData", "Roaming"), ".minecraft")
      : os === "darwin"
        ? join(homedir(), "Library", "Application Support", "minecraft")
        : join(homedir(), ".minecraft");
  return join(base, "versions", version, `${version}.jar`);
}

/**
 * First JAR that exists: the explicit path (if given), else WEBCRAFT_MINECRAFT_JAR, else the
 * launcher's default location (`searchDefaults: false` checks only the explicit path).
 */
export function findJar(explicit?: string | null, searchDefaults = true): { path: string | null; tried: string[] } {
  const tried: string[] = [];
  for (const c of searchDefaults ? [explicit, process.env.WEBCRAFT_MINECRAFT_JAR, defaultJarPath()] : [explicit]) {
    if (!c) continue;
    const p = resolve(c.replace(/^"(.*)"$/, "$1"));
    tried.push(p);
    if (existsSync(p) && statSync(p).isFile()) return { path: p, tried };
  }
  return { path: null, tried };
}

// ---- Import ----------------------------------------------------------------------------------

export interface ImportResult {
  jar: string;
  textures: number;
  data: number;
  lists: number;
  /** Entity model layers extracted from the JAR's classes (0 if that step failed). */
  layers: number;
  ms: number;
}

const LAYERS_FILE = join("models", "entity_layers.json");
const BLOCKS_FILE = join("models", "blocks.json");
const TABS_FILE = join("models", "creative_tabs.json");
const ITEMS_FILE = join("models", "items.json");

/**
 * The game's block models, bundled into one file for the client: every blockstates/*.json and
 * models/block/*.json from the JAR, keyed "stone" and "block/stone".
 */
function writeBlockModels(zip: Buffer, entries: ReturnType<typeof zipEntries>, dir: string, log: (s: string) => void): number {
  const blockstates: Record<string, unknown> = {};
  const models: Record<string, unknown> = {};
  const parse = (e: ZipEntry) => JSON.parse(zipRead(zip, e).toString("utf8").replace(/^﻿/, ""));
  for (const e of entries) {
    if (!e.name.endsWith(".json")) continue;
    if (e.name.startsWith("assets/minecraft/blockstates/")) blockstates[e.name.slice(29, -5)] = parse(e);
    else if (e.name.startsWith("assets/minecraft/models/block/")) models[`block/${e.name.slice(30, -5)}`] = parse(e);
  }
  // Random render offsets (flowers, grass, ...) come from the game's block definitions.
  const classes = new Map(entries.filter((e) => e.name.endsWith(".class")).map((e) => [e.name.slice(0, -6), e]));
  let offsets: Record<string, [number, number, number]> = {};
  try {
    offsets = extractBlockOffsets((name) => {
      const e = classes.get(name);
      return e ? zipRead(zip, e) : null;
    });
  } catch (e) {
    log(`Warning: block offsets could not be read (${(e as Error).message})`);
  }
  const out = join(dir, BLOCKS_FILE);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify({ blockstates, models, offsets }));
  const n = Object.keys(blockstates).length;
  log(`Bundled ${n} blockstates, ${Object.keys(models).length} block models and ${Object.keys(offsets).length} block offsets`);
  return n;
}

/** Writes entity model layers from the JAR into `dir/models/`. Returns the layer count, or throws. */
function writeEntityLayers(zip: Buffer, entries: ReturnType<typeof zipEntries>, dir: string, log: (s: string) => void): number {
  const classes = new Map(entries.filter((e) => e.name.endsWith(".class")).map((e) => [e.name.slice(0, -6), e]));
  const r = extractEntityLayers((name) => {
    const e = classes.get(name);
    return e ? zipRead(zip, e) : null;
  });
  const out = join(dir, LAYERS_FILE);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(r.file));
  const n = Object.keys(r.file.layers).length;
  log(`Extracted ${n} entity model layers in ${(r.ms / 1000).toFixed(1)} s`);
  return n;
}

/**
 * The game's item appearance, bundled into one file for the client: every items/*.json (item
 * model definitions: which model, tints, conditions) keyed "stone", and models/item/**.json keyed
 * "item/stone". Block models they point at are in blocks.json.
 */
function writeItemModels(zip: Buffer, entries: ReturnType<typeof zipEntries>, dir: string, log: (s: string) => void): number {
  const items: Record<string, unknown> = {};
  const models: Record<string, unknown> = {};
  const parse = (e: ZipEntry) => JSON.parse(zipRead(zip, e).toString("utf8").replace(/^﻿/, ""));
  for (const e of entries) {
    if (!e.name.endsWith(".json")) continue;
    if (e.name.startsWith("assets/minecraft/items/")) items[e.name.slice(23, -5)] = parse(e).model;
    else if (e.name.startsWith("assets/minecraft/models/item/")) models[`item/${e.name.slice(29, -5)}`] = parse(e);
  }
  const out = join(dir, ITEMS_FILE);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify({ items, models }));
  const n = Object.keys(items).length;
  log(`Bundled ${n} item definitions and ${Object.keys(models).length} item models`);
  return n;
}

/** Creative inventory tabs from the JAR (CreativeModeTabs). Returns the tab count; 0 if they could not be read. */
function writeCreativeTabs(zip: Buffer, entries: ReturnType<typeof zipEntries>, dir: string, log: (s: string) => void): number {
  const classes = new Map(entries.filter((e) => e.name.endsWith(".class")).map((e) => [e.name.slice(0, -6), e]));
  try {
    const tabs = extractCreativeTabs((name) => {
      const e = classes.get(name);
      return e ? zipRead(zip, e) : null;
    });
    if (!tabs.length) throw new Error("no tabs found");
    const out = join(dir, TABS_FILE);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify({ tabs }));
    log(`Read ${tabs.length} creative inventory tabs`);
    return tabs.length;
  } catch (e) {
    log(`Warning: creative tabs could not be read (${(e as Error).message}); the creative inventory lists items by id.`);
    return 0;
  }
}

/** blocks.json exists and has the current fields (offsets were added after the first version). */
function blockModelsCurrent(root: string): boolean {
  const f = join(root, ASSETS_DIR, BLOCKS_FILE);
  if (!existsSync(f)) return false;
  const head = readFileSync(f, "utf8");
  return head.includes('"offsets":');
}

/** True if the model files (entity layers and block models) have been imported and are current. */
export function entityLayersPresent(root: string): boolean {
  return existsSync(join(root, ASSETS_DIR, LAYERS_FILE)) && blockModelsCurrent(root) && existsSync(join(root, ASSETS_DIR, TABS_FILE)) && existsSync(join(root, ASSETS_DIR, ITEMS_FILE));
}

/** Imports only the model files (assets imported before these existed). */
export function importEntityLayers(jarPath: string, root: string, log: (s: string) => void = () => {}): number {
  const zip = readFileSync(jarPath);
  const entries = zipEntries(zip);
  const dir = join(root, ASSETS_DIR);
  if (!blockModelsCurrent(root)) writeBlockModels(zip, entries, dir, log);
  if (!existsSync(join(dir, TABS_FILE))) writeCreativeTabs(zip, entries, dir, log);
  if (!existsSync(join(dir, ITEMS_FILE))) {
    try {
      writeItemModels(zip, entries, dir, log);
    } catch (e) {
      log(`Warning: item models could not be read (${(e as Error).message})`);
    }
  }
  return existsSync(join(dir, LAYERS_FILE)) ? 0 : writeEntityLayers(zip, entries, dir, log);
}

/** True if assets/ holds an import (the stamp, and textures/block present). */
export function assetsPresent(root: string): boolean {
  const dir = join(root, ASSETS_DIR);
  return existsSync(join(dir, STAMP)) && existsSync(join(dir, "textures", "block"));
}

/** What the stamp says about the current import (null if none). */
export function importInfo(root: string): { jar: string; version: string; textures: number; data: number; at: string } | null {
  const f = join(root, ASSETS_DIR, STAMP);
  return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : null;
}

/**
 * Copies the texture and data trees out of the JAR into `root/assets/`. Writes into a temporary
 * folder first and swaps it in at the end, so an interrupted import never leaves half a folder.
 */
export function importAssets(jarPath: string, root: string, log: (s: string) => void = () => {}): ImportResult {
  const t0 = Date.now();
  const zip = readFileSync(jarPath);
  const entries = zipEntries(zip);
  if (!entries.some((e) => e.name.startsWith("assets/minecraft/textures/block/"))) {
    throw new Error(`${jarPath} does not look like a Minecraft client JAR (no assets/minecraft/textures/block/)`);
  }
  const dest = join(root, ASSETS_DIR);
  const tmp = join(root, `${ASSETS_DIR}.importing`);
  rmSync(tmp, { recursive: true, force: true });
  const counts: Record<string, number> = { textures: 0, data: 0 };
  for (const e of entries) {
    if (e.name.endsWith("/")) continue;
    const tree = TREES.find((t) => e.name.startsWith(t.from));
    if (!tree) continue;
    const rel = e.name.slice(tree.from.length);
    // Never write outside the target folder ("../" or absolute names in a crafted archive).
    if (!rel || rel.split("/").some((s) => s === ".." || s === "") || /^[a-zA-Z]:/.test(rel)) continue;
    const out = join(tmp, tree.to, ...rel.split("/"));
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, zipRead(zip, e));
    counts[tree.to]++;
  }
  const lists = writeDirectoryLists(join(tmp, "textures"));
  // Model geometry is optional: a failure here (an unexpected game build) must not stop the
  // textures from being used; the client then keeps its own models.
  let layers = 0;
  try {
    layers = writeEntityLayers(zip, entries, tmp, log);
  } catch (e) {
    log(`Warning: entity models could not be extracted (${(e as Error).message}); using built-in models.`);
  }
  try {
    writeBlockModels(zip, entries, tmp, log);
  } catch (e) {
    log(`Warning: block models could not be read (${(e as Error).message}); using built-in block shapes.`);
  }
  writeCreativeTabs(zip, entries, tmp, log);
  try {
    writeItemModels(zip, entries, tmp, log);
  } catch (e) {
    log(`Warning: item models could not be read (${(e as Error).message})`);
  }
  writeFileSync(join(tmp, STAMP), JSON.stringify({ jar: jarPath, version: GAME_VERSION, textures: counts.textures, data: counts.data, layers, at: new Date().toISOString() }, null, 2));
  rmSync(dest, { recursive: true, force: true });
  renameSync(tmp, dest);
  const r = { jar: jarPath, textures: counts.textures, data: counts.data, lists, layers, ms: Date.now() - t0 };
  log(`Imported ${r.textures} texture files and ${r.data} data files from ${jarPath} in ${(r.ms / 1000).toFixed(1)} s`);
  return r;
}

/** `_list.json` in every directory under `dir` (sorted names of sub-directories and files). */
export function writeDirectoryLists(dir: string): number {
  if (!existsSync(dir)) return 0;
  let n = 0;
  const visit = (d: string) => {
    const items = readdirSync(d, { withFileTypes: true });
    const directories = items.filter((i) => i.isDirectory()).map((i) => i.name).sort();
    const files = items.filter((i) => i.isFile() && i.name !== "_list.json").map((i) => i.name).sort();
    writeFileSync(join(d, "_list.json"), JSON.stringify({ directories, files }));
    n++;
    for (const s of directories) visit(join(d, s));
  };
  visit(dir);
  return n;
}

/**
 * Makes sure assets are present: imports from the JAR when they are missing (or when `force`).
 * Returns a status line for the console; `ok` is false when no JAR could be found.
 */
export function ensureAssets(root: string, opts: { jar?: string | null; force?: boolean; searchDefaults?: boolean; log?: (s: string) => void } = {}): { ok: boolean; message: string } {
  const log = opts.log ?? (() => {});
  if (!opts.force && assetsPresent(root)) {
    const info = importInfo(root);
    // Imported before model extraction existed: add the models from the same JAR.
    if (!entityLayersPresent(root)) {
      const jar = info?.jar && existsSync(info.jar) ? info.jar : findJar(opts.jar, opts.searchDefaults ?? true).path;
      if (jar) {
        try {
          importEntityLayers(jar, root, log);
        } catch (e) {
          log(`Warning: entity models could not be extracted (${(e as Error).message}); using built-in models.`);
        }
      }
    }
    return { ok: true, message: `Assets: ${info?.textures ?? "?"} textures imported from ${info?.jar ?? "a game JAR"}` };
  }
  const found = findJar(opts.jar, opts.searchDefaults ?? true);
  if (!found.path) {
    return {
      ok: false,
      message: [
        `No game assets yet, and no Minecraft ${GAME_VERSION} JAR was found. Looked at:`,
        ...found.tried.map((t) => `  ${t}`),
        `Install/run Minecraft ${GAME_VERSION} once with the official launcher, or point WebCraft at your JAR:`,
        `  npm run import-assets -- --jar "C:\\path\\to\\${GAME_VERSION}.jar"`,
        `  (or set "minecraftJar" in bridge.config.json, or the WEBCRAFT_MINECRAFT_JAR environment variable)`,
        "Until then the client uses its own generated textures.",
      ].join("\n"),
    };
  }
  if (opts.jar && found.tried[0] !== found.path) log(`Warning: ${found.tried[0]} does not exist; using ${found.path} instead.`);
  log(`Importing game assets from ${found.path} ...`);
  const r = importAssets(found.path, root, log);
  return { ok: true, message: `Assets: imported ${r.textures} textures and ${r.data} data files from ${r.jar}` };
}
