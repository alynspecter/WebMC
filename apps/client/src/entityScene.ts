import { font } from "./font";
import { animatedItemTexture, frameRotation } from "./animatedItems";
import {
  DYE_RGB,
  EntityRenderer,
  NOT_DRAWN,
  MODELS,
  armModelSpace,
  armorModel,
  boxesMesh,
  ATLAS_FACES,
  inventoryBoxes,
  buildModel,
  centredCube,
  defaultSkin,
  extrudedItem,
  lookFor,
  panel,
  panelParts,
  blazeModel,
  shulkerModel,
  poseFor,
  type BlockRegistry,
  type EntityDraw,
  type EntityModel,
  type Pose,
} from "@webcraft/engine";
import type { ItemStack } from "@webcraft/protocol";
import type { ItemData, ServerSession, TrackedEntity } from "@webcraft/session";
import { blockItemDef, itemIconPixels, type IconSources } from "./icons";
import { heldDisplay, iconParts, type Display } from "./itemModels";
import { specialMeshes } from "./specialItems";
import { RX, RY, RZ, S, T, chain, ident, type M4 } from "./mat4";
import type { MobVariant } from "./texturePack";

const D2R = Math.PI / 180;

export async function loadImage(url: string): Promise<ImageBitmap | null> {
  const res = await fetch(url);
  if (!res.ok) return null;
  return createImageBitmap(await res.blob());
}
const loadEntityImage = (path: string) => loadImage(`/textures/entity/${path}.png`);

const CUBE = centredCube();
/** Direction id (0 down, 1 up, 2 north, 3 south, 4 west, 5 east) → rotation about y for a panel facing -z. */
const DIR_ROT: Record<number, number> = { 2: 0, 3: Math.PI, 4: Math.PI / 2, 5: -Math.PI / 2 };
const DIR_VEC: Record<number, [number, number, number]> = { 0: [0, -1, 0], 1: [0, 1, 0], 2: [0, 0, -1], 3: [0, 0, 1], 4: [-1, 0, 0], 5: [1, 0, 0] };

/** Mobs whose entity data 16 is the baby flag (AgeableMob, Zombie, Zoglin; checked against the 26.3 JAR); piglins use 17. */
const BABY_16 = /^(pig|cow|sheep|chicken|mooshroom|horse|donkey|mule|skeleton_horse|zombie_horse|camel|camel_husk|llama|trader_llama|wolf|cat|ocelot|fox|rabbit|panda|polar_bear|turtle|bee|goat|axolotl|sniffer|armadillo|strider|hoglin|villager|dolphin|squid|glow_squid|parrot|happy_ghast|nautilus|zombie_nautilus|zombie|husk|drowned|zombie_villager|zoglin|copper_golem)$/;

/** Baby flag of a mob (entity data 16 for ageable mobs and zombies, 17 for piglins). */
function isBaby(e: TrackedEntity): boolean {
  return (BABY_16.test(e.type) ? e.data.get(16) : e.type === "piglin" || e.type === "zombified_piglin" ? e.data.get(e.type === "piglin" ? 17 : 16) : false) === true;
}

/** Variant entity data per mob (index, registry), from the 26.3 classes. */
const VARIANT_DATA: Record<string, [number, string]> = {
  cat: [20, "cat_variant"], wolf: [23, "wolf_variant"], pig: [19, "pig_variant"], cow: [18, "cow_variant"],
  chicken: [18, "chicken_variant"], frog: [18, "frog_variant"], zombie_nautilus: [21, "zombie_nautilus_variant"],
};

/** Render size factor of a mob: babies half size; slimes by their size (data 16) with the jump squish. */
function sizeOf(e: TrackedEntity): { xz: number; y: number } {
  if (e.type === "slime" || e.type === "magma_cube") {
    // AbstractCubeMob.ID_SIZE is data 18 in 26.3 (slimes are ageable mobs now).
    const n = typeof e.data.get(18) === "number" ? Math.max(1, e.data.get(18) as number) : 1;
    // SlimeRenderer.scale: squish i = lerp(oSquish, squish) / (size 0.5 + 1), j = 1 / (i + 1).
    const i = (e.squish ?? 0) / (n * 0.5 + 1);
    const j = 1 / (i + 1);
    // The slime model is drawn at size 2; the magma cube model at size 1.
    const base = (e.type === "slime" ? n / 2 : n) * 0.999;
    return { xz: base * j, y: base / j };
  }
  // Mobs with a baby model draw it at full scale; others are shrunk.
  return isBaby(e) && !lookFor(e.type).baby ? { xz: 0.5, y: 0.5 } : { xz: 1, y: 1 };
}

/** Projectiles drawn as their item (ThrownItemRenderer), with the default item and scale. */
const THROWN_ITEM: Record<string, { item: string; scale: number }> = {
  snowball: { item: "snowball", scale: 0.5 }, egg: { item: "egg", scale: 0.5 }, ender_pearl: { item: "ender_pearl", scale: 0.5 },
  eye_of_ender: { item: "ender_eye", scale: 0.5 }, experience_bottle: { item: "experience_bottle", scale: 0.5 },
  splash_potion: { item: "splash_potion", scale: 0.5 }, lingering_potion: { item: "lingering_potion", scale: 0.5 },
  fireball: { item: "fire_charge", scale: 1.5 }, small_fireball: { item: "fire_charge", scale: 0.375 },
  dragon_fireball: { item: "fire_charge", scale: 1 }, wind_charge: { item: "wind_charge", scale: 0.5 }, breeze_wind_charge: { item: "wind_charge", scale: 0.5 },
  firework_rocket: { item: "firework_rocket", scale: 0.5 },
};

/** Tools and rods use the "handheld" display transforms; other flat items "generated". */
const HANDHELD = /(sword|pickaxe|_axe$|shovel|_hoe$|^stick$|_rod$|^bone$|^trident$|^mace$|_spear$|fishing_rod|on_a_stick)/;

/** Item display transforms (rotation XYZ degrees, translation px, scale), right hand. */
const DISPLAY = {
  block: { first: { r: [0, 45, 0], t: [0, 0, 0], s: 0.4 }, third: { r: [75, 45, 0], t: [0, 2.5, 0], s: 0.375 } },
  handheld: { first: { r: [0, -90, 25], t: [1.13, 3.2, 1.13], s: 0.68 }, third: { r: [0, -90, 55], t: [0, 4, 0.5], s: 0.85 } },
  generated: { first: { r: [0, -90, 25], t: [1.13, 3.2, 1.13], s: 0.68 }, third: { r: [0, 0, 0], t: [0, 3, 1], s: 0.55 } },
} as const;
const display = (d: { r: readonly number[]; t: readonly number[]; s: number }, mirror = false): M4 => {
  const m = mirror ? -1 : 1;
  return chain(T((m * d.t[0]) / 16, d.t[1] / 16, d.t[2] / 16), RX(d.r[0]), RY(m * d.r[1]), RZ(m * d.r[2]), S(d.s));
};
/** A model's display transform (ItemTransform.apply: translation, rotation XYZ, scale; mirrored for a left hand without its own). */
const modelDisplay = (d: Display, mirror: boolean): M4 => {
  const t = d.translation ?? [0, 0, 0], r = d.rotation ?? [0, 0, 0], sc = d.scale ?? [1, 1, 1];
  const m = mirror ? -1 : 1;
  return chain(T((m * t[0]) / 16, t[1] / 16, t[2] / 16), RX(r[0]), RY(m * r[1]), RZ(m * r[2]), S(sc[0], sc[1], sc[2]));
};

const ARMOR_MATERIAL = /^(leather|chainmail|iron|golden|diamond|netherite|copper|turtle)_(helmet|chestplate|leggings|boots)$/;
const ARMOR_MODELS = { head: armorModel("head"), chest: armorModel("chest"), legs: armorModel("legs"), feet: armorModel("feet") };

/** Hitbox size for picking: the look's size (blocks). */
export function entityBox(e: TrackedEntity): { w: number; h: number } {
  if (e.type === "item") return { w: 0.25, h: 0.25 };
  if (e.type.endsWith("item_frame")) return { w: 0.75, h: 0.75 };
  const l = lookFor(e.type);
  return { w: l.width, h: l.height };
}

/** A name label to place over an entity (screen projection happens in the client). */
export interface Label {
  text: string;
  x: number;
  y: number;
  z: number;
}

interface ItemLook {
  vertices: Float32Array;
  texture: WebGLTexture;
  kind: "block" | "handheld" | "generated";
  /**
   * Items the game draws from entity models (shield, chests, banners, heads...): their meshes, one
   * per texture, and the model whose display transforms place them in a hand.
   */
  special?: { parts: Array<{ vertices: Float32Array; texture: WebGLTexture; tint?: [number, number, number, number] }>; model: string };
}

