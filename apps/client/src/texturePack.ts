import { resolvePackBlockTexture, TEX_SIZE } from "@webcraft/engine";

/**
 * Loads the project's included textures/ folder (served at /textures/ by the Vite plugin in
 * vite.config.ts, with a generated /textures/manifest.json listing block/ and item/ PNGs).
 * Missing or undecodable files are skipped; procedural textures fill whatever is absent.
 */
export interface LoadedPack {
  name: string;
  description: string;
  /** Final 16x16 RGBA by the client's block texture name. */
  blocks: Map<string, Uint8ClampedArray>;
  /** 16x16 RGBA by item id (no namespace). */
  items: Map<string, Uint8ClampedArray>;
  /** 16x16 RGBA of textures/block/*.png by file name, untinted (item models refer to these). */
  rawBlocks: Map<string, Uint8ClampedArray>;
  /** Biome colormaps (256x256 RGBA) from textures/colormap. */
  colormaps: { grass?: Uint8ClampedArray; foliage?: Uint8ClampedArray; dry?: Uint8ClampedArray };
  /** Animated block textures (vertical frame strips + .mcmeta): frames (16x16 RGBA, tinted like the still image) and timing. */
  animated: Map<string, TextureAnimation>;
  /** Entity textures that exist (paths under textures/entity, without ".png"). */
  entityTextures: Set<string>;
  /** Mob variant textures from the game data: registry ("cat_variant") -> variant name -> assets. */
  variants: Record<string, Record<string, MobVariant>>;
}

export interface TextureAnimation {
  frames: Uint8ClampedArray[];
  /** Frame index per step, and ticks per step (mcmeta frametime, default 1). */
  sequence: number[];
  frametime: number;
}

interface Manifest {
  name: string;
  description: string;
  block: string[];
  item: string[];
  /** Entity texture paths under textures/entity, without ".png" (newer manifests only). */
  entity?: string[];
  variants?: Record<string, Record<string, MobVariant>>;
  /** Block textures that have a .png.mcmeta (absent in older manifests: every block is tried). */
  animated?: string[];
}

/**
 * Flowing liquids (water_flow, lava_flow) are 32 px textures that the game samples at full
 * resolution, 16 px of them per block (LiquidBlockRenderer uses half of the sprite). Shrinking them
 * to 16 px would drop every other pixel and lose the flow streaks, so a 16 px region is taken instead.
 */
const isFlowTexture = (url: string) => /\/(water|lava)_flow\.png$/.test(url);

/** One mob variant's textures ("minecraft:entity/cat/cat_tabby"; wolves have wild/tame/angry sets). */
export interface MobVariant {
  asset?: string;
  baby?: string;
  assets?: Record<string, string>;
  babyAssets?: Record<string, string>;
  model?: string;
}

/** Decodes a PNG to 16x16 RGBA (first frame of animated strips; nearest-neighbour scaling). */
async function decode(url: string): Promise<Uint8ClampedArray | null> {
  const res = await fetch(url);
  if (!res.ok) return null;
  const bmp = await createImageBitmap(await res.blob());
  const frame = Math.min(bmp.width, bmp.height);
  const src = isFlowTexture(url) && frame >= TEX_SIZE * 2 ? frame / 2 : frame;
  const canvas = new OffscreenCanvas(TEX_SIZE, TEX_SIZE);
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(bmp, 0, 0, src, src, 0, 0, TEX_SIZE, TEX_SIZE);
  bmp.close();
  return ctx.getImageData(0, 0, TEX_SIZE, TEX_SIZE).data;
}

/** All frames of a vertical strip, each scaled to 16x16 (nearest neighbour), or null for a single image. */
async function decodeFrames(url: string): Promise<Uint8ClampedArray[] | null> {
  const res = await fetch(url);
  if (!res.ok) return null;
  const bmp = await createImageBitmap(await res.blob());
  const w = bmp.width, n = Math.floor(bmp.height / w);
  const src = isFlowTexture(url) && w >= TEX_SIZE * 2 ? w / 2 : w;
  if (n < 2) {
    bmp.close();
    return null;
  }
  const canvas = new OffscreenCanvas(TEX_SIZE, TEX_SIZE);
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.imageSmoothingEnabled = false;
  const out: Uint8ClampedArray[] = [];
  for (let i = 0; i < n; i++) {
    ctx.clearRect(0, 0, TEX_SIZE, TEX_SIZE);
    ctx.drawImage(bmp, 0, i * w, src, src, 0, 0, TEX_SIZE, TEX_SIZE);
    out.push(ctx.getImageData(0, 0, TEX_SIZE, TEX_SIZE).data);
  }
  bmp.close();
  return out;
}

