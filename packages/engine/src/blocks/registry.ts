/**
 * Block registry: the engine-side description of each block (state). Only properties the engine
 * needs live here (rendering, collision, targeting, base hardness). On a server connection every
 * registry entry is one global block-state ID, so registry id == protocol state id.
 */
import { bakeModel, type BakedQuad, type ModelElement } from "./model";
import { tintKindOf } from "../world/biomes";

export type RenderLayer = "opaque" | "cutout" | "translucent" | "invisible";
export type BlockShape = "none" | "cube" | "cross" | "liquid" | "box";

/** Box in 1/16 block units: [x0, y0, z0, x1, y1, z1]. y1 may exceed 16 for collision (fences: 24). */
export type Box16 = readonly [number, number, number, number, number, number];
export const FULL_BOX: Box16 = [0, 0, 0, 16, 16, 16];

export interface BlockTextures {
  all?: string;
  top?: string;
  bottom?: string;
  side?: string;
  west?: string;
  east?: string;
  north?: string;
  south?: string;
}

export interface BlockProperties {
  /** Unique registry name, e.g. "stone" or "oak_log[axis=x]". */
  name: string;
  displayName?: string;
  shape?: BlockShape;
  layer?: RenderLayer;
  /** Has collision. Default true for cubes and boxes. */
  solid?: boolean;
  /** Full opaque cube: hides neighbor faces and casts ambient occlusion. Derived by default. */
  opaque?: boolean;
  textures?: BlockTextures;
  /** Java Edition hardness value. -1 = unbreakable. Default 1. */
  hardness?: number;
  /** Placing a block into this cell replaces it (air, short grass, water). */
  replaceable?: boolean;
  /** The crosshair ray can select it. Default: anything visible except liquids. */
  targetable?: boolean;
  /** 0..15, stored for the lighting engine (not used in Stage 1). */
  lightEmission?: number;
  /** Base block id when entries are states of one block (e.g. "oak_log"). Default: name. */
  block?: string;
  /** Block-state properties, e.g. { axis: "y" }. */
  properties?: Readonly<Record<string, string>> | null;
  /** Shape "box": the render and outline box. */
  box?: Box16;
  /** Shape "box" with several parts (fences, stairs...): render boxes; overrides `box`. */
  boxes?: Box16[];
  /** Selection outline boxes (default: the render boxes). */
  outline?: Box16[];
  /** Per render box: texture-space shift (x, y, z in 1/16) so small off-centre parts sample the right pixels. */
  boxShift?: Array<[number, number, number] | [number, number, number, number]>;
  /** Collision boxes. Default: full cube if solid (or the box for shape "box"), none otherwise. */
  collision?: readonly Box16[];
  /** Model elements (drawn instead of the render boxes; the boxes still give outline and icons). */
  elements?: readonly ModelElement[];
  /** Whole-model rotation for `elements` (blockstate x/y, degrees). */
  modelRot?: { x?: number; y?: number };
  /** Already-baked quads (the game's block models); drawn for any shape except liquids. */
  quads?: BakedQuad[];
  /** Model selectors (game models): each slot draws one of its weighted options, picked per position. */
  quadSlots?: ReadonlyArray<QuadSlot>;
  /** Full cubes from game models: weighted variants, each face a texture and a UV transform (applyUvTransform). */
  cubeVariants?: ReadonlyArray<CubeVariant>;
  /** Random render offset: [type 1 XZ / 2 XYZ, max horizontal, max vertical] (blocks). */
  offset?: readonly [number, number, number];
  /** Seed from the block below (upper half of double plants and doors), like the game. */
  seedBelow?: boolean;
}

export interface QuadSlot {
  weighted: boolean;
  options: ReadonlyArray<{ weight: number; quads: readonly BakedQuad[] }>;
}
export interface CubeVariant {
  weight: number;
  /** west, east, down, up, north, south. */
  faces: ReadonlyArray<{ tex: string; uv: number }>;
}

