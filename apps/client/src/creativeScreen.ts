import { font } from "./font";
import { POTIONS, potionName } from "./potions";
import { defaultSkin, type BlockRegistry } from "@webcraft/engine";
import type { ItemStack } from "@webcraft/protocol";
import { maxStack, type ItemData, type ServerSession } from "@webcraft/session";
import { iconCanvas, iconKey, type IconSources } from "./icons";
import { drawDurabilityBar, drawTooltip, englishName, itemTooltip } from "./itemInfo";
import { animatedItemTexture } from "./animatedItems";

/**
 * The creative inventory (CreativeModeInventoryScreen): tabs of every item, a search tab and the
 * survival inventory tab, drawn with the game's creative_inventory textures. The tab contents
 * come from the player's JAR (/models/creative_tabs.json, written by the asset import).
 *
 * The screen is client-side like the game's: picking items from a tab only changes the cursor,
 * and every change to an inventory slot is sent with Set Creative Mode Slot (dropping uses slot -1).
 */
type Entry = string | { gen: string; item?: string };
interface TabDef {
  id: string;
  title: string;
  row: "top" | "bottom";
  column: number;
  alignedRight: boolean;
  type: string;
  icon: string | null;
  items: Entry[];
}

/** Tab titles (en_us) by translation key. */
const TITLES: Record<string, string> = {
  "itemGroup.buildingBlocks": "Building Blocks",
  "itemGroup.coloredBlocks": "Colored Blocks",
  "itemGroup.natural": "Natural Blocks",
  "itemGroup.functional": "Functional Blocks",
  "itemGroup.redstone": "Redstone Blocks",
  "itemGroup.hotbar": "Saved Hotbars",
  "itemGroup.search": "Search Items",
  "itemGroup.tools": "Tools & Utilities",
  "itemGroup.combat": "Combat",
  "itemGroup.foodAndDrink": "Food & Drinks",
  "itemGroup.ingredients": "Ingredients",
  "itemGroup.spawnEggs": "Spawn Eggs",
  "itemGroup.op": "Operator Utilities",
  "itemGroup.inventory": "Survival Inventory",
};

const W = 195, H = 136;
/** Tabs stick out 28 px above and below the 195x136 window: the canvas has room for them. */
const TOP = 32;
const CANVAS_H = TOP + H + 32;

/** Inventory-tab slot positions (window 0 numbering). */
const INV_SLOTS: Array<[number, number, number]> = [
  [5, 54, 6], [6, 54, 33], [7, 108, 6], [8, 108, 33], [45, 35, 20],
  ...Array.from({ length: 27 }, (_, i): [number, number, number] => [9 + i, 9 + (i % 9) * 18, 54 + Math.floor(i / 9) * 18]),
  ...Array.from({ length: 9 }, (_, i): [number, number, number] => [36 + i, 9 + i * 18, 112]),
];
const DESTROY: [number, number] = [173, 112];

export class CreativeScreen {
  private readonly el = document.getElementById("screen-creative") as HTMLDivElement;
  private readonly canvas = document.getElementById("creative-canvas") as HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly images = new Map<string, HTMLImageElement>();
  private tabs: TabDef[] = [];
  private tab = 0;
  private scroll = 0;
  private search = "";
  private mouse: [number, number] = [-100, -100];
  /** Stacks shown in the current tab (built when the tab or search changes). */
  private list: ItemStack[] = [];
  /** The stack on the mouse cursor (local to this screen, as in the game). */
  private cursor: ItemStack | null = null;
  private dirty = true;
  private draggingScroller = false;
  open = false;

