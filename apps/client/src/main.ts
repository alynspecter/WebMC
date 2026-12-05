import { RX, RY, RZ, T, chain } from "./mat4";
import { Particles } from "./particles";
import {
  ChunkStore,
  InputManager,
  MeshManager,
  WorkerPool,
  WorldRenderer,
  buildBlockShapes,
  buildServerRegistry,
  raycastBlocks,
  BLOCK_DEFAULTS,
  lightColor,
  biomeColorTable,
  type EntityDraw,
  BLOCK_STATES,
  type BlockRegistry,
  type BlockShapes,
  type MovementInput,
  type RayHit,
  type SectionMesh,
  registerLayerModels,
  type JarBlockData,
  type EntityLayersFile,
} from "@webcraft/engine";
import { DATA_COMPONENT_TYPES, ENTITY_TYPES, GAME_VERSION, ITEMS, PROTOCOL_VERSION, ProtocolConnection, queryStatus, streamZlib, textToPlain, type DecodedChunk } from "@webcraft/protocol";
import { ServerSession, type ItemData } from "@webcraft/session";
import { connectViaBridge } from "./bridgeTransport";
import { Hud } from "./hud";
import { loadTexturePack, type LoadedPack } from "./texturePack";
import { iconSources, type IconSources } from "./icons";
import { EntityScene, loadImage } from "./entityScene";
import { ContainerScreen } from "./containerScreen";
import { CreativeScreen } from "./creativeScreen";
import { setColormaps, setItemModelData, type ItemModelData } from "./itemModels";
import { local } from "./localAddons";
import { loadSpecialItems } from "./specialItems";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>("view");
const msg = $("connect-msg");

interface Assets {
  registry: BlockRegistry;
  shapes: BlockShapes;
  renderer: WorldRenderer;
  pool: WorkerPool;
  items: ItemData;
  pack: LoadedPack | null;
  icons: IconSources;
  scene: EntityScene;
}

let assets: Assets | null = null;
/** Mesh jobs allowed at once while playing (see loadAssets). */
let playJobs = 2;

/** Builds registry, renderer and workers from the client's own block table and included textures. */
async function loadAssets(): Promise<Assets> {
  if (assets) return assets;
  // Block models from the game JAR (assets/models/blocks.json, written by the import); without
  // them the hand-written block shapes are used.
  const jarBlocks = await fetch("/models/blocks.json")
    .then((r) => (r.ok ? (r.json() as Promise<JarBlockData>) : null))
    .catch(() => null);
  const registry = buildServerRegistry(BLOCK_STATES, jarBlocks);
  if (jarBlocks) console.info(`Block models from the game JAR: ${Object.keys(jarBlocks.blockstates).length} blockstates`);
  const shapes = buildBlockShapes(registry);
  // Textures imported from the player's JAR; anything missing shows the missing texture.
  // Block textures used outside block states: breaking stages, item frames.
  const extraTextures = [...Array.from({ length: 10 }, (_, i) => `destroy_stage_${i}`), "item_frame", "glow_item_frame", "birch_planks"];
  const pack = await loadTexturePack([...registry.textureNames(), ...extraTextures]).catch((e: Error) => {
    console.warn(`Textures not loaded: ${e.message}`);
    return null;
  });
  if (pack) console.info(`Textures: ${pack.blocks.size} block textures, ${pack.items.size} item icons`);
  // Entity models extracted from the game JAR by the import (assets/models); hand-made models stay.
  try {
    const res = await fetch("/models/entity_layers.json");
    if (res.ok) {
      const added = registerLayerModels((await res.json()) as EntityLayersFile, ENTITY_TYPES, pack?.entityTextures ?? new Set());
      console.info(`Entity models from the game JAR: ${added.length} types (${added.join(", ")})`);
    }
  } catch (e) {
    console.warn(`Entity models not loaded: ${(e as Error).message}`);
  }
  const renderer = new WorldRenderer(canvas, registry.textureNames(), pack?.blocks, local.blockTexture, local.crackTexture);
  if (pack) renderer.setAnimations([...pack.animated].map(([name, a]) => ({ name, ...a })));
  const table = registry.buildRenderTable((n) => renderer.textureLayer(n));
  // Up to 4 mesh workers, all of them busy behind the loading screen. In game only as many jobs
  // run at once as Sodium's chunk builder rule gives threads (max(cores / 3, cores - 6)): 4 busy
  // workers on a 6-core machine made every frame ~15 ms while terrain streamed in.
  const cores = navigator.hardwareConcurrency || 4;
  const workers = Math.max(1, Math.min(4, cores - 1));
  playJobs = Math.max(1, Math.min(workers, Math.max(Math.floor(cores / 3), cores - 6)));
  const pool = new WorkerPool(() => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }), workers, { table });
  const items: ItemData = { componentNames: DATA_COMPONENT_TYPES, itemNames: ITEMS, blockDefaults: BLOCK_DEFAULTS };
  // Item icons from the game's item models (assets/models/items.json) and block models.
  const itemModels = await fetch("/models/items.json")
    .then((r) => (r.ok ? (r.json() as Promise<{ items: ItemModelData["items"]; models: ItemModelData["models"] }>) : null))
    .catch(() => null);
  if (itemModels && pack) {
    setItemModelData({ items: itemModels.items, models: { ...(jarBlocks?.models as ItemModelData["models"] | undefined), ...itemModels.models } });
    setColormaps(pack.colormaps.grass);
    await loadSpecialItems(itemModels.items);
  }
  const icons = iconSources(pack);
  const scene = new EntityScene(renderer.gl, registry, items, icons, pack ? { entityTextures: pack.entityTextures, variants: pack.variants } : null);
  assets = { registry, shapes, renderer, pool, items, pack, icons, scene };
  return assets;
}

// ---- Connect screen ------------------------------------------------------------------------

