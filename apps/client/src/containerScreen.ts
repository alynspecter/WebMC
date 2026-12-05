import { font } from "./font";
import { EFFECT_COLORS } from "./potions";
import { defaultSkin, type BlockRegistry } from "@webcraft/engine";
import type { ItemStack, MerchantOffer } from "@webcraft/protocol";
import { maxStack, predictQuickCraft, type ItemData, type ServerSession, type Window } from "@webcraft/session";
import { iconCanvas, iconKey, type IconSources } from "./icons";
import { drawDurabilityBar, drawTooltip, englishName, itemTooltip } from "./itemInfo";
import { animatedItemTexture } from "./animatedItems";

/**
 * Inventory and container screens drawn into one pixel canvas with the included
 * textures/gui/container backgrounds, slots at the vanilla positions (GUI units, 176 wide).
 * Clicks go to ServerSession.clickSlot; the server stays authoritative.
 */
interface Layout {
  bg: string;
  width: number;
  height: number;
  /** Background pieces: [sx, sy, w, h, dx, dy]. */
  pieces: Array<[number, number, number, number, number, number]>;
  slots: Array<[number, number]>;
  titleY?: number;
}

function playerSlots(y: number, x = 8): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 9; c++) out.push([x + c * 18, y + r * 18]);
  for (let c = 0; c < 9; c++) out.push([x + c * 18, y + 58]);
  return out;
}
const grid = (x: number, y: number, cols: number, n: number): Array<[number, number]> => Array.from({ length: n }, (_, i) => [x + (i % cols) * 18, y + Math.floor(i / cols) * 18]);
const full = (bg: string, h = 166): Pick<Layout, "bg" | "width" | "height" | "pieces"> => ({ bg, width: 176, height: h, pieces: [[0, 0, 176, h, 0, 0]] });

export function layoutFor(menu: string, size: number): Layout {
  const generic = /^generic_9x(\d)$/.exec(menu);
  if (menu === "inventory") {
    return {
      ...full("inventory"),
      slots: [[154, 28], [98, 18], [116, 18], [98, 36], [116, 36], [8, 8], [8, 26], [8, 44], [8, 62], ...playerSlots(84), [77, 62]],
    };
  }
  if (generic) {
    const rows = Number(generic[1]);
    const top = rows * 18 + 17;
    return { bg: "generic_54", width: 176, height: top + 96, pieces: [[0, 0, 176, top, 0, 0], [0, 126, 176, 96, 0, top]], slots: [...grid(8, 18, 9, rows * 9), ...playerSlots(103 + (rows - 4) * 18)] };
  }
  switch (menu) {
    case "shulker_box": return { ...full("shulker_box"), slots: [...grid(8, 18, 9, 27), ...playerSlots(84)] };
    case "generic_3x3": return { ...full("dispenser"), slots: [...grid(62, 17, 3, 9), ...playerSlots(84)] };
    case "crafter_3x3": return { ...full("crafter"), slots: [...grid(26, 17, 3, 9), [134, 35], ...playerSlots(84)] };
    case "crafting": return { ...full("crafting_table"), slots: [[124, 35], ...grid(30, 17, 3, 9), ...playerSlots(84)] };
    case "furnace": case "smoker": case "blast_furnace":
      return { ...full(menu), slots: [[56, 17], [56, 53], [116, 35], ...playerSlots(84)] };
    case "hopper": return { ...full("hopper", 133), slots: [...grid(44, 20, 5, 5), ...playerSlots(51)] };
    case "brewing_stand": return { ...full("brewing_stand"), slots: [[56, 51], [79, 58], [102, 51], [79, 17], [17, 17], ...playerSlots(84)] };
    case "anvil": return { ...full("anvil"), slots: [[27, 47], [76, 47], [134, 47], ...playerSlots(84)] };
    case "grindstone": return { ...full("grindstone"), slots: [[49, 19], [49, 40], [129, 34], ...playerSlots(84)] };
    case "stonecutter": return { ...full("stonecutter"), slots: [[20, 33], [143, 33], ...playerSlots(84)] };
    case "smithing": return { ...full("smithing"), slots: [[8, 48], [26, 48], [44, 48], [98, 48], ...playerSlots(84)] };
    // MerchantScreen: 276x166 from the 512x256 villager.png, payment slots at 136/162, result at 220.
    case "merchant": return { bg: "villager", width: 276, height: 166, pieces: [[0, 0, 276, 166, 0, 0]], slots: [[136, 37], [162, 37], [220, 37], ...playerSlots(84, 108)] };
    case "enchantment": return { ...full("enchanting_table"), slots: [[15, 47], [35, 47], ...playerSlots(84)] };
    default: {
      // Unknown layout: the container's slots in rows of nine above the player inventory.
      const n = Math.max(0, size - 36);
      const rows = Math.max(1, Math.ceil(n / 9));
      const top = rows * 18 + 17;
      return { bg: "generic_54", width: 176, height: top + 96, pieces: [[0, 0, 176, top, 0, 0], [0, 126, 176, 96, 0, top]], slots: [...grid(8, 18, 9, n), ...playerSlots(103 + (rows - 4) * 18)] };
    }
  }
}