/** Builds and draws the entity layer and the first-person hand. */
export class EntityScene {
  readonly renderer: EntityRenderer;
  /** First-person swing progress 0..1 (0 = idle). */
  private swing = 0;
  private readonly arms = { wide: armModelSpace(false), slim: armModelSpace(true) };
  private readonly panels = new Map<string, Float32Array>();
  private readonly extruded = new Map<string, Float32Array>();
  private readonly blockMeshes = new Map<string, Float32Array>();

  constructor(
    gl: WebGL2RenderingContext,
    private readonly registry: BlockRegistry,
    private readonly items: ItemData,
    private readonly icons: IconSources,
    private readonly textures: { entityTextures: ReadonlySet<string>; variants: Record<string, Record<string, MobVariant>> } | null = null,
  ) {
    this.renderer = new EntityRenderer(gl);
  }

  /** Starts a swing unless one is in progress (holding the button repeats it every 300 ms). */
  startSwing(): void {
    if (this.swing === 0) this.swing = 0.001;
  }

  /** How an item is drawn: a cube for block items, else its icon extruded to 3D. */
  private itemLook(s: ServerSession, stack: ItemStack, holder?: { x: number; z: number; yaw: number }): ItemLook {
    const own = s.itemName(stack) ?? "";
    const p = s.player;
    const name = animatedItemTexture(own, stack, s, holder ?? { x: p.x, z: p.z, yaw: p.yaw }, performance.now());
    const special = this.specialLook(name, stack);
    const def = blockItemDef(name, this.registry, this.items, this.icons.pack);
    if (def) {
      // Every face with its own texture (furnace fronts, grass sides, log ends): a 6-tile atlas.
      let mesh = this.blockMeshes.get(name);
      if (!mesh) this.blockMeshes.set(name, (mesh = boxesMesh(def.shape === "box" ? inventoryBoxes(def.block, def.boxes) : [[0, 0, 0, 16, 16, 16]], true)));
      const texture = this.renderer.pixelTexture(`blockatlas:${def.name}`, 96, 16, () => {
        const out = new Uint8ClampedArray(96 * 16 * 4);
        ATLAS_FACES.forEach((f, tile) => {
          const px = this.icons.blockPixels(def.faceTextures[f] || def.faceTextures[4]);
          for (let y = 0; y < 16; y++) out.set(px.subarray(y * 64, y * 64 + 64), (y * 96 + tile * 16) * 4);
        });
        return out;
      });
      return { vertices: mesh, texture, kind: "block", special };
    }
    const px = () => itemIconPixels(name, this.icons, this.registry, this.items);
    let v = this.extruded.get(name);
    if (!v) this.extruded.set(name, (v = extrudedItem(px())));
    return { vertices: v, texture: this.renderer.pixelTexture(`item:${name}`, 16, 16, px), kind: HANDHELD.test(name) ? "handheld" : "generated", special };
  }

  /** The entity-model meshes of a "special" item (see specialItems.ts), or undefined. */
  private specialLook(name: string, stack: ItemStack): ItemLook["special"] {
    const sp = iconParts(name, stack)?.find((p) => p.kind === "special");
    if (!sp || sp.kind !== "special") return undefined;
    const meshes = specialMeshes(sp.special, sp.transform);
    if (!meshes?.length) return undefined;
    return {
      model: sp.base,
      parts: meshes.map((m) => ({
        vertices: m.verts,
        texture: this.renderer.entityTexture(m.tex, [150, 150, 150], loadEntityImage),
        tint: m.tint === null ? undefined : ([((m.tint >> 16) & 255) / 255, ((m.tint >> 8) & 255) / 255, (m.tint & 255) / 255, 1] as [number, number, number, number]),
      })),
    };
  }

  /**
   * Draws of an item held in a hand: `arm` places the hand (ending where the game applies the
   * item's display transform), `view` picks the display context. Special items use their model's
   * own transforms; the rest the fixed block / handheld / generated ones.
   */
  private heldDraws(it: ItemLook, arm: M4, view: "first" | "third", left: boolean): EntityDraw[] {
    if (it.special) {
      const hd = heldDisplay(it.special.model, view === "first" ? "firstperson" : "thirdperson", left);
      const m = chain(arm, modelDisplay(hd?.d ?? {}, hd?.mirror ?? false));
      return it.special.parts.map((p) => ({ vertices: p.vertices, texture: p.texture, x: 0, y: 0, z: 0, rotY: 0, matrix: m, tint: p.tint }));
    }
    return [{ vertices: it.vertices, texture: it.texture, x: 0, y: 0, z: 0, rotY: 0, matrix: chain(arm, display(DISPLAY[it.kind][view], left)) }];
  }

  private panel(w: number, h: number, depth?: number): Float32Array {
    const k = `${w}x${h}x${depth ?? ""}`;
    let p = this.panels.get(k);
    if (!p) this.panels.set(k, (p = panel(w, h, depth)));
    return p;
  }

