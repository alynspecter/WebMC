#!/usr/bin/env -S npx tsx
/**
 * Imports textures and data from your own Minecraft 26.3 client JAR into assets/.
 *
 * Usage:
 *   npm run import-assets                      # default launcher location, only if assets are missing
 *   npm run import-assets -- --jar "path.jar"  # a JAR somewhere else
 *   npm run import-assets -- --force           # re-import even if assets exist
 *   npm run import-assets -- --check           # exit code 0 if assets are present, 2 if not
 *
 * The JAR path can also come from bridge.config.json ("minecraftJar") or WEBCRAFT_MINECRAFT_JAR.
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { assetsPresent, ensureAssets, findJar } from "./assets";

const args = process.argv.slice(2);
const arg = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const root = resolve(arg("--root") ?? ".");
const cfgPath = resolve(root, arg("--config") ?? "bridge.config.json");
const cfgJar = existsSync(cfgPath) ? ((JSON.parse(readFileSync(cfgPath, "utf8")) as { minecraftJar?: string }).minecraftJar ?? null) : null;
const jar = arg("--jar") ?? cfgJar;

if (args.includes("--check")) {
  const present = assetsPresent(root);
  const found = findJar(jar);
  console.log(present ? "assets: present" : `assets: missing; JAR ${found.path ? `found at ${found.path}` : "not found"}`);
  process.exit(present ? 0 : found.path ? 1 : 2);
}

try {
  const r = ensureAssets(root, { jar, force: args.includes("--force"), log: (s) => console.log(s) });
  console.log(r.message);
  process.exit(r.ok ? 0 : 2);
} catch (e) {
  console.error(`Import failed: ${(e as Error).message}`);
  process.exit(1);
}