const fields = ["bridge", "host", "port", "user", "rd", "scale"] as const;
function loadFields(): void {
  const saved = JSON.parse(localStorage.getItem("webcraft.connect") ?? "{}") as Record<string, string>;
  for (const f of fields) if (saved[f]) $<HTMLInputElement>(`f-${f}`).value = saved[f];
  $<HTMLInputElement>("f-token").value = sessionStorage.getItem("webcraft.token") ?? "";
  // The bridge prints a URL with #bridge=...&token=... (fragment: never sent to any server).
  const hash = new URLSearchParams(location.hash.slice(1));
  if (hash.get("bridge")) $<HTMLInputElement>("f-bridge").value = hash.get("bridge")!;
  if (hash.get("token")) $<HTMLInputElement>("f-token").value = hash.get("token")!;
  if (hash.size) history.replaceState(null, "", location.pathname);
  // Opened from another PC on the network: the bridge runs on the PC that served this page.
  const bridge = $<HTMLInputElement>("f-bridge");
  const page = location.hostname;
  if (!hash.get("bridge") && page && !isLoopback(page) && /^wss?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:|\/|$)/.test(bridge.value)) {
    bridge.value = bridge.value.replace(/^(wss?:\/\/)(\[[^\]]*\]|[^:/]+)/, `$1${page.includes(":") ? `[${page}]` : page}`);
  }
}
const isLoopback = (h: string) => h === "localhost" || h === "127.0.0.1" || h === "[::1]" || h === "::1";
function saveFields(): void {
  const o: Record<string, string> = {};
  for (const f of fields) o[f] = $<HTMLInputElement>(`f-${f}`).value;
  localStorage.setItem("webcraft.connect", JSON.stringify(o));
  sessionStorage.setItem("webcraft.token", $<HTMLInputElement>("f-token").value);
}
function form() {
  return {
    bridge: $<HTMLInputElement>("f-bridge").value.trim(),
    token: $<HTMLInputElement>("f-token").value.trim(),
    host: $<HTMLInputElement>("f-host").value.trim(),
    port: Number($<HTMLInputElement>("f-port").value),
    user: $<HTMLInputElement>("f-user").value.trim(),
    rd: Math.max(2, Math.min(32, Number($<HTMLInputElement>("f-rd").value) || 8)),
    scale: Math.max(0.25, Math.min(1, Number($<HTMLInputElement>("f-scale").value) || 1)),
  };
}

function show(id: string | null): void {
  for (const s of ["screen-connect", "screen-pause", "screen-dead", "screen-coc", "screen-disconnected"]) $(s).hidden = s !== id;
}

$("b-status").onclick = async () => {
  const f = form();
  saveFields();
  msg.textContent = "Pinging…";
  try {
    const t = await connectViaBridge(f.bridge, f.token, f.host, f.port);
    const st = await queryStatus(t, streamZlib, f.host, f.port);
    const players = st.json.players as { online?: number; max?: number } | undefined;
    const compat = st.protocol === PROTOCOL_VERSION ? "compatible" : `NOT compatible (client speaks ${PROTOCOL_VERSION})`;
    msg.textContent = `${textToPlain(st.json.description)}\n${st.versionName} (protocol ${st.protocol}, ${compat}) · ${players?.online ?? "?"}/${players?.max ?? "?"} players · ${st.latencyMs} ms`;
  } catch (e) {
    msg.textContent = (e as Error).message;
  }
};

$("b-connect").onclick = () => void connect();
$("b-back").onclick = () => show("screen-connect");

loadFields();

// ---- Game ---------------------------------------------------------------------------------


