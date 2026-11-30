import { UNLOADED_BLOCK, type BlockRegistry } from "../blocks/registry";
import { MIN_Y, SECTION_COUNT, sectionKey } from "../core/coords";
import type { BlockChange, ChunkStore } from "./chunkStore";

/**
 * Client-side light updates, like the vanilla client's light engine: the server sends light with
 * every chunk but not when blocks change (live captures contain no Update Light packets), so after
 * each block change the affected light is removed and spread again (breadth-first, both
 * channels). Sky light at 15 goes straight down through clear blocks; everything else loses
 * max(1, dampening) per block.
 */
export class LightEngine {
  private readonly emission: Uint8Array;
  private readonly dampening: Uint8Array;
  private readonly dispose: () => void;

  constructor(
    private readonly store: ChunkStore,
    registry: BlockRegistry,
  ) {
    const n = registry.size;
    this.emission = new Uint8Array(n);
    this.dampening = new Uint8Array(n);
    for (const d of registry.all()) {
      this.emission[d.id] = lightEmission(d.block, d.properties ?? {});
      this.dampening[d.id] = d.opaque ? 15 : DAMPEN_ONE.test(d.block) ? 1 : 0;
    }
    this.dispose = store.addListener({ blockChanged: (c) => this.onBlockChanged(c) });
  }

  detach(): void {
    this.dispose();
  }

  emissionOf(id: number): number {
    return id === UNLOADED_BLOCK ? 0 : (this.emission[id] ?? 0);
  }

  private dampen(id: number): number {
    return id === UNLOADED_BLOCK ? 15 : (this.dampening[id] ?? 0);
  }

  private onBlockChanged(c: BlockChange): void {
    const dirty = new Map<number, [number, number, number]>();
    this.relight(false, c.x, c.y, c.z, c.newId, dirty);
    this.relight(true, c.x, c.y, c.z, c.newId, dirty);
    this.store.notifyLightChanged([...dirty.values()]);
  }

  private relight(sky: boolean, x: number, y: number, z: number, id: number, dirty: Map<number, [number, number, number]>): void {
    const s = this.store;
    const get = sky ? (a: number, b: number, c: number) => s.getSkyLight(a, b, c) : (a: number, b: number, c: number) => s.getBlockLight(a, b, c);
    // Sections whose meshes show this cell's light: the cell's own, plus neighbours when it lies on
    // a section border (same set as sectionsAffectedByBlock, without allocating per cell).
    let lx0 = NaN, lx1 = 0, ly0 = 0, ly1 = 0, lz0 = 0, lz1 = 0;
    const set = (a: number, b: number, c: number, v: number) => {
      if (sky) s.setSkyLight(a, b, c, v);
      else s.setBlockLight(a, b, c, v);
      const x0 = (a - 1) >> 4, x1 = (a + 1) >> 4, z0 = (c - 1) >> 4, z1 = (c + 1) >> 4;
      const y0 = Math.max(0, (b - 1 - MIN_Y) >> 4), y1 = Math.min(SECTION_COUNT - 1, (b + 1 - MIN_Y) >> 4);
      // Most cells share the previous cell's range; only a change of range can add sections.
      if (x0 === lx0 && x1 === lx1 && y0 === ly0 && y1 === ly1 && z0 === lz0 && z1 === lz1) return;
      lx0 = x0; lx1 = x1; ly0 = y0; ly1 = y1; lz0 = z0; lz1 = z1;
      for (let sx = x0; sx <= x1; sx++)
        for (let sy = y0; sy <= y1; sy++)
          for (let sz = z0; sz <= z1; sz++) {
            const k = sectionKey(sx, sy, sz);
            if (!dirty.has(k)) dirty.set(k, [sx, sy, sz]);
          }
    };
    const remove: number[] = [];
    const add: number[] = [];
    const old = get(x, y, z);
    if (old > 0) {
      set(x, y, z, 0);
      remove.push(x, y, z, old);
    }
    // Removal: clear light that came through this block; brighter neighbours re-seed.
    while (remove.length) {
      const lvl = remove.pop()!, qz = remove.pop()!, qy = remove.pop()!, qx = remove.pop()!;
      for (const [dx, dy, dz] of DIRS) {
        const nx = qx + dx, ny = qy + dy, nz = qz + dz;
        if (s.getBlock(nx, ny, nz) === UNLOADED_BLOCK) continue;
        const nl = get(nx, ny, nz);
        if (nl === 0) continue;
        if (nl < lvl || (sky && dy === -1 && lvl === 15 && nl === 15)) {
          set(nx, ny, nz, 0);
          remove.push(nx, ny, nz, nl);
        } else add.push(nx, ny, nz);
      }
    }
    // Seeds: the block's own light, and every lit neighbour (light may now flow in).
    const e = sky ? 0 : this.emissionOf(id);
    if (e > 0) {
      set(x, y, z, e);
      add.push(x, y, z);
    }
    for (const [dx, dy, dz] of DIRS) if (get(x + dx, y + dy, z + dz) > 0) add.push(x + dx, y + dy, z + dz);
    // Addition.
    let guard = 0;
    while (add.length && guard++ < 200000) {
      const qz = add.pop()!, qy = add.pop()!, qx = add.pop()!;
      const lvl = get(qx, qy, qz);
      if (lvl <= 1) continue;
      for (const [dx, dy, dz] of DIRS) {
        const nx = qx + dx, ny = qy + dy, nz = qz + dz;
        const nid = s.getBlock(nx, ny, nz);
        if (nid === UNLOADED_BLOCK) continue;
        const d = this.dampen(nid);
        const nv = sky && dy === -1 && lvl === 15 && d === 0 ? 15 : lvl - Math.max(1, d);
        if (nv > get(nx, ny, nz)) {
          set(nx, ny, nz, nv);
          add.push(nx, ny, nz);
        }
      }
    }
  }
}

