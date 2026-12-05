import { font } from "./font";
import { potionName } from "./potions";
import type { BlockRegistry } from "@webcraft/engine";
import { textToPlain, type ItemStack } from "@webcraft/protocol";
import { HOTBAR_WINDOW_SLOT, type ItemData, type ServerSession } from "@webcraft/session";
import { iconCanvas, iconKey, type IconSources } from "./icons";
import { drawDurabilityBar, englishName } from "./itemInfo";
import { animatedItemTexture } from "./animatedItems";

const $ = (id: string) => document.getElementById(id)!;

/** GUI sprites from the included textures/gui/sprites/hud folder (vanilla layout and sizes). */
const SPRITES = {
  hotbar: "hotbar",
  selection: "hotbar_selection",
  heartContainer: "heart/container",
  heartFull: "heart/full",
  heartHalf: "heart/half",
  foodEmpty: "food_empty",
  foodFull: "food_full",
  foodHalf: "food_half",
  xpBack: "experience_bar_background",
  xpFill: "experience_bar_progress",
  air: "air",
  airBursting: "air_bursting",
  airEmpty: "air_empty",
} as const;
type SpriteName = keyof typeof SPRITES;

const W = 182;
const H = 64;
const HOTBAR_Y = H - 22;

/**
 * HUD drawn into one pixel canvas in GUI units (scaled up with CSS, nearest-neighbour), laid out
 * like the vanilla HUD: hotbar with selection, hearts, food and experience bar above it. Chat,
 * held-item name and the debug overlay stay as DOM text.
 */
