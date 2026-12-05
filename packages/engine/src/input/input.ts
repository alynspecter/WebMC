/**
 * Keyboard / mouse input with pointer lock. Key state is tracked by KeyboardEvent.code so layouts
 * don't matter. Edge-triggered presses are consumed once per tick with `consumePress`.
 */
export interface KeyBindings {
  forward: string;
  back: string;
  left: string;
  right: string;
  jump: string;
  sneak: string;
  sprint: string;
  chat: string;
  command: string;
  debug: string;
  drop: string;
  inventory: string;
}

export const DEFAULT_BINDINGS: KeyBindings = {
  forward: "KeyW",
  back: "KeyS",
  left: "KeyA",
  right: "KeyD",
  jump: "Space",
  sneak: "ShiftLeft",
  sprint: "ControlLeft",
  chat: "KeyT",
  command: "Slash",
  debug: "F3",
  drop: "KeyQ",
  inventory: "KeyE",
};

export class InputManager {
  readonly bindings: KeyBindings = { ...DEFAULT_BINDINGS };
  sensitivity = 0.15;
  private readonly down = new Set<string>();
  private readonly pressed = new Set<string>();
  private mouseDX = 0;
  private mouseDY = 0;
  private wheel = 0;
  private buttons = 0;
  private buttonPresses = 0;
  /** When false (chat/menus open) game input is ignored. */
  enabled = true;
  private lastTap = new Map<string, number>();
  private doubleTaps = new Set<string>();
  private readonly cleanup: Array<() => void> = [];

  constructor(private readonly element: HTMLElement) {
    const on = <K extends keyof WindowEventMap>(t: K, f: (e: WindowEventMap[K]) => void) => {
      window.addEventListener(t, f as EventListener);
      this.cleanup.push(() => window.removeEventListener(t, f as EventListener));
    };
    on("keydown", (e) => {
      if (!this.enabled) return;
      // Slash and Quote open Firefox's Quick Find, which would take the focus (and the typed command).
      if (this.locked && (e.code === "Space" || e.code.startsWith("Arrow") || e.code === "Tab" || e.code === "F3" || e.code === "Slash" || e.code === "Quote" || e.key === "/" || (e.ctrlKey && e.code !== "KeyW"))) e.preventDefault();
      if (!e.repeat) {
        this.pressed.add(e.code);
        // "/" sits on another key in many layouts (Shift+7 in German): count it as the command key too.
        if (e.key === "/" && e.code !== "Slash") this.pressed.add("Slash");
        const now = performance.now();
        if (now - (this.lastTap.get(e.code) ?? -1e9) < 300) this.doubleTaps.add(e.code);
        this.lastTap.set(e.code, now);
      }
      this.down.add(e.code);
    });
    on("keyup", (e) => this.down.delete(e.code));
    on("blur", () => {
      this.down.clear();
      this.buttons = 0;
    });
    on("mousemove", (e) => {
      if (!this.locked) return;
      this.mouseDX += e.movementX;
      this.mouseDY += e.movementY;
    });
    on("mousedown", (e) => {
      if (!this.locked) return;
      this.buttons |= 1 << e.button;
      this.buttonPresses |= 1 << e.button;
    });
    on("mouseup", (e) => {
      this.buttons &= ~(1 << e.button);
    });
    on("wheel", (e) => {
      if (this.locked) this.wheel += Math.sign(e.deltaY);
    });
    on("contextmenu", (e) => {
      if (this.locked) e.preventDefault();
    });
  }

  get locked(): boolean {
    return document.pointerLockElement === this.element;
  }

  requestLock(): void {
    // Browsers reject pointer lock without a user gesture or in some embedded views; the pause
    // screen's Resume button / a canvas click retries with a gesture.
    try {
      const p = this.element.requestPointerLock?.() as unknown as Promise<void> | undefined;
      p?.catch?.(() => {});
    } catch {
      /* ignored */
    }
  }

  releaseLock(): void {
    if (this.locked) document.exitPointerLock();
  }

  isDown(code: string): boolean {
    return this.enabled && this.down.has(code);
  }

  action(name: keyof KeyBindings): boolean {
    return this.isDown(this.bindings[name]);
  }

  consumePress(code: string): boolean {
    const had = this.pressed.has(code);
    this.pressed.delete(code);
    return had && this.enabled;
  }

  consumeDoubleTap(code: string): boolean {
    const had = this.doubleTaps.has(code);
    this.doubleTaps.delete(code);
    return had && this.enabled;
  }

  /** Mouse movement since last call, in degrees (yaw, pitch). */
  consumeLook(): [number, number] {
    const dx = this.mouseDX * this.sensitivity;
    const dy = this.mouseDY * this.sensitivity;
    this.mouseDX = this.mouseDY = 0;
    return [dx, dy];
  }

  consumeWheel(): number {
    const w = this.wheel;
    this.wheel = 0;
    return w;
  }

  mouseDown(button: number): boolean {
    return this.enabled && this.locked && (this.buttons & (1 << button)) !== 0;
  }

  consumeClick(button: number): boolean {
    const had = (this.buttonPresses & (1 << button)) !== 0;
    this.buttonPresses &= ~(1 << button);
    return had && this.enabled;
  }

  /** Drop presses accumulated while input was disabled. */
  clearEdges(): void {
    this.pressed.clear();
    this.doubleTaps.clear();
    this.buttonPresses = 0;
  }

  dispose(): void {
    for (const c of this.cleanup) c();
  }
}