const DIRS: ReadonlyArray<readonly [number, number, number]> = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];

/** Blocks that let light through but dim it by one more level (vanilla light dampening 1). */
const DAMPEN_ONE = /(_leaves$|^water$|^bubble_column$|^cobweb$|^ice$|^frosted_ice$|^slime_block$|^honey_block$)/;

/** Vanilla light emission per block state (BlockBehaviour.Properties.lightLevel). */
export function lightEmission(block: string, p: Readonly<Record<string, string>>): number {
  const lit = p.lit === "true";
  switch (block) {
    case "glowstone": case "sea_lantern": case "jack_o_lantern": case "lantern": case "beacon": case "conduit":
    case "end_portal": case "end_gateway": case "fire": case "lava": case "lava_cauldron": case "shroomlight":
    case "ochre_froglight": case "verdant_froglight": case "pearlescent_froglight":
      return 15;
    case "torch": case "wall_torch": case "end_rod": case "copper_torch": case "copper_wall_torch":
      return 14;
    case "soul_torch": case "soul_wall_torch": case "soul_lantern": case "soul_fire": case "crying_obsidian":
      return 10;
    case "nether_portal": return 11;
    case "redstone_torch": case "redstone_wall_torch": return lit ? 7 : 0;
    case "redstone_lamp": return lit ? 15 : 0;
    case "campfire": return lit ? 15 : 0;
    case "soul_campfire": return lit ? 10 : 0;
    case "furnace": case "blast_furnace": case "smoker": return lit ? 13 : 0;
    case "redstone_ore": case "deepslate_redstone_ore": return lit ? 9 : 0;
    case "respawn_anchor": return [0, 3, 7, 11, 15][Number(p.charges ?? 0)] ?? 0;
    case "enchanting_table": case "ender_chest": case "glow_lichen": return 7;
    case "sculk_catalyst": return 6;
    case "sea_pickle": return p.waterlogged === "true" ? 3 + 3 * Number(p.pickles ?? 1) : 0;
    case "amethyst_cluster": return 5;
    case "large_amethyst_bud": return 4;
    case "magma_block": return 3;
    case "medium_amethyst_bud": return 2;
    case "firefly_bush": return 2;
    case "small_amethyst_bud": case "brewing_stand": case "dragon_egg": case "brown_mushroom": case "end_portal_frame": case "sculk_sensor": case "calibrated_sculk_sensor":
      return 1;
    case "light": return Number(p.level ?? 15);
    case "cave_vines": case "cave_vines_plant": return p.berries === "true" ? 14 : 0;
  }
  if (/copper_lantern$/.test(block)) return 15;
  if (/copper_bulb$/.test(block)) return lit ? (block.includes("oxidized") ? 4 : block.includes("weathered") ? 8 : block.includes("exposed") ? 12 : 15) : 0;
  if ((block === "candle" || block.endsWith("_candle")) && lit) return 3 * Number(p.candles ?? 1);
  return 0;
}
