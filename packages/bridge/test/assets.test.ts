import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, existsSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import { assetsPresent, ensureAssets, findJar, importAssets, zipEntries, zipRead } from "../src/assets";

/** A minimal ZIP writer for tests (stored or deflated entries; CRCs are not checked by the reader). */
function makeZip(files: Array<{ name: string; data: Buffer; deflate?: boolean }>): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const body = f.deflate ? deflateRawSync(f.data) : f.data;
    const name = Buffer.from(f.name, "utf8");
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(f.deflate ? 8 : 0, 8);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(f.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    parts.push(local, name, body);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(f.deflate ? 8 : 0, 10);
    c.writeUInt32LE(body.length, 20);
    c.writeUInt32LE(f.data.length, 24);
    c.writeUInt16LE(name.length, 28);
    c.writeUInt32LE(offset, 42);
    central.push(c, name);
    offset += 30 + name.length + body.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}

const png = Buffer.from("89504e47fake-stone-png", "utf8");
const jarFiles = [
  { name: "assets/minecraft/textures/block/stone.png", data: png },
  { name: "assets/minecraft/textures/block/water_still.png.mcmeta", data: Buffer.from('{"animation":{}}'), deflate: true },
  { name: "assets/minecraft/textures/entity/cow/cow.png", data: Buffer.from("cow".repeat(200)), deflate: true },
  { name: "assets/minecraft/textures/block/", data: Buffer.alloc(0) },
  { name: "assets/minecraft/models/block/stone.json", data: Buffer.from("{}") }, // not imported
  { name: "data/minecraft/tags/block/logs.json", data: Buffer.from('{"values":[]}'), deflate: true },
  { name: "data/minecraft/../../evil.txt", data: Buffer.from("x") }, // path traversal: skipped
  { name: "net/minecraft/Main.class", data: Buffer.from("code") }, // game code: never touched
];

describe("game asset import", () => {
  it("reads stored and deflated ZIP entries", () => {
    const zip = makeZip(jarFiles);
    const entries = zipEntries(zip);
    expect(entries.map((e) => e.name)).toEqual(jarFiles.map((f) => f.name));
    expect(zipRead(zip, entries[0]).equals(png)).toBe(true);
    expect(zipRead(zip, entries[2]).toString()).toBe("cow".repeat(200));
  });

  it("copies textures and data only, writes _list.json files and a stamp, and skips unsafe names", () => {
    const root = mkdtempSync(join(tmpdir(), "wc-assets-"));
    try {
      const jar = join(root, "26.3.jar");
      writeFileSync(jar, makeZip(jarFiles));
      expect(assetsPresent(root)).toBe(false);
      const r = importAssets(jar, root);
      expect(r.textures).toBe(3);
      expect(r.data).toBe(1);
      expect(readFileSync(join(root, "assets/textures/block/stone.png")).equals(png)).toBe(true);
      expect(readFileSync(join(root, "assets/data/tags/block/logs.json"), "utf8")).toBe('{"values":[]}');
      // Block models are bundled into one file (not copied as a folder).
      expect(existsSync(join(root, "assets/models/block"))).toBe(false);
      const bundle = JSON.parse(readFileSync(join(root, "assets/models/blocks.json"), "utf8"));
      expect(bundle.models["block/stone"]).toEqual({});
      expect(existsSync(join(root, "evil.txt"))).toBe(false);
      expect(existsSync(join(root, "assets/evil.txt"))).toBe(false);
      expect(JSON.parse(readFileSync(join(root, "assets/textures/_list.json"), "utf8"))).toEqual({ directories: ["block", "entity"], files: [] });
      expect(JSON.parse(readFileSync(join(root, "assets/textures/block/_list.json"), "utf8"))).toEqual({ directories: [], files: ["stone.png", "water_still.png.mcmeta"] });
      expect(assetsPresent(root)).toBe(true);
      expect(existsSync(join(root, "assets.importing"))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("imports only when missing, and explains what to do when no JAR is found", () => {
    const root = mkdtempSync(join(tmpdir(), "wc-assets-"));
    try {
      const missing = ensureAssets(root, { jar: join(root, "nope.jar"), searchDefaults: false });
      expect(missing.ok).toBe(false);
      expect(missing.message).toContain("nope.jar");
      expect(missing.message).toContain("import-assets -- --jar");
      const jar = join(root, "custom.jar");
      writeFileSync(jar, makeZip(jarFiles));
      rmSync(join(root, "assets"), { recursive: true, force: true });
      expect(ensureAssets(root, { jar, searchDefaults: false }).ok).toBe(true);
      expect(findJar(jar, false).path).toBe(jar);
      // Present now: no re-import (the stamp keeps the first JAR).
      expect(ensureAssets(root, { jar: join(root, "other.jar"), searchDefaults: false }).message).toContain("custom.jar");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("refuses a JAR without game textures", () => {
    const root = mkdtempSync(join(tmpdir(), "wc-assets-"));
    try {
      const jar = join(root, "other.jar");
      writeFileSync(jar, makeZip([{ name: "hello.txt", data: Buffer.from("hi") }]));
      expect(() => importAssets(jar, root)).toThrow(/does not look like a Minecraft client JAR/);
      expect(existsSync(join(root, "assets"))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