  /** Entity draws for the world pass (positions relative to the camera), and name labels. */
  build(
    s: ServerSession,
    cam: { x: number; y: number; z: number; yaw?: number; pitch?: number },
    alpha: number,
    hovered: number | null,
    /** Frustum + occlusion test of a world-space box (WorldRenderer.boxVisible); omitted: all visible. */
    boxVisible?: (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => boolean,
  ): { draws: EntityDraw[]; labels: Label[] } {
    const yr = ((cam.yaw ?? 0) * Math.PI) / 180, pr = ((cam.pitch ?? 0) * Math.PI) / 180;
    const look = cam.yaw === undefined ? null : [-Math.sin(yr) * Math.cos(pr), -Math.sin(pr), Math.cos(yr) * Math.cos(pr)];
    const draws: EntityDraw[] = [];
    const labels: Label[] = [];
    const lerp = (a: number, b: number) => a + (b - a) * alpha;
    for (const e of s.entities.entities.values()) {
      const x = lerp(e.px, e.x) - cam.x, y = lerp(e.py, e.y) - cam.y, z = lerp(e.pz, e.z) - cam.z;
      if (x * x + y * y + z * z > 96 * 96) continue;
      // Behind the camera: skip building the model (leads still need their mob, so keep those).
      if (look && e.leashHolder === null && e.type !== "leash_knot" && x * look[0] + (y + 1) * look[1] + z * look[2] < -3) continue;
      // Outside the view or behind terrain (sections the occlusion walk did not reach). Leashed
      // mobs and knots stay, since the lead between them may still be in view.
      if (boxVisible && e.leashHolder === null && e.type !== "leash_knot") {
        const b = entityBox(e);
        const wx = x + cam.x, wy = y + cam.y, wz = z + cam.z, hw = Math.max(0.5, b.w / 2 + 0.25);
        if (!boxVisible(wx - hw, wy - 0.25, wz - hw, wx + hw, wy + b.h + 0.5, wz + hw)) continue;
      }
      if (e.customName && (e.nameVisible || e.id === hovered)) labels.push({ text: e.customName, x, y: y + entityBox(e).h + 0.5, z });
      else if (e.type === "player") {
        // Players always show their name (tab-list name from Player Info Update), like vanilla.
        const info = s.players.get(e.uuid);
        const name = info?.displayName ?? info?.name;
        if (name) labels.push({ text: name, x, y: y + (e.data.get(6) === 5 ? 1.5 : 1.8) + 0.5, z });
      }
      if (e.type === "item") {
        if (!e.item) continue;
        const it = this.itemLook(s, e.item, { x: e.x, z: e.z, yaw: 0 });
        const t = e.age + alpha;
        const sc = it.kind === "block" ? 0.25 : 0.5;
        draws.push({ vertices: it.vertices, texture: it.texture, x, y: y + sc / 2 + 0.1 + Math.sin(t * 0.1) * 0.05, z, rotY: t * 0.05, scale: sc });
        continue;
      }
      if (e.type === "falling_block") {
        const def = this.registry.tryGet(e.spawnData);
        const tex = def?.faceTextures[4] || def?.faceTextures[3];
        if (tex) draws.push({ vertices: CUBE, texture: this.renderer.pixelTexture(`block:${tex}`, 16, 16, () => this.icons.blockPixels(tex)), x, y: y + 0.5, z, rotY: 0, scale: 0.98 });
        continue;
      }
      if (e.type.endsWith("item_frame")) {
        draws.push(...this.frame(s, e, x, y, z));
        continue;
      }
      if (e.type === "painting") {
        const p = this.painting(s, e, x, y, z);
        if (p) draws.push(...p);
        continue;
      }
      if (e.type === "leash_knot") {
        // Knot entities arrive at the fence's block position; vanilla puts them at (+0.5, +0.375, +0.5),
        // the 8 px knot hanging above that (model origin 1.5 blocks up in model space).
        draws.push(...this.mob(s, e, x + 0.5, y + 0.375 - 1.5, z + 0.5, alpha).map((d) => ({ ...d, light: [x + 0.5, y + 0.5, z + 0.5] as [number, number, number] })));
        continue;
      }
      if (e.type === "experience_orb") {
        draws.push(this.xpOrb(e, x, y, z, cam, alpha));
        continue;
      }
      const thrown = THROWN_ITEM[e.type];
      if (thrown) {
        draws.push(...this.thrownItem(s, e, thrown, x, y, z, cam));
        continue;
      }
      if (NOT_DRAWN.has(e.type)) continue;
      if (e.type === "end_crystal") {
        draws.push(...this.endCrystal(s, e, x, y, z, alpha, cam));
        continue;
      }
      if (e.type === "shulker_bullet") {
        draws.push(...this.shulkerBullet(e, x, y, z, alpha));
        continue;
      }
      draws.push(...this.mob(s, e, x, y, z, alpha));
      if (e.leashHolder !== null) {
        const rope = this.leash(s, e, x, y, z, alpha, cam);
        if (rope) draws.push(rope);
      }
    }
    return { draws, labels };
  }

  /**
   * Hit box for picking. Hanging entities (frames, paintings) arrive at their block position, not
   * their centre: the box is flat against the wall in that block (vanilla HangingEntity bounds).
   */
  private pickBox(s: ServerSession, e: TrackedEntity): [[number, number, number], [number, number, number]] {
    if (e.type.endsWith("item_frame") || e.type === "painting") {
      const dir = this.direction(e);
      const n = DIR_VEC[dir] ?? [0, 0, -1];
      let w = 12 / 16, h = 12 / 16;
      const c = [e.x + 0.5 - n[0] * 0.46875, e.y + 0.5 - n[1] * 0.46875, e.z + 0.5 - n[2] * 0.46875];
      if (e.type === "painting") {
        const variant = e.data.get(9);
        const reg = s.registryData("minecraft:painting_variant");
        const d = typeof variant === "number" ? (reg?.data[variant - 1] as { width?: number; height?: number } | null | undefined) : null;
        w = d?.width ?? 1;
        h = d?.height ?? 1;
        const left = dir === 2 ? [-1, 0] : dir === 3 ? [1, 0] : dir === 4 ? [0, 1] : [0, -1];
        const sx = w % 2 === 0 ? 0.5 : 0;
        c[0] += left[0] * sx;
        c[2] += left[1] * sx;
        c[1] += h % 2 === 0 ? 0.5 : 0;
      }
      const t = 1 / 32;
      // Half extents: thin along the facing axis, w x h in the wall plane (floor/ceiling frames: w x w).
      const hx = n[0] !== 0 ? t : w / 2;
      const hy = n[1] !== 0 ? t : h / 2;
      const hz = n[2] !== 0 ? t : w / 2;
      return [[c[0] - hx, c[1] - hy, c[2] - hz], [c[0] + hx, c[1] + hy, c[2] + hz]];
    }
    const { w, h } = entityBox(e);
    return [[e.x - w / 2, e.y, e.z - w / 2], [e.x + w / 2, e.y + h, e.z + w / 2]];
  }

  /**
   * Lead from a leashed mob to its holder, as vanilla's leash renderer draws it: from the mob's
   * leash offset (eye height, 0.4 x width forward) to the holder's rope position (knot +0.2; a
   * player's hand), 24 segments sagging like dy*f^2, as two crossed 0.025-wide ribbons in
   * alternating browns.
   */
  private leash(s: ServerSession, e: TrackedEntity, x: number, y: number, z: number, alpha: number, cam: { x: number; y: number; z: number }): EntityDraw | null {
    const lerp = (a: number, b: number) => a + (b - a) * alpha;
    let hold: [number, number, number] | null = null;
    const holder = s.entities.entities.get(e.leashHolder!);
    if (holder?.type === "leash_knot") hold = [holder.x + 0.5 - cam.x, holder.y + 0.375 + 0.2 - cam.y, holder.z + 0.5 - cam.z];
    else {
      const self = e.leashHolder === s.entities.selfId;
      const px = self ? s.player.x : holder ? lerp(holder.px, holder.x) : NaN;
      const py = self ? s.player.y : holder ? lerp(holder.py, holder.y) : NaN;
      const pz = self ? s.player.z : holder ? lerp(holder.pz, holder.z) : NaN;
      if (Number.isNaN(px)) return null;
      const yaw = ((self ? s.player.yaw : holder!.yaw) * Math.PI) / 180;
      const height = self ? s.player.height : 1.8;
      // Player.getRopeHoldPosition: (-0.22, height - 1, 0.07) turned by the body yaw (right hand).
      const ox = -0.22, oz = 0.07;
      hold = [px + ox * Math.cos(yaw) - oz * Math.sin(yaw) - cam.x, py + height - 1 - cam.y, pz + ox * Math.sin(yaw) + oz * Math.cos(yaw) - cam.z];
    }
    const look = lookFor(e.type);
    const yaw = ((e.pyaw + wrap(e.yaw - e.pyaw) * alpha) * Math.PI) / 180;
    const fwd = look.width * 0.4;
    const start: [number, number, number] = [x - Math.sin(yaw) * fwd, y + look.height * 0.85, z + Math.cos(yaw) * fwd];
    const dx = hold[0] - start[0], dy = hold[1] - start[1], dz = hold[2] - start[2];
    const k = (0.025 / 2) / Math.max(1e-4, Math.hypot(dx, dz));
    const f4 = dz * k, f5 = dx * k;
    const v: number[] = [];
    const point = (i: number): [number, number, number] => {
      const f = i / 24;
      return [dx * f, dy > 0 ? dy * f * f : dy - dy * (1 - f) * (1 - f), dz * f];
    };
    for (const [w1, w2] of [[0.025, 0.025], [0.025, 0]]) {
      for (let i = 0; i < 24; i++) {
        const a = point(i), b = point(i + 1);
        const u = i % 2 ? 0.75 : 0.25;
        const p1 = [a[0] - f4, a[1] + w2, a[2] + f5], p2 = [a[0] + f4, a[1] + w1 - w2, a[2] - f5];
        const q1 = [b[0] - f4, b[1] + w2, b[2] + f5], q2 = [b[0] + f4, b[1] + w1 - w2, b[2] - f5];
        for (const p of [p1, p2, q2, p1, q2, q1]) v.push(p[0], p[1], p[2], u, 0.5, 1);
      }
    }
    const texture = this.renderer.pixelTexture("lead_rope", 2, 1, () => new Uint8ClampedArray([128, 102, 77, 255, 89, 71, 54, 255]));
    return { vertices: new Float32Array(v), texture, x: start[0], y: start[1], z: start[2], rotY: 0 };
  }

  /** HTTP base of the bridge (skin downloads), set by the game from the bridge URL. */
  skinBase = "";
  private skins = new Map<string, { hash: string; slim: boolean } | null>();
  /** Skin texture hash and arm model from a profile "textures" property (base64 JSON). */
  private profileSkin(textures: string | null): { hash: string; slim: boolean } | null {
    if (!textures || !this.skinBase) return null;
    let v = this.skins.get(textures);
    if (v !== undefined) return v;
    v = null;
    try {
      const j = JSON.parse(atob(textures)) as { textures?: { SKIN?: { url?: string; metadata?: { model?: string } } } };
      const url = j.textures?.SKIN?.url ?? "";
      const m = /\/texture\/([0-9a-f]{20,80})$/.exec(url);
      if (m) v = { hash: m[1], slim: j.textures?.SKIN?.metadata?.model === "slim" };
    } catch {
      /* not a skin property */
    }
    this.skins.set(textures, v);
    return v;
  }

  private images = new Map<string, ImageBitmap | null | "loading">();
  /** An entity image once loaded (null while loading or missing); starts the load. */
  private image(path: string): ImageBitmap | null {
    const v = this.images.get(path);
    if (v === undefined) {
      this.images.set(path, "loading");
      void loadEntityImage(path).then((img) => this.images.set(path, img ?? null));
      return null;
    }
    return v === "loading" ? null : v;
  }

  /**
   * VillagerRenderer layers composed into one texture: the base skin, the biome outfit
   * (villager/type), the profession outfit and, for working villagers, the level badge.
   * Registry orders: VillagerType and VillagerProfession registration order.
   */
  private villagerTexture(e: TrackedEntity): WebGLTexture {
    const d = [...e.data.values()].find((v) => typeof v === "object" && v !== null && "profession" in (v as object)) as { type: number; profession: number; level: number } | undefined;
    const types = ["desert", "jungle", "plains", "savanna", "snow", "swamp", "taiga"];
    const profs = ["none", "armorer", "butcher", "cartographer", "cleric", "farmer", "fisherman", "fletcher", "leatherworker", "librarian", "mason", "nitwit", "shepherd", "toolsmith", "weaponsmith"];
    const levels = ["stone", "iron", "gold", "emerald", "diamond"];
    const type = types[d?.type ?? 2] ?? "plains";
    const prof = profs[d?.profession ?? 0] ?? "none";
    const paths = ["villager/villager", `villager/type/${type}`];
    if (prof !== "none") paths.push(`villager/profession/${prof}`);
    if (prof !== "none" && prof !== "nitwit") paths.push(`villager/profession_level/${levels[Math.max(0, Math.min(4, (d?.level ?? 1) - 1))]}`);
    const imgs = paths.map((p) => this.image(p));
    if (imgs.some((i, k) => i === null && this.images.get(paths[k]) === "loading")) return this.renderer.entityTexture("villager/villager", [150, 110, 90], loadEntityImage);
    return this.renderer.canvasTexture(`villager:${paths.join("+")}`, "1", () => {
      const base = imgs[0];
      const c = document.createElement("canvas");
      c.width = base?.width ?? 64;
      c.height = base?.height ?? 64;
      const g = c.getContext("2d")!;
      g.imageSmoothingEnabled = false;
      for (const img of imgs) if (img) g.drawImage(img, 0, 0, img.width, img.width, 0, 0, c.width, c.width * (img.width / img.width));
      return c;
    });
  }

  private crossMesh: Float32Array | null = null;
  /**
   * MushroomCowMushroomLayer: the mushroom block (two crossed planes) twice on the back and once
   * on the head, with vanilla's offsets and turns (model space: y down, origin 1.5 blocks up).
   */
  private mooshroomMushrooms(e: TrackedEntity, x: number, y: number, z: number, rotY: number, sc: number, pose: Pose): EntityDraw[] {
    if (!this.crossMesh) {
      const v: number[] = [];
      for (const [a, b] of [[[0, 0], [1, 1]], [[0, 1], [1, 0]]]) {
        const quad = [[a[0], 0, a[1], 0, 1], [b[0], 0, b[1], 1, 1], [b[0], 1, b[1], 1, 0], [a[0], 1, a[1], 0, 0]];
        for (const i of [0, 1, 2, 0, 2, 3]) v.push(quad[i][0], quad[i][1], quad[i][2], quad[i][3], quad[i][4], 1);
      }
      this.crossMesh = new Float32Array(v);
    }
    const brown = [...e.data.values()].includes("brown");
    const tex = brown ? "brown_mushroom" : "red_mushroom";
    const texture = this.renderer.pixelTexture(`block:${tex}`, 16, 16, () => this.icons.blockPixels(tex));
    const body = chain(T(x, y, z), RY((rotY * 180) / Math.PI), S(sc), S(-1, -1, 1), T(0, -1.5, 0));
    const block = [S(-1, -1, 1), T(-0.5, -0.5, -0.5)];
    const head = pose.head ?? [0, 0, 0];
    const mats = [
      chain(body, T(0.2, -0.35, 0.5), RY(-48), ...block),
      chain(body, T(0.2, -0.35, 0.5), RY(42), T(0.1, 0, -0.6), RY(-48), ...block),
      chain(body, T(0, 4 / 16, -8 / 16), RZ((head[2] * 180) / Math.PI), RY((head[1] * 180) / Math.PI), RX((head[0] * 180) / Math.PI), T(0, -0.7, -0.2), RY(-78), ...block),
    ];
    return mats.map((matrix) => ({ vertices: this.crossMesh!, texture, x: 0, y: 0, z: 0, rotY: 0, matrix, light: [x, y + 1, z] as [number, number, number] }));
  }

  /**
   * HumanoidModel extras: holding an item raises the arm (ArmPose.ITEM: x * 0.5 - pi/10), the
   * attack swing (setupAttackAnimation, 6 ticks from the Animate packet) and the crouch pose.
   */
  private humanoidPose(pose: Pose, e: TrackedEntity, alpha: number, sneaking: boolean, player: boolean): void {
    const add = (k: keyof Pose & string, v: [number, number, number]) => {
      const cur = (pose as Record<string, [number, number, number] | undefined>)[k] ?? [0, 0, 0];
      (pose as Record<string, [number, number, number]>)[k] = [cur[0] + v[0], cur[1] + v[1], cur[2] + v[2]];
    };
    if (e.equipment.get(0)) {
      const r = pose.armR ?? [0, 0, 0];
      pose.armR = [r[0] * 0.5 - Math.PI / 10, r[1], r[2]];
    }
    const armY = player ? 2 : 2;
    pose.at = {};
    if (e.swingTime > 0) {
      const t = Math.min(1, (6 - e.swingTime + alpha) / 6);
      const bodyY = Math.sin(Math.sqrt(t) * Math.PI * 2) * 0.2;
      add("body", [0, bodyY, 0]);
      pose.at.armR = [-Math.cos(bodyY) * 5, armY, Math.sin(bodyY) * 5];
      pose.at.armL = [Math.cos(bodyY) * 5, armY, -Math.sin(bodyY) * 5];
      add("armL", [bodyY, bodyY, 0]);
      let f = 1 - t;
      f = 1 - f * f * f * f;
      const f1 = Math.sin(f * Math.PI);
      const headX = pose.head?.[0] ?? 0;
      const f2 = Math.sin(t * Math.PI) * -(headX - 0.7) * 0.75;
      add("armR", [-(f1 * 1.2 + f2), bodyY * 2 + bodyY, Math.sin(t * Math.PI) * -0.4]);
    }
    if (sneaking) {
      add("body", [0.5, 0, 0]);
      add("armR", [0.4, 0, 0]);
      add("armL", [0.4, 0, 0]);
      const ar = pose.at.armR ?? [-5, armY, 0], al = pose.at.armL ?? [5, armY, 0];
      pose.at.armR = [ar[0], 5.2, ar[2]];
      pose.at.armL = [al[0], 5.2, al[2]];
      pose.at.legR = [-1.9, 12.2, 4];
      pose.at.legL = [1.9, 12.2, 4];
      pose.at.head = [0, 4.2, 0];
      pose.at.body = [0, 3.2, 0];
    }
  }

  private orbMesh: Float32Array | null = null;
  /**
   * Experience orb (ExperienceOrbRenderer): one 16x16 icon of experience_orb.png by orb size,
   * facing the camera, 0.3 blocks, colour pulsing green-yellow, full bright.
   */
  private xpOrb(e: TrackedEntity, x: number, y: number, z: number, cam: { yaw?: number; pitch?: number }, alpha: number): EntityDraw {
    const value = typeof e.data.get(8) === "number" ? (e.data.get(8) as number) : 1;
    const steps = [2477, 1237, 617, 307, 149, 73, 37, 17, 7, 3];
    const icon = steps.findIndex((v) => value >= v);
    const i = icon < 0 ? 0 : 10 - icon;
    if (!this.orbMesh) this.orbMesh = new Float32Array(0);
    const u0 = (i % 4) / 4, v0 = Math.floor(i / 4) / 4, u1 = u0 + 0.25, v1 = v0 + 0.25;
    const q = [[-0.5, -0.25, u0, v1], [0.5, -0.25, u1, v1], [0.5, 0.75, u1, v0], [-0.5, 0.75, u0, v0]];
    const v: number[] = [];
    for (const k of [0, 1, 2, 0, 2, 3]) v.push(q[k][0], q[k][1], 0, q[k][2], q[k][3], 1);
    const f = (e.age + alpha) / 2;
    const texture = this.renderer.entityTexture("experience/experience_orb", [120, 220, 60], loadEntityImage);
    const tint: [number, number, number, number] = [(Math.sin(f) + 1) * 0.5, 1, (Math.sin(f + 4.1887903) + 1) * 0.1, 1];
    return { vertices: new Float32Array(v), texture, x, y: y + 0.1, z, rotY: Math.PI - ((cam.yaw ?? 0) * Math.PI) / 180, rotX: -((cam.pitch ?? 0) * Math.PI) / 180, scale: 0.3, tint, light: [x, y + 0.5, z] };
  }

  /** Thrown items (ThrownItemRenderer): the item facing the camera (fireballs bigger, full bright). */
  private thrownItem(s: ServerSession, e: TrackedEntity, fallback: { item: string; scale: number }, x: number, y: number, z: number, cam: { yaw?: number; pitch?: number }): EntityDraw[] {
    const stack = (e.data.get(8) as ItemStack | null | undefined) ?? null;
    const id = stack?.item ?? this.items.itemNames.indexOf(`minecraft:${fallback.item}`);
    if (id < 0) return [];
    const look = this.itemLook(s, stack ?? { item: id, count: 1, components: {}, removed: [] });
    return [{ vertices: look.vertices, texture: look.texture, x, y: y + 0.125, z, rotY: Math.PI - ((cam.yaw ?? 0) * Math.PI) / 180 + Math.PI, rotX: ((cam.pitch ?? 0) * Math.PI) / 180, scale: fallback.scale, light: [x, y + 0.25, z] }];
  }

  private direction(e: TrackedEntity): number {
    const d = e.data.get(8);
    return typeof d === "number" ? d : e.spawnData;
  }

  private frame(s: ServerSession, e: TrackedEntity, x: number, y: number, z: number): EntityDraw[] {
    const dir = this.direction(e);
    const n = DIR_VEC[dir] ?? [0, 0, -1];
    const rotY = DIR_ROT[dir] ?? 0;
    const rotX = dir === 1 ? -Math.PI / 2 : dir === 0 ? Math.PI / 2 : 0;
    const name = e.type === "glow_item_frame" ? "glow_item_frame" : "item_frame";
    const wood = this.renderer.pixelTexture(`block:${name}`, 16, 16, () => this.icons.blockPixels(name));
    // Hanging entities are spawned at their block position: the frame sits in that block's centre,
    // pulled back against the wall (1/16 thick, 0.46875 from the centre).
    const cx = x + 0.5, cy = y + 0.5, cz = z + 0.5;
    const birch = this.renderer.pixelTexture("block:birch_planks", 16, 16, () => this.icons.blockPixels("birch_planks"));
    // Vanilla frame: the frame texture as the back (10x10 px), birch planks as the border.
    const out: EntityDraw[] = [
      { vertices: this.panelSplit(10 / 16, 10 / 16).front, texture: wood, x: cx - n[0] * 0.46875, y: cy - n[1] * 0.46875, z: cz - n[2] * 0.46875, rotY, rotX },
      { vertices: this.panelSplit(10 / 16, 10 / 16).rest, texture: birch, x: cx - n[0] * 0.46875, y: cy - n[1] * 0.46875, z: cz - n[2] * 0.46875, rotY, rotX },
      { vertices: this.panel(12 / 16, 12 / 16), texture: birch, x: cx - n[0] * 0.4725, y: cy - n[1] * 0.4725, z: cz - n[2] * 0.4725, rotY, rotX },
    ];
    if (e.item) {
      const rot = e.data.get(10);
      const it = this.itemLook(s, e.item, { x: e.x + 0.5, z: e.z + 0.5, yaw: frameRotation(dir, typeof rot === "number" ? rot : 0) });
      const off = 0.46875 - (it.kind === "block" ? 0.14 : 0.06);
      // The frame's item rotation (0-7) turns it about the frame's normal, 45 degrees a step.
      const fm = chain(T(cx - n[0] * off, cy - n[1] * off, cz - n[2] * off), RY(((rotY + Math.PI) * 180) / Math.PI), RX((rotX * 180) / Math.PI), RZ((typeof rot === "number" ? rot : 0) * -45), S(it.kind === "block" ? 0.25 : 0.5));
      out.push({ vertices: it.vertices, texture: it.texture, x: 0, y: 0, z: 0, rotY: 0, matrix: fm, light: [cx, cy, cz] });
    }
    return out;
  }

  private parts = new Map<string, { front: Float32Array; rest: Float32Array }>();
  private panelSplit(w: number, h: number): { front: Float32Array; rest: Float32Array } {
    const k = `${w}x${h}`;
    let p = this.parts.get(k);
    if (!p) this.parts.set(k, (p = panelParts(w, h)));
    return p;
  }

  private painting(s: ServerSession, e: TrackedEntity, x: number, y: number, z: number): EntityDraw[] | null {
    const variant = e.data.get(9);
    const reg = s.registryData("minecraft:painting_variant");
    if (typeof variant !== "number" || !reg) return null;
    // Holder encoding: registry id + 1 (0 would be an inline definition).
    const idx = variant - 1;
    const data = reg.data[idx] as { asset_id?: string; width?: number; height?: number } | null | undefined;
    const asset = (data?.asset_id ?? reg.names[idx] ?? "").replace(/^minecraft:/, "");
    if (!asset) return null;
    const w = data?.width ?? 1, h = data?.height ?? 1;
    const dir = this.direction(e);
    const n = DIR_VEC[dir] ?? [0, 0, -1];
    const left = dir === 2 ? [-1, 0] : dir === 3 ? [1, 0] : dir === 4 ? [0, 1] : [0, -1];
    const sx = w % 2 === 0 ? 0.5 : 0, sy = h % 2 === 0 ? 0.5 : 0;
    const texture = this.renderer.imageTexture(`painting:${asset}`, `/textures/painting/${asset}.png`, loadImage, [120, 100, 80]);
    // Picture on the front; sides and back with the painting back texture (vanilla PaintingRenderer).
    const parts = this.panelSplit(w, h);
    const back = this.renderer.imageTexture("painting:back", "/textures/painting/back.png", loadImage, [120, 100, 80]);
    const at = { x: x + 0.5 - n[0] * 0.46875 + left[0] * sx, y: y + 0.5 + sy, z: z + 0.5 - n[2] * 0.46875 + left[1] * sx, rotY: DIR_ROT[dir] ?? 0 };
    return [{ vertices: parts.front, texture, ...at }, { vertices: parts.rest, texture: back, ...at }];
  }

  private crystalParts: { glass: Float32Array; base: Float32Array } | null = null;

  /**
   * End crystal (EndCrystalRenderer): the base on the ground (if shown, data 9) and the glass
   * cubes, 2x size, spinning 3 degrees per tick and bobbing; a beam to its target (data 8) when it
   * heals the dragon.
   */
  private endCrystal(s: ServerSession, e: TrackedEntity, x: number, y: number, z: number, alpha: number, cam: { x: number; y: number; z: number }): EntityDraw[] {
    const m = MODELS["layer:end_crystal#main"];
    if (!m) return [];
    if (!this.crystalParts) {
      const glass = m.parts.find((p) => p.children?.length) ?? m.parts[0];
      const base = m.parts.find((p) => p !== glass);
      this.crystalParts = {
        glass: buildModel({ ...m, parts: [{ ...glass, at: [0, 0, 0] }] }),
        base: base ? buildModel({ ...m, parts: [{ ...base, at: [0, 0, 0] }] }) : new Float32Array(0),
      };
    }
    const tex = this.renderer.entityTexture("end_crystal/end_crystal", [200, 120, 200], loadEntityImage);
    const t = e.age + alpha;
    let g = Math.sin(t * 0.2) / 2 + 0.5;
    g = (g * g + g) * 0.4 - 1.4;
    const out: EntityDraw[] = [];
    // buildModel applies the living-entity flip (y down, feet at 24 px); the crystal renderer does
    // not, so undo it: S(-1, -1, 1) T(0, -1.5, 0) gives model pixels / 16 again.
    const unflip = chain(S(-2, -2, 2), T(0, -1.5, 0));
    if (e.data.get(9) !== false && this.crystalParts.base.length) out.push({ vertices: this.crystalParts.base, texture: tex, x: 0, y: 0, z: 0, rotY: 0, matrix: chain(T(x, y, z), unflip), light: [x, y + 0.5, z] });
    out.push({ vertices: this.crystalParts.glass, texture: tex, x: 0, y: 0, z: 0, rotY: 0, matrix: chain(T(x, y + 2 + g, z), RY(t * 3), RX(60), RZ(45), unflip), light: [x, y + 1, z] });
    // Healing beam (EnderDragonRenderer.renderCrystalBeams) towards the target block.
    const target = e.data.get(8) as { x: number; y: number; z: number } | null | undefined;
    if (target) {
      const tx = target.x + 0.5 - cam.x, ty = target.y + 0.5 - cam.y, tz = target.z + 0.5 - cam.z;
      const fx = x, fy = y + 2 + g, fz = z;
      const dx = tx - fx, dy = ty - fy, dz = tz - fz, len = Math.hypot(dx, dy, dz);
      if (len > 0.01) {
        const key = `beam:${len.toFixed(1)}`;
        let v = this.panels.get(key);
        if (!v) this.panels.set(key, (v = panel(0.3, len, 0.3)));
        const beam = this.renderer.entityTexture("end_crystal/end_crystal_beam", [220, 160, 220], loadEntityImage);
        const yaw = Math.atan2(dx, dz) * (180 / Math.PI), pitch = Math.acos(Math.max(-1, Math.min(1, dy / len))) * (180 / Math.PI);
        // The panel stands along +y, centred: turn it onto the crystal-to-target line.
        out.push({ vertices: v, texture: beam, x: 0, y: 0, z: 0, rotY: 0, matrix: chain(T(fx, fy, fz), RY(yaw), RX(pitch), T(0, len / 2, 0)), light: [fx, fy, fz] });
      }
    }
    return out;
  }

  /** Shulker bullet (ShulkerBulletRenderer): the game's model with the spark texture, spinning, plus a larger translucent copy. */
  private shulkerBullet(e: TrackedEntity, x: number, y: number, z: number, alpha: number): EntityDraw[] {
    const m = MODELS["layer:shulker_bullet#main"];
    if (!m) return [];
    const v = (this.panels.get("shulker_bullet") ?? (this.panels.set("shulker_bullet", buildModel(m)), this.panels.get("shulker_bullet")))!;
    const tex = this.renderer.entityTexture("shulker/spark", [230, 230, 200], loadEntityImage);
    const t = e.age + alpha;
    const spin = chain(RY(Math.sin(t * 0.1) * 180), RX(Math.cos(t * 0.1) * 180), RZ(Math.sin(t * 0.15) * 360));
    // The model is centred 24 px above its origin in model space: drop it onto the entity centre.
    return [
      { vertices: v, texture: tex, x: 0, y: 0, z: 0, rotY: 0, matrix: chain(T(x, y + 0.15, z), spin, S(-0.5, -0.5, 0.5), T(0, -1.5, 0)), light: [x, y, z] },
      { vertices: v, texture: tex, x: 0, y: 0, z: 0, rotY: 0, matrix: chain(T(x, y + 0.15, z), spin, S(-0.75, -0.75, 0.75), T(0, -1.5, 0)), tint: [1, 1, 1, 0.15], light: [x, y, z] },
    ];
  }

  /** Texture path of a mob's registry variant (cat_tabby, wolf_tame, ...), or null. */
  private variantTexture(s: ServerSession, e: TrackedEntity, baby: boolean): string | null {
    const vd = VARIANT_DATA[e.type];
    if (!vd || !this.textures) return null;
    const id = e.data.get(vd[0]);
    const name = typeof id === "number" ? s.registryData(`minecraft:${vd[1]}`)?.names[id] : undefined;
    const v = name ? this.textures.variants[vd[1]]?.[name.replace(/^minecraft:/, "")] : undefined;
    if (!v) return null;
    let asset = baby ? (v.baby ?? v.asset) : v.asset;
    if (v.assets) {
      // Wolves: wild / tame (TamableAnimal flags data 18, bit 4) / angry.
      const flags = e.data.get(18);
      const kind = typeof flags === "number" && flags & 4 ? "tame" : "wild";
      asset = (baby ? v.babyAssets?.[kind] : undefined) ?? v.assets[kind];
    }
    const path = asset?.replace(/^minecraft:entity\//, "");
    return path && this.textures.entityTextures.has(path) ? path : null;
  }

  private mob(s: ServerSession, e: TrackedEntity, x: number, y: number, z: number, alpha: number): EntityDraw[] {
    const look = lookFor(e.type);
    let texPath = look.texture;
    let modelName = look.model;
    let skinTexture: WebGLTexture | null = null;
    if (e.type === "player") {
      const skin = defaultSkin(e.uuid);
      texPath = skin.texture;
      modelName = skin.slim ? "player_slim" : "player";
      // A skin sent by the server (profile "textures" property, e.g. SkinsRestorer) via the bridge.
      const real = this.profileSkin(s.players.get(e.uuid)?.textures ?? null);
      if (real) {
        skinTexture = this.renderer.imageTexture(`skin:${real.hash}`, `${this.skinBase}/skin/${real.hash}`, loadImage, [200, 160, 130]);
        modelName = real.slim ? "player_slim" : "player";
      }
    }
    // Animated or state-dependent models and variant textures.
    let model = MODELS[modelName] ?? MODELS.box;
    const babyModel = isBaby(e) && !!look.baby && !!MODELS[look.baby];
    if (babyModel) model = MODELS[look.baby!];
    if (e.type === "blaze") model = blazeModel(e.age + alpha);
    if (e.type === "shulker") {
      const peek = typeof e.data.get(17) === "number" ? (e.data.get(17) as number) / 100 : 0;
      model = shulkerModel(peek, e.age + alpha);
      const color = e.data.get(18);
      if (typeof color === "number" && color < 16) texPath = `shulker/shulker_${DYE_NAMES[color]}`;
    }
    if (e.type === "axolotl") {
      const v = e.data.get(18); // Axolotl.DATA_VARIANT (26.3)
      texPath = `axolotl/axolotl_${["lucy", "wild", "gold", "cyan", "blue"][typeof v === "number" ? v : 0] ?? "lucy"}`;
    }
    if (e.type === "horse") {
      // Horse variant (data 19, int): colour in the low byte, markings in the next.
      const v = e.data.get(19);
      if (typeof v === "number") texPath = `horse/horse_${["white", "creamy", "chestnut", "brown", "black", "gray", "darkbrown"][v & 255] ?? "brown"}`;
    }
    // Variants from the game's registries (cat, wolf, pig, cow, chicken, frog, zombie nautilus).
    const baby = isBaby(e);
    // Baby textures are laid out for the baby models, so they go together.
    const babyTex = baby && babyModel;
    const vt = this.variantTexture(s, e, babyTex);
    if (vt) texPath = vt;
    else if (babyTex && texPath && this.textures?.entityTextures.has(`${texPath}_baby`)) texPath = `${texPath}_baby`;
    // Body rotation computed client-side (LivingEntity.tickHeadTurn); the head turns relative to it.
    const yaw = e.pbodyYaw + wrap(e.bodyYaw - e.pbodyYaw) * alpha;
    const headYaw = e.pheadYaw + wrap(e.headYaw - e.pheadYaw) * alpha;
    const armsForward = /^(zombie|husk|drowned|zombie_villager|zombified_piglin)$/.test(e.type);
    // Limb phase and amount interpolated between ticks (vanilla: position - speed * (1 - partial), lerp(partial, speedOld, speed)).
    const limbAmount = e.pwalkSpeed + (e.walkSpeed - e.pwalkSpeed) * alpha;
    const limbPos = e.walkDist - e.walkSpeed * (1 - alpha);
    const pose = poseFor(limbPos, limbAmount, wrap(headYaw - yaw), e.pitch, e.age + alpha, { armsForward });
    if (e.type === "enderman") {
      // EndermanModel: limb swing halved and clamped to +-0.4.
      for (const k of ["armR", "armL", "legR", "legL"] as const) {
        const r = pose[k];
        if (r) pose[k] = [Math.max(-0.4, Math.min(0.4, r[0] * 0.5)), r[1], r[2]];
      }
    }
    const sneaking = e.data.get(6) === 5;
    const humanoidModel = /^(player|player_slim|zombie|skeleton|illager|biped32)$/.test(modelName);
    if (humanoidModel) this.humanoidPose(pose, e, alpha, sneaking, modelName.startsWith("player"));
    const yy = y - (sneaking && humanoidModel ? 0.125 : 0);
    const tint: [number, number, number, number] | undefined = e.hurtTime > 0 ? [1, 0.45, 0.45, 1] : undefined;
    const texture = skinTexture ?? (e.type === "villager" ? this.villagerTexture(e) : this.renderer.entityTexture(texPath, look.color, loadEntityImage));
    let rotY = Math.PI - yaw * D2R;
    if (e.type === "ender_dragon") {
      // EnderDragonRenderer turns by -yRot (the model faces the other way from other mobs); its
      // wings follow flapTime (EnderDragonModel.setupAnim), legs and head keep their model pose.
      rotY = -(e.pyaw + wrap(e.yaw - e.pyaw) * alpha) * D2R;
      const f = ((e.pflap ?? 0) + ((e.flap ?? 0) - (e.pflap ?? 0)) * alpha) * Math.PI * 2;
      const wx = 0.125 - Math.cos(f) * 0.2, wz = (Math.sin(f) + 0.125) * 0.8;
      pose.wingL = [wx, -0.25, -wz];
      pose.wingR = [wx, 0.25, wz];
      for (const k of ["head", "legFR", "legFL", "legBR", "legBL"] as const) pose[k] = [0, 0, 0];
    }
    const draws: EntityDraw[] = [{ vertices: buildModel(model, pose, look), texture, x, y: yy, z, rotY, tint }];
    const layer = (m: EntityModel, tex: WebGLTexture, t?: [number, number, number, number]) =>
      draws.push({ vertices: buildModel(m, pose, look), texture: tex, x, y: yy, z, rotY, tint: t ?? tint });
    if (look.outer) {
      const outer = MODELS[look.outer.model];
      if (outer) layer(outer, this.renderer.entityTexture(look.outer.texture, look.color, loadEntityImage), [1, 1, 1, 0.6]);
    }
    if (e.type === "sheep") {
      // Sheep data byte (index 18 in 26.3): colour in the low 4 bits, 0x10 = sheared.
      const b = e.data.get(18);
      const wool = typeof b === "number" ? b : 0;
      if (!(wool & 0x10)) {
        const c = DYE_RGB[wool & 15] ?? DYE_RGB[0];
        layer(MODELS.sheep_wool, this.renderer.entityTexture("sheep/sheep_wool", [230, 230, 230], loadEntityImage), [c[0] / 255, c[1] / 255, c[2] / 255, 1]);
      }
    }
    const humanoid = /^(player|player_slim|zombie|skeleton|illager|biped32)$/.test(modelName);
    if (humanoid) {
      // Armour: equipment slots 5 head, 4 chest, 3 legs, 2 feet.
      for (const [slot, part] of [[5, "head"], [4, "chest"], [3, "legs"], [2, "feet"]] as const) {
        const st = e.equipment.get(slot);
        const m = st ? ARMOR_MATERIAL.exec(s.itemName(st) ?? "") : null;
        if (!m) continue;
        const material = m[1] === "golden" ? "gold" : m[1] === "turtle" ? "turtle_scute" : m[1];
        const dir = part === "legs" ? "humanoid_leggings" : "humanoid";
        const tint2: [number, number, number, number] | undefined = material === "leather" ? [0.63, 0.4, 0.25, 1] : tint;
        layer(ARMOR_MODELS[part], this.renderer.entityTexture(`equipment/${dir}/${material}`, [150, 150, 150], loadEntityImage), tint2);
      }
      // Held items: main hand (equipment slot 0) on the right arm, off hand (slot 1) on the left,
      // placed like ItemInHandLayer (arm pivot, arm rotation, then the item's display transform).
      for (const [slot, left] of [[0, false], [1, true]] as const) {
        const held = e.equipment.get(slot);
        if (!held) continue;
        const it = this.itemLook(s, held, { x: e.x, z: e.z, yaw: e.yaw });
        const sc = look.scale ?? 1;
        const arm = (left ? pose.armL : pose.armR) ?? [0, 0, 0];
        const side = left ? -1 : 1;
        const body = chain(T(x, yy, z), RY((rotY * 180) / Math.PI), S(sc), S(-1, -1, 1), T(0, -1.5, 0));
        const hand = chain(body, T((side * -5) / 16, 2 / 16, 0), RZ((arm[2] * 180) / Math.PI), RY((arm[1] * 180) / Math.PI), RX((arm[0] * 180) / Math.PI), RX(-90), RY(180), T(side / 16, 0.125, -0.625));
        draws.push(...this.heldDraws(it, hand, "third", left));
      }
    }
    if (e.type === "iron_golem") {
      // IronGolemCrackinessLayer: cracks by health (data 9) out of 100: < 25% high, < 50% medium, < 75% low.
      const hp = typeof e.data.get(9) === "number" ? (e.data.get(9) as number) / 100 : 1;
      const level = hp < 0.25 ? "high" : hp < 0.5 ? "medium" : hp < 0.75 ? "low" : null;
      if (level) layer(model, this.renderer.entityTexture(`iron_golem/iron_golem_crackiness_${level}`, [150, 150, 150], loadEntityImage));
    }
    // Saddles (equipment slot 7 in 26.x) drawn with the game's "<type>#saddle" layer when it exists.
    if (e.equipment.get(7)) {
      const saddle = MODELS[`layer:${e.type}#saddle`];
      const tex = `equipment/${e.type}_saddle/saddle`;
      if (saddle && this.textures?.entityTextures.has(tex)) layer(saddle, this.renderer.entityTexture(tex, [120, 80, 40], loadEntityImage));
    }
    if (e.type === "mooshroom") draws.push(...this.mooshroomMushrooms(e, x, yy, z, rotY, look.scale ?? 1, pose));
    if (e.type === "shulker") {
      // ShulkerRenderer.setupRotations: body turned by -bodyRot, then about the block centre to the
      // attach face (data 16) via Direction.getRotation of its opposite.
      const att = e.data.get(16);
      const R = [ident(), RX(180), RX(90), chain(RX(90), RZ(180)), chain(RX(90), RZ(-90)), chain(RX(90), RZ(90))][typeof att === "number" ? att : 0] ?? ident();
      for (const d of draws) {
        if (d.matrix) continue;
        d.matrix = chain(T(d.x, d.y, d.z), RY(-yaw), T(0, 0.5, 0), R, T(0, -0.5, 0), S(d.scale ?? 1));
        d.light ??= [x, yy + 0.5, z];
      }
    }
    // Babies, slime sizes and the slime squish: scale every draw about the entity's feet.
    const size = sizeOf(e);
    if (size.xz !== 1 || size.y !== 1) {
      const about = chain(T(x, yy, z), S(size.xz, size.y, size.xz), T(-x, -yy, -z));
      for (const d of draws) {
        d.matrix = chain(about, d.matrix ?? chain(T(d.x, d.y, d.z), RY((d.rotY * 180) / Math.PI), RX(((d.rotX ?? 0) * 180) / Math.PI), S(d.scale ?? 1)));
        d.light ??= [x, y + 0.5 * size.y, z];
      }
    }
    // Burning (shared flags bit 0): flames around the mob (EntityRenderDispatcher.renderFlame), facing the camera.
    const flags = e.data.get(0);
    if (typeof flags === "number" && flags & 1) {
      const w = look.width * size.xz * 1.4, h = look.height * size.y * 1.2;
      const fire = this.renderer.pixelTexture("block:fire_0", 16, 16, () => this.icons.blockPixels("fire_0"));
      const key = `fire:${w.toFixed(2)}x${h.toFixed(2)}`;
      let v = this.panels.get(key);
      if (!v) this.panels.set(key, (v = panel(w, h, 0.01)));
      draws.push({ vertices: v, texture: fire, x, y: yy + h / 2 - 0.1, z, rotY: Math.atan2(x, z), light: [x, yy + 0.5, z] });
    }
    if (e.type === "creeper" && (e.swell > 0 || e.pswell > 0)) {
      // CreeperRenderer: swelling f = lerp(swell) / (30 - 2); body scaled (1 + f^3 0.4) wide and
      // (1 + f^3 0.1) tall with a fast wobble; white overlay clamp(f, 0.5, 1) on every other 0.1 of f.
      const f0 = (e.pswell + (e.swell - e.pswell) * alpha) / 28;
      const wobble = 1 + Math.sin(f0 * 100) * f0 * 0.01;
      const f3 = Math.pow(Math.max(0, Math.min(1, f0)), 3);
      const sxz = (1 + f3 * 0.4) * wobble, sy = (1 + f3 * 0.1) / wobble;
      const flash = Math.floor(f0 * 10) % 2 === 0 ? 0 : Math.max(0.5, Math.min(1, f0));
      for (const d of draws) {
        if (!d.matrix) d.matrix = chain(T(d.x, d.y, d.z), RY((d.rotY * 180) / Math.PI), S(sxz * (d.scale ?? 1), sy * (d.scale ?? 1), sxz * (d.scale ?? 1)));
        d.overlay = [1, 1, 1, flash];
        d.light ??= [x, y + 1, z];
      }
    }
    return draws;
  }

  /**
   * Sign text panels: four lines on a canvas texture, placed just in front of each sign board
   * (wall signs by facing, standing signs by rotation). Hanging signs are not covered yet.
   */
  /**
   * Food cooking on campfires (CampfireRenderer): slot i lies flat at height 0.4492, turned to
   * direction (i + facing) of the four sides, moved 0.3125 out, at 0.375 scale.
   */
  campfireItems(s: ServerSession, blockAt: (x: number, y: number, z: number) => number, cam: { x: number; y: number; z: number }): EntityDraw[] {
    const out: EntityDraw[] = [];
    const yRot2D = [0, 90, 180, 270]; // 2D data value order S, W, N, E -> Direction.toYRot
    const facing2D: Record<string, number> = { south: 0, west: 1, north: 2, east: 3 };
    for (const [key, items] of s.campfires) {
      const [bx, by, bz] = key.split(",").map(Number);
      const def = this.registry.tryGet(blockAt(bx, by, bz));
      if (!def || !/campfire$/.test(def.block)) continue;
      const dx = bx + 0.5 - cam.x, dy = by - cam.y, dz = bz + 0.5 - cam.z;
      if (dx * dx + dy * dy + dz * dz > 48 * 48) continue;
      const f = facing2D[def.properties?.facing ?? "north"] ?? 2;
      for (const it of items) {
        const id = this.items.itemNames.indexOf(`minecraft:${it.name}`);
        if (id < 0) continue;
        const look = this.itemLook(s, { item: id, count: 1, components: {}, removed: [] });
        const dir = (it.slot + f) % 4;
        const m = chain(T(bx + 0.5 - cam.x, by + 0.44921875 - cam.y, bz + 0.5 - cam.z), RY(-yRot2D[dir]), RX(90), T(-0.3125, -0.3125, 0), S(0.375));
        out.push({ vertices: look.vertices, texture: look.texture, x: 0, y: 0, z: 0, rotY: 0, matrix: m, light: [dx, dy + 0.5, dz] });
      }
    }
    return out;
  }

  signs(s: ServerSession, blockAt: (x: number, y: number, z: number) => number, cam: { x: number; y: number; z: number }): EntityDraw[] {
    const out: EntityDraw[] = [];
    for (const [key, sign] of s.signs) {
      if (!sign.lines.some((l) => l.trim())) continue;
      const [bx, by, bz] = key.split(",").map(Number);
      const dx = bx + 0.5 - cam.x, dy = by - cam.y, dz = bz + 0.5 - cam.z;
      if (dx * dx + dy * dy + dz * dz > 32 * 32) continue;
      const def = this.registry.tryGet(blockAt(bx, by, bz));
      if (!def || def.block.endsWith("hanging_sign") || !def.block.endsWith("_sign")) continue;
      let facing: string;
      let off: number;
      let cy: number;
      if (def.block.endsWith("_wall_sign")) {
        facing = def.properties?.facing ?? "north";
        off = -(0.375 - 0.005);
        cy = 0.5;
      } else {
        facing = ["south", "west", "north", "east"][Math.round(Number(def.properties?.rotation ?? 0) / 4) % 4];
        off = 1 / 16 + 0.005;
        cy = 12.5 / 16;
      }
      const n = { north: [0, -1], south: [0, 1], west: [-1, 0], east: [1, 0] }[facing as "north"] ?? [0, -1];
      const rot = { north: 0, south: Math.PI, west: Math.PI / 2, east: -Math.PI / 2 }[facing as "north"] ?? 0;
      const version = `${sign.color}|${sign.lines.join("|")}|${font.ready}`;
      const texture = this.renderer.canvasTexture(`sign:${key}`, version, () => signCanvas(sign.lines, sign.color));
      out.push({ vertices: this.panel(1, 0.5, 0.001), texture, x: dx + n[0] * off, y: dy + cy, z: dz + n[1] * off, rotY: rot });
    }
    return out;
  }

  /** Right-hand pose for the given model (used by the inventory preview). */
  static restPose(): Pose {
    return poseFor(0, 0, 0, 0, 0);
  }

  /** First-person hand or held item, with the vanilla arm/item transforms (view space). */
  firstPerson(s: ServerSession, dtMs: number): EntityDraw[] {
    if (this.swing > 0) {
      this.swing += dtMs / 300;
      if (this.swing >= 1) this.swing = 0;
    }
    const sw = this.swing;
    const sq = Math.sqrt(sw);
    const held = s.heldItem;
    // Off hand (ItemInHandRenderer with the left arm): mirrored arm transform, no swing.
    const off = s.offhandItem;
    const offDraws: EntityDraw[] = off ? this.heldDraws(this.itemLook(s, off), T(-0.56, -0.52, -0.72), "first", true) : [];
    if (!held) {
      const own = defaultSkin(s.profileUuid ?? "00000000-0000-0000-0000-000000000000");
      const texture = this.renderer.entityTexture(own.texture, [200, 160, 130], loadEntityImage);
      const f2 = -0.3 * Math.sin(sq * Math.PI), f3 = 0.4 * Math.sin(sq * Math.PI * 2), f4 = -0.4 * Math.sin(sw * Math.PI);
      const f5 = Math.sin(sw * sw * Math.PI), f6 = Math.sin(sq * Math.PI);
      const m = chain(T(f2 + 0.64, f3 - 0.6, f4 - 0.72), RY(45), RY(f6 * 70), RZ(f5 * -20), T(-1, 3.6, 3.5), RZ(120), RX(200), RY(-135), T(5.6, 0, 0));
      return [{ vertices: own.slim ? this.arms.slim : this.arms.wide, texture, x: 0, y: 0, z: 0, rotY: 0, matrix: m }, ...offDraws];
    }
    const it = this.itemLook(s, held);
    if (s.usingTicks >= 0) {
      const name = s.itemName(held) ?? "";
      if (!/^(bow|crossbow|trident|shield|spyglass|goat_horn|brush)$/.test(name)) {
        // ItemInHandRenderer.applyEatTransform then applyItemArmTransform (right arm).
        const duration = name === "dried_kelp" ? 16 : 32;
        const f = duration - s.usingTicks - dtMs / 50 + 1;
        const f1 = Math.max(0, f / duration);
        const ms: Float32Array[] = [];
        if (f1 < 0.8) ms.push(T(0, Math.abs(Math.cos((f / 4) * Math.PI) * 0.1), 0));
        const f3 = 1 - Math.pow(f1, 27);
        ms.push(T(f3 * 0.6, f3 * -0.5, 0), RY(f3 * 90), RX(f3 * 10), RZ(f3 * 30), T(0.56, -0.52, -0.72));
        return [...this.heldDraws(it, chain(...ms), "first", false), ...offDraws];
      }
    }
    const a = -0.4 * Math.sin(sq * Math.PI), b = 0.2 * Math.sin(sq * Math.PI * 2), c = -0.2 * Math.sin(sw * Math.PI);
    const f = Math.sin(sw * sw * Math.PI), f1 = Math.sin(sq * Math.PI);
    const m = chain(T(a, b, c), T(0.56, -0.52, -0.72), RY(45 + f * -20), RZ(f1 * -20), RX(f1 * -80), RY(-45));
    return [...this.heldDraws(it, m, "first", false), ...offDraws];
  }

  /**
   * Entity under the crosshair within `reach` blocks (ray vs. each entity's box), with its
   * distance, or null. Items, orbs and markers are skipped when attacking.
   */
  pick(s: ServerSession, eye: [number, number, number], dir: [number, number, number], reach: number, _attackable = true): { id: number; dist: number } | null {
    let best: { id: number; dist: number } | null = null;
    for (const e of s.entities.entities.values()) {
      // Vanilla isPickable: items, orbs, projectiles, markers and falling blocks never take clicks.
      if (NOT_PICKABLE.test(e.type) || e.pickup) continue;
      const [min, max] = this.pickBox(s, e);
      const t = rayBox(eye, dir, min, max);
      if (t !== null && t <= reach && (!best || t < best.dist)) best = { id: e.id, dist: t };
    }
    return best;
  }
}

const NOT_PICKABLE = /^(item|experience_orb|marker|falling_block|area_effect_cloud|arrow|spectral_arrow|trident|snowball|egg|ender_pearl|experience_bottle|splash_potion|lingering_potion|potion|llama_spit|wind_charge|breeze_wind_charge|firework_rocket|fishing_bobber|eye_of_ender|evoker_fangs|lightning_bolt|block_display|item_display|text_display)$/;

/** Ray/box intersection distance (slab method), or null. */
function rayBox(o: [number, number, number], d: [number, number, number], min: [number, number, number], max: [number, number, number]): number | null {
  let t0 = 0, t1 = Infinity;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) < 1e-9) {
      if (o[i] < min[i] || o[i] > max[i]) return null;
      continue;
    }
    let a = (min[i] - o[i]) / d[i], b = (max[i] - o[i]) / d[i];
    if (a > b) [a, b] = [b, a];
    t0 = Math.max(t0, a);
    t1 = Math.min(t1, b);
    if (t0 > t1) return null;
  }
  return t0;
}