  constructor(
    private readonly s: ServerSession,
    private readonly icons: IconSources,
    private readonly reg: BlockRegistry,
    private readonly items: ItemData,
    private readonly onClose: () => void,
  ) {
    this.ctx = this.canvas.getContext("2d")!;
    fetch("/models/creative_tabs.json")
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { tabs: TabDef[] } | null) => {
        // Saved hotbars and operator items are optional tabs in the game; they are left out.
        this.tabs = (j?.tabs ?? []).filter((t) => t.type !== "hotbar" && t.id !== "op_blocks");
        if (!this.tabs.length) this.tabs = [this.fallbackTab(), { id: "inventory", title: "itemGroup.inventory", row: "bottom", column: 6, alignedRight: true, type: "inventory", icon: "chest", items: [] }];
        this.selectTab(0);
      })
      .catch(() => {});
    this.canvas.addEventListener("mousemove", (e) => {
      this.mouse = this.toGui(e);
      if (this.draggingScroller) this.scrollTo(this.mouse[1]);
      this.dirty = true;
    });
    this.canvas.addEventListener("mousedown", (e) => this.onMouseDown(e));
    window.addEventListener("mouseup", () => (this.draggingScroller = false));
    this.canvas.addEventListener("contextmenu", (e) => e.preventDefault());
    this.canvas.addEventListener("wheel", (e) => {
      e.preventDefault();
      this.setScroll(this.scroll + Math.sign(e.deltaY));
    }, { passive: false });
    this.el.addEventListener("mousedown", (e) => {
      // Outside the window: drop the cursor stack (right button: one item).
      if (e.target !== this.el || !this.cursor) return;
      if (e.button === 2) {
        this.s.setCreativeSlot(-1, { ...this.cursor, count: 1 });
        this.cursor = this.cursor.count > 1 ? { ...this.cursor, count: this.cursor.count - 1 } : null;
      } else {
        this.s.setCreativeSlot(-1, this.cursor);
        this.cursor = null;
      }
      this.dirty = true;
    });
    this.el.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  /** Without the JAR's tab list: every item by registry order. */
  private fallbackTab(): TabDef {
    return { id: "search", title: "itemGroup.search", row: "top", column: 6, alignedRight: true, type: "search", icon: "compass", items: this.items.itemNames.map((n) => n.replace(/^minecraft:/, "")).filter((n) => n !== "air") };
  }

  private current(): TabDef | undefined {
    return this.tabs[this.tab];
  }

  show(): void {
    this.open = true;
    this.el.hidden = false;
    this.dirty = true;
    this.update();
  }

  /** Close the screen; a stack left on the cursor goes back into the inventory (or is dropped). */
  close(): void {
    if (!this.open) return;
    this.returnCursor();
    this.open = false;
    this.el.hidden = true;
    this.s.closeWindow();
    this.onClose();
  }

  /** Hide without sending anything (a container opened, or the game mode changed). */
  closedByServer(): void {
    if (!this.open) return;
    this.returnCursor();
    this.open = false;
    this.el.hidden = true;
  }

  private returnCursor(): void {
    const c = this.cursor;
    this.cursor = null;
    if (!c) return;
    const inv = this.s.inventory;
    const name = this.s.itemName(c) ?? "";
    for (const i of [...Array.from({ length: 9 }, (_, k) => 36 + k), ...Array.from({ length: 27 }, (_, k) => 9 + k)]) {
      const st = inv[i];
      if (st && st.item === c.item && sameComponents(st, c) && st.count + c.count <= maxStack(st, name)) return this.s.setCreativeSlot(i, { ...st, count: st.count + c.count });
    }
    for (const i of [...Array.from({ length: 9 }, (_, k) => 36 + k), ...Array.from({ length: 27 }, (_, k) => 9 + k)]) if (!inv[i]) return this.s.setCreativeSlot(i, c);
    this.s.setCreativeSlot(-1, c);
  }

  // ---- Tab contents ----------------------------------------------------------------------------

  private stack(name: string, components: Record<string, unknown> = {}): ItemStack | null {
    const item = this.s.itemId(name);
    return item < 0 ? null : { count: 1, item, components, removed: [] };
  }

  /** Stacks of one tab entry (generated sets expand to several stacks). */
  private expand(e: Entry, search: boolean): ItemStack[] {
    if (typeof e === "string") {
      const st = this.stack(e);
      return st ? [st] : [];
    }
    const out: Array<ItemStack | null> = [];
    switch (e.gen) {
      case "potions":
        POTIONS.forEach((_, i) => out.push(this.stack(e.item ?? "potion", { potion_contents: { potion: i, color: null, effects: [], name: null } })));
        break;
      case "books_max":
      case "books_all": {
        // Max-level books in their tab, every level in the search tab (as in the game).
        if ((e.gen === "books_all") !== search) break;
        const reg = this.s.registryData("minecraft:enchantment");
        reg?.names.forEach((_, id) => {
          const max = (reg.data[id] as { max_level?: number } | null)?.max_level ?? 1;
          for (let lvl = search ? 1 : max; lvl <= max; lvl++) out.push(this.stack("enchanted_book", { stored_enchantments: [{ id, level: lvl }] }));
        });
        break;
      }
      case "ominous_bottles":
        for (let a = 0; a <= 4; a++) out.push(this.stack("ominous_bottle", { ominous_bottle_amplifier: a }));
        break;
      case "fireworks":
        for (let f = 1; f <= 3; f++) out.push(this.stack("firework_rocket", { fireworks: { flight: f, explosions: [] } }));
        break;
      case "instruments":
        out.push(this.stack(e.item ?? "goat_horn"));
        break;
      case "stews":
        out.push(this.stack("suspicious_stew"));
        break;
      case "paintings":
        out.push(this.stack("painting"));
        break;
    }
    return out.filter((s): s is ItemStack => !!s);
  }

  private searchIndex: Array<[ItemStack, string]> | null = null;

  private rebuild(): void {
    const t = this.current();
    if (!t) return;
    if (t.type === "search") {
      if (!this.searchIndex) {
        // Every category tab's items once, in tab order.
        const seen = new Set<string>();
        this.searchIndex = [];
        for (const tab of this.tabs) {
          if (tab.type !== "category") continue;
          for (const e of tab.items)
            for (const st of this.expand(e, true)) {
              const key = `${st.item}:${JSON.stringify(st.components)}`;
              if (seen.has(key)) continue;
              seen.add(key);
              this.searchIndex.push([st, this.displayName(st).toLowerCase()]);
            }
        }
        if (!this.searchIndex.length) for (const e of t.items) for (const st of this.expand(e, true)) this.searchIndex.push([st, this.displayName(st).toLowerCase()]);
      }
      const q = this.search.trim().toLowerCase();
      this.list = this.searchIndex.filter(([, n]) => !q || n.includes(q) || q.split(/\s+/).every((w) => n.includes(w))).map(([st]) => st);
    } else this.list = t.items.flatMap((e) => this.expand(e, false));
    this.setScroll(this.scroll);
  }

  private displayName(st: ItemStack): string {
    const id = this.s.itemName(st) ?? "";
    return potionName(id, st) ?? englishName(id);
  }

  private selectTab(i: number): void {
    this.tab = i;
    this.scroll = 0;
    this.search = "";
    this.rebuild();
    this.dirty = true;
  }

  private rows(): number {
    return Math.max(0, Math.ceil(this.list.length / 9) - 5);
  }

  private setScroll(v: number): void {
    this.scroll = Math.max(0, Math.min(this.rows(), v));
    this.dirty = true;
  }

  private scrollTo(y: number): void {
    const f = (y - (TOP + 18) - 7.5) / (112 - 15);
    this.setScroll(Math.round(Math.max(0, Math.min(1, f)) * this.rows()));
  }

  // ---- Geometry --------------------------------------------------------------------------------

  private tabPos(t: TabDef): [number, number] {
    const x = t.alignedRight ? W - 27 * (7 - t.column) + 1 : 27 * t.column;
    const y = t.row === "top" ? TOP - 28 : TOP + H - 4;
    return [x, y];
  }

  private tabAt(x: number, y: number): number {
    return this.tabs.findIndex((t) => {
      const [tx, ty] = this.tabPos(t);
      return x >= tx && x < tx + 26 && y >= ty && y < ty + 32;
    });
  }

  private scale(): number {
    return Math.max(1, Math.min(4, Math.floor(Math.min(innerWidth / (W + 20), innerHeight / (CANVAS_H + 10)))));
  }

  private toGui(e: MouseEvent): [number, number] {
    const r = this.canvas.getBoundingClientRect();
    const k = this.canvas.width / r.width;
    return [(e.clientX - r.left) * k, (e.clientY - r.top) * k];
  }

  /** What is under the mouse: a tab item (index into list), an inventory slot, or the destroy slot. */
  private hit(x: number, y: number): { kind: "item"; i: number } | { kind: "slot"; slot: number } | { kind: "destroy" } | null {
    const gy = y - TOP;
    const inSlot = (sx: number, sy: number) => x >= sx - 1 && x < sx + 17 && gy >= sy - 1 && gy < sy + 17;
    const t = this.current();
    if (!t) return null;
    if (t.type === "inventory") {
      for (const [slot, sx, sy] of INV_SLOTS) if (inSlot(sx, sy)) return { kind: "slot", slot };
      if (inSlot(DESTROY[0], DESTROY[1])) return { kind: "destroy" };
      return null;
    }
    for (let i = 0; i < 9; i++) if (inSlot(9 + i * 18, 112)) return { kind: "slot", slot: 36 + i };
    for (let r = 0; r < 5; r++)
      for (let c = 0; c < 9; c++)
        if (inSlot(9 + c * 18, 18 + r * 18)) {
          const i = (this.scroll + r) * 9 + c;
          return i < this.list.length ? { kind: "item", i } : { kind: "item", i: -1 };
        }
    return null;
  }

  // ---- Clicks ----------------------------------------------------------------------------------

  private max(st: ItemStack): number {
    return maxStack(st, this.s.itemName(st) ?? "");
  }

  private onMouseDown(e: MouseEvent): void {
    e.preventDefault();
    e.stopPropagation();
    const [x, y] = this.toGui(e);
    const ti = this.tabAt(x, y);
    if (ti >= 0) {
      if (ti !== this.tab) this.selectTab(ti);
      return;
    }
    const t = this.current();
    // Scroller track (175,18)-(187,130).
    if (t && t.type !== "inventory" && x >= 175 && x < 187 && y >= TOP + 18 && y < TOP + 130) {
      this.draggingScroller = true;
      this.scrollTo(y);
      return;
    }
    const h = this.hit(x, y);
    if (!h) return;
    const right = e.button === 2, middle = e.button === 1;
    if (h.kind === "item") this.clickItem(h.i, right, middle, e.shiftKey);
    else if (h.kind === "slot") this.clickSlot(h.slot, right, e.shiftKey);
    else if (h.kind === "destroy") {
      // Shift: clear the whole inventory; otherwise delete the cursor stack.
      if (e.shiftKey) for (let i = 5; i <= 45; i++) if (this.s.inventory[i]) this.s.setCreativeSlot(i, null);
      this.cursor = null;
    }
    this.dirty = true;
  }

  private clickItem(i: number, right: boolean, middle: boolean, shift: boolean): void {
    const st = i >= 0 ? this.list[i] : null;
    const c = this.cursor;
    if (middle) {
      if (st && !c) this.cursor = { ...st, count: this.max(st) };
      return;
    }
    if (c && st && c.item === st.item && sameComponents(c, st)) {
      if (!right) this.cursor = { ...c, count: shift ? this.max(c) : Math.min(this.max(c), c.count + 1) };
      else this.cursor = c.count > 1 ? { ...c, count: c.count - 1 } : null;
    } else if (st && !c) this.cursor = { ...st, count: shift ? this.max(st) : 1 };
    else if (c) this.cursor = right && c.count > 1 ? { ...c, count: c.count - 1 } : null; // over the item list: delete
  }

  /** A player inventory slot: the usual pick up / place / swap, applied locally and sent. */
  private clickSlot(slot: number, right: boolean, shift: boolean): void {
    const inv = this.s.inventory;
    const st = inv[slot];
    const c = this.cursor;
    if (shift) {
      if (!st) return;
      // Hotbar <-> main inventory (armor and offhand go to the main inventory).
      const targets = slot >= 36 && slot <= 44 ? range(9, 35) : slot >= 9 && slot <= 35 ? range(36, 44) : [...range(9, 35), ...range(36, 44)];
      let left = st.count;
      const max = this.max(st);
      for (const i of targets) {
        const t = inv[i];
        if (t && t.item === st.item && sameComponents(t, st) && t.count < max) {
          const n = Math.min(left, max - t.count);
          this.s.setCreativeSlot(i, { ...t, count: t.count + n });
          left -= n;
        }
        if (!left) break;
      }
      for (const i of targets) {
        if (!left) break;
        if (!inv[i]) {
          this.s.setCreativeSlot(i, { ...st, count: left });
          left = 0;
        }
      }
      if (left !== st.count) this.s.setCreativeSlot(slot, left ? { ...st, count: left } : null);
      return;
    }
    if (!c) {
      if (!st) return;
      const take = right ? Math.ceil(st.count / 2) : st.count;
      this.cursor = { ...st, count: take };
      this.s.setCreativeSlot(slot, st.count - take ? { ...st, count: st.count - take } : null);
      return;
    }
    if (st && (st.item !== c.item || !sameComponents(st, c))) {
      this.s.setCreativeSlot(slot, c);
      this.cursor = st;
      return;
    }
    const have = st?.count ?? 0;
    const n = Math.min(right ? 1 : c.count, this.max(c) - have);
    if (n <= 0) return;
    this.s.setCreativeSlot(slot, { ...c, count: have + n });
    this.cursor = c.count - n ? { ...c, count: c.count - n } : null;
  }

  /** Keys: Esc/E close (E types into the search box), 1-9 put the hovered item in the hotbar, Q drops. */
  onKey(e: KeyboardEvent): boolean {
    if (!this.open) return false;
    const t = this.current();
    const searching = t?.type === "search";
    if (e.code === "Escape" || (e.code === "KeyE" && !searching)) {
      this.close();
      return true;
    }
    if (searching) {
      if (e.key === "Backspace") this.search = this.search.slice(0, -1);
      else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && this.search.length < 50) this.search += e.key;
      else return true;
      this.scroll = 0;
      this.rebuild();
      this.dirty = true;
      return true;
    }
    const h = this.hit(this.mouse[0], this.mouse[1]);
    const d = /^Digit([1-9])$/.exec(e.code);
    if (h && d) {
      const hot = 35 + Number(d[1]);
      if (h.kind === "item" && h.i >= 0) {
        const st = this.list[h.i];
        this.s.setCreativeSlot(hot, { ...st, count: this.max(st) });
      } else if (h.kind === "slot" && h.slot !== hot) {
        const a = this.s.inventory[h.slot], b = this.s.inventory[hot];
        this.s.setCreativeSlot(h.slot, b);
        this.s.setCreativeSlot(hot, a);
      }
    } else if (h && e.code === "KeyQ") {
      if (h.kind === "item" && h.i >= 0) {
        const st = this.list[h.i];
        this.s.setCreativeSlot(-1, { ...st, count: e.ctrlKey ? this.max(st) : 1 });
      } else if (h.kind === "slot") {
        const st = this.s.inventory[h.slot];
        if (st) {
          const n = e.ctrlKey ? st.count : 1;
          this.s.setCreativeSlot(-1, { ...st, count: n });
          this.s.setCreativeSlot(h.slot, st.count - n ? { ...st, count: st.count - n } : null);
        }
      }
    }
    this.dirty = true;
    return true;
  }

  // ---- Drawing ---------------------------------------------------------------------------------

  private image(path: string): HTMLImageElement {
    let img = this.images.get(path);
    if (!img) {
      img = new Image();
      img.onload = () => (this.dirty = true);
      img.src = `/textures/gui/${path}.png`;
      this.images.set(path, img);
    }
    return img;
  }

  private blit(path: string, dx: number, dy: number, sx = 0, sy = 0, w?: number, h?: number): void {
    const img = this.image(path);
    if (!img.complete || !img.naturalWidth) return;
    const ww = w ?? img.naturalWidth, hh = h ?? img.naturalHeight;
    this.ctx.drawImage(img, sx, sy, ww, hh, dx, dy, ww, hh);
  }

  private lastVersion = -1;
  private lastAnim = -1;

  update(): void {
    if (!this.open) return;
    // The game mode left creative while open: close.
    if (this.s.status.gameMode !== 1) {
      this.close();
      return;
    }
    const anim = Math.floor(performance.now() / 100);
    if (!this.dirty && this.lastVersion === this.s.windowVersion && this.lastAnim === anim) return;
    this.dirty = false;
    this.lastVersion = this.s.windowVersion;
    this.lastAnim = anim;
    const k = this.scale();
    if (this.canvas.width !== W || this.canvas.height !== CANVAS_H) {
      this.canvas.width = W;
      this.canvas.height = CANVAS_H;
    }
    this.canvas.style.width = `${W * k}px`;
    this.canvas.style.height = `${CANVAS_H * k}px`;
    const c = this.ctx;
    c.imageSmoothingEnabled = false;
    c.clearRect(0, 0, W, CANVAS_H);
    const t = this.current();
    if (!t) return;
    // Unselected tabs behind the window, the selected one in front.
    this.tabs.forEach((tab, i) => i !== this.tab && this.drawTab(tab, false));
    const bg = t.type === "inventory" ? "tab_inventory" : t.type === "search" ? "tab_item_search" : "tab_items";
    const bgImg = this.image(`container/creative_inventory/${bg}`);
    if (bgImg.complete && bgImg.naturalWidth) c.drawImage(bgImg, 0, 0, W, H, 0, TOP, W, H);
    else {
      c.fillStyle = "#c6c6c6";
      c.fillRect(0, TOP, W, H);
    }
    this.drawTab(t, true);
    if (t.type !== "inventory") {
      const title = TITLES[t.title] ?? englishName(t.id);
      if (!font.draw(c, title, 8, TOP + 6, "#404040", { shadow: false })) font.onReady.push(() => (this.dirty = true));
      if (t.type === "search") font.draw(c, this.search + (Math.floor(performance.now() / 300) % 2 ? "_" : ""), 82, TOP + 6, "#ffffff");
      // Scroller: 12x15 on a 112-pixel track at (175, 18).
      const rows = this.rows();
      const sy = TOP + 18 + (rows ? Math.round((this.scroll / rows) * (112 - 15)) : 0);
      this.blit(`sprites/container/creative_inventory/${rows ? "scroller" : "scroller_disabled"}`, 175, sy);
    } else this.drawPlayer();
    const h = this.hit(this.mouse[0], this.mouse[1]);
    const hl = (x: number, y: number) => {
      c.fillStyle = "rgba(255,255,255,0.5)";
      c.fillRect(x, TOP + y, 16, 16);
    };
    let hover: ItemStack | null = null;
    if (t.type === "inventory") {
      for (const [slot, x, y] of INV_SLOTS) {
        const st = this.s.inventory[slot];
        if (st) this.drawStack(st, x, TOP + y);
        if (h?.kind === "slot" && h.slot === slot) {
          hl(x, y);
          hover = st;
        }
      }
      if (h?.kind === "destroy") hl(DESTROY[0], DESTROY[1]);
    } else {
      for (let r = 0; r < 5; r++)
        for (let col = 0; col < 9; col++) {
          const i = (this.scroll + r) * 9 + col;
          const st = this.list[i];
          if (st) this.drawStack(st, 9 + col * 18, TOP + 18 + r * 18);
          if (h?.kind === "item" && h.i === i) {
            hl(9 + col * 18, 18 + r * 18);
            hover = st ?? null;
          }
        }
      for (let i = 0; i < 9; i++) {
        const st = this.s.inventory[36 + i];
        if (st) this.drawStack(st, 9 + i * 18, TOP + 112);
        if (h?.kind === "slot" && h.slot === 36 + i) {
          hl(9 + i * 18, 112);
          hover = st;
        }
      }
    }
    if (this.cursor) this.drawStack(this.cursor, Math.round(this.mouse[0] - 8), Math.round(this.mouse[1] - 8));
    else if (hover) drawTooltip(c, itemTooltip(hover, this.s), this.mouse[0], this.mouse[1], W, CANVAS_H);
    else {
      const ti = this.tabAt(this.mouse[0], this.mouse[1]);
      if (ti >= 0) drawTooltip(c, [{ text: TITLES[this.tabs[ti].title] ?? englishName(this.tabs[ti].id), color: "#ffffff" }], this.mouse[0], this.mouse[1], W, CANVAS_H);
      else if (h?.kind === "destroy") drawTooltip(c, [{ text: "Destroy Item", color: "#ffffff" }], this.mouse[0], this.mouse[1], W, CANVAS_H);
    }
  }

  private drawTab(t: TabDef, selected: boolean): void {
    const [x, y] = this.tabPos(t);
    const n = Math.min(7, t.column + 1);
    this.blit(`sprites/container/creative_inventory/tab_${t.row}_${selected ? "selected" : "unselected"}_${n}`, x, y);
    // Coloured sets (the wool icon) show their white member.
    const icon = t.icon ? (this.stack(t.icon) ?? this.stack(`white_${t.icon}`)) : null;
    if (icon) this.drawStack(icon, x + 5, y + 8 + (t.row === "top" ? 1 : -1));
  }

  private skin: HTMLImageElement | null = null;
  /** Front view of the player's skin in the inventory tab's player box (73,6)-(105,49). */
  private drawPlayer(): void {
    if (!this.skin) {
      this.skin = new Image();
      this.skin.onload = () => (this.dirty = true);
      this.skin.src = `/textures/entity/${defaultSkin(this.s.profileUuid ?? "00000000-0000-0000-0000-000000000000").texture}.png`;
    }
    const img = this.skin;
    if (!img.complete || !img.naturalWidth) return;
    const k = 1.25;
    const ox = 89 - 4 * k, oy = TOP + 8;
    const parts: Array<[number, number, number, number, number, number]> = [
      [8, 8, 8, 8, 0, 0], [40, 8, 8, 8, 0, 0],
      [20, 20, 8, 12, 0, 8], [20, 36, 8, 12, 0, 8],
      [44, 20, 4, 12, -4, 8], [36, 52, 4, 12, 8, 8],
      [4, 20, 4, 12, 0, 20], [20, 52, 4, 12, 4, 20],
    ];
    for (const [sx, sy, pw, ph, dx, dy] of parts) this.ctx.drawImage(img, sx, sy, pw, ph, ox + dx * k, oy + dy * k, pw * k, ph * k);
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

const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

function sameComponents(a: ItemStack, b: ItemStack): boolean {
  return JSON.stringify(a.components) === JSON.stringify(b.components) && a.removed.length === b.removed.length;
}