export interface BlockDef {
  readonly id: number;
  readonly name: string;
  readonly displayName: string;
  readonly shape: BlockShape;
  readonly layer: RenderLayer;
  readonly solid: boolean;
  readonly opaque: boolean;
  readonly hardness: number;
  readonly replaceable: boolean;
  readonly targetable: boolean;
  readonly lightEmission: number;
  readonly block: string;
  readonly properties: Readonly<Record<string, string>> | null;
  readonly box: Box16 | null;
  /** Render boxes for shape "box" (one or more). */
  readonly boxes: readonly Box16[];
  /** Outline boxes for shape "box". */
  readonly outline: readonly Box16[];
  readonly boxShift: ReadonlyArray<readonly number[]>;
  readonly collision: readonly Box16[];
  /** Texture name per face, in FACE order (west, east, down, up, north, south). */
  readonly faceTextures: readonly string[];
  /** Baked model quads (empty when the block draws its boxes). */
  readonly quads: readonly BakedQuad[];
  /** Selectors with weighted options; one unweighted slot per piece for hand models. */
  readonly quadSlots: ReadonlyArray<QuadSlot>;
  readonly cubeVariants: ReadonlyArray<CubeVariant>;
  readonly offset: readonly [number, number, number] | null;
  readonly seedBelow: boolean;
}

export const SHAPE_CODE: Record<BlockShape, number> = { none: 0, cube: 1, cross: 2, liquid: 3, box: 4 };
export const LAYER_CODE: Record<RenderLayer, number> = { opaque: 0, cutout: 1, translucent: 2, invisible: 3 };

/** Compact typed-array view of the registry, cheap to send to workers. */
export interface RenderTable {
  count: number;
  shape: Uint8Array;
  layer: Uint8Array;
  opaque: Uint8Array;
  /** count * 6 texture-array layer indices. */
  faceTexture: Uint16Array;
  /** Render boxes of state i are boxes[boxStart[i] .. boxStart[i+1]) (6 bytes each, 1/16 units, 0..16). */
  boxStart: Uint32Array;
  boxes: Uint8Array;
  /** Liquids: how far (1/16) the surface sits below the block top when no liquid is above. */
  liquidDrop: Uint8Array;
  /** Vanilla "legacy solid" (collision bounds average side >= 0.729 or full height): liquid surfaces ignore these neighbours. */
  legacySolid: Uint8Array;
  /** Per box: texture shift (3 signed values, 1/16 units) and 1 = rotate the top/bottom texture 90°. */
  boxShift: Int8Array;
  /**
   * Model quads of state i: slots slotStart[i] .. slotStart[i+1]; slot s has options
   * slotOpt[s] .. slotOpt[s+1] (weighted when slotWeighted[s]); option o is quads
   * [optQuad[o] .. optQuad[o] + optLen[o]) with weight optWeight[o]. Each distinct piece is stored once.
   */
  slotStart: Uint32Array;
  slotOpt: Uint32Array;
  slotWeighted: Uint8Array;
  optQuad: Uint32Array;
  optLen: Uint16Array;
  optWeight: Uint16Array;
  /** Full-cube variants of state i: varStart[i] .. varStart[i+1]; per variant 6 texture layers and UV transforms. */
  varStart: Uint32Array;
  varWeight: Uint16Array;
  varFace: Uint16Array;
  varUv: Uint8Array;
  /** Random render offset per state (0 none, 1 XZ, 2 XYZ) and its maxima in blocks. */
  offType: Uint8Array;
  offH: Float32Array;
  offV: Float32Array;
  /** 1 = seed from the block below (upper halves). */
  seedBelow: Uint8Array;
  /** Per quad: 4 x (x, y, z) in 1/16 block, then 4 x (u, v) in pixels (20 floats). */
  quadData: Float32Array;
  /** Per quad: texture layer, shading normal code, cull direction (-1 none), tint kind. */
  quadMeta: Int16Array;
  /** count * 6: biome tint kind per face (see world/biomes.ts TINT_*). */
  faceTint: Uint8Array;
  /** 1 = the block also holds water (waterlogged=true, seagrass, kelp): water is drawn around it. */
  water: Uint8Array;
  /** State id of still water (textures and height for waterlogged cells), or 0. */
  waterId: number;
}