export async function loadTexturePack(blockTextureNames: readonly string[]): Promise<LoadedPack | null> {
  const res = await fetch("/textures/manifest.json");
  if (!res.ok) return null;
  const manifest = (await res.json()) as Manifest;
  // At most 48 downloads at once (24 per kind, blocks and items load together): thousands of parallel fetches make the browser refuse most of
  // them (ERR_INSUFFICIENT_RESOURCES), which left items with generated stand-in icons.
  const decodeAll = async (kind: "block" | "item", names: string[]) => {
    const out = new Map<string, Uint8ClampedArray>();
    let next = 0;
    const worker = async () => {
      while (next < names.length) {
        const n = names[next++];
        let px = await decode(`/textures/${kind}/${n}.png`).catch(() => null);
        if (!px) px = await decode(`/textures/${kind}/${n}.png`).catch(() => null); // one retry
        if (px) out.set(n, px);
      }
    };
    await Promise.all(Array.from({ length: 24 }, worker));
    return out;
  };
  const [rawBlocks, items] = await Promise.all([decodeAll("block", manifest.block), decodeAll("item", manifest.item)]);
  const blocks = new Map<string, Uint8ClampedArray>();
  // "crop:<path>:x:y:w:h": a region of another texture (entity textures of block entities such as
  // chests), placed at the top-left of its own 16x16 layer.
  const sources = new Map<string, Promise<ImageBitmap | null>>();
  await Promise.all(
    blockTextureNames
      .filter((n) => n.startsWith("crop:"))
      .map(async (name) => {
        const [, path, x, y, w, h] = name.split(":");
        let src = sources.get(path);
        if (!src) sources.set(path, (src = fetch(`/textures/${path}.png`).then((r) => (r.ok ? r.blob().then((b) => createImageBitmap(b)) : null)).catch(() => null)));
        const bmp = await src;
        if (!bmp) return;
        const canvas = new OffscreenCanvas(TEX_SIZE, TEX_SIZE);
        const ctx = canvas.getContext("2d")!;
        ctx.imageSmoothingEnabled = false;
        const k = bmp.width / 64; // entity textures are laid out on a 64-wide grid
        const cw = Math.min(16, Number(w)), ch = Math.min(16, Number(h));
        ctx.drawImage(bmp, Number(x) * k, Number(y) * k, cw * k, ch * k, 0, 0, (cw * TEX_SIZE) / 16, (ch * TEX_SIZE) / 16);
        blocks.set(name, ctx.getImageData(0, 0, TEX_SIZE, TEX_SIZE).data);
      }),
  );
  for (const name of blockTextureNames) {
    if (name.startsWith("crop:")) continue;
    const px = resolvePackBlockTexture(name, (packName) => rawBlocks.get(packName) ?? null);
    if (px) blocks.set(name, px);
  }
  // Animations: block textures whose .png.mcmeta exists (vanilla animated textures).
  const animated = new Map<string, TextureAnimation>();
  const hasMeta = manifest.animated ? new Set(manifest.animated) : null;
  await Promise.all(
    blockTextureNames.map(async (name) => {
      if (name.includes(":") || name.includes("@")) return;
      const packName = manifest.block.includes(name) ? name : null;
      if (!packName || (hasMeta && !hasMeta.has(packName))) return;
      const meta = await fetch(`/textures/block/${packName}.png.mcmeta`).then((r) => (r.ok ? r.json() : null)).catch(() => null) as { animation?: { frametime?: number; frames?: Array<number | { index: number; time?: number }> } } | null;
      if (!meta?.animation) return;
      const raw = await decodeFrames(`/textures/block/${packName}.png`).catch(() => null);
      if (!raw) return;
      const frames = raw.map((f) => resolvePackBlockTexture(name, (n) => (n === packName ? f : rawBlocks.get(n) ?? null)) ?? f);
      const ft = meta.animation.frametime ?? 1;
      // Per-frame times are expanded into repeated steps of the base frametime.
      const sequence: number[] = [];
      for (const f of meta.animation.frames ?? frames.map((_, i) => i)) {
        const idx = typeof f === "number" ? f : f.index;
        const reps = typeof f === "number" || !f.time ? 1 : Math.max(1, Math.round(f.time / ft));
        for (let k = 0; k < reps; k++) sequence.push(idx % frames.length);
      }
      animated.set(name, { frames, sequence, frametime: ft });
    }),
  );
  const colormap = async (n: string) => {
    const res = await fetch(`/textures/colormap/${n}.png`).catch(() => null);
    if (!res?.ok) return undefined;
    const bmp = await createImageBitmap(await res.blob());
    const c = new OffscreenCanvas(256, 256);
    const g = c.getContext("2d")!;
    g.drawImage(bmp, 0, 0, 256, 256);
    bmp.close();
    return g.getImageData(0, 0, 256, 256).data;
  };
  const [grass, foliage, dry] = await Promise.all([colormap("grass"), colormap("foliage"), colormap("dry_foliage")]);
  return { name: manifest.name, description: manifest.description, blocks, items, rawBlocks, animated, colormaps: { grass, foliage, dry }, entityTextures: new Set(manifest.entity ?? []), variants: manifest.variants ?? {} };
}
