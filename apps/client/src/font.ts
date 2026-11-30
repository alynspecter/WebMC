/**
 * The game's bitmap font from the included textures/font/ascii.png: a 16x16 grid of 8x8 glyphs
 * indexed by character code. Glyph advance = last opaque column + 2 (one pixel of spacing), space
 * = 4, like vanilla's bitmap font provider. Colours are applied to the white glyphs, with the
 * vanilla drop shadow (the colour at 1/4 brightness, offset by one pixel).
 */
const SIZE = 8;

class BitmapFont {
  private img: HTMLImageElement | null = null;
  private readonly widths = new Array<number>(256).fill(6);
  private readonly tinted = new Map<string, HTMLCanvasElement>();
  ready = false;
  /** Called once the glyphs are loaded (screens redraw). */
  readonly onReady: Array<() => void> = [];

  load(): void {
    if (this.img) return;
    const img = new Image();
    img.onload = () => {
      const cell = img.width / 16;
      const cv = document.createElement("canvas");
      cv.width = img.width;
      cv.height = img.height;
      const g = cv.getContext("2d", { willReadFrequently: true })!;
      g.drawImage(img, 0, 0);
      const px = g.getImageData(0, 0, img.width, img.height).data;
      for (let ch = 0; ch < 256; ch++) {
        const gx = (ch % 16) * cell, gy = Math.floor(ch / 16) * cell;
        let last = -1;
        for (let x = 0; x < cell; x++) for (let y = 0; y < cell; y++) if (px[((gy + y) * img.width + gx + x) * 4 + 3] > 0) last = Math.max(last, x);
        this.widths[ch] = ch === 32 ? 4 : last < 0 ? 0 : Math.round(((last + 1) * SIZE) / cell) + 1;
      }
      this.ready = true;
      for (const f of this.onReady) f();
    };
    img.src = "/textures/font/ascii.png";
    this.img = img;
  }

  private sheet(color: string): HTMLCanvasElement | null {
    if (!this.ready || !this.img) return null;
    let cv = this.tinted.get(color);
    if (cv) return cv;
    cv = document.createElement("canvas");
    cv.width = this.img.width;
    cv.height = this.img.height;
    const g = cv.getContext("2d")!;
    g.drawImage(this.img, 0, 0);
    g.globalCompositeOperation = "multiply";
    g.fillStyle = color;
    g.fillRect(0, 0, cv.width, cv.height);
    g.globalCompositeOperation = "destination-in";
    g.drawImage(this.img, 0, 0);
    this.tinted.set(color, cv);
    return cv;
  }

  private code(ch: string): number {
    const c = ch.charCodeAt(0);
    return c < 256 ? c : 63; // '?' for characters outside ascii.png
  }

  /** Width in font pixels (times `scale`). */
  width(text: string, scale = 1): number {
    let w = 0;
    for (const ch of text) w += this.widths[this.code(ch)];
    return Math.max(0, w - 1) * scale;
  }

  /** Draws text with its top-left at (x, y); returns false until the font has loaded. */
  draw(c: CanvasRenderingContext2D, text: string, x: number, y: number, color = "#ffffff", opts: { shadow?: boolean; scale?: number } = {}): boolean {
    this.load();
    const scale = opts.scale ?? 1;
    const main = this.sheet(color);
    if (!main || !this.img) return false;
    const cell = this.img.width / 16;
    const pass = (sheet: HTMLCanvasElement, ox: number, oy: number) => {
      let cx = x + ox;
      for (const ch of text) {
        const k = this.code(ch);
        c.drawImage(sheet, (k % 16) * cell, Math.floor(k / 16) * cell, cell, cell, cx, y + oy, SIZE * scale, SIZE * scale);
        cx += this.widths[k] * scale;
      }
    };
    if (opts.shadow !== false) {
      const shadow = this.sheet(shadowOf(color));
      if (shadow) pass(shadow, scale, scale);
    }
    pass(main, 0, 0);
    return true;
  }
}

function shadowOf(color: string): string {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
  if (!m) return "#3f3f3f";
  const q = (h: string) => Math.floor(parseInt(h, 16) / 4).toString(16).padStart(2, "0");
  return `#${q(m[1])}${q(m[2])}${q(m[3])}`;
}

export const font = new BitmapFont();