export interface PhysicsTable {
  solid: Uint8Array;
  liquid: Uint8Array;
}

export const AIR = 0;
/** Sentinel for blocks in unloaded columns or below the world. Treated as solid and opaque. */
export const UNLOADED_BLOCK = 0xffff;

function titleCase(name: string): string {
  return name
    .split("_")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

export class BlockRegistry {
  private readonly defs: BlockDef[] = [];
  private readonly names = new Map<string, BlockDef>();
  private readonly byBlock = new Map<string, BlockDef>();

  constructor() {
    this.register({ name: "air", shape: "none", layer: "invisible", hardness: 0, replaceable: true });
  }

  register(p: BlockProperties): BlockDef {
    if (this.names.has(p.name)) throw new Error(`Block "${p.name}" is already registered`);
    if (this.defs.length >= UNLOADED_BLOCK) throw new Error("Too many block types");
    const shape = p.shape ?? "cube";
    const layer = p.layer ?? (shape === "none" ? "invisible" : "opaque");
    const solid = p.solid ?? (shape === "cube" || shape === "box");
    const opaque = p.opaque ?? (shape === "cube" && layer === "opaque");
    const t = p.textures ?? {};
    const base = p.block ?? p.name;
    const tex = (face: keyof BlockTextures, fallback: keyof BlockTextures): string => t[face] ?? t[fallback] ?? t.all ?? base;
    const faceTextures =
      shape === "none"
        ? ["", "", "", "", "", ""]
        : [tex("west", "side"), tex("east", "side"), tex("bottom", "all"), tex("top", "all"), tex("north", "side"), tex("south", "side")];
    const boxes: Box16[] = p.boxes ?? (p.box ? [p.box] : []);
    const box = boxes[0] ?? null;
    const def: BlockDef = {
      id: this.defs.length,
      name: p.name,
      displayName: p.displayName ?? titleCase(base),
      shape,
      layer,
      solid,
      opaque,
      hardness: p.hardness ?? 1,
      replaceable: p.replaceable ?? false,
      targetable: p.targetable ?? (shape !== "none" && shape !== "liquid"),
      lightEmission: p.lightEmission ?? 0,
      block: base,
      properties: p.properties ?? null,
      box,
      boxes,
      outline: p.outline ?? boxes,
      boxShift: p.boxShift ?? [],
      collision: p.collision ?? (solid ? (shape === "box" && boxes.length ? boxes : [FULL_BOX]) : []),
      faceTextures,
      quads: p.quads ?? (p.elements ? bakeModel(p.elements, p.modelRot) : []),
      quadSlots: [],
      cubeVariants: p.cubeVariants ?? [],
      offset: p.offset ?? null,
      seedBelow: p.seedBelow ?? false,
    };
    (def as { quadSlots: ReadonlyArray<QuadSlot> }).quadSlots = p.quadSlots ?? (def.quads.length ? [{ weighted: false, options: [{ weight: 1, quads: def.quads }] }] : []);
    this.defs.push(def);
    this.names.set(def.name, def);
    if (!this.byBlock.has(base)) this.byBlock.set(base, def);
    return def;
  }

  get(id: number): BlockDef {
    const d = this.defs[id];
    if (!d) throw new Error(`Unknown block id ${id}`);
    return d;
  }

  tryGet(id: number): BlockDef | undefined {
    return this.defs[id];
  }

  byName(name: string): BlockDef {
    const d = this.names.get(name) ?? this.byBlock.get(name);
    if (!d) throw new Error(`Unknown block "${name}"`);
    return d;
  }

  /** Id by unique name, or the first state of a base block name. */
  id(name: string): number {
    return this.byName(name).id;
  }

  has(name: string): boolean {
    return this.names.has(name) || this.byBlock.has(name);
  }

  get size(): number {
    return this.defs.length;
  }

  all(): readonly BlockDef[] {
    return this.defs;
  }

  /** All distinct texture names referenced by blocks, in registration order. */
  textureNames(): string[] {
    const set = new Set<string>();
    for (const d of this.defs) {
      for (const t of d.faceTextures) if (t) set.add(t);
      for (const q of d.quads) set.add(q.tex);
      for (const sl of d.quadSlots) for (const o of sl.options) for (const q of o.quads) set.add(q.tex);
      for (const v of d.cubeVariants) for (const f of v.faces) set.add(f.tex);
    }
    return [...set];
  }

  buildRenderTable(textureLayer: (name: string) => number): RenderTable {
    const n = this.defs.length;
    // Many states share one baked quad list (every rotation-free stair, fence or wall state with
    // the same model): store each distinct list once.
    const pieceIndex = new Map<readonly BakedQuad[], number>();
    let uniqueQuads = 0, optRefs = 0, slotCount = 0, variants = 0;
    for (const d of this.defs) {
      slotCount += d.quadSlots.length;
      variants += d.cubeVariants.length;
      for (const sl of d.quadSlots)
        for (const o of sl.options) {
          optRefs++;
          if (o.quads.length && !pieceIndex.has(o.quads)) {
            pieceIndex.set(o.quads, pieceIndex.size);
            uniqueQuads += o.quads.length;
          }
        }
    }
    const pieceStart = new Uint32Array(pieceIndex.size);
    const pieceWritten = new Uint8Array(pieceIndex.size);
    const table: RenderTable = {
      count: n,
      shape: new Uint8Array(n),
      layer: new Uint8Array(n),
      opaque: new Uint8Array(n),
      faceTexture: new Uint16Array(n * 6),
      boxStart: new Uint32Array(n + 1),
      boxes: new Uint8Array(this.defs.reduce((a, d) => a + d.boxes.length, 0) * 6),
      boxShift: new Int8Array(this.defs.reduce((a, d) => a + d.boxes.length, 0) * 4),
      liquidDrop: new Uint8Array(n),
      legacySolid: new Uint8Array(n),
      slotStart: new Uint32Array(n + 1),
      slotOpt: new Uint32Array(slotCount + 1),
      slotWeighted: new Uint8Array(slotCount),
      optQuad: new Uint32Array(optRefs),
      optLen: new Uint16Array(optRefs),
      optWeight: new Uint16Array(optRefs),
      varStart: new Uint32Array(n + 1),
      varWeight: new Uint16Array(variants),
      varFace: new Uint16Array(variants * 6),
      varUv: new Uint8Array(variants * 6),
      offType: new Uint8Array(n),
      offH: new Float32Array(n),
      offV: new Float32Array(n),
      seedBelow: new Uint8Array(n),
      quadData: new Float32Array(uniqueQuads * 20),
      quadMeta: new Int16Array(uniqueQuads * 4),
      faceTint: new Uint8Array(n * 6),
      water: new Uint8Array(n),
      waterId: this.defs.find((d) => d.block === "water" && d.shape === "liquid" && (d.properties?.level ?? "0") === "0")?.id ?? 0,
    };
    let at = 0;
    let qa = 0;
    let sa = 0, oa = 0, va = 0;
    for (const d of this.defs) {
      table.shape[d.id] = SHAPE_CODE[d.shape];
      table.layer[d.id] = LAYER_CODE[d.layer];
      table.opaque[d.id] = d.opaque ? 1 : 0;
      if (d.collision.length) {
        // BlockBehaviour.calculateSolid: bounds of the collision shape.
        let x0 = 16, y0 = 99, z0 = 16, x1 = 0, y1 = -99, z1 = 0;
        for (const b of d.collision) {
          x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); z0 = Math.min(z0, b[2]);
          x1 = Math.max(x1, b[3]); y1 = Math.max(y1, b[4]); z1 = Math.max(z1, b[5]);
        }
        const sy = y1 - y0;
        table.legacySolid[d.id] = (x1 - x0 + sy + z1 - z0) / 3 >= 16 * 0.7291666666666666 || sy >= 16 ? 1 : 0;
      }
      for (let f = 0; f < 6; f++) {
        table.faceTexture[d.id * 6 + f] = d.faceTextures[f] ? textureLayer(d.faceTextures[f]) : 0;
        table.faceTint[d.id * 6 + f] = d.faceTextures[f] ? tintKindOf(d.faceTextures[f]) : 0;
      }
      if (d.shape === "liquid") {
        // Fluid height = amount / 9 with amount 8 - level (falling liquid, level >= 8, counts as 8).
        const level = Number(d.properties?.level ?? 0);
        const amount = level >= 8 ? 8 : 8 - level;
        table.liquidDrop[d.id] = Math.max(1, Math.round(16 - (16 * amount) / 9));
      }
      if (d.shape !== "liquid" && (d.properties?.waterlogged === "true" || /^(seagrass|tall_seagrass|kelp|kelp_plant)$/.test(d.block))) table.water[d.id] = 1;
      table.slotStart[d.id] = sa;
      for (const sl of d.quadSlots) {
        table.slotOpt[sa] = oa;
        table.slotWeighted[sa] = sl.weighted ? 1 : 0;
        for (const o of sl.options) {
          const pi = pieceIndex.get(o.quads);
          if (pi !== undefined && !pieceWritten[pi]) {
            pieceWritten[pi] = 1;
            pieceStart[pi] = qa;
            for (const q of o.quads) {
              table.quadData.set(q.pos, qa * 20);
              table.quadData.set(q.uv, qa * 20 + 12);
              table.quadMeta[qa * 4] = textureLayer(q.tex);
              table.quadMeta[qa * 4 + 1] = q.normal;
              table.quadMeta[qa * 4 + 2] = q.cull;
              // Game models tint only faces with a tintindex; hand models tint by texture name.
              table.quadMeta[qa * 4 + 3] = q.tint === false ? 0 : tintKindOf(q.tex);
              qa++;
            }
          }
          table.optQuad[oa] = pi !== undefined ? pieceStart[pi] : 0;
          table.optLen[oa] = o.quads.length;
          table.optWeight[oa] = Math.max(1, Math.min(65535, o.weight));
          oa++;
        }
        sa++;
      }
      table.varStart[d.id] = va;
      for (const v of d.cubeVariants) {
        table.varWeight[va] = Math.max(1, Math.min(65535, v.weight));
        for (let f = 0; f < 6; f++) {
          table.varFace[va * 6 + f] = textureLayer(v.faces[f].tex);
          table.varUv[va * 6 + f] = v.faces[f].uv;
        }
        va++;
      }
      if (d.offset) {
        table.offType[d.id] = d.offset[0];
        table.offH[d.id] = d.offset[1];
        table.offV[d.id] = d.offset[2];
      }
      table.seedBelow[d.id] = d.seedBelow ? 1 : 0;
      table.boxStart[d.id] = at;
      d.boxes.forEach((b, bi) => {
        for (let k = 0; k < 6; k++) table.boxes[at * 6 + k] = Math.max(0, Math.min(16, Math.round(b[k])));
        const sh = d.boxShift[bi];
        if (sh) for (let k = 0; k < sh.length && k < 4; k++) table.boxShift[at * 4 + k] = sh[k];
        at++;
      });
    }
    table.boxStart[n] = at;
    table.slotStart[n] = sa;
    table.slotOpt[sa] = oa;
    table.varStart[n] = va;
    return table;
  }

  buildPhysicsTable(): PhysicsTable {
    const n = this.defs.length;
    const solid = new Uint8Array(n);
    const liquid = new Uint8Array(n);
    for (const d of this.defs) {
      solid[d.id] = d.collision.length > 0 ? 1 : 0;
      liquid[d.id] = d.shape === "liquid" ? 1 : 0;
    }
    return { solid, liquid };
  }
}