async function connect(transferredTo?: { host: string; port: number }): Promise<void> {
  const f = form();
  saveFields();
  const btn = $<HTMLButtonElement>("b-connect");
  btn.disabled = true;
  msg.textContent = "Loading textures…";
  // Hosts that start a sleeping server on the first join attempt (e.g. exaroton) reset that first
  // connection while the server boots. Retry a few times when the server drops us before play.
  const MAX_ATTEMPTS = 4;
  // Servers behind a routing proxy (e.g. exaroton) answer with a Transfer packet; the client then
  // logs in to the given address with handshake intent 3. At most 3 hops.
  const MAX_TRANSFERS = 3;
  let target = transferredTo ? { ...transferredTo, intent: 3 as 2 | 3 } : { host: f.host, port: f.port, intent: 2 as 2 | 3 };
  let transfers = transferredTo ? 1 : 0;
  let game: Game | null = null;
  try {
    const a = await loadAssets();
    for (let attempt = 1; ; attempt++) {
      try {
        msg.textContent = `Connecting to ${target.host}:${target.port} through the bridge…${attempt > 1 ? ` (attempt ${attempt}/${MAX_ATTEMPTS})` : ""}`;
        const transport = await connectViaBridge(f.bridge, f.token, target.host, target.port).catch((e: Error) => {
          if (/not in the bridge allowlist/.test(e.message) && transfers > 0) {
            throw new Error(
              `${f.host}:${f.port} transferred this client to ${target.host}:${target.port}, which the bridge does not allow.\n` +
                `Add "${target.host}:${target.port}" (or a pattern such as "${target.host.replace(/\.\d+$/, ".*")}:${target.port}") to "allowedTargets" in bridge.config.json, restart the bridge, and connect again.`,
            );
          }
          throw e;
        });
        msg.textContent = transfers ? `Logging in at ${target.host}:${target.port} (transferred)…` : "Logging in…";
        a.renderer.renderScale = f.scale;
        game = new Game(a, f.rd);
        a.scene.skinBase = f.bridge.replace(/^ws/, "http").replace(/\/$/, "");
        // Dev builds only: a handle for inspecting the running game from the browser console.
        if (import.meta.env.DEV) (window as unknown as { webcraft?: Game }).webcraft = game;
        await game.start(transport, target.host, target.port, f.user, target.intent);
        return;
      } catch (e) {
        const transferTo = game?.conn?.transferTarget ?? null;
        game?.stop();
        game = null;
        if (transferTo) {
          if (++transfers > MAX_TRANSFERS) throw new Error(`Too many transfers (last: ${transferTo.host}:${transferTo.port})`);
          target = { host: transferTo.host, port: transferTo.port, intent: 3 };
          attempt = 0; // a transfer is not a failed attempt
          show("screen-connect");
          continue;
        }
        const text = (e as Error).message;
        const transient = /reset the connection|Connection closed|tcp closed|timed out/i.test(text);
        if (!transient || attempt >= MAX_ATTEMPTS) throw e;
        show("screen-connect");
        msg.textContent = `Server dropped the connection (it may be starting up); retrying in 3 s… (${attempt}/${MAX_ATTEMPTS})`;
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
  } catch (e) {
    msg.textContent = (e as Error).message;
    show("screen-connect");
  } finally {
    btn.disabled = false;
  }
}

class Game {
  readonly store = new ChunkStore();
  readonly input = new InputManager(canvas);
  readonly hud: Hud;
  conn!: ProtocolConnection;
  session!: ServerSession;
  meshes: MeshManager;
  private running = true;
  private prev = { x: 0, y: 0, z: 0 };
  yaw = 0;
  pitch = 0;
  private sprintLatch = false;
  private particles: Particles | null = null;
  private animTick = 0;
  /** Vanilla GameRenderer fovModifier (eased toward the player's FOV modifier each tick). */
  private fovMod = 1;
  private oFovMod = 1;
  /** Vanilla view bobbing state (Player.bob, Entity.walkDist) and hurt/death tilt timers. */
  private bob = 0;
  private oBob = 0;
  private walkDist = 0;
  private walkDistO = 0;
  private hurtTime = 0;
  private deathTime = 0;
  private lastHealthSeen = 20;
  /** Dev builds only: camera placed independently of the player (null = follow the player). */
  devCamera: { x: number; y: number; z: number; yaw: number; pitch: number } | null = null;
  /** Vanilla sprintTriggerTime: ticks left in which a second forward press starts sprinting. */
  private sprintTrigger = 0;
  private forwardWasDown = false;
  private target: RayHit | null = null;
  private frames = 0;
  private fps = 0;
  private fpsTime = performance.now();
  private frameMs = 0;
  private tickMs = 0;
  private chatting = false;
  private chatHistory: string[] = [];
  private historyPos = 0;
  private historyDraft = "";
  container!: ContainerScreen;
  creative!: CreativeScreen;
  private dropWasDown = false;
  private readonly labelEls: HTMLDivElement[] = [];
  private acc = 0;

  constructor(
    private readonly a: Assets,
    private readonly renderDistance: number,
  ) {
    this.hud = new Hud(a.icons);
    a.renderer.clear();
    const runner = {
      mesh: (padded: Uint16Array, priority: number, light?: Uint8Array, tints?: Uint32Array, origin?: [number, number, number]) =>
        a.pool.run<SectionMesh>({ type: "mesh", padded, light, tints, origin }, [padded.buffer, ...(light ? [light.buffer] : []), ...(tints ? [tints.buffer] : [])], priority),
    };
    this.meshes = new MeshManager(this.store, runner, a.renderer, a.registry.buildRenderTable(() => 0).opaque);
    this.meshes.onError = (e) => console.error(`Mesh error: ${e.message}`);
  }

  /** Sends a report to the bridge (kept only by a bridge that records; others drop it). */
  private telemetry: (o: object) => void = () => {};

  async start(transport: Awaited<ReturnType<typeof connectViaBridge>>, host: string, port: number, username: string, intent: 2 | 3 = 2): Promise<void> {
    this.telemetry = (o) => (transport as { telemetry?: (o: object) => void }).telemetry?.(o);
    const decoder = {
      decode: (body: Uint8Array, sectionCount: number) => this.a.pool.run<DecodedChunk>({ type: "decode", body, sectionCount }, [body.buffer], -1),
    };
    this.conn = new ProtocolConnection(transport, streamZlib, {
      playPacket: (name, id, r) => this.session.handlePacket(name, id, r),
      reconfiguring: () => this.session.onReconfigure(),
      codeOfConduct: (text, accept) => this.showCodeOfConduct(text, accept),
      disconnected: (reason, byServer) => this.onDisconnect(reason, byServer),
      log: (level, m) => (level === "info" ? console.info(m) : level === "warn" ? console.warn(m) : console.error(m)),
    });
    this.session = new ServerSession(this.conn, this.store, this.a.registry, this.a.shapes, decoder, {
      chat: (text, overlay) => (overlay ? this.hud.actionBar(text) : this.hud.log(text)),
      windowOpened: () => {
        // A container opened by the server replaces the creative inventory.
        this.creative.closedByServer();
        this.openContainer();
      },
      windowClosed: () => this.container.closedByServer(),
      died: () => {
        this.input.releaseLock();
        show("screen-dead");
      },
      respawned: () => {
        this.meshes.reset();
        show(null);
      },
      dimensionCleared: () => this.meshes.reset(),
      log: (level, m) => (level === "info" ? console.info(m) : level === "warn" ? console.warn(m) : console.error(m)),
    }, this.a.items);
    const backToGame = () => {
      // Back to the game: re-capture the mouse (the closing key press counts as the user gesture).
      this.input.enabled = true;
      this.input.requestLock();
    };
    this.container = new ContainerScreen(this.session, this.a.icons, this.a.registry, this.a.items, backToGame);
    this.creative = new CreativeScreen(this.session, this.a.icons, this.a.registry, this.a.items, backToGame);
    this.wireUi();
    await this.conn.login({ host, port, username, intent, settings: { viewDistance: this.renderDistance } });
    show(null);
    $("hud").hidden = false;
    console.info(`Connected to ${host}:${port} as ${this.conn.profile?.name}`);
    this.input.requestLock();
    requestAnimationFrame((t) => this.frame(t, t));
    // Expose a read-only handle for the debug console and automated checks.
    (window as unknown as { webcraft: unknown }).webcraft = { session: this.session, store: this.store, meshes: this.meshes, conn: this.conn, game: this };
  }

  private wireUi(): void {
    $("b-resume").onclick = () => {
      show(null);
      this.input.requestLock();
    };
    $("b-disconnect").onclick = () => this.conn.disconnect("Disconnected");
    $("b-title").onclick = () => this.conn.disconnect("Disconnected");
    $("b-respawn").onclick = () => {
      this.session.respawn();
      show(null);
      this.input.requestLock();
    };
    canvas.onclick = () => {
      if (!this.chatting && !this.session.status.dead) this.input.requestLock();
    };
    document.onpointerlockchange = () => {
      if (!this.running) return;
      // Esc in bed gets up, as on the game's in-bed screen.
      if (!this.input.locked && this.session.status.sleepingAt) this.session.leaveBed();
      else if (!this.input.locked && !this.chatting && !this.container.open && !this.creative.open && !this.session.status.dead && $("screen-coc").hidden) show("screen-pause");
      else if (this.input.locked) show(null);
    };
    // Capture phase on window: the screen's keys (E/Esc to close, 1-9, Q) never reach the game's
    // key handler, so the E that closes the inventory cannot reopen it.
    window.addEventListener(
      "keydown",
      (e) => {
        const screen = this.creative?.open ? this.creative : this.container;
        if (this.running && screen?.open && screen.onKey(e)) {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
      },
      { capture: true },
    );
    const chatInput = $<HTMLInputElement>("chat-input");
    chatInput.onkeydown = (e) => {
      if (e.key === "Enter") {
        const text = chatInput.value.trim();
        if (text) {
          // Like the game: remember sent lines (Up/Down recall them), commands included.
          if (this.chatHistory[this.chatHistory.length - 1] !== text) this.chatHistory.push(text);
          if (this.chatHistory.length > 100) this.chatHistory.shift();
          this.session.chat(text);
        }
        this.closeChat();
      } else if (e.key === "Escape") this.closeChat();
      else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        e.preventDefault();
        const n = this.chatHistory.length;
        if (this.historyPos === n) this.historyDraft = chatInput.value;
        this.historyPos = Math.max(0, Math.min(n, this.historyPos + (e.key === "ArrowUp" ? -1 : 1)));
        chatInput.value = this.historyPos === n ? this.historyDraft : this.chatHistory[this.historyPos];
        chatInput.setSelectionRange(chatInput.value.length, chatInput.value.length);
      }
      e.stopPropagation();
    };
  }

  /** Inventory (E) or a server-opened container: free the mouse and show the screen. */
  private openContainer(): void {
    this.input.enabled = false;
    this.input.releaseLock();
    this.container.show();
  }

  /** Creative mode's inventory (E without a container open). */
  private openCreative(): void {
    this.input.enabled = false;
    this.input.releaseLock();
    this.creative.show();
  }

  private openChat(prefix: string): void {
    this.chatting = true;
    this.input.enabled = false;
    this.input.releaseLock();
    const ci = $<HTMLInputElement>("chat-input");
    ci.hidden = false;
    ci.value = prefix;
    this.historyPos = this.chatHistory.length;
    $("hud").classList.add("chatting");
    setTimeout(() => ci.focus(), 0);
  }

  private closeChat(): void {
    const ci = $<HTMLInputElement>("chat-input");
    ci.hidden = true;
    ci.blur();
    $("hud").classList.remove("chatting");
    this.chatting = false;
    this.input.enabled = true;
    this.input.clearEdges();
    this.input.requestLock();
  }

  private showCodeOfConduct(text: string, accept: () => void): void {
    $("coc-text").textContent = text;
    show("screen-coc");
    $("b-coc-accept").onclick = () => {
      accept();
      show("screen-connect");
      msg.textContent = "Code of Conduct acknowledged; continuing login…";
    };
    $("b-coc-decline").onclick = () => this.conn.disconnect("Declined the Code of Conduct");
  }

  private onDisconnect(reason: string, byServer: boolean): void {
    if (!this.running) return;
    const transfer = this.conn.transferTarget;
    const wasPlaying = this.session?.playing ?? false;
    this.stop();
    if (transfer && wasPlaying) {
      // Transfer during play: reconnect to the new server (a transfer during login is handled by connect()).
      show("screen-connect");
      void connect(transfer);
      return;
    }
    if (transfer) return;
    $("disconnect-reason").textContent = `${byServer ? "Server: " : ""}${reason}`;
    show("screen-disconnected");
  }

  stop(): void {
    this.running = false;
    this.input.releaseLock();
    this.input.dispose();
    this.meshes.dispose();
    this.a.pool.clearQueue();
    this.a.renderer.clear();
    $("hud").hidden = true;
  }

  private reach(): number {
    return this.session.status.gameMode === 1 ? 5 : 4.5;
  }

  private raycastFrom(x: number, y: number, z: number): RayHit | null {
    const [dx, dy, dz] = this.session.player.lookVector();
    return raycastBlocks(this.store, this.a.shapes, x, y, z, dx, dy, dz, this.reach());
  }

  /** Biome colours: built once the server's biome registry is known, then everything re-meshed. */
  private biomesReady = false;
  private updateBiomes(): void {
    if (this.biomesReady) return;
    const reg = this.session.registryData("minecraft:worldgen/biome");
    if (!reg) return;
    this.biomesReady = true;
    this.store.biomeTable = biomeColorTable(reg.data, this.a.pack?.colormaps ?? {});
    this.meshes.remeshAll();
  }

  /** Nether portal effect (LocalPlayer.spinningEffectIntensity) and last tick's value. */
  private portalFx = 0;
  /** Ticks in bed (Player.sleepCounter, for the fade to dark). */
  private sleepTicks = 0;
  private oPortalFx = 0;

  /** True if the player's box overlaps a nether portal block. */
  private inPortal(): boolean {
    const m = this.session.player;
    const r = 0.3;
    for (let x = Math.floor(m.x - r); x <= Math.floor(m.x + r); x++)
      for (let y = Math.floor(m.y); y <= Math.floor(m.y + m.height); y++)
        for (let z = Math.floor(m.z - r); z <= Math.floor(m.z + r); z++)
          if (this.a.registry.tryGet(this.store.getBlock(x, y, z))?.block === "nether_portal") return true;
    return false;
  }

  private tick(): void {
    // Vanilla: +0.0125 per tick inside a portal (full after 4 s), -0.05 per tick outside.
    this.oPortalFx = this.portalFx;
    this.portalFx = this.session.playing && this.inPortal() ? Math.min(1, this.portalFx + 0.0125) : Math.max(0, this.portalFx - 0.05);
    this.sleepTicks = this.session.status.sleepingAt ? Math.min(110, this.sleepTicks + 1) : 0;
    this.updateBiomes();
    const t0 = performance.now();
    const s = this.session;
    const m = s.player;
    this.a.renderer.tickAnimations(++this.animTick);
    // AbstractClientPlayer.getFieldOfViewModifier: flying x1.1, sprint speed (x1.3) -> (1.3 + 1) / 2,
    // a drawn bow zooms in up to 15%; GameRenderer.tickFov eases halfway each tick.
    let fovTarget = (m.abilities.flying ? 1.1 : 1) * (m.sprinting ? 1.15 : 1);
    if (s.usingTicks >= 0 && s.itemName(s.heldItem) === "bow") {
      const u = s.usingTicks / 20;
      fovTarget *= 1 - (u > 1 ? 1 : u * u) * 0.15;
    }
    this.oFovMod = this.fovMod;
    this.fovMod = Math.max(0.1, Math.min(1.5, this.fovMod + (fovTarget - this.fovMod) * 0.5));
    if (s.playing) (this.particles ??= new Particles(this.a.registry)).tick((x, y, z) => this.store.getBlock(x, y, z), m.x, m.y, m.z);
    // Walk distance (Entity.move: 0.6 x horizontal distance) and bob (Player.aiStep).
    const moved = Math.hypot(m.x - this.prev.x, m.z - this.prev.z);
    this.walkDistO = this.walkDist;
    this.walkDist += moved * 0.6;
    this.oBob = this.bob;
    const target = m.onGround && !s.status.dead && !m.inLiquid && !m.abilities.flying ? Math.min(0.1, moved) : 0;
    this.bob += (target - this.bob) * 0.4;
    // Hurt tilt: 10 ticks from a health drop; death tilt counts up while dead.
    if (s.status.health < this.lastHealthSeen - 0.01 && !s.status.dead) this.hurtTime = 10;
    this.lastHealthSeen = s.status.health;
    if (this.hurtTime > 0) this.hurtTime--;
    this.deathTime = s.status.dead ? this.deathTime + 1 : 0;
    this.prev = { x: m.x, y: m.y, z: m.z };
    const inp = this.input;
    for (let i = 1; i <= 9; i++) if (inp.consumePress(`Digit${i}`)) s.selectSlot(i - 1);
    const wheel = inp.consumeWheel();
    if (wheel) s.selectSlot((s.status.selectedSlot + wheel + 9) % 9);
    if (inp.consumePress(inp.bindings.debug)) this.hud.toggleDebug();
    if (inp.locked && inp.consumePress(inp.bindings.inventory)) return s.status.gameMode === 1 && !s.openWindow ? this.openCreative() : this.openContainer();
    if (inp.locked && inp.consumePress(inp.bindings.chat)) return this.openChat("");
    if (inp.locked && inp.consumePress(inp.bindings.command)) return this.openChat("/");
    if (inp.consumeDoubleTap(inp.bindings.jump) && s.status.mayFly) s.setFlying(!s.status.flying);
    // Vanilla double-tap sprint (LocalPlayer.aiStep): a forward press starts a 7-tick window; a
    // second press inside it sprints. Presses shorter than a tick still count (key-down edge).
    const fwdDown = inp.action("forward");
    const fwdPressed = inp.consumePress(inp.bindings.forward) || (fwdDown && !this.forwardWasDown);
    inp.consumeDoubleTap(inp.bindings.forward);
    if (this.sprintTrigger > 0) this.sprintTrigger--;
    if (fwdPressed && !this.sprintLatch && !s.player.sneaking && (s.player.onGround || s.player.abilities.flying)) {
      if (this.sprintTrigger > 0) this.sprintLatch = true;
      else this.sprintTrigger = 7;
    }
    this.forwardWasDown = fwdDown;
    const fwd = (fwdDown ? 1 : 0) - (inp.action("back") ? 1 : 0);
    if (fwd <= 0 || (s.player.horizontalCollision && !s.player.minorHorizontalCollision)) this.sprintLatch = false;
    const input: MovementInput = {
      forward: fwd,
      strafe: (inp.action("left") ? 1 : 0) - (inp.action("right") ? 1 : 0),
      jump: inp.action("jump"),
      sneak: inp.action("sneak"),
      sprint: inp.action("sprint") || this.sprintLatch,
    };
    s.tick(input, { yaw: this.yaw, pitch: this.pitch });
    const dropDown = inp.action("drop") && inp.locked;
    if (dropDown && !this.dropWasDown) s.dropItem(inp.isDown("ControlLeft"));
    this.dropWasDown = dropDown;

    if (s.playing && inp.locked) {
      const hit = this.raycastFrom(m.x, m.y + m.eyeHeight, m.z);
      // Entity under the crosshair (closer than the targeted block) is attacked on a fresh click.
      const reach = s.status.gameMode === 1 ? 5 : 3;
      const look = m.lookVector();
      const ent = this.a.scene.pick(s, [m.x, m.y + m.eyeHeight, m.z], look, reach, true);
      const entityFirst = ent && (!hit || ent.dist < hit.distance);
      if (entityFirst && inp.consumeClick(0)) {
        this.a.scene.startSwing();
        s.attackEntity(ent.id);
      } else if (inp.mouseDown(0) && !entityFirst) {
        // Vanilla: holding attack keeps swinging only while mining a block; on air (or after a
        // miss) there is one swing per click.
        if (hit) {
          this.a.scene.startSwing();
          s.attackBlock(hit);
        } else {
          s.stopDigging();
          if (inp.consumeClick(0)) {
            this.a.scene.startSwing();
            s.punch();
          }
        }
      } else s.stopDigging();
      inp.consumeClick(0);
      // An entity in front of the targeted block (item frame, lead knot, mob, villager) takes the
      // right click, not the block behind it: Interact (captured from the real client), once per press.
      const useEntity = s.playing ? this.a.scene.pick(s, [m.x, m.y + m.eyeHeight, m.z], look, reach, false) : null;
      const entityInFront = !!useEntity && (!hit || useEntity.dist < hit.distance);
      // Finished eating with a full food bar (or switched items): the item is no longer in use.
      if (s.usingTicks >= 0 && !s.heldIsUsable) s.releaseUse();
      if (entityInFront && inp.consumeClick(2)) {
        s.interactEntity(useEntity!.id);
      } else if (inp.mouseDown(2) && entityInFront) {
        // Held: nothing repeats on entities.
      } else if (inp.mouseDown(2) && (!hit || (s.heldIsUsable && !s.isInteractive(hit))) && s.holdUse()) {
        // Eating, drinking, drawing a bow: one Use Item, then hold.
      } else if (inp.mouseDown(2)) {
        this.a.scene.startSwing();
        if (hit) s.useOn(hit, false);
        else s.useItem();
      } else s.releaseUse();
      inp.consumeClick(2);
    } else s.stopDigging();
    this.tickMs = performance.now() - t0;
  }

  private frame(now: number, last: number): void {
    if (!this.running) return;
    const t0 = performance.now();
    const s = this.session;
    if (this.input.locked && s.playing) {
      const [dy, dp] = this.input.consumeLook();
      this.yaw += dy;
      this.pitch = Math.max(-90, Math.min(90, this.pitch + dp));
    } else if (!s.playing) {
      this.yaw = s.player.yaw;
      this.pitch = s.player.pitch;
    }
    this.acc += Math.min(now - last, 250);
    let ticks = 0;
    while (this.acc >= 50) {
      this.tick();
      this.acc -= 50;
      ticks++;
    }
    const tTick = performance.now();
    const alpha = this.acc / 50;
    const m = s.player;
    let cx = this.prev.x + (m.x - this.prev.x) * alpha;
    // Sleeping: the eye is 0.2 above the player's position on the bed (Pose.SLEEPING).
    let cy = this.prev.y + (m.y - this.prev.y) * alpha + (s.status.sleepingAt ? 0.2 : m.eyeHeight);
    let cz = this.prev.z + (m.z - this.prev.z) * alpha;
    // Dev builds: a detached camera for inspecting the world (window.webcraft.game.devCamera).
    const dc = import.meta.env.DEV ? this.devCamera : null;
    if (dc) {
      [cx, cy, cz] = [dc.x, dc.y, dc.z];
      this.yaw = dc.yaw;
      this.pitch = dc.pitch;
    }
    this.meshes.update(cx, cz);
    const tMesh = performance.now();
    let tEntities = 0;

    // Target from the interpolated camera so the outline tracks smoothly.
    m.yaw = this.yaw;
    m.pitch = this.pitch;
    this.target = s.playing ? this.raycastFrom(cx, cy, cz) : null;
    const dig = s.digProgress;
    const t = this.target;
    const overlay = t ? { x: t.x, y: t.y, z: t.z, boxes: this.a.shapes.outlineFor(t.blockId) ?? [], crackStage: dig && dig.x === t.x && dig.y === t.y && dig.z === t.z ? dig.stage : -1 } : null;

    const { sky, brightness } = this.skyFor(s.status.dimension, s.status.timeOfDay, s.status.rain);
    const scene = this.a.scene;
    const hovered = s.playing ? scene.pick(s, [cx, cy, cz], m.lookVector(), 6, false) : null;
    let labels: ReturnType<EntityScene["build"]>["labels"] = [];
    let viewProj: Float32Array | null = null;
    const view = this.viewBob(alpha);
    this.hud.eyeInWater = this.a.registry.tryGet(this.store.getBlock(Math.floor(cx), Math.floor(cy), Math.floor(cz)))?.block === "water";
    this.hud.portal(this.oPortalFx + (this.portalFx - this.oPortalFx) * alpha, this.animTick);
    this.hud.fire(s.status.onFire && s.status.gameMode !== 3 && !this.devCamera, this.animTick);
    this.hud.sleep(s.status.sleepingAt ? this.sleepTicks + alpha : 0);
    const tPre = performance.now();
    let smoke: EntityDraw[] = [];
    const stats = this.a.renderer.render({ x: cx, y: cy, z: cz, yaw: this.yaw, pitch: this.pitch, fovDeg: 70 * (this.oFovMod + (this.fovMod - this.oFovMod) * alpha), view }, { renderDistanceChunks: this.renderDistance, skyColor: sky, brightness }, overlay, (vp, fog) => {
      const te0 = performance.now();
      const r = this.a.renderer;
      const built = scene.build(s, { x: cx, y: cy, z: cz, yaw: this.yaw, pitch: this.pitch }, alpha, hovered && (!t || hovered.dist < t.distance) ? hovered.id : null, (x0, y0, z0, x1, y1, z1) => r.boxVisible(x0, y0, z0, x1, y1, z1));
      labels = built.labels;
      viewProj = vp;
      const signs = scene.signs(s, (x, y, z) => this.store.getBlock(x, y, z), { x: cx, y: cy, z: cz });
      signs.push(...scene.campfireItems(s, (x, y, z) => this.store.getBlock(x, y, z), { x: cx, y: cy, z: cz }));
      const n = scene.renderer.draw(vp, this.lit([...built.draws, ...signs], cx, cy, cz, brightness), fog, 1);
      if (this.particles) {
        const p = this.particles.draws(scene.renderer, loadImage, { x: cx, y: cy, z: cz, yaw: this.yaw, pitch: this.pitch }, alpha);
        smoke = p.smoke;
        scene.renderer.draw(vp, p.glow, fog, 1);
      }
      tEntities = performance.now() - te0;
      return n;
    }, (vp, fog) => (smoke.length ? scene.renderer.draw(vp, this.lit(smoke, cx, cy, cz, brightness), fog, 1, { blend: true }) : 0));
    const tRender = performance.now();
    this.placeLabels(labels, viewProj);
    if (s.playing && s.status.gameMode !== 3) {
      const canvasEl = this.a.renderer.canvas;
      // The hand and held item take the light at the eyes.
      const eye = this.lightAt(cx, cy, cz, brightness);
      const fp = scene.firstPerson(s, Math.min(now - last, 100)).map((d) => ({ ...d, tint: mulTint(d.tint, eye) }));
      scene.renderer.drawFirstPerson(fp, canvasEl.width / Math.max(1, canvasEl.height), 1, view);
    }

    $("loading").hidden = !s.loadingTerrain;
    // While loading nothing else needs the main thread; while playing, preparing mesh jobs gets a
    // few ms per frame (the workers themselves run off the main thread).
    const loading = s.loadingTerrain || !s.playing;
    this.meshes.maxInFlight = loading ? 8 : playJobs;
    this.meshes.budgetMs = loading ? 24 : 4;
    this.container.update();
    this.creative.update();
    this.hud.update(s, this.a.registry, this.a.items);
    this.frames++;
    const tEnd = performance.now();
    this.frameMs = tEnd - t0;
    this.reportPerf(now - last, {
      ticks,
      tick: tTick - t0,
      mesh: tMesh - tTick,
      pre: tPre - tMesh,
      world: tRender - tPre - tEntities,
      entities: tEntities,
      hud: tEnd - tRender,
      total: tEnd - t0,
    }, stats);
    if (now - this.fpsTime >= 500) {
      this.fps = (this.frames * 1000) / (now - this.fpsTime);
      this.frames = 0;
      this.fpsTime = now;
      this.hud.debug(this.debugText(cx, cy, cz, stats));
    }
    requestAnimationFrame((t2) => this.frame(t2, now));
  }

  /** Frame timings for a local developer add-on (apps/client/src/local/), if one is installed. */
  private reportPerf(gap: number, parts: Record<string, number>, stats: ReturnType<WorldRenderer["render"]>): void {
    if (!local.frame) return;
    const s = this.session;
    local.frame({
      gapMs: gap,
      parts,
      send: this.telemetry,
      scene: () => ({
        entities: s.entities.entities.size,
        particles: this.particles?.count ?? 0,
        meshQueue: this.meshes.stats.pending,
        meshInFlight: this.meshes.stats.inFlight,
        drawCalls: stats.drawCalls,
        quads: stats.quadsDrawn,
        sections: stats.drawnSections,
        occluded: stats.occludedSections,
        chunksReceived: s.stats.chunksReceived,
        blockUpdates: s.stats.blockUpdates,
        cores: navigator.hardwareConcurrency || 0,
        heapMB: Math.round(((performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0) / 1048576),
        pos: [Math.round(s.player.x), Math.round(s.player.y), Math.round(s.player.z)],
      }),
    });
  }

  /**
   * Vanilla GameRenderer.bobHurt then bobView, as one view-space matrix: a roll toward the hit
   * (sin(f^4 pi) x -14 degrees over the 10 hurt ticks), the death roll, and the walking bob
   * (sideways sway, vertical bounce, roll x3 and pitch x5 from the bob amount and walk distance).
   */
  private viewBob(alpha: number): Float32Array | undefined {
    const ms: Float32Array[] = [];
    if (this.deathTime > 0) ms.push(RZ(40 - 8000 / (Math.min(this.deathTime + alpha, 20) + 200)));
    const h = this.hurtTime - alpha;
    // GameRenderer.bobHurt: roll toward the hit's direction (Hurt Animation yaw).
    if (h > 0) {
      const dir = this.session.status.hurtDir;
      ms.push(RY(-dir), RZ(-Math.sin(Math.pow(h / 10, 4) * Math.PI) * 14), RY(dir));
    }
    const dw = this.walkDist - this.walkDistO;
    const f1 = -(this.walkDist + dw * alpha);
    const f2 = this.oBob + (this.bob - this.oBob) * alpha;
    if (f2 > 1e-4) {
      ms.push(T(Math.sin(f1 * Math.PI) * f2 * 0.5, -Math.abs(Math.cos(f1 * Math.PI) * f2), 0));
      ms.push(RZ(Math.sin(f1 * Math.PI) * f2 * 3));
      ms.push(RX(Math.abs(Math.cos(f1 * Math.PI - 0.2) * f2) * 5));
    }
    return ms.length ? chain(...ms) : undefined;
  }

  /** Light colour (lightmap) at a world position: the brighter of its block and the one above. */
  private lightAt(x: number, y: number, z: number, day: number): [number, number, number] {
    const bx = Math.floor(x), by = Math.floor(y), bz = Math.floor(z);
    const sky = Math.max(this.store.getSkyLight(bx, by, bz), this.store.getSkyLight(bx, by + 1, bz));
    const block = Math.max(this.store.getBlockLight(bx, by, bz), this.store.getBlockLight(bx, by + 1, bz));
    return lightColor(sky, block, day);
  }

  /** Entity draws (camera-relative) tinted by the light where they stand. */
  private lit(list: EntityDraw[], cx: number, cy: number, cz: number, day: number): EntityDraw[] {
    return list.map((d) => {
      const [x, y, z] = d.light ?? (d.matrix ? [d.matrix[12], d.matrix[13], d.matrix[14]] : [d.x, d.y, d.z]);
      return { ...d, tint: mulTint(d.tint, this.lightAt(x + cx, y + cy + 0.1, z + cz, day)) };
    });
  }

  /** Name labels: project camera-relative points with the view-projection and place DOM labels. */
  private placeLabels(labels: ReturnType<EntityScene["build"]>["labels"], vp: Float32Array | null): void {
    const box = $("labels");
    let used = 0;
    if (vp) {
      for (const l of labels) {
        const cx = vp[0] * l.x + vp[4] * l.y + vp[8] * l.z + vp[12];
        const cy = vp[1] * l.x + vp[5] * l.y + vp[9] * l.z + vp[13];
        const cw = vp[3] * l.x + vp[7] * l.y + vp[11] * l.z + vp[15];
        if (cw <= 0.05) continue;
        let el = this.labelEls[used];
        if (!el) {
          el = document.createElement("div");
          box.appendChild(el);
          this.labelEls.push(el);
        }
        el.hidden = false;
        if (el.textContent !== l.text) el.textContent = l.text;
        el.style.left = `${((cx / cw) * 0.5 + 0.5) * 100}%`;
        el.style.top = `${(0.5 - (cy / cw) * 0.5) * 100}%`;
        used++;
      }
    }
    for (let i = used; i < this.labelEls.length; i++) this.labelEls[i].hidden = true;
  }

  private skyFor(dim: string, time: number, rain: number): { sky: [number, number, number]; brightness: number } {
    if (dim.endsWith("the_nether")) return { sky: [0.2, 0.03, 0.03], brightness: 0.85 };
    if (dim.endsWith("the_end")) return { sky: [0.06, 0.04, 0.09], brightness: 0.8 };
    const day = Math.max(0, Math.min(1, Math.cos((time / 24000 - 0.25) * 2 * Math.PI) * 2 + 0.5));
    const dim2 = 1 - rain * 0.45;
    const sky: [number, number, number] = [(0.02 + 0.5 * day) * dim2, (0.03 + 0.67 * day) * dim2, (0.08 + 0.92 * day) * dim2];
    return { sky, brightness: (0.28 + 0.72 * day) * (1 - rain * 0.25) };
  }

  private debugText(x: number, y: number, z: number, r: ReturnType<WorldRenderer["render"]>): string {
    const s = this.session;
    const ms = this.meshes.stats;
    const ps = this.a.pool.stats;
    const t = this.target;
    const unhandled = [...this.conn.unhandled.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([n, c]) => `${n}×${c}`).join(" ");
    return [
      `WebCraft · Java ${GAME_VERSION} protocol ${PROTOCOL_VERSION} · ${this.fps.toFixed(0)} fps (frame ${this.frameMs.toFixed(1)} ms, tick ${this.tickMs.toFixed(2)} ms)`,
      `XYZ ${x.toFixed(3)} ${(y - s.player.eyeHeight).toFixed(3)} ${z.toFixed(3)}  chunk ${Math.floor(x) >> 4} ${Math.floor(z) >> 4}  yaw ${(((this.yaw % 360) + 540) % 360 - 180).toFixed(1)} pitch ${this.pitch.toFixed(1)}`,
      `${s.status.dimension} · game mode ${s.status.gameMode} · ${s.player.onGround ? "on ground" : "airborne"}${s.player.abilities.flying ? " · flying" : ""}${s.player.sprinting ? " · sprinting" : ""}`,
      `Target: ${t ? `${this.a.registry.get(t.blockId).name} @ ${t.x} ${t.y} ${t.z}` : "-"}`,
      `Columns ${this.store.columnCount} (meshed ${ms.meshedColumns}) · sections drawn ${r.drawnSections}/${r.sections} (frustum ${r.culledSections}, hidden ${r.occludedSections}, walk ${this.a.renderer.occlusion.stats.ms.toFixed(1)} ms) · draw calls ${r.drawCalls} · quads ${r.quadsDrawn}`,
      `Geometry ${r.arenaUsed}/${r.arenaQuads} quads in ${r.pages} pages · textures ${r.textureLayers}/${r.maxTextureLayers} layers · render ${r.gpuMs.toFixed(2)} ms (CPU submit)`,
      `Mesh queue ${ms.pending} (in flight ${ms.inFlight}, done ${ms.jobsDone}, skipped ${ms.skippedTrivial}, last ${ms.lastMeshMs.toFixed(1)} ms) · workers ${ps.busy}/${ps.workers} busy, ${ps.queued} queued`,
      `Net: compression ${this.conn.compressionThreshold} · chunks rx ${s.stats.chunksReceived} unloaded ${s.stats.chunksUnloaded} · block updates ${s.stats.blockUpdates} · predictions ${s.predictions.size} · teleports ${s.stats.teleports} · decode errors ${s.stats.decodeErrors}`,
      `Server view distance ${s.stats.serverViewDistance} · center ${s.stats.centerChunk.join(",")} · time ${s.status.timeOfDay} · rain ${s.status.rain.toFixed(2)}`,
      `Not interpreted yet: ${unhandled || "-"}`,
    ].join("\n");
  }
}

/** Multiplies a draw's tint by a light colour. */
function mulTint(t: [number, number, number, number] | undefined, l: [number, number, number]): [number, number, number, number] {
  const b = t ?? [1, 1, 1, 1];
  return [b[0] * l[0], b[1] * l[1], b[2] * l[2], b[3]];
}