const DYE_NAMES = ["white", "orange", "magenta", "light_blue", "yellow", "lime", "pink", "gray", "light_gray", "cyan", "purple", "blue", "brown", "green", "red", "black"];

const DYE_HEX: Record<string, string> = {
  white: "#ffffff", orange: "#ff681f", magenta: "#ff00ff", light_blue: "#9ac0cd", yellow: "#ffff00", lime: "#bfff00",
  pink: "#ff69b4", gray: "#808080", light_gray: "#d3d3d3", cyan: "#00ffff", purple: "#a020f0", blue: "#0000ff",
  brown: "#8b4513", green: "#00ff00", red: "#ff0000", black: "#000000",
};

/** Sign text canvas: 4 centred lines, transparent background. */
function signCanvas(lines: string[], color: string): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = 192;
  c.height = 96;
  const g = c.getContext("2d")!;
  g.imageSmoothingEnabled = false;
  // Vanilla sign text: game font, centred, 10 px per line, 90 px wide (here 2 canvas px per font px).
  lines.slice(0, 4).forEach((l, i) => {
    const w = font.width(l, 2);
    font.draw(g, l, Math.round(96 - w / 2), 8 + i * 20, DYE_HEX[color] ?? "#000000", { shadow: false, scale: 2 });
  });
  return c;
}

function wrap(a: number): number {
  a %= 360;
  if (a >= 180) a -= 360;
  if (a < -180) a += 360;
  return a;
}