export class Hud {
  private readonly canvas = $("gui") as HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly images = new Map<SpriteName, HTMLImageElement>();
  private lastKey = "";
  private lastHeld = "";
  private lastHealth = 20;
  /** Set by the game each frame: the camera is inside water. */
  eyeInWater = false;
  private actionTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly icons: IconSources) {
    this.canvas.width = W;
    this.canvas.height = H;
    this.ctx = this.canvas.getContext("2d")!;
    this.ctx.imageSmoothingEnabled = false;
    for (const [k, path] of Object.entries(SPRITES) as Array<[SpriteName, string]>) {
      const img = new Image();
      img.onload = () => (this.lastKey = "");
      img.src = `/textures/gui/sprites/hud/${path}.png`;
      this.images.set(k, img);
    }
    const cross = $("crosshair");
    cross.style.backgroundImage = "url(/textures/gui/sprites/hud/crosshair.png)";
    $("chat-log").innerHTML = "";
  }

  private readonly portalCanvas = $("portal-overlay") as HTMLCanvasElement;
  private portalImg: HTMLImageElement | null = null;
  private portalFrametime = 1;
  private portalDrawn = "";

  /**
   * Nether portal screen overlay (vanilla Gui.renderPortalOverlay): the animated nether_portal
   * texture over the whole screen. `intensity` 0..1 is the player's spinning-effect intensity;
   * below 1 the drawn alpha is intensity^4 * 0.8 + 0.2.
   */
  portal(intensity: number, tick: number): void {
    const c = this.portalCanvas;
    if (intensity <= 0) {
      if (this.portalDrawn) {
        c.getContext("2d")!.clearRect(0, 0, c.width, c.height);
        this.portalDrawn = "";
      }
      return;
    }
    if (!this.portalImg) {
      this.portalImg = new Image();
      this.portalImg.src = "/textures/block/nether_portal.png";
      fetch("/textures/block/nether_portal.png.mcmeta")
        .then((r) => (r.ok ? r.json() : null))
        .then((m: { animation?: { frametime?: number } } | null) => (this.portalFrametime = m?.animation?.frametime ?? 1))
        .catch(() => {});
    }
    const img = this.portalImg;
    if (!img.complete || !img.naturalWidth) return;
    const size = img.naturalWidth, frames = Math.max(1, Math.floor(img.naturalHeight / size));
    const frame = Math.floor(tick / this.portalFrametime) % frames;
    let a = intensity;
    if (a < 1) a = a * a * a * a * 0.8 + 0.2;
    const key = `${frame}:${a.toFixed(3)}`;
    if (key === this.portalDrawn) return;
    this.portalDrawn = key;
    if (c.width !== size || c.height !== size) {
      c.width = size;
      c.height = size;
    }
    const g = c.getContext("2d")!;
    g.imageSmoothingEnabled = false;
    g.clearRect(0, 0, size, size);
    g.globalAlpha = a;
    g.drawImage(img, 0, frame * size, size, size, 0, 0, size, size);
    g.globalAlpha = 1;
  }

  private readonly fireCanvas = $("fire-overlay") as HTMLCanvasElement;
  private fireImg: HTMLImageElement | null = null;
  private fireFrametime = 1;
  private fireDrawn = -1;

  /**
   * First-person fire (ScreenEffectRenderer.renderFire): the animated fire_1 texture twice, at the
   * bottom left and right of the view, tilted, at 90% opacity.
   */
  fire(on: boolean, tick: number): void {
    const c = this.fireCanvas;
    if (!on) {
      if (this.fireDrawn >= 0) {
        c.getContext("2d")!.clearRect(0, 0, c.width, c.height);
        this.fireDrawn = -1;
      }
      return;
    }
    if (!this.fireImg) {
      this.fireImg = new Image();
      this.fireImg.src = "/textures/block/fire_1.png";
      fetch("/textures/block/fire_1.png.mcmeta")
        .then((r) => (r.ok ? r.json() : null))
        .then((m: { animation?: { frametime?: number } } | null) => (this.fireFrametime = m?.animation?.frametime ?? 1))
        .catch(() => {});
    }
    const img = this.fireImg;
    if (!img.complete || !img.naturalWidth) return;
    const size = img.naturalWidth, frames = Math.max(1, Math.floor(img.naturalHeight / size));
    const frame = Math.floor(tick / this.fireFrametime) % frames;
    if (frame === this.fireDrawn && c.width === c.clientWidth) return;
    this.fireDrawn = frame;
    const w = (c.width = c.clientWidth || 1), h = (c.height = c.clientHeight || 1);
    const g = c.getContext("2d")!;
    g.imageSmoothingEnabled = false;
    g.clearRect(0, 0, w, h);
    g.globalAlpha = 0.9;
    // Each flame covers about half the view width, its top a little below the middle of the screen.
    const fw = w * 0.5, fh = Math.min(h * 0.55, fw);
    for (const side of [-1, 1]) {
      g.save();
      g.translate(w / 2 + side * w * 0.26, h - fh * 0.45);
      g.rotate((side * 10 * Math.PI) / 180);
      if (side < 0) g.scale(-1, 1);
      g.drawImage(img, 0, frame * size, size, size, -fw / 2, -fh / 2, fw, fh);
      g.restore();
    }
    g.globalAlpha = 1;
  }

  /** In bed: the screen fades towards dark blue over 100 ticks (Gui.renderSleepOverlay), with a Leave Bed button. */
  sleep(ticks: number): void {
    const el = $("sleep-overlay");
    el.hidden = ticks <= 0;
    if (ticks <= 0) return;
    let f = Math.min(ticks, 110) / 100;
    if (f > 1) f = 1 - (ticks - 100) / 10;
    el.style.background = `rgba(16, 16, 32, ${Math.max(0, (220 * f) / 255)})`;
  }

  private sprite(k: SpriteName, x: number, y: number): void {
    const img = this.images.get(k)!;
    if (img.complete && img.naturalWidth) this.ctx.drawImage(img, x, y);
    else if (k === "hotbar") {
      // Image missing: a plain frame so the hotbar stays usable.
      this.ctx.fillStyle = "rgba(0,0,0,.5)";
      this.ctx.fillRect(x, y, 182, 22);
    }
  }

  update(s: ServerSession, reg: BlockRegistry, items: ItemData): void {
    const st = s.status;
    const slots = Array.from({ length: 9 }, (_, i) => s.inventory[HOTBAR_WINDOW_SLOT + i]);
    const survival = st.gameMode === 0 || st.gameMode === 2;
    const key = JSON.stringify([st.selectedSlot, survival, st.air, this.eyeInWater, Math.ceil(st.health), st.food, st.xpLevel, Math.round(st.xpProgress * 182), slots.map((x) => (x ? `${x.item}:${x.count}:${String(x.components.damage ?? "")}:${this.animKey(x, s)}` : ""))]);
    if (key !== this.lastKey) {
      this.lastKey = key;
      this.draw(s, slots, survival, reg, items);
    }
    // Own damage: brief red flash when health drops.
    if (s.status.health < this.lastHealth - 0.01) {
      const f = $("damage-flash");
      f.classList.remove("on");
      void f.offsetWidth;
      f.classList.add("on");
    }
    this.lastHealth = s.status.health;
    const held = s.heldItem;
    const heldText = held ? this.displayName(held, s) : "";
    if (heldText !== this.lastHeld) {
      $("held-name").textContent = heldText;
      this.lastHeld = heldText;
    }
  }

  private draw(s: ServerSession, slots: Array<ItemStack | null>, survival: boolean, reg: BlockRegistry, items: ItemData): void {
    const c = this.ctx;
    const st = s.status;
    c.clearRect(0, 0, W, H);
    this.sprite("hotbar", 0, HOTBAR_Y);
    this.sprite("selection", -1 + st.selectedSlot * 20, HOTBAR_Y - 1);
    slots.forEach((stack, i) => {
      if (!stack) return;
      c.drawImage(this.icon(stack, s, reg, items), 3 + i * 20, HOTBAR_Y + 3, 16, 16);
      drawDurabilityBar(c, stack, s.itemName(stack) ?? "", 3 + i * 20, HOTBAR_Y + 3);
      if (stack.count > 1) this.count(String(stack.count), 3 + i * 20 + 17, HOTBAR_Y + 3 + 17);
    });
    if (!survival) return;
    // Experience bar and level.
    const xpY = HOTBAR_Y - 7;
    this.sprite("xpBack", 0, xpY);
    const fill = Math.round(st.xpProgress * 182);
    const xi = this.images.get("xpFill")!;
    if (fill > 0 && xi.complete && xi.naturalWidth) c.drawImage(xi, 0, 0, fill, 5, 0, xpY, fill, 5);
    if (st.xpLevel > 0) {
      const t = String(st.xpLevel);
      // Vanilla: green level text with a black outline, centred above the bar.
      const lx = Math.round((W - font.width(t)) / 2), ly = xpY - 6;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) font.draw(this.ctx, t, lx + dx, ly + dy, "#000000", { shadow: false });
      font.draw(this.ctx, t, lx, ly, "#80ff20", { shadow: false });
    }
    // Hearts (left) and food (right), 10 icons each, 8 px apart.
    const rowY = xpY - 10;
    const hp = Math.max(0, Math.ceil(st.health));
    for (let i = 0; i < 10; i++) {
      const x = i * 8;
      this.sprite("heartContainer", x, rowY);
      if (hp >= i * 2 + 2) this.sprite("heartFull", x, rowY);
      else if (hp === i * 2 + 1) this.sprite("heartHalf", x, rowY);
    }
    for (let i = 0; i < 10; i++) {
      const x = W - 9 - i * 8;
      this.sprite("foodEmpty", x, rowY);
      if (st.food >= i * 2 + 2) this.sprite("foodFull", x, rowY);
      else if (st.food === i * 2 + 1) this.sprite("foodHalf", x, rowY);
    }
    // Air bubbles (Gui.renderAirBubbles): above the food row while the eyes are under water or air
    // is not full; full, bursting (the one being used up) and empty bubbles.
    const maxAir = 300;
    const air = Math.max(0, Math.min(st.air, maxAir));
    if (this.eyeInWater || air < maxAir) {
      const full = Math.ceil(((air - 2) * 10) / maxAir);
      const popping = Math.ceil((air * 10) / maxAir) - full;
      for (let i = 0; i < 10; i++) {
        const x = W - 9 - i * 8;
        this.sprite(i < full ? "air" : i < full + popping ? "airBursting" : "airEmpty", x, rowY - 10);
      }
    }
  }

  /** Stack count / level text, right-aligned at (x, y) with the usual drop shadow. */
  private count(text: string, x: number, y: number, color = "#ffffff"): void {
    // Game font, right edge at x, glyph bottom at y (vanilla: x + 17, y + 9 from the item corner).
    if (!font.draw(this.ctx, text, x - font.width(text), y - 8, color)) font.onReady.push(() => (this.lastKey = ""));
  }

  /** Current frame of an animated item (compass, clock), so the hotbar redraws when it changes. */
  private animKey(stack: ItemStack, s: ServerSession): string {
    const name = s.itemName(stack) ?? "";
    if (!/^(compass|recovery_compass|clock)$/.test(name)) return "";
    const p = s.player;
    return animatedItemTexture(name, stack, s, { x: p.x, z: p.z, yaw: p.yaw }, performance.now());
  }

  private icon(stack: ItemStack, s: ServerSession, reg: BlockRegistry, items: ItemData): HTMLCanvasElement {
    const p = s.player;
    const id = s.itemName(stack) ?? "";
    return iconCanvas(iconKey(animatedItemTexture(id, stack, s, { x: p.x, z: p.z, yaw: p.yaw }, performance.now()), id, stack), this.icons, reg, items);
  }

  /** Held-item name as vanilla shows it above the hotbar: custom name, else the English name. */
  private displayName(stack: ItemStack, s: ServerSession): string {
    const custom = stack.components.custom_name ?? stack.components.item_name;
    const id = s.itemName(stack) ?? "?";
    return custom ? textToPlain(custom) : (potionName(id, stack) ?? englishName(id));
  }

  log(text: string): void {
    const box = $("chat-log");
    const line = document.createElement("div");
    line.textContent = text;
    box.appendChild(line);
    while (box.children.length > 50) box.firstChild!.remove();
    setTimeout(() => line.classList.add("old"), 10000);
  }

  actionBar(text: string): void {
    $("stats").textContent = text;
    if (this.actionTimer) clearTimeout(this.actionTimer);
    this.actionTimer = setTimeout(() => {
      this.actionTimer = null;
      $("stats").textContent = "";
    }, 3000);
  }

  toggleDebug(): void {
    $("debug").hidden = !$("debug").hidden;
  }

  debug(text: string): void {
    const el = $("debug");
    if (!el.hidden) el.textContent = text;
  }
}