/** mob_effect registry order (ids in Update Mob Effect). */
const EFFECT_NAMES = Object.keys(EFFECT_COLORS);

export class ContainerScreen {
  private readonly el = document.getElementById("screen-container") as HTMLDivElement;
  private readonly canvas = document.getElementById("container-canvas") as HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly bgs = new Map<string, HTMLImageElement>();
  private mouse: [number, number] = [-100, -100];
  private hovered = -1;
  private lastClick = { slot: -1, t: 0 };
  private drawnVersion = -1;
  open = false;

  constructor(
    private readonly s: ServerSession,
    private readonly icons: IconSources,
    private readonly reg: BlockRegistry,
    private readonly items: ItemData,
    private readonly onClose: () => void,
  ) {
    this.ctx = this.canvas.getContext("2d")!;
    this.canvas.addEventListener("mousemove", (e) => {
      this.mouse = this.toGui(e);
      this.drawnVersion = -1;
      // Dragging a stack over slots collects them (vanilla quick craft).
      if (this.drag) {
        const slot = this.slotAt(this.mouse[0], this.mouse[1]);
        if (slot >= 0 && !this.drag.slots.includes(slot)) {
          const st = this.window().slots[slot];
          const cur = this.s.cursorItem;
          if (cur && (!st || st.item === cur.item) && this.drag.slots.length < (this.drag.button === 1 ? cur.count : Math.max(1, cur.count))) this.drag.slots.push(slot);
        }
      }
    });
    window.addEventListener("mouseup", (e) => this.onMouseUp(e));
    this.canvas.addEventListener("mousedown", (e) => this.onMouseDown(e));
    this.canvas.addEventListener("contextmenu", (e) => e.preventDefault());
    this.canvas.addEventListener("wheel", (e) => {
      const w = this.window();
      if (w.menu !== "merchant" || !w.trades) return;
      e.preventDefault();
      this.tradeScroll = Math.max(0, Math.min(Math.max(0, w.trades.offers.length - 7), this.tradeScroll + Math.sign(e.deltaY)));
      this.drawnVersion = -1;
    }, { passive: false });
    this.el.addEventListener("mousedown", (e) => {
      // Clicking outside the GUI drops the held stack (slot -999), like vanilla.
      if (e.target === this.el && this.s.cursorItem) this.s.clickSlot(-999, e.button === 2 ? 1 : 0, 0);
    });
    this.el.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  private window(): Window {
    return this.s.openWindow ?? this.s.inventoryWindow;
  }

  private scale(): number {
    const l = layoutFor(this.window().menu, this.window().slots.length);
    return Math.max(1, Math.min(4, Math.floor(Math.min(innerWidth / (l.width + 20), innerHeight / (l.height + 20)))));
  }

  private toGui(e: MouseEvent): [number, number] {
    const r = this.canvas.getBoundingClientRect();
    const k = this.canvas.width / r.width;
    return [(e.clientX - r.left) * k, (e.clientY - r.top) * k];
  }

  show(): void {
    this.open = true;
    this.tradeScroll = 0;
    this.el.hidden = false;
    this.drawnVersion = -1;
    this.update();
  }

  /** Close the screen (sends Close Container to the server). */
  close(): void {
    if (!this.open) return;
    this.open = false;
    this.el.hidden = true;
    this.s.closeWindow();
    this.onClose();
  }

  /** The server closed the window: hide without sending anything back. */
  closedByServer(): void {
    this.open = false;
    this.el.hidden = true;
    this.onClose();
  }

  private slotAt(x: number, y: number): number {
    const l = layoutFor(this.window().menu, this.window().slots.length);
    return l.slots.findIndex(([sx, sy]) => x >= sx - 1 && x < sx + 17 && y >= sy - 1 && y < sy + 17);
  }

  private drag: { button: 0 | 1; slots: number[]; shift: boolean } | null = null;

  private onMouseDown(e: MouseEvent): void {
    e.preventDefault();
    e.stopPropagation();
    const [x, y] = this.toGui(e);
    if (this.window().menu === "merchant" && e.button === 0) {
      const t = this.tradeAt(x, y);
      if (t >= 0) {
        this.s.selectTrade(t);
        this.drawnVersion = -1;
        return;
      }
    }
    const slot = this.slotAt(x, y);
    if (slot < 0) return;
    const button = e.button === 2 ? 1 : 0;
    // Holding a stack: wait for the mouse-up; moving over more slots makes it a drag.
    if (this.s.cursorItem && !e.shiftKey && (e.button === 0 || e.button === 2)) {
      this.drag = { button, slots: [slot], shift: false };
      return;
    }
    this.click(slot, button, e.shiftKey);
  }

  private onMouseUp(e: MouseEvent): void {
    const d = this.drag;
    if (!d || !this.open) return;
    this.drag = null;
    if ((e.button === 2 ? 1 : 0) !== d.button) return;
    if (d.slots.length > 1) this.s.quickCraft(d.button, d.slots);
    else this.click(d.slots[0], d.button, false);
    this.drawnVersion = -1;
  }

  private click(slot: number, button: number, shift: boolean): void {
    const e = { shiftKey: shift };
    const now = performance.now();
    if (button === 0 && !e.shiftKey && this.lastClick.slot === slot && now - this.lastClick.t < 250 && this.s.cursorItem) {
      this.s.clickSlot(slot, 0, 6); // double click: collect matching items
    } else this.s.clickSlot(slot, button, e.shiftKey ? 1 : 0);
    this.lastClick = { slot, t: now };
    this.drawnVersion = -1;
  }

  /** Keys while the screen is open: Esc/E close, 1-9 swap with hotbar, Q throw (Ctrl: stack), F offhand. */
  onKey(e: KeyboardEvent): boolean {
    if (!this.open) return false;
    if (e.code === "Escape" || e.code === "KeyE") {
      this.close();
      return true;
    }
    if (this.hovered >= 0) {
      const d = /^Digit([1-9])$/.exec(e.code);
      if (d) this.s.clickSlot(this.hovered, Number(d[1]) - 1, 2);
      else if (e.code === "KeyQ") this.s.clickSlot(this.hovered, e.ctrlKey ? 1 : 0, 4);
      else if (e.code === "KeyF") this.s.clickSlot(this.hovered, 40, 2);
      this.drawnVersion = -1;
    }
    return true;
  }

  private sprites = new Map<string, HTMLImageElement>();
  private sprite(path: string): HTMLImageElement {
    let img = this.sprites.get(path);
    if (!img) {
      img = new Image();
      img.onload = () => (this.drawnVersion = -1);
      img.src = `/textures/gui/sprites/${path}.png`;
      this.sprites.set(path, img);
    }
    return img;
  }

  /**
   * AbstractFurnaceScreen: the flame (14x14 at 56,36) filled from the bottom by fuel left
   * (property 0 / property 1, default 200), the arrow (24x16 at 79,34) by cooking progress
   * (property 2 / property 3).
   */
  private drawFurnaceProgress(w: Window): void {
    const c = this.ctx;
    const d = w.data ?? {};
    const dir = w.menu === "smoker" ? "smoker" : w.menu === "blast_furnace" ? "blast_furnace" : "furnace";
    const lit = (d[0] ?? 0) > 0;
    if (lit) {
      const img = this.sprite(`container/${dir}/lit_progress`);
      const k = Math.ceil(((d[0] ?? 0) / (d[1] || 200)) * 13) + 1;
      if (img.complete && img.naturalWidth) c.drawImage(img, 0, 14 - k, 14, k, 56, 36 + 14 - k, 14, k);
    }
    const l = Math.ceil(((d[2] ?? 0) / (d[3] || 200)) * 24);
    const arrow = this.sprite(`container/${dir}/burn_progress`);
    if (l > 0 && arrow.complete && arrow.naturalWidth) c.drawImage(arrow, 0, 0, l, 16, 79, 34, l, 16);
  }

  private bg(name: string): HTMLImageElement {
    let img = this.bgs.get(name);
    if (!img) {
      img = new Image();
      img.onload = () => (this.drawnVersion = -1);
      img.src = `/textures/gui/container/${name}.png`;
      this.bgs.set(name, img);
    }
    return img;
  }

  private effectsKey = "";

  /** Active effects beside the inventory (EffectsInInventory): icon, name with level, time left. */
  private updateEffects(inventory: boolean): void {
    const list = inventory ? this.s.activeEffects() : [];
    const key = list.map((e) => `${e.id}:${e.amplifier}:${Math.floor(e.seconds)}`).join(",");
    if (key === this.effectsKey) return;
    this.effectsKey = key;
    const box = document.getElementById("effects-list")!;
    box.replaceChildren(
      ...list.map((e) => {
        const name = EFFECT_NAMES[e.id] ?? "unknown";
        const row = document.createElement("div");
        row.className = "effect";
        const img = document.createElement("img");
        img.src = `/textures/mob_effect/${name}.png`;
        const text = document.createElement("div");
        const roman = ["", " II", " III", " IV", " V", " VI", " VII", " VIII", " IX", " X"][e.amplifier] ?? ` ${e.amplifier + 1}`;
        text.textContent = englishName(name) + roman;
        const time = document.createElement("small");
        const s = Math.floor(e.seconds);
        time.textContent = Number.isFinite(e.seconds) ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : "∞";
        text.appendChild(time);
        row.append(img, text);
        return row;
      }),
    );
  }

  /** Redraw when anything changed (called every frame while open). */
  update(): void {
    if (!this.open) return;
    const w = this.window();
    this.updateEffects(w.menu === "inventory");
    // Compasses and clocks animate: redraw them about 10 times a second.
    const animated = w.slots.some((st) => st && /^(compass|recovery_compass|clock)$/.test(this.s.itemName(st) ?? ""));
    const key = this.s.windowVersion * 1000 + (this.mouse[0] | 0) * 7 + (this.mouse[1] | 0) + (animated ? Math.floor(performance.now() / 100) * 1e9 : 0);
    if (key === this.drawnVersion) return;
    this.drawnVersion = key;
    const l = layoutFor(w.menu, w.slots.length);
    const k = this.scale();
    if (this.canvas.width !== l.width || this.canvas.height !== l.height) {
      this.canvas.width = l.width;
      this.canvas.height = l.height;
    }
    this.canvas.style.width = `${l.width * k}px`;
    this.canvas.style.height = `${l.height * k}px`;
    const c = this.ctx;
    c.imageSmoothingEnabled = false;
    c.clearRect(0, 0, l.width, l.height);
    const img = this.bg(l.bg);
    if (img.complete && img.naturalWidth) for (const [sx, sy, pw, ph, dx, dy] of l.pieces) c.drawImage(img, sx, sy, pw, ph, dx, dy, pw, ph);
    else {
      c.fillStyle = "#c6c6c6";
      c.fillRect(0, 0, l.width, l.height);
    }
    c.font = "8px monospace";
    c.fillStyle = "#404040";
    c.textBaseline = "top";
    c.textAlign = "left";
    if (w.menu === "merchant") this.drawMerchant(w);
    else if (w.menu !== "inventory") {
      if (!font.draw(c, w.title, 8, 6, "#404040", { shadow: false })) font.onReady.push(() => (this.drawnVersion = -1));
    }
    else this.drawPlayer();
    if (/^(furnace|smoker|blast_furnace)$/.test(w.menu)) this.drawFurnaceProgress(w);
    this.hovered = this.slotAt(this.mouse[0], this.mouse[1]);
    // While dragging a stack: the split as it will land (vanilla shows it live), slots highlighted.
    const cursor = this.s.cursorItem;
    const preview = this.drag && cursor && this.drag.slots.length > 1 ? predictQuickCraft(w, cursor, this.drag.slots, this.drag.button, (st) => this.s.itemName(st) ?? "") : null;
    l.slots.forEach(([x, y], i) => {
      const st = preview?.changed.has(i) ? preview.changed.get(i)! : w.slots[i];
      if (st) this.drawStack(st, x, y);
      if (i === this.hovered || (preview && this.drag!.slots.includes(i))) {
        c.fillStyle = "rgba(255,255,255,0.5)";
        c.fillRect(x, y, 16, 16);
      }
    });
    const carried = preview ? preview.carried : cursor;
    if (cursor) {
      if (carried) this.drawStack(carried, Math.round(this.mouse[0] - 8), Math.round(this.mouse[1] - 8));
    } else if (this.hovered >= 0 && w.slots[this.hovered]) {
      drawTooltip(c, itemTooltip(w.slots[this.hovered]!, this.s), this.mouse[0], this.mouse[1], l.width, l.height);
    } else if (this.merchantTooltip) {
      drawTooltip(c, itemTooltip(this.merchantTooltip, this.s), this.mouse[0], this.mouse[1], l.width, l.height);
    }
    this.merchantTooltip = null;
  }

  private tradeScroll = 0;

  /** Trade button under (x, y) in GUI pixels: offer index, or -1. Buttons are 88x20 from (5, 18). */
  private tradeAt(x: number, y: number): number {
    const offers = this.window().trades?.offers ?? [];
    if (x < 5 || x >= 93 || y < 18) return -1;
    const row = Math.floor((y - 18) / 20);
    const i = row + this.tradeScroll;
    return row < 7 && i < offers.length ? i : -1;
  }

  /** MerchantOffer.getCostA: the base count adjusted by demand and special price, 1..max stack. */
  private costAStack(o: MerchantOffer): ItemStack {
    const base = o.costA.count;
    const adjust = Math.max(0, Math.floor(base * o.demand * o.priceMultiplier));
    const st: ItemStack = { item: o.costA.item, count: base, components: o.costA.components, removed: [] };
    const max = maxStack(st, this.s.itemName(st) ?? "");
    return { ...st, count: Math.max(1, Math.min(max, base + adjust + o.specialPrice)) };
  }

  /**
   * MerchantScreen: title with the villager level, the offer list (7 buttons, scrollable), the
   * experience bar, and out-of-stock marks. Picking a trade sends Select Trade; the server then
   * moves the payment into the slots.
   */
  private drawMerchant(w: Window): void {
    const c = this.ctx;
    const m = w.trades;
    const LEVELS = ["Novice", "Apprentice", "Journeyman", "Expert", "Master"];
    const title = m && m.showProgress && m.villagerLevel >= 1 && m.villagerLevel <= 5 ? `${w.title} - ${LEVELS[m.villagerLevel - 1]}` : w.title;
    if (!font.draw(c, title, 49 + 138 - font.width(title) / 2, 6, "#404040", { shadow: false })) font.onReady.push(() => (this.drawnVersion = -1));
    const label = "Trades";
    font.draw(c, label, 5 - font.width(label) / 2 + 48, 6, "#404040", { shadow: false });
    if (!m) return;
    const sp = (p: string, x: number, y: number, sw?: number, sh?: number) => {
      const img = this.sprite(p);
      if (!img.complete || !img.naturalWidth) return;
      if (sw !== undefined && sh !== undefined) c.drawImage(img, 0, 0, sw, sh, x, y, sw, sh);
      else c.drawImage(img, x, y);
    };
    const costB = (o: MerchantOffer): ItemStack | null => (o.costB ? { item: o.costB.item, count: o.costB.count, components: o.costB.components, removed: [] } : null);
    // Experience bar (102x5 at 136,16): level thresholds of VillagerData.
    const NEXT = [0, 10, 70, 150, 250];
    if (m.showProgress && m.villagerLevel < 5) {
      sp("container/villager/experience_bar_background", 136, 16);
      const lo = NEXT[m.villagerLevel - 1] ?? 0, hi = NEXT[m.villagerLevel] ?? 250;
      const f = Math.max(0, Math.min(1, (m.villagerXp - lo) / Math.max(1, hi - lo)));
      const wpx = Math.floor(f * 102);
      if (wpx > 0) sp("container/villager/experience_bar_current", 136, 16, wpx, 5);
    }
    const shown = m.offers.slice(this.tradeScroll, this.tradeScroll + 7);
    let hoverStack: ItemStack | null = null;
    shown.forEach((o, row) => {
      const i = row + this.tradeScroll;
      const bx = 5, by = 18 + row * 20;
      const hot = this.mouse[0] >= bx && this.mouse[0] < bx + 88 && this.mouse[1] >= by && this.mouse[1] < by + 20;
      const btn = this.sprite(hot || w.selectedTrade === i ? "widget/button_highlighted" : "widget/button");
      if (btn.complete && btn.naturalWidth) {
        c.drawImage(btn, 0, 0, 86, 20, bx, by, 86, 20);
        c.drawImage(btn, 198, 0, 2, 20, bx + 86, by, 2, 20);
      }
      const a = this.costAStack(o);
      this.drawStack(a, bx + 5, by + 2);
      if (a.count !== o.costA.count) sp("container/villager/discount_strikethrough", bx + 5 + 7, by + 2 + 12);
      const b = costB(o);
      if (b) this.drawStack(b, bx + 35, by + 2);
      sp(o.outOfStock ? "container/villager/trade_arrow_out_of_stock" : "container/villager/trade_arrow", bx + 60, by + 6);
      if (o.result) this.drawStack(o.result, bx + 68, by + 2);
      if (hot && !this.s.cursorItem) {
        const mx = this.mouse[0] - bx;
        hoverStack = mx < 30 ? a : mx < 60 ? b : o.result;
      }
    });
    // Scroller (6x27 at 94,18 over a 139-pixel track).
    const extra = m.offers.length - 7;
    const knobY = extra > 0 ? 18 + Math.round((this.tradeScroll / extra) * (139 - 27)) : 18;
    sp(extra > 0 ? "container/villager/scroller" : "container/villager/scroller_disabled", 94, knobY);
    const sel = w.selectedTrade !== undefined ? m.offers[w.selectedTrade] : undefined;
    if (sel?.outOfStock) sp("container/villager/out_of_stock", 83 + 99, 35);
    this.merchantTooltip = hoverStack;
  }

  private merchantTooltip: ItemStack | null = null;

  private skin: HTMLImageElement | null = null;
  /** Front view of the player's skin in the inventory's player box (x 26-75, y 8-77). */
  private drawPlayer(): void {
    if (!this.skin) {
      this.skin = new Image();
      this.skin.onload = () => (this.drawnVersion = -1);
      this.skin.src = `/textures/entity/${defaultSkin(this.s.profileUuid ?? "00000000-0000-0000-0000-000000000000").texture}.png`;
    }
    const img = this.skin;
    if (!img.complete || !img.naturalWidth) return;
    const c = this.ctx;
    const k = 2; // 1 skin pixel = 2 GUI pixels
    const ox = 51 - 8, oy = 11;
    // [sx, sy, w, h, dx, dy] in skin pixels; dx/dy relative to the head's top-left.
    const parts: Array<[number, number, number, number, number, number]> = [
      [8, 8, 8, 8, 0, 0], [40, 8, 8, 8, 0, 0], // head + hat
      [20, 20, 8, 12, 0, 8], [20, 36, 8, 12, 0, 8], // body + jacket
      [44, 20, 4, 12, -4, 8], [36, 52, 4, 12, 8, 8], // right arm, left arm
      [4, 20, 4, 12, 0, 20], [20, 52, 4, 12, 4, 20], // right leg, left leg
    ];
    for (const [sx, sy, pw, ph, dx, dy] of parts) c.drawImage(img, sx, sy, pw, ph, ox + dx * k, oy + dy * k, pw * k, ph * k);
  }

  private drawStack(st: ItemStack, x: number, y: number): void {
    const c = this.ctx;
    const name = this.s.itemName(st) ?? "";
    const p = this.s.player;
    c.drawImage(iconCanvas(iconKey(animatedItemTexture(name, st, this.s, { x: p.x, z: p.z, yaw: p.yaw }, performance.now()), name, st), this.icons, this.reg, this.items), x, y, 16, 16);
    drawDurabilityBar(c, st, name, x, y);
    if (st.count > 1) {
      const t = String(st.count);
      font.draw(c, t, x + 17 - font.width(t), y + 9);
    }
  }
}
