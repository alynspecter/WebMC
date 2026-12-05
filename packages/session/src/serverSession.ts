import {
  AIR,
  ChunkColumn,
  AABB,
  LightEngine,
  applyLightData,
  MAX_Y,
  MIN_Y,
  SECTION_COUNT,
  Section,
  chunkCoord,
  type BlockRegistry,
  type ChunkStore,
  type CollisionShapes,
  PlayerMovement,
  surfaceOf,
  type Surface,
  type MovementInput,
  type RayHit,
  protocolFace,
  cursorOnFace,
  predictPlacement,
  checkBlockTags,
  describeTagChecks,
  BLOCK_IDS,
  breakProgressPerTick,
  requiresCorrectTool,
  specialToolSpeed,
  toolInfo,
} from "@webcraft/engine";

/** Blocks that react to right-click (so right-click uses them instead of placing against them). */
const INTERACTIVE_BLOCK = /(chest|barrel|shulker_box|_door$|trapdoor|fence_gate|button|lever|crafting_table|crafter|furnace|smoker|anvil|_bed$|enchanting_table|brewing_stand|beacon|hopper|dispenser|dropper|loom|grindstone|stonecutter|smithing_table|cartography_table|lectern|note_block|jukebox|repeater|comparator|daylight_detector|cake|bell|campfire|composter|cauldron|_sign$|flower_pot|respawn_anchor|lodestone|command_block|structure_block|jigsaw|ender_chest|decorated_pot|chiseled_bookshelf|vault|crafter)/;
import {
  type ProtocolConnection,
  type Reader,
  type DecodedChunk,
  type JoinGame,
  decodeLogin,
  decodeRespawn,
  decodePlayerPosition,
  applyTeleport,
  decodeBlockUpdate,
  decodeSectionBlocksUpdate,
  decodeSectionPosition,
  decodeSectionBlock,
  decodeForgetChunk,
  decodeGameEvent,
  GameEvent,
  decodeSetHealth,
  decodeAbilities,
  decodeSystemChat,
  decodePlayerChat,
  decodePlayerInfoUpdate,
  decodeDisguisedChat,
  formatChat,
  type ChatMessage,
  decodeBlockDestruction,
  writeAcceptTeleport,
  writeMovePos,
  writeMovePosRot,
  writeMoveRot,
  writeMoveStatus,
  MoveFlag,
  writePlayerAction,
  DigStatus,
  writeUseItemOn,
  writeUseItem,
  writeSetCarriedItem,
  writePlayerInput,
  writeChunkBatchReceived,
  writeClientCommand,
  writeChatCommand,
  readSlot,
  decodeContainerContent,
  decodeMerchantOffers,
  decodeContainerSlot,
  decodePlayerInventorySlot,
  type ItemStack,
  type SlotContext,
  ENTITY_TYPES,
  decodeAddEntity,
  decodeRemoveEntities,
  decodeMoveEntity,
  decodeMoveEntityRot,
  decodeRotateHead,
  decodePositionSync,
  decodeEntityData,
  decodeSetEquipment,
  decodeEntityMotion,
  ProtocolError,
  readNetworkNbt,
  textToPlain,
  decodeLightUpdate,
  writeUntrustedSlot,
} from "@webcraft/protocol";
import { BlockPredictions } from "./predictions";
import { EntityTracker } from "./entities";
import { CONTAINER_SLOTS, MENU_TYPES, predictClick, predictQuickCraft, writeContainerClick, type Window } from "./containers";
import { checkItemTags } from "./itemCheck";

/**
 * Play-state client logic for one server connection. The server is authoritative for everything:
 * this class applies server packets to the client's view (ChunkStore, player state) and turns
 * player input into packets. The only local simulation is the player's own movement prediction
 * (corrected by Synchronize Player Position) and short-lived block-change predictions
 * (reconciled by Acknowledge Block Change).
 */
export interface ChunkDecoder {
  decode(body: Uint8Array, sectionCount: number): Promise<DecodedChunk>;
}

export interface SessionEvents {
  chat?(text: string, overlay: boolean): void;
  joined?(info: JoinGame): void;
  respawned?(dimension: string): void;
  dimensionCleared?(): void;
  /** A container screen was opened by the server (chest, crafting table...). */
  windowOpened?(w: Window): void;
  /** The server closed the open container. */
  windowClosed?(): void;
  died?(): void;
  log?(level: "info" | "warn" | "error", message: string): void;
}

/** Item-related registry data (self-contained tables; needed to read inventory slots and place blocks). */
export interface ItemData {
  /** `minecraft:data_component_type` registry, index = protocol id. */
  componentNames: readonly string[];
  /** `minecraft:item` registry, index = protocol id ("minecraft:dirt"). */
  itemNames: readonly string[];
  /** Block id (no namespace) → default block-state id. */
  blockDefaults: Readonly<Record<string, number>>;
}

/**
 * Player inventory window (window 0) layout: 0 crafting result, 1-4 crafting grid, 5-8 armor
 * (head, chest, legs, feet), 9-35 main inventory, 36-44 hotbar, 45 offhand.
 */
export const HOTBAR_WINDOW_SLOT = 36;
export const OFFHAND_WINDOW_SLOT = 45;
const PLAYER_WINDOW_SIZE = 46;

/**
 * Set Player Inventory Slot uses player-inventory indices: 0-8 hotbar, 9-35 main, 36-39 armor
 * (feet, legs, chest, head), 40 offhand. UNVERIFIED for 777 until confirmed live; mapped to window 0.
 */
export function playerInventoryToWindowSlot(i: number): number {
  if (i >= 0 && i <= 8) return HOTBAR_WINDOW_SLOT + i;
  if (i >= 9 && i <= 35) return i;
  if (i >= 36 && i <= 39) return 8 - (i - 36);
  if (i === 40) return OFFHAND_WINDOW_SLOT;
  return -1;
}

export interface PlayerStatus {
  health: number;
  food: number;
  saturation: number;
  gameMode: number;
  dead: boolean;
  dimension: string;
  selectedSlot: number;
  flying: boolean;
  mayFly: boolean;
  instabuild: boolean;
  invulnerable: boolean;
  timeOfDay: number;
  rain: number;
  /** Experience bar progress 0..1, level, total points (Set Experience). */
  xpProgress: number;
  xpLevel: number;
  /** World spawn (Set Default Spawn Position): compass target. */
  spawn: { dimension: string; x: number; y: number; z: number } | null;
  /** Last death location (Login / Respawn): recovery compass target. */
  deathLocation: { dimension: string; x: number; y: number; z: number } | null;
  /** Air supply in ticks (own entity data index 1; 300 = full). */
  air: number;
  /** Direction of the last hit (Hurt Animation yaw), for the hurt tilt. */
  hurtDir: number;
  /** Own entity data: on fire (flags bit 0), and the bed being slept in (sleeping pos, data 14). */
  onFire: boolean;
  sleepingAt: { x: number; y: number; z: number } | null;
}

export interface SessionStats {
  chunksReceived: number;
  chunksUnloaded: number;
  blockUpdates: number;
  predictionsPending: number;
  teleports: number;
  decodeErrors: number;
  movePacketsSent: number;
  lastChunkDecodeMs: number;
  serverViewDistance: number;
  centerChunk: [number, number];
}

const BREAK_DELAY_TICKS = 5;
/** minecraft:block_entity_type id of campfires (and soul campfires), from live captures. */
const CAMPFIRE_BLOCK_ENTITY = 32;
const USE_DELAY_TICKS = 4;

/** Items used by holding right click. */
const USABLE = /^(apple|bread|cooked_.*|beef|porkchop|chicken|mutton|rabbit|cod|salmon|tropical_fish|pufferfish|carrot|potato|baked_potato|poisonous_potato|beetroot|melon_slice|sweet_berries|glow_berries|cookie|pumpkin_pie|.*_stew|beetroot_soup|golden_apple|enchanted_golden_apple|golden_carrot|honey_bottle|milk_bucket|potion|dried_kelp|chorus_fruit|rotten_flesh|spider_eye|ominous_bottle|bow|crossbow|trident|shield|spyglass|goat_horn|brush)$/;

export class ServerSession {
  readonly player: PlayerMovement;
  /** Relights after block changes (the server sends light only with chunks). */
  readonly light: LightEngine;
  readonly status: PlayerStatus = {
    health: 20,
    food: 20,
    saturation: 5,
    gameMode: 0,
    dead: false,
    dimension: "",
    selectedSlot: 0,
    flying: false,
    mayFly: false,
    instabuild: false,
    invulnerable: false,
    timeOfDay: 6000,
    rain: 0,
    xpProgress: 0,
    xpLevel: 0,
    spawn: null,
    deathLocation: null,
    air: 300,
    hurtDir: 0,
    onFire: false,
    sleepingAt: null,
  };
  readonly predictions: BlockPredictions;
  readonly stats: SessionStats = {
    chunksReceived: 0,
    chunksUnloaded: 0,
    blockUpdates: 0,
    predictionsPending: 0,
    teleports: 0,
    decodeErrors: 0,
    movePacketsSent: 0,
    lastChunkDecodeMs: 0,
    serverViewDistance: 0,
    centerChunk: [0, 0],
  };
  /** Other players' block-breaking overlays (entity id → position + stage). */
  readonly destroyStages = new Map<number, { x: number; y: number; z: number; stage: number }>();
  /** Sign text by block position "x,y,z": front lines (plain text) and dye colour name. */
  readonly signs = new Map<string, { lines: string[]; color: string; glowing: boolean }>();
  /** Tab-list players by UUID (Player Info Update): names for nametags, skin property if sent. */
  readonly players = new Map<string, { name: string; displayName: string | null; textures: string | null }>();
  /** Items cooking on campfires by "x,y,z" (block entity data). */
  readonly campfires = new Map<string, Array<{ slot: number; name: string }>>();
  /** Other entities (players, mobs, dropped items) as the server reports them. */
  readonly entities = new EntityTracker(ENTITY_TYPES);

  join: JoinGame | null = null;
  /** Player inventory window 0 (see HOTBAR_WINDOW_SLOT). Server-authoritative; never edited locally. */
  readonly inventory: Array<ItemStack | null> = new Array(PLAYER_WINDOW_SIZE).fill(null);
  cursorItem: ItemStack | null = null;
  /** The open container window (chest, crafting table...), or null when only the inventory is open. */
  openWindow: Window | null = null;
  /** Bumped whenever any window content changes (UI redraw hint). */
  windowVersion = 0;
  inventoryStateId = 0;
  /** Set when an inventory packet could not be fully read (unsupported item component). */
  inventoryError: string | null = null;

  private order: Promise<void> = Promise.resolve();
  private sectionOffset = 0;
  private sectionCount = SECTION_COUNT;
  private hasPosition = false;
  private loadedSent = false;
  private ticksSinceSpawn = 0;
  private batchStart = 0;
  // Last sent movement state.
  private last = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, onGround: false, hc: false, sprinting: false, inputFlags: -1 };
  private positionReminder = 0;
  // Digging.
  private dig: { x: number; y: number; z: number; face: number; progress: number; perTick: number } | null = null;
  private breakDelay = 0;
  private useDelay = 0;

  constructor(
    private readonly conn: ProtocolConnection,
    private readonly store: ChunkStore,
    private readonly registry: BlockRegistry,
    private readonly shapes: CollisionShapes,
    private readonly decoder: ChunkDecoder,
    private readonly events: SessionEvents = {},
    private readonly items: ItemData | null = null,
  ) {
    const liquid = registry.buildPhysicsTable().liquid;
    this.light = new LightEngine(store, registry);
    store.dynamicBoxes = (area) => this.shulkerBoxes(area);
    // Collected items and orbs fly to the collector, which may be the local player.
    this.entities.positionOf = (id) => {
      if (id === this.entities.selfId) return [this.player.x, this.player.y, this.player.z];
      const e = this.entities.entities.get(id);
      return e ? [e.x, e.y, e.z] : null;
    };
    this.player = new PlayerMovement(shapes, (id) => id !== 0xffff && liquid[id] === 1, (id) => this.isClimbable(id), (w, x, y, z) => this.waterFlow(w, x, y, z), (id) => this.surfaceOf(id));
    this.predictions = new BlockPredictions({
      getBlock: (x, y, z) => store.getBlock(x, y, z),
      setBlock: (x, y, z, id) => void store.setBlock(x, y, z, id),
    });
  }

  /** Feed from ProtocolConnection's playPacket listener. */
  handlePacket(name: string | undefined, id: number, r: Reader): void {
    try {
      this.dispatch(name, id, r);
    } catch (e) {
      this.log("error", `Failed to handle ${name ?? `0x${id.toString(16)}`}: ${(e as Error).message}`);
    }
  }

  /** Called when the server sends Start Configuration: the world will be resent. */
  onReconfigure(): void {
    this.enqueue(() => this.clearWorld());
    this.hasPosition = false;
  }

  /** True once the server has positioned the player and the player is being simulated. */
  get playing(): boolean {
    return this.hasPosition && this.loadedSent && !this.status.dead;
  }

  /** True while waiting for spawn (loading-terrain screen). */
  get loadingTerrain(): boolean {
    return !this.loadedSent;
  }

  private enqueue(fn: () => void | Promise<void>): void {
    this.order = this.order.then(fn).catch((e: Error) => this.log("error", e.message));
  }

  private dispatch(name: string | undefined, id: number, r: Reader): void {
    switch (name) {
      case "login": {
        const j = decodeLogin(r);
        // Dimension geometry decides how later chunk packets decode, so apply it at arrival time.
        this.applyDimension(j.dimensionType, j.dimensionName);
        this.enqueue(() => {
          this.join = j;
          this.entities.selfId = j.entityId;
          this.entities.clear();
          this.status.gameMode = j.gameMode;
          this.status.deathLocation = j.deathLocation ? { dimension: j.deathLocation.dimension, ...j.deathLocation.pos } : null;
          this.stats.serverViewDistance = j.viewDistance;
          this.resetSpawnState();
          this.events.joined?.(j);
          if (this.conn.tags.size) this.checkTables();
          this.log("info", `Joined ${j.dimensionName} as entity ${j.entityId} (game mode ${j.gameMode}, view distance ${j.viewDistance})`);
        });
        return;
      }
      case "respawn": {
        const rs = decodeRespawn(r);
        this.applyDimension(rs.dimensionType, rs.dimensionName);
        this.enqueue(() => {
          this.clearWorld();
          this.status.gameMode = rs.gameMode;
          this.status.dead = false;
          this.status.deathLocation = rs.deathLocation ? { dimension: rs.deathLocation.dimension, ...rs.deathLocation.pos } : null;
          this.resetSpawnState();
          this.events.respawned?.(rs.dimensionName);
        });
        return;
      }
      case "level_chunk_with_light": {
        const body = r.rest().slice();
        const count = this.sectionCount;
        const offset = this.sectionOffset;
        const t0 = performance.now();
        const decoding = this.decoder.decode(body, count);
        this.enqueue(async () => {
          let c: DecodedChunk;
          try {
            c = await decoding;
          } catch (e) {
            this.stats.decodeErrors++;
            this.log("error", `Chunk decode failed: ${(e as Error).message}`);
            return;
          }
          this.stats.lastChunkDecodeMs = performance.now() - t0;
          this.applyChunk(c, offset);
        });
        return;
      }
      case "forget_level_chunk": {
        const { x, z } = decodeForgetChunk(r);
        this.enqueue(() => {
          if (this.store.removeColumn(x, z)) this.stats.chunksUnloaded++;
          for (const k of this.signs.keys()) {
            const [sx, , sz] = k.split(",").map(Number);
            if (sx >> 4 === x && sz >> 4 === z) this.signs.delete(k);
          }
        });
        return;
      }
      case "block_event": {
        const pos = r.position(), action = r.u8(), param = r.u8();
        this.enqueue(() => {
          const def = this.registry.tryGet(this.store.getBlock(pos.x, pos.y, pos.z));
          if (!def || !def.block.endsWith("shulker_box") || action !== 1) return;
          this.shulkerTarget(pos.x, pos.y, pos.z, def.properties?.facing ?? "up", param > 0);
        });
        return;
      }
      case "block_update": {
        const { pos, state } = decodeBlockUpdate(r);
        this.enqueue(() => this.applyServerBlock(pos.x, pos.y, pos.z, state));
        return;
      }
      case "section_blocks_update": {
        const { section, blocks } = decodeSectionBlocksUpdate(r);
        this.enqueue(() => {
          const [sx, sy, sz] = decodeSectionPosition(section);
          for (const b of blocks) {
            const e = decodeSectionBlock(b);
            this.applyServerBlock(sx * 16 + e.x, sy * 16 + e.y, sz * 16 + e.z, e.state);
          }
        });
        return;
      }
      case "block_changed_ack": {
        const seq = r.varInt();
        this.enqueue(() => this.predictions.acknowledge(seq));
        return;
      }
      case "block_destruction": {
        const d = decodeBlockDestruction(r);
        this.enqueue(() => {
          if (d.stage <= 9) this.destroyStages.set(d.entityId, { ...d.pos, stage: d.stage });
          else this.destroyStages.delete(d.entityId);
        });
        return;
      }
      case "player_position": {
        const p = decodePlayerPosition(r);
        this.enqueue(() => this.applyTeleport(p));
        return;
      }
      case "game_event": {
        const g = decodeGameEvent(r);
        this.enqueue(() => {
          if (g.event === GameEvent.CHANGE_GAME_MODE) this.status.gameMode = g.value | 0;
          else if (g.event === GameEvent.RAIN_LEVEL) this.status.rain = g.value;
          else if (g.event === GameEvent.START_WAITING_FOR_CHUNKS) this.log("info", "Server: start waiting for chunks");
        });
        return;
      }
      case "set_health": {
        const h = decodeSetHealth(r);
        this.enqueue(() => {
          this.status.health = h.health;
          this.status.food = h.food;
          this.status.saturation = h.saturation;
          if (h.health <= 0 && !this.status.dead) {
            this.status.dead = true;
            this.dig = null;
            this.events.died?.();
          }
        });
        return;
      }
      case "player_abilities": {
        const a = decodeAbilities(r);
        this.enqueue(() => {
          Object.assign(this.status, { flying: a.flying, mayFly: a.mayFly, instabuild: a.instabuild, invulnerable: a.invulnerable });
          this.player.abilities.flying = a.flying;
          this.player.abilities.mayFly = a.mayFly;
          this.player.abilities.flySpeed = a.flySpeed;
        });
        return;
      }
      case "set_held_slot": {
        const slot = r.varInt();
        this.enqueue(() => {
          if (slot >= 0 && slot <= 8) this.status.selectedSlot = slot;
        });
        return;
      }
      case "player_chat":
      case "disguised_chat": {
        const m = name === "player_chat" ? decodePlayerChat(r) : decodeDisguisedChat(r);
        const line = formatChat(m, this.chatDecoration(m));
        this.enqueue(() => this.events.chat?.(line, false));
        return;
      }
      case "system_chat": {
        const c = decodeSystemChat(r);
        this.enqueue(() => this.events.chat?.(c.text, c.overlay));
        return;
      }
      case "set_time": {
        r.i64(); // world age
        // 26.3 (live captures): world age, then the clocks that changed (id in minecraft:world_clock,
        // time, partial tick, rate). The regular sync sends no clocks; the client keeps them running.
        const clocks = r.prefixedArray(() => ({ id: r.varInt(), time: r.varLong(), frac: r.f32(), rate: r.f32() }));
        this.enqueue(() => {
          for (const c of clocks) this.clocks.set(c.id, { time: Number(c.time) + c.frac, rate: c.rate });
          this.updateTimeOfDay();
        });
        return;
      }
      case "chunk_batch_start":
        this.enqueue(() => {
          this.batchStart = performance.now();
        });
        return;
      case "chunk_batch_finished": {
        const size = r.varInt();
        this.enqueue(() => {
          // Report how many chunks per tick we can take, from the time this batch took to arrive and apply.
          const ms = Math.max(1, performance.now() - this.batchStart);
          const perTick = Math.min(64, Math.max(1, (size / ms) * 50));
          this.conn.send("chunk_batch_received", writeChunkBatchReceived(perTick));
        });
        return;
      }
      case "set_chunk_cache_center": {
        const x = r.varInt(), z = r.varInt();
        this.enqueue(() => {
          this.stats.centerChunk = [x, z];
        });
        return;
      }
      case "set_chunk_cache_radius": {
        const d = r.varInt();
        this.enqueue(() => {
          this.stats.serverViewDistance = d;
        });
        return;
      }
      case "container_set_data": {
        const windowId = r.varInt(), prop = r.i16(), value = r.i16();
        this.enqueue(() => {
          const w = this.openWindow;
          if (!w || w.id !== windowId) return;
          (w.data ??= {})[prop] = value;
          this.windowVersion++;
        });
        return;
      }
      case "open_screen": {
        // Open Screen: VarInt window id, VarInt menu type, text component title.
        const windowId = r.varInt();
        const type = r.varInt();
        const title = textToPlain(readNetworkNbt(r) as never);
        this.enqueue(() => {
          const menu = MENU_TYPES[type] ?? `menu_${type}`;
          const size = (CONTAINER_SLOTS[menu] ?? 0) + 36;
          this.openWindow = { id: windowId, menu, title, slots: new Array(size).fill(null), stateId: 0 };
          this.windowVersion++;
          this.events.windowOpened?.(this.openWindow);
        });
        return;
      }
      case "container_set_content": {
        if (!this.items) return this.conn.count(name);
        const c = decodeContainerContent(r, this.slotContext());
        this.enqueue(() => {
          if (c.windowId !== 0) {
            const w = this.openWindow;
            if (!w || w.id !== c.windowId) return this.conn.count("container_set_content:unknown_window");
            w.stateId = c.stateId;
            for (let i = 0; i < c.slots.length; i++) w.slots[i] = c.slots[i];
            if (c.complete) this.cursorItem = c.carried;
            this.mirrorPlayerSlots(w);
            this.windowVersion++;
            return;
          }
          this.inventoryStateId = c.stateId;
          for (let i = 0; i < PLAYER_WINDOW_SIZE; i++) if (i < c.slots.length || c.complete) this.inventory[i] = c.slots[i] ?? null;
          if (c.complete) {
            this.cursorItem = c.carried;
            this.inventoryError = null;
          } else {
            this.inventoryError = c.error;
            this.log("warn", `Inventory partly unreadable (${c.slots.length} slots read): ${c.error}`);
          }
        });
        return;
      }
      case "container_set_slot": {
        if (!this.items) return this.conn.count(name);
        const s = decodeContainerSlot(r, this.slotContext());
        this.enqueue(() => {
          this.windowVersion++;
          if (s.windowId !== 0) {
            const w = this.openWindow;
            if (!w || w.id !== s.windowId) return this.conn.count("container_set_slot:unknown_window");
            w.stateId = s.stateId;
            if (s.slot >= 0 && s.slot < w.slots.length) w.slots[s.slot] = s.stack;
            this.mirrorPlayerSlots(w);
            return;
          }
          this.inventoryStateId = s.stateId;
          if (s.slot >= 0 && s.slot < PLAYER_WINDOW_SIZE) this.inventory[s.slot] = s.stack;
        });
        return;
      }
      case "set_player_inventory": {
        if (!this.items) return this.conn.count(name);
        const s = decodePlayerInventorySlot(r, this.slotContext());
        this.enqueue(() => {
          const w = playerInventoryToWindowSlot(s.slot);
          if (w >= 0) this.inventory[w] = s.stack;
        });
        return;
      }
      case "set_cursor_item": {
        if (!this.items) return this.conn.count(name);
        const stack = readSlot(r, this.slotContext());
        this.enqueue(() => {
          this.cursorItem = stack;
          this.windowVersion++;
        });
        return;
      }
      case "container_close": {
        // Server closed the window (VarInt window id).
        const id = r.varInt();
        this.enqueue(() => {
          if (this.openWindow?.id === id) this.openWindow = null;
          this.windowVersion++;
          this.events.windowClosed?.();
        });
        return;
      }
      case "bundle_delimiter":
        // Bundles group packets that must apply in the same tick; packets are applied strictly in
        // order here anyway, so the delimiter needs no action.
        return;
      case "add_entity": {
        const a = decodeAddEntity(r);
        this.enqueue(() => this.entities.add(a));
        return;
      }
      case "remove_entities": {
        const ids = decodeRemoveEntities(r);
        this.enqueue(() => this.entities.remove(ids));
        return;
      }
      case "move_entity_pos":
      case "move_entity_pos_rot": {
        const m = decodeMoveEntity(r, name === "move_entity_pos_rot");
        this.enqueue(() => this.entities.move(m));
        return;
      }
      case "move_entity_rot": {
        const m = decodeMoveEntityRot(r);
        this.enqueue(() => this.entities.move(m));
        return;
      }
      case "rotate_head": {
        const h = decodeRotateHead(r);
        this.enqueue(() => this.entities.headRotation(h.id, h.headYaw));
        return;
      }
      case "entity_position_sync": {
        let t;
        try {
          t = decodePositionSync(r);
        } catch (e) {
          if (!(e instanceof ProtocolError)) throw e;
          return this.conn.count("entity_position_sync:unparsed");
        }
        this.enqueue(() => this.entities.sync(t));
        return;
      }
      case "set_entity_data": {
        if (!this.items) return this.conn.count(name);
        try {
          const d = decodeEntityData(r, this.slotContext());
          this.enqueue(() => {
            if (d.id === this.join?.entityId) {
              const air = d.entries.find((x) => x.index === 1);
              if (typeof air?.value === "number") this.status.air = air.value;
              const flags = d.entries.find((x) => x.index === 0);
              if (typeof flags?.value === "number") this.status.onFire = (flags.value & 1) !== 0;
              const bed = d.entries.find((x) => x.index === 14);
              if (bed) this.status.sleepingAt = (bed.value as { x: number; y: number; z: number } | null) ?? null;
            }
            this.entities.setData(d.id, d.entries);
          });
        } catch (e) {
          if (!(e instanceof ProtocolError)) throw e;
        }
        return;
      }
      case "set_equipment": {
        if (!this.items) return this.conn.count(name);
        try {
          const q = decodeSetEquipment(r, this.slotContext());
          this.enqueue(() => this.entities.setEquipment(q.id, q.items));
        } catch (e) {
          if (!(e instanceof ProtocolError)) throw e;
        }
        return;
      }
      case "set_experience": {
        // Set Experience: Float bar, VarInt level, VarInt total.
        const bar = r.f32();
        const level = r.varInt();
        this.enqueue(() => {
          this.status.xpProgress = bar;
          this.status.xpLevel = level;
        });
        return;
      }
      case "update_mob_effect": {
        const id = r.varInt(), effect = r.varInt(), amplifier = r.varInt(), duration = r.varInt();
        this.enqueue(() => {
          if (id !== this.join?.entityId) return;
          this.player.effects.set(effect, amplifier);
          // Duration in ticks (-1: infinite), counted down locally for the inventory's effect list.
          this.effectTimes.set(effect, { amplifier, until: duration < 0 ? Infinity : performance.now() + duration * 50 });
        });
        return;
      }
      case "remove_mob_effect": {
        const id = r.varInt(), effect = r.varInt();
        this.enqueue(() => {
          if (id === this.join?.entityId) {
            this.player.effects.delete(effect);
            this.effectTimes.delete(effect);
          }
        });
        return;
      }
      case "hurt_animation": {
        const id = r.varInt(), yaw = r.f32();
        this.enqueue(() => {
          if (id === this.join?.entityId) this.status.hurtDir = yaw;
        });
        return;
      }
      case "update_attributes": {
        const id = r.varInt();
        if (id !== this.join?.entityId) return;
        const attrs = r.prefixedArray(() => ({
          id: r.varInt(),
          base: r.f64(),
          mods: r.prefixedArray(() => ({ key: r.identifier(), amount: r.f64(), op: r.u8() })),
        }));
        this.enqueue(() => {
          // Movement speed (attribute 26): base, then add_value, add_multiplied_base, add_multiplied_total.
          // The sprint modifier is the client's own, applied in movement.
          const ms = attrs.find((a) => a.id === 26);
          if (!ms) return;
          const mods = ms.mods.filter((m) => m.key !== "minecraft:sprinting");
          let v = ms.base + mods.filter((m) => m.op === 0).reduce((a, m) => a + m.amount, 0);
          v += ms.base * mods.filter((m) => m.op === 1).reduce((a, m) => a + m.amount, 0);
          for (const m of mods.filter((m) => m.op === 2)) v *= 1 + m.amount;
          this.player.speedAttribute = v;
        });
        return;
      }
      case "merchant_offers": {
        if (!this.items) return this.conn.count(name);
        const m = decodeMerchantOffers(r, this.slotContext());
        this.enqueue(() => {
          const w = this.openWindow;
          if (!w || w.id !== m.windowId) return;
          w.trades = m;
          this.windowVersion++;
        });
        return;
      }
      case "take_item_entity": {
        const collected = r.varInt(), collector = r.varInt();
        this.enqueue(() => this.entities.collect(collected, collector));
        return;
      }
      case "entity_swing": {
        const id = r.varInt();
        this.enqueue(() => {
          const e = this.entities.entities.get(id);
          if (e) e.swingTime = 6;
        });
        return;
      }
      case "animate": {
        const id = r.varInt(), anim = r.u8();
        this.enqueue(() => {
          const e = this.entities.entities.get(id);
          // Swings (main or off hand): 6 ticks like vanilla's swing duration.
          if (e && anim <= 1 || e && anim === 3) e!.swingTime = 6;
        });
        return;
      }
      case "set_entity_link": {
        const attached = r.i32(), holder = r.i32();
        this.enqueue(() => {
          const e = this.entities.entities.get(attached);
          if (e) e.leashHolder = holder > 0 ? holder : null;
        });
        return;
      }
      case "set_entity_motion": {
        // Knockback and other pushes on the local player arrive as its velocity; other entities
        // follow the server's position updates.
        const m = decodeEntityMotion(r);
        this.enqueue(() => {
          if (m.id !== this.join?.entityId) return this.entities.motion(m.id, m.velocity);
          this.player.vx = m.velocity[0];
          this.player.vy = m.velocity[1];
          this.player.vz = m.velocity[2];
        });
        return;
      }
      case "block_entity_data": {
        // Block Entity Data: Position, VarInt type, NBT.
        const pos = r.position();
        const type = r.varInt();
        const nbt = readNetworkNbt(r);
        this.enqueue(() => this.applyBlockEntity(pos.x, pos.y, pos.z, nbt, type));
        return;
      }
      case "damage_event": {
        const id = r.varInt();
        this.enqueue(() => this.entities.hurt(id));
        return;
      }
      case "update_tags":
        this.conn.readTags(r);
        this.tagSets.clear();
        this.climbCache.clear();
        this.checkTables();
        return;
      case "set_default_spawn_position": {
        // 26.3 (live capture): dimension, block position, yaw, pitch.
        const dimension = r.identifier();
        const pos = r.position();
        this.enqueue(() => {
          this.status.spawn = { dimension, ...pos };
        });
        return;
      }
      case "light_update": {
        // Not seen in live captures (the client relights itself), handled in case a server sends it.
        const u = decodeLightUpdate(r.rest().slice());
        const offset = this.sectionOffset;
        this.enqueue(() => {
          const col = this.store.getColumn(u.x, u.z);
          if (!col) return;
          applyLightData(col.light, u.light, this.sectionCount, offset);
          this.store.notifyLightChanged(Array.from({ length: SECTION_COUNT }, (_, sy) => [u.x, sy, u.z] as const));
        });
        return;
      }
      case "player_info_update": {
        const entries = decodePlayerInfoUpdate(r);
        this.enqueue(() => {
          for (const e of entries) {
            const cur = this.players.get(e.uuid) ?? { name: "", displayName: null as string | null, textures: null as string | null };
            if (e.name !== undefined) cur.name = e.name;
            if (e.displayName !== undefined) cur.displayName = e.displayName;
            const tex = e.properties?.find((p) => p.name === "textures");
            if (tex) cur.textures = tex.value;
            this.players.set(e.uuid, cur);
          }
        });
        return;
      }
      case "custom_payload":
      case "server_links":
      case "show_dialog":
      case "clear_dialog":
      case "resource_pack_push":
      case "resource_pack_pop":
      case "store_cookie":
        // Known packets not interpreted in Stage 1 (entities, inventory, light, ...).
        this.conn.count(name);
        return;
      default:
        this.conn.count(name ?? `play:0x${id.toString(16)}`);
    }
  }

  private applyDimension(typeId: number, name: string): void {
    this.status.dimension = name;
    const reg = this.conn.registries.get("minecraft:dimension_type");
    const data = reg?.data[typeId] as Record<string, unknown> | null | undefined;
    const minY = typeof data?.min_y === "number" ? data.min_y : MIN_Y;
    const height = typeof data?.height === "number" ? data.height : MAX_Y - MIN_Y + 1;
    if (minY < MIN_Y || minY + height - 1 > MAX_Y || (minY - MIN_Y) % 16 !== 0 || height % 16 !== 0) {
      this.log("error", `Dimension ${name} has height range ${minY}..${minY + height - 1}, outside what the client supports (${MIN_Y}..${MAX_Y}).`);
    }
    if (!data) this.log("warn", `No dimension_type data for id ${typeId}; assuming ${MIN_Y}..${MAX_Y}`);
    this.sectionOffset = (minY - MIN_Y) >> 4;
    this.sectionCount = height >> 4;
  }

  /** Reads sign text from block-entity NBT (front_text.messages), if this is a sign. */
  private applyBlockEntity(x: number, y: number, z: number, nbt: unknown, type = -1): void {
    const key = `${x},${y},${z}`;
    // Campfires (block entity type 32 in live captures): Items with Slot, id, count -> drawn on top.
    const cf = nbt as { Items?: Array<{ Slot?: number; id?: string; count?: number }> } | null;
    if (type === CAMPFIRE_BLOCK_ENTITY && cf) {
      const items = (cf.Items ?? []).filter((i) => i.id).map((i) => ({ slot: Number(i.Slot ?? 0), name: String(i.id).replace(/^minecraft:/, "") }));
      if (items.length) this.campfires.set(key, items);
      else this.campfires.delete(key);
      return;
    }
    const front = (nbt as { front_text?: { messages?: unknown[]; color?: string; has_glowing_text?: number } } | null)?.front_text;
    if (!front?.messages) return;
    this.signs.set(key, {
      lines: front.messages.map((m) => (typeof m === "string" ? m : textToPlain(m as never))),
      color: front.color ?? "black",
      glowing: !!front.has_glowing_text,
    });
  }

  private applyChunk(c: DecodedChunk, sectionOffset: number): void {
    for (const be of c.blockEntities ?? []) this.applyBlockEntity(c.x * 16 + be.x, be.y, c.z * 16 + be.z, be.nbt, be.type);
    const sections: Section[] = [];
    for (let i = 0; i < SECTION_COUNT; i++) sections.push(Section.filled(AIR));
    for (let i = 0; i < c.sections.length; i++) {
      const s = c.sections[i];
      const idx = i + sectionOffset;
      if (idx < 0 || idx >= SECTION_COUNT) continue;
      sections[idx] = s.states ? Section.fromData(s.states) : Section.filled(s.single);
    }
    for (const s of c.sections) {
      if (!s.states && s.single >= this.registry.size) this.log("warn", `Unknown block state ${s.single} in chunk ${c.x},${c.z}`);
    }
    const col = new ChunkColumn(c.x, c.z, sections);
    for (let i = 0; i < c.sections.length; i++) {
      const idx = i + sectionOffset;
      if (idx >= 0 && idx < SECTION_COUNT) col.biomes[idx] = c.sections[i].biomes ?? c.sections[i].biome;
    }
    if (c.light) applyLightData(col.light, c.light, c.sections.length, sectionOffset);
    this.store.addColumn(col);
    this.stats.chunksReceived++;
  }

  private applyServerBlock(x: number, y: number, z: number, state: number): void {
    this.stats.blockUpdates++;
    if (this.predictions.serverUpdate(x, y, z, state)) return;
    this.store.setBlock(x, y, z, state);
  }

  private clearWorld(): void {
    for (const col of [...this.store.allColumns()]) this.store.removeColumn(col.cx, col.cz);
    this.predictions.clear();
    this.destroyStages.clear();
    this.entities.clear();
    this.events.dimensionCleared?.();
  }

  private resetSpawnState(): void {
    this.hasPosition = false;
    this.loadedSent = false;
    this.ticksSinceSpawn = 0;
    this.dig = null;
  }

  private applyTeleport(p: ReturnType<typeof decodePlayerPosition>): void {
    const m = this.player;
    const cur = { x: m.x, y: m.y, z: m.z, vx: m.vx, vy: m.vy, vz: m.vz, yaw: m.yaw, pitch: m.pitch };
    const t = applyTeleport(cur, p);
    m.teleport(t.x, t.y, t.z, t.yaw, t.pitch, t.vx, t.vy, t.vz);
    this.stats.teleports++;
    this.conn.send("accept_teleportation", writeAcceptTeleport(p.teleportId, t.x, t.y, t.z, t.yaw, t.pitch));
    this.conn.send("move_player_pos_rot", writeMovePosRot(t.x, t.y, t.z, t.yaw, t.pitch, 0));
    this.last = { ...this.last, x: t.x, y: t.y, z: t.z, yaw: t.yaw, pitch: t.pitch, onGround: false, hc: false };
    this.positionReminder = 0;
    this.hasPosition = true;
  }

  /** One client tick (20 Hz): movement prediction, digging, and the packets that go with them. */
  tick(input: MovementInput, look: { yaw: number; pitch: number }): void {
    if (this.conn.state !== "play") return;
    this.entities.tick((x, y, z) => {
      const boxes = this.shapes.boxesFor(this.store.getBlock(x, y, z));
      if (!boxes || !boxes.length) return null;
      let top = 0;
      for (const b of boxes) top = Math.max(top, b.maxY);
      return y + Math.min(1, top);
    });
    this.ticksSinceSpawn++;
    this.player.canSprint = this.status.food > 6 || this.status.mayFly;
    this.tickShulkers();
    for (const c of this.clocks.values()) c.time += c.rate;
    this.updateTimeOfDay();
    this.stats.predictionsPending = this.predictions.size;
    if (!this.loadedSent && this.hasPosition) {
      const colReady = this.store.hasColumn(chunkCoord(this.player.x), chunkCoord(this.player.z));
      if (colReady || this.ticksSinceSpawn >= 60) {
        this.conn.send("player_loaded");
        this.loadedSent = true;
      }
    }
    if (this.playing) {
      const m = this.player;
      m.yaw = look.yaw;
      m.pitch = look.pitch;
      const flags = (input.forward > 0 ? 1 : 0) | (input.forward < 0 ? 2 : 0) | (input.strafe > 0 ? 4 : 0) | (input.strafe < 0 ? 8 : 0) | (input.jump ? 16 : 0) | (input.sneak ? 32 : 0) | (input.sprint ? 64 : 0);
      if (flags !== this.last.inputFlags) {
        this.conn.send("player_input", writePlayerInput(flags));
        this.last.inputFlags = flags;
      }
      // LocalPlayer.tryToStartFallFlying: a fresh jump press in mid-air with an elytra (glider) on
      // starts gliding locally and tells the server (Player Command 6, START_FALL_FLYING).
      if (input.jump && !this.lastJump && !m.onGround && !m.abilities.flying && !m.fallFlying && !m.inLiquid && this.wearsGlider()) {
        m.fallFlying = true;
        this.conn.send("player_command", (w) => w.varInt(this.join?.entityId ?? 0).varInt(6).varInt(0));
      }
      this.lastJump = input.jump;
      // In bed: sneaking gets up, and the player does not move.
      if (this.status.sleepingAt) {
        if (input.sneak && !this.lastSneakInBed) this.leaveBed();
        this.lastSneakInBed = input.sneak;
        this.conn.send("client_tick_end");
        return;
      }
      this.lastSneakInBed = true;
      m.tick(this.store, input);
      if (m.sprinting !== this.last.sprinting) {
        this.conn.send("player_command", (w) => w.varInt(this.join?.entityId ?? 0).varInt(m.sprinting ? 1 : 2).varInt(0));
        this.last.sprinting = m.sprinting;
      }
      this.sendMovement();
      this.tickDigging();
      if (this.breakDelay > 0) this.breakDelay--;
      if (this.useDelay > 0) this.useDelay--;
    }
    this.conn.send("client_tick_end");
  }

  private sendMovement(): void {
    const m = this.player;
    const L = this.last;
    const dx = m.x - L.x, dy = m.y - L.y, dz = m.z - L.z;
    this.positionReminder++;
    const moved = dx * dx + dy * dy + dz * dz > 2e-4 * 2e-4 || this.positionReminder >= 20;
    const rotated = m.yaw !== L.yaw || m.pitch !== L.pitch;
    const flags = (m.onGround ? MoveFlag.ON_GROUND : 0) | (m.horizontalCollision ? MoveFlag.HORIZONTAL_COLLISION : 0);
    if (moved && rotated) this.conn.send("move_player_pos_rot", writeMovePosRot(m.x, m.y, m.z, m.yaw, m.pitch, flags));
    else if (moved) this.conn.send("move_player_pos", writeMovePos(m.x, m.y, m.z, flags));
    else if (rotated) this.conn.send("move_player_rot", writeMoveRot(m.yaw, m.pitch, flags));
    else if (L.onGround !== m.onGround || L.hc !== m.horizontalCollision) this.conn.send("move_player_status_only", writeMoveStatus(flags));
    else return;
    this.stats.movePacketsSent++;
    if (moved) {
      L.x = m.x;
      L.y = m.y;
      L.z = m.z;
      this.positionReminder = 0;
    }
    if (rotated) {
      L.yaw = m.yaw;
      L.pitch = m.pitch;
    }
    L.onGround = m.onGround;
    L.hc = m.horizontalCollision;
  }

  // ---- Interactions -------------------------------------------------------------------------

  private tagSets = new Map<string, Set<number>>();

  /** Water height (0..1) of a block state, or -1 when it is not water. */
  private waterHeight(id: number): number {
    const d = this.registry.tryGet(id);
    if (!d || d.block !== "water" || d.shape !== "liquid") return -1;
    const level = Number(d.properties?.level ?? 0);
    return (level >= 8 ? 8 : 8 - level) / 9;
  }

  /**
   * Horizontal flow of the water at a block (FlowingFluid.getFlow): toward neighbours with less
   * water, and toward open spaces whose block below holds water.
   */
  private waterFlow(w: { getBlock(x: number, y: number, z: number): number }, x: number, y: number, z: number): [number, number] | null {
    const own = this.waterHeight(w.getBlock(x, y, z));
    if (own < 0) return null;
    let fx = 0, fz = 0;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nid = w.getBlock(x + dx, y, z + dz);
      let nh = this.waterHeight(nid);
      if (nh < 0) {
        const def = this.registry.tryGet(nid);
        if (def && def.collision.length) continue; // solid wall: no flow that way
        // Open neighbour: flows only toward water falling below it (vanilla: no water below, no flow).
        const below = this.waterHeight(w.getBlock(x + dx, y - 1, z + dz));
        if (below <= 0) continue;
        nh = below - 8 / 9;
      }
      const diff = own - nh;
      fx += dx * diff;
      fz += dz * diff;
    }
    return fx || fz ? [fx, fz] : null;
  }

  private surfaceCache = new Map<number, Surface | null>();
  private surfaceOf(id: number): Surface | null {
    let v = this.surfaceCache.get(id);
    if (v === undefined) {
      const def = this.registry.tryGet(id);
      v = def ? surfaceOf(def.block) : null;
      this.surfaceCache.set(id, v);
    }
    return v;
  }
  private climbCache = new Map<number, boolean>();
  /** Block state is in the server's minecraft:climbable tag (name fallback before tags arrive). */
  private isClimbable(id: number): boolean {
    let v = this.climbCache.get(id);
    if (v === undefined) {
      const def = this.registry.tryGet(id);
      const tag = this.conn.tags?.get("minecraft:block")?.get("minecraft:climbable");
      v = def ? (tag ? tag.includes(BLOCK_IDS[def.block] ?? -1) : /^(ladder|vine|scaffolding|weeping_vines(_plant)?|twisting_vines(_plant)?|cave_vines(_plant)?)$/.test(def.block)) : false;
      this.climbCache.set(id, v);
    }
    return v;
  }
  /** Server block tag as a set of block registry ids (cached per Update Tags). */
  private blockTag(name: string): Set<number> {
    let s = this.tagSets.get(name);
    if (!s) {
      s = new Set(this.conn.tags?.get("minecraft:block")?.get(name) ?? []);
      this.tagSets.set(name, s);
    }
    return s;
  }

  /**
   * Break progress per tick for the block with the held item. Tool type and tier rules come from
   * the server's block tags (mineable/<tool>, incorrect_for_<tier>_tool); hardness from the
   * engine's table.
   */
  breakProgressPerTick(id: number): number {
    const def = this.registry.tryGet(id);
    if (!def) return 0;
    const block = def.block;
    const blockId = BLOCK_IDS[block] ?? -1;
    const name = this.itemName(this.heldItem);
    const tool = name ? toolInfo(name) : null;
    const inTag = (t: string) => this.blockTag(`minecraft:${t}`).has(blockId);
    const mineableTag = tool && tool.type !== "shears" ? (tool.type === "sword" ? "sword_efficient" : `mineable/${tool.type}`) : null;
    const enchants = this.heldItem?.components.enchantments as Array<{ id: number; level: number }> | undefined;
    const enchantNames = this.conn.registries?.get("minecraft:enchantment")?.names ?? [];
    const efficiency = enchants?.find((e) => enchantNames[e.id] === "minecraft:efficiency")?.level ?? 0;
    return breakProgressPerTick({
      hardness: def.hardness,
      toolMatches: mineableTag !== null && inTag(mineableTag) && tool!.type !== "sword",
      tierTooLow: tool?.tier ? inTag(`incorrect_for_${tool.tier}_tool`) : false,
      requiresTool: requiresCorrectTool(block, inTag("mineable/pickaxe")),
      tool,
      special: specialToolSpeed(tool, block) ?? (tool?.type === "sword" && inTag("sword_efficient") ? 1.5 : null),
      efficiency,
      onGround: this.player.onGround,
      underwater: this.eyesInWater() && !this.hasAquaAffinity(),
    });
  }

  private eyesInWater(): boolean {
    const m = this.player;
    const d = this.registry.tryGet(this.store.getBlock(Math.floor(m.x), Math.floor(m.y + m.eyeHeight), Math.floor(m.z)));
    return d?.block === "water";
  }

  private hasAquaAffinity(): boolean {
    const head = this.inventory[5];
    const enchants = head?.components.enchantments as Array<{ id: number; level: number }> | undefined;
    const names = this.conn.registries?.get("minecraft:enchantment")?.names ?? [];
    return !!enchants?.some((e) => names[e.id] === "minecraft:aqua_affinity");
  }

  /**
   * Left mouse held on `hit` (or null when not targeting a block). Call every tick while held.
   * Mirrors the captured vanilla 26.3 sequence: Player Action START, then one Punch per tick for as
   * long as the button is held on a block (including the ticks after the block breaks), and
   * Player Action FINISH (status 3) when the client's break progress completes.
   */
  attackBlock(hit: RayHit | null): void {
    if (!this.playing) return;
    if (!hit) {
      this.stopDigging();
      return;
    }
    if (this.dig && (this.dig.x !== hit.x || this.dig.y !== hit.y || this.dig.z !== hit.z)) this.stopDigging();
    if (!this.dig && this.breakDelay === 0) this.startDigging(hit);
    this.conn.send("punch");
  }

  private startDigging(hit: RayHit): void {
    const face = protocolFace(hit.face);
    const pos = { x: hit.x, y: hit.y, z: hit.z };
    const seq = this.predictions.nextSequence();
    this.conn.send("player_action", writePlayerAction(DigStatus.START, pos, face, seq));
    const perTick = this.status.instabuild ? 1 : this.breakProgressPerTick(hit.blockId);
    if (perTick >= 1) {
      this.predictions.predict(hit.x, hit.y, hit.z, AIR, seq);
      this.breakDelay = BREAK_DELAY_TICKS;
      return;
    }
    this.dig = { ...pos, face, progress: 0, perTick };
  }

  private tickDigging(): void {
    const d = this.dig;
    if (!d) return;
    if (this.store.getBlock(d.x, d.y, d.z) === AIR) {
      this.dig = null;
      return;
    }
    // Recomputed every tick like vanilla (held item, on-ground and in-water state can change).
    d.perTick = this.status.instabuild ? 1 : this.breakProgressPerTick(this.store.getBlock(d.x, d.y, d.z));
    d.progress += d.perTick;
    if (d.progress >= 1) {
      const seq = this.predictions.nextSequence();
      this.conn.send("player_action", writePlayerAction(DigStatus.FINISH, { x: d.x, y: d.y, z: d.z }, d.face, seq));
      this.predictions.predict(d.x, d.y, d.z, AIR, seq);
      this.dig = null;
      this.breakDelay = BREAK_DELAY_TICKS;
    }
  }

  stopDigging(): void {
    const d = this.dig;
    if (!d) return;
    this.conn.send("player_action", writePlayerAction(DigStatus.CANCEL, { x: d.x, y: d.y, z: d.z }, 0, 0));
    this.dig = null;
  }

  /** Current local break progress for the crack overlay: block + stage 0..9, or null. */
  get digProgress(): { x: number; y: number; z: number; stage: number } | null {
    if (!this.dig) return null;
    return { x: this.dig.x, y: this.dig.y, z: this.dig.z, stage: Math.min(9, Math.floor(this.dig.progress * 10)) };
  }

  /**
   * Attack an entity (left click on it). Sends the 26.3 Attack packet with the entity id, then the
   * arm swing. Confirmed by the real-client capture of 2026-11-29 (Attack = VarInt id, then Swing).
   */
  /**
   * Right click on an entity (item frame, lead knot, mob, villager): Interact with the main hand,
   * the hit location as a zero LpVec3 (only armor stands use it) and the sneak state. The real
   * client sends no swing with it. Layout from the real-client capture of 2026-11-29.
   */
  interactEntity(entityId: number): void {
    if (!this.playing) return;
    this.stopDigging();
    this.conn.send("interact", (w) => w.varInt(entityId).varInt(0).u8(0).bool(this.player.sneaking));
  }

  /** Picks a trade in the merchant screen (Select Trade: VarInt index); the server fills the slots. */
  selectTrade(index: number): void {
    const w = this.openWindow;
    if (!this.playing || !w || w.menu !== "merchant") return;
    w.selectedTrade = index;
    this.windowVersion++;
    this.conn.send("select_trade", (wr) => wr.varInt(index));
  }

  attackEntity(entityId: number): void {
    if (!this.playing) return;
    this.stopDigging();
    this.conn.send("attack", (w) => w.varInt(entityId));
    this.conn.send("punch");
  }

  /** Drop the held item (Q) or the whole stack (Ctrl+Q). Status values UNVERIFIED (see DigStatus). */
  dropItem(all: boolean): void {
    if (!this.playing || !this.heldItem) return;
    this.conn.send("player_action", writePlayerAction(all ? DigStatus.DROP_ALL : DigStatus.DROP_ITEM, { x: 0, y: 0, z: 0 }, 0, 0));
    this.conn.send("punch");
    // The vanilla client removes the dropped item itself; the server sends no slot update for it.
    this.consumeHeld(all ? this.heldItem!.count : 1);
  }

  /** Left click with nothing targeted. (Punch on air: UNVERIFIED; the capture only covered mining.) */
  punch(): void {
    if (this.playing) this.conn.send("punch");
  }

  /**
   * Right mouse on `hit`: Use Item On. No local placement prediction in Stage 1 (the client does
   * not know the held item yet), so the server's Block Update shows the result after one round trip.
   */
  useOn(hit: RayHit, insideBlock: boolean): void {
    if (!this.playing || this.useDelay > 0) return;
    const [cx, cy, cz] = cursorOnFace(hit);
    const seq = this.predictions.nextSequence();
    // Opening a shulker box: start the lid now (the server opens it as soon as it gets this).
    const clicked = this.registry.tryGet(hit.blockId);
    if (clicked?.block.endsWith("shulker_box") && !this.player.sneaking) this.shulkerTarget(hit.x, hit.y, hit.z, clicked.properties?.facing ?? "up", true);
    this.conn.send("use_item_on", writeUseItemOn(0, { x: hit.x, y: hit.y, z: hit.z }, protocolFace(hit.face), cx, cy, cz, insideBlock, seq));
    this.useDelay = USE_DELAY_TICKS;
    const place = this.placementPrediction(hit);
    if (place) this.predictions.predict(place.x, place.y, place.z, place.state, seq);
    // Like the vanilla client, consume the placed block from the hand locally: the server does not
    // send a slot update for it (it corrects the slot only when the placement failed).
    if (this.placesBlock(hit)) this.consumeHeld(1);
  }

  /** The held item is a block item used against a non-interactive block, outside creative/adventure. */
  private placesBlock(hit: RayHit): boolean {
    if (!this.items || this.status.gameMode !== 0) return false;
    const name = this.itemName(this.heldItem);
    if (!name || this.items.blockDefaults[name] === undefined) return false;
    const clicked = this.registry.tryGet(hit.blockId);
    return !(clicked && INTERACTIVE_BLOCK.test(clicked.block) && !this.player.sneaking);
  }

  /** Removes n items from the selected hotbar slot (local prediction of a consumed or dropped item). */
  private consumeHeld(n: number): void {
    const slot = HOTBAR_WINDOW_SLOT + this.status.selectedSlot;
    const st = this.inventory[slot];
    if (!st) return;
    this.inventory[slot] = st.count > n ? { ...st, count: st.count - n } : null;
    this.windowVersion++;
  }

  private slotContext(): SlotContext {
    return { componentNames: this.items?.componentNames ?? [] };
  }

  private readonly clocks = new Map<number, { time: number; rate: number }>();
  private lastJump = false;

  /** Chest slot (inventory slot 6) holds an elytra or an item with the glider component. */
  private wearsGlider(): boolean {
    const chest = this.inventory[6];
    if (!chest) return false;
    const name = this.itemName(chest);
    const dmg = typeof chest.components.damage === "number" ? chest.components.damage : 0;
    return (name === "elytra" && dmg < 431) || chest.components.glider !== undefined;
  }

  /**
   * Shulker box lids (ShulkerBoxBlockEntity): progress moves 0.1 per tick toward open/closed, and
   * the collision box is the block grown by 0.5 x progress toward the facing side. The server
   * checks movement against it, so the client must too (walking into a closing lid kicked).
   */
  private readonly shulkers = new Map<string, { x: number; y: number; z: number; facing: string; open: boolean; progress: number; delay: number }>();

  private shulkerTarget(x: number, y: number, z: number, facing: string, open: boolean): void {
    const k = `${x},${y},${z}`;
    const s = this.shulkers.get(k) ?? { x, y, z, facing, open: false, progress: 0, delay: 0 };
    s.facing = facing;
    // Opening applies at once; closing waits two ticks (our box stays larger than the server's).
    if (open) s.open = true;
    else if (s.open) {
      s.open = false;
      s.delay = 2;
    }
    this.shulkers.set(k, s);
  }

  private tickShulkers(): void {
    for (const [k, s] of this.shulkers) {
      const def = this.registry.tryGet(this.store.getBlock(s.x, s.y, s.z));
      if (!def || !def.block.endsWith("shulker_box")) {
        this.shulkers.delete(k);
        continue;
      }
      if (s.open) s.progress = Math.min(1, s.progress + 0.1);
      else if (s.delay > 0) s.delay--;
      else s.progress = Math.max(0, s.progress - 0.1);
      if (!s.open && s.progress <= 0) this.shulkers.delete(k);
    }
  }

  private shulkerBoxes(area: AABB): AABB[] {
    const out: AABB[] = [];
    const step: Record<string, [number, number, number]> = { up: [0, 1, 0], down: [0, -1, 0], north: [0, 0, -1], south: [0, 0, 1], west: [-1, 0, 0], east: [1, 0, 0] };
    for (const s of this.shulkers.values()) {
      if (s.progress <= 0 && !s.open) continue;
      // While opening, count the next tick's progress too (the server may be a tick ahead).
      const p = s.open ? Math.min(1, s.progress + 0.1) : s.progress;
      const [dx, dy, dz] = step[s.facing] ?? [0, 1, 0];
      const b = new AABB(s.x, s.y, s.z, s.x + 1, s.y + 1, s.z + 1).expandTowards(0.5 * p * dx, 0.5 * p * dy, 0.5 * p * dz);
      if (b.intersects(area)) out.push(b);
    }
    return out;
  }

  /** Time of day from the dimension's clock (overworld/end clocks of minecraft:world_clock). */
  private updateTimeOfDay(): void {
    const names = this.conn.registries?.get("minecraft:world_clock")?.names ?? [];
    const want = this.status.dimension === "minecraft:the_end" ? "minecraft:the_end" : "minecraft:overworld";
    let id = names.indexOf(want);
    if (id < 0) id = 0;
    const c = this.clocks.get(id);
    if (c) this.status.timeOfDay = ((Math.floor(c.time) % 24000) + 24000) % 24000;
  }

  /** Chat decoration (translation key and parameters) of a chat type, from the server's registry. */
  private chatDecoration(m: ChatMessage): { key: string; params: string[] } | null {
    if (m.chatType < 0) return null;
    const reg = this.conn.registries?.get("minecraft:chat_type");
    const entry = reg?.data[m.chatType] as { chat?: { translation_key?: string; parameters?: string[] } } | null | undefined;
    if (entry?.chat?.translation_key) return { key: entry.chat.translation_key, params: entry.chat.parameters ?? ["sender", "content"] };
    // No data sent (known pack): the vanilla chat types by name.
    const byName: Record<string, { key: string; params: string[] }> = {
      "minecraft:chat": { key: "chat.type.text", params: ["sender", "content"] },
      "minecraft:say_command": { key: "chat.type.announcement", params: ["sender", "content"] },
      "minecraft:emote_command": { key: "chat.type.emote", params: ["sender", "content"] },
      "minecraft:msg_command_incoming": { key: "commands.message.display.incoming", params: ["sender", "content"] },
      "minecraft:msg_command_outgoing": { key: "commands.message.display.outgoing", params: ["target", "content"] },
      "minecraft:team_msg_command_incoming": { key: "chat.type.team.text", params: ["target", "sender", "content"] },
      "minecraft:team_msg_command_outgoing": { key: "chat.type.team.sent", params: ["target", "sender", "content"] },
    };
    return byName[reg?.names[m.chatType] ?? ""] ?? null;
  }

  private lastSneakInBed = true;
  private readonly effectTimes = new Map<number, { amplifier: number; until: number }>();

  /** Active effects on the player: mob_effect id, amplifier, seconds left (Infinity: no end). */
  activeEffects(now = performance.now()): Array<{ id: number; amplifier: number; seconds: number }> {
    const out: Array<{ id: number; amplifier: number; seconds: number }> = [];
    for (const [id, e] of this.effectTimes) out.push({ id, amplifier: e.amplifier, seconds: Math.max(0, (e.until - now) / 1000) });
    return out;
  }

  /** Get out of bed (Player Command 0, STOP_SLEEPING). */
  leaveBed(): void {
    if (!this.status.sleepingAt) return;
    this.conn.send("player_command", (w) => w.varInt(this.join?.entityId ?? 0).varInt(0).varInt(0));
  }

  /** Registry data the server sent during configuration (e.g. minecraft:painting_variant). */
  registryData(name: string): { names: readonly string[]; data: readonly unknown[] } | undefined {
    return this.conn.registries?.get(name);
  }

  /** The player inventory as a window (window 0). */
  get inventoryWindow(): Window {
    return { id: 0, menu: "inventory", title: "Inventory", slots: this.inventory, stateId: this.inventoryStateId };
  }

  /** Container windows include the player's 36 slots at the end: keep the inventory in step. */
  private mirrorPlayerSlots(w: Window): void {
    const base = w.slots.length - 36;
    for (let i = 0; i < 27; i++) this.inventory[9 + i] = w.slots[base + i];
    for (let i = 0; i < 9; i++) this.inventory[HOTBAR_WINDOW_SLOT + i] = w.slots[base + 27 + i];
  }

  /**
   * Click in the open window (or the inventory). Modes: 0 pick up (button 0 left, 1 right),
   * 1 shift-click, 2 swap with hotbar (button = 0-8, 40 offhand), 4 throw (button 0 one, 1 all),
   * 6 collect (double click). Plain-stack outcomes are predicted; the server corrects the rest.
   */
  clickSlot(slot: number, button: number, mode: number): void {
    if (this.conn.state !== "play" || !this.items) return;
    const w = this.openWindow ?? this.inventoryWindow;
    // Taking a trade result: the game's client counts the use itself (MerchantResultSlot.onTake →
    // MerchantOffer.increaseUses); the server does not resend the offers.
    if (w.menu === "merchant" && slot === 2 && w.slots[2] && w.trades) this.countTradeUse(w, mode === 1);
    const r = predictClick(w, this.cursorItem, slot, button, mode, (st) => this.itemName(st) ?? "");
    this.conn.send("container_click", writeContainerClick(w.id, w.stateId, slot, button, mode, r));
    if (r.predicted) {
      for (const [i, st] of r.changed) w.slots[i] = st;
      this.cursorItem = r.carried;
      if (w.id !== 0) this.mirrorPlayerSlots(w);
      this.windowVersion++;
    }
  }

  private countTradeUse(w: Window, all: boolean): void {
    const result = w.slots[2];
    const offers = w.trades!.offers;
    const i = w.selectedTrade !== undefined && offers[w.selectedTrade] ? w.selectedTrade : offers.findIndex((o) => o.result?.item === result?.item && !o.outOfStock);
    const o = offers[i];
    if (!o || o.outOfStock) return;
    let n = 1;
    if (all) {
      // Shift-click trades as often as the payment and the remaining uses allow.
      const pays = (cost: { count: number } | null, st: ItemStack | null) => (cost ? Math.floor((st?.count ?? 0) / Math.max(1, cost.count)) : Infinity);
      n = Math.max(1, Math.min(o.maxUses - o.uses, pays(o.costA, w.slots[0]), pays(o.costB, w.slots[1])));
    }
    o.uses += n;
    if (o.uses >= o.maxUses) o.outOfStock = true;
    this.windowVersion++;
  }

  /**
   * Drag-placing (Quick Craft, mode 5): start (slot -999, button 0 left / 4 right), one "add
   * slot" per slot (1 / 5), end (-999, 2 / 6). The end carries the predicted result.
   */
  quickCraft(type: 0 | 1, slots: number[]): void {
    if (this.conn.state !== "play" || !this.items || !this.cursorItem) return;
    const w = this.openWindow ?? this.inventoryWindow;
    const none = { changed: new Map<number, ItemStack | null>(), carried: this.cursorItem, predicted: false };
    const b = type * 4;
    this.conn.send("container_click", writeContainerClick(w.id, w.stateId, -999, b, 5, none));
    for (const s of slots) this.conn.send("container_click", writeContainerClick(w.id, w.stateId, s, b + 1, 5, none));
    const r = predictQuickCraft(w, this.cursorItem, slots, type, (st) => this.itemName(st) ?? "");
    this.conn.send("container_click", writeContainerClick(w.id, w.stateId, -999, b + 2, 5, r));
    if (r.predicted) {
      for (const [i, st] of r.changed) w.slots[i] = st;
      this.cursorItem = r.carried;
      if (w.id !== 0) this.mirrorPlayerSlots(w);
      this.windowVersion++;
    }
  }

  /**
   * Creative mode: put a stack in a player inventory slot (window 0 numbering: 5-8 armor, 9-35
   * main, 36-44 hotbar, 45 offhand), or drop it with slot -1 (Set Creative Mode Slot). The
   * server applies it without sending the slot back, so the local inventory is updated here.
   */
  setCreativeSlot(slot: number, stack: ItemStack | null): void {
    if (this.conn.state !== "play" || !this.items || this.status.gameMode !== 1) return;
    const names = this.items.componentNames;
    this.conn.send("set_creative_mode_slot", (w) => {
      w.i16(slot);
      writeUntrustedSlot(w, stack, names);
    });
    if (slot >= 0 && slot < PLAYER_WINDOW_SIZE) {
      this.inventory[slot] = stack;
      this.windowVersion++;
    }
  }

  /** Item registry id for a name ("stone" or "minecraft:stone"), or -1. */
  itemId(name: string): number {
    if (!this.items) return -1;
    if (!this.itemIndex) this.itemIndex = new Map(this.items.itemNames.map((n, i) => [n.replace(/^minecraft:/, ""), i]));
    return this.itemIndex.get(name.replace(/^minecraft:/, "")) ?? -1;
  }
  private itemIndex: Map<string, number> | null = null;

  /** Close the open container (or the inventory screen, window 0). */
  closeWindow(): void {
    const id = this.openWindow?.id ?? 0;
    if (this.conn.state === "play") this.conn.send("container_close", (w) => w.varInt(id));
    this.openWindow = null;
    this.windowVersion++;
  }

  /** The local player's UUID from login (for the default skin). */
  get profileUuid(): string | null {
    return this.conn.profile?.uuid ?? null;
  }

  /** The item in the selected hotbar slot, as last sent by the server. */
  get heldItem(): ItemStack | null {
    return this.inventory[HOTBAR_WINDOW_SLOT + this.status.selectedSlot];
  }

  /** The item in the off hand (inventory window slot 45). */
  get offhandItem(): ItemStack | null {
    return this.inventory[45] ?? null;
  }

  /**
   * False once the server's item tags showed that this client's item table does not match the
   * server's item ids. Names and placement prediction are then not derived from item ids.
   */
  itemTableVerified = true;

  /** Compares the static block and item tables with the server's tags and logs the result. */
  private checkTables(): void {
    const blocks = this.conn.tags.get("minecraft:block");
    if (blocks) this.log("info", describeTagChecks(checkBlockTags(blocks)));
    const items = this.conn.tags.get("minecraft:item");
    if (items && this.items) {
      const r = checkItemTags(this.items.itemNames, items);
      this.itemTableVerified = r.mismatched.length === 0;
      this.log(
        this.itemTableVerified ? "info" : "warn",
        this.itemTableVerified
          ? `Item table check: ${r.checked}/${r.checked} checked item tags match.`
          : `Item table check: ${r.mismatched.length}/${r.checked} item tags differ (${r.mismatched.join(", ")}); item names and placement prediction are off.`,
      );
    }
  }

  /** Item id without namespace ("dirt"), "item_<id>" when the item table is unverified, or null. */
  itemName(stack: ItemStack | null): string | null {
    if (!stack || !this.items) return null;
    if (!this.itemTableVerified) return `item_${stack.item}`;
    return (this.items.itemNames[stack.item] ?? `unknown_${stack.item}`).replace(/^minecraft:/, "");
  }

  /**
   * Conservative local placement prediction: only for block items whose default state is a plain
   * full cube with no state properties (dirt, stone, planks, wool...), not when the clicked block
   * would be used instead (chests, doors, ...), and not in adventure/spectator. Everything else
   * waits for the server's Block Update; the ack reconciles both cases.
   */
  placementPrediction(hit: RayHit): { x: number; y: number; z: number; state: number } | null {
    if (!this.items || !this.itemTableVerified || this.status.gameMode === 2 || this.status.gameMode === 3) return null;
    const name = this.itemName(this.heldItem);
    if (!name) return null;
    const state = this.items.blockDefaults[name];
    if (state === undefined) return null;
    const def = this.registry.tryGet(state);
    if (!def || def.shape !== "cube" || def.properties !== null) return null;
    const clicked = this.registry.tryGet(hit.blockId);
    if (clicked && INTERACTIVE_BLOCK.test(clicked.block) && !this.player.sneaking) return null;
    const target = predictPlacement(this.store, this.registry, hit, def.solid, this.player.box());
    return target ? { ...target, state } : null;
  }

  /** Ticks the held usable item has been in use (eating, drawing a bow...), or -1. */
  usingTicks = -1;

  /** The held item is used by holding the button (food, drinks, bows, shields...). */
  get heldIsUsable(): boolean {
    const n = this.itemName(this.heldItem);
    if (!n || !USABLE.test(n)) return false;
    // Food needs hunger (vanilla FoodProperties.canAlwaysEat): not when the food bar is full,
    // except golden apples and chorus fruit, drinks, and in creative mode.
    const tool = /^(bow|crossbow|trident|shield|spyglass|goat_horn|brush)$/.test(n);
    const drink = /^(potion|milk_bucket|honey_bottle|ominous_bottle)$/.test(n);
    const always = /^(golden_apple|enchanted_golden_apple|chorus_fruit)$/.test(n);
    if (!tool && !drink && !always && this.status.food >= 20 && this.status.gameMode !== 1) return false;
    return true;
  }

  /**
   * Right mouse held with a usable item: Use Item once, then hold (resending would restart eating
   * on the server). Returns true while the use is in progress.
   */
  holdUse(): boolean {
    if (!this.playing || !this.heldIsUsable) {
      // E.g. the food bar filled up while the button is still held: stop showing the item in use.
      this.usingTicks = -1;
      return false;
    }
    if (this.usingTicks < 0) {
      this.conn.send("use_item", writeUseItem(0, this.predictions.nextSequence(), this.player.yaw, this.player.pitch));
      this.usingTicks = 0;
    } else this.usingTicks++;
    // Food and drinks finish after 32 ticks (dried kelp 16); still holding starts the next one.
    if (!/^(bow|crossbow|trident|shield|spyglass|goat_horn|brush)$/.test(this.itemName(this.heldItem) ?? "") && this.usingTicks >= 34) this.usingTicks = -1;
    return true;
  }

  /** Right-clicking this block uses the block (chest, door...) rather than the held item. */
  isInteractive(hit: RayHit): boolean {
    const d = this.registry.tryGet(hit.blockId);
    return !!d && INTERACTIVE_BLOCK.test(d.block) && !this.player.sneaking;
  }

  /** Right mouse released: bows, crossbows and tridents send Release Use Item (status UNVERIFIED). */
  releaseUse(): void {
    if (this.usingTicks < 0) return;
    const n = this.itemName(this.heldItem) ?? "";
    if (/^(bow|crossbow|trident|spyglass|goat_horn|shield)$/.test(n)) {
      this.conn.send("player_action", writePlayerAction(DigStatus.RELEASE_USE, { x: 0, y: 0, z: 0 }, 0, 0));
    }
    this.usingTicks = -1;
  }

  /** Right mouse with nothing targeted: Use Item. */
  useItem(): void {
    if (!this.playing || this.useDelay > 0) return;
    this.conn.send("use_item", writeUseItem(0, this.predictions.nextSequence(), this.player.yaw, this.player.pitch));
    this.useDelay = USE_DELAY_TICKS;
  }

  selectSlot(slot: number): void {
    if (slot < 0 || slot > 8 || slot === this.status.selectedSlot) return;
    this.status.selectedSlot = slot;
    if (this.conn.state === "play") this.conn.send("set_carried_item", writeSetCarriedItem(slot));
  }

  /** Toggle flight (creative/spectator double-tap jump). Server corrects via Player Abilities. */
  setFlying(flying: boolean): void {
    if (!this.status.mayFly && flying) return;
    this.player.abilities.flying = flying;
    this.status.flying = flying;
    this.conn.send("player_abilities", (w) => w.i8(flying ? 0x02 : 0));
  }

  respawn(): void {
    if (this.status.dead) this.conn.send("client_command", writeClientCommand(0));
  }

  /** Chat line typed by the user. Commands go through Chat Command; plain chat is sent unsigned. */
  chat(text: string): void {
    if (this.conn.state !== "play" || !text) return;
    if (text.startsWith("/")) {
      this.conn.send("chat_command", writeChatCommand(text.slice(1)));
      return;
    }
    const salt = BigInt(Math.floor(Math.random() * 2 ** 31)) << 16n;
    // Unsigned chat: no signature, nothing acknowledged. Checksum over an empty last-seen set is
    // Arrays.hashCode(new byte[0]) = 1 (DERIVED from the documented rule; verify against a server).
    this.conn.send("chat", (w) => w.string(text.slice(0, 256), 256).i64(BigInt(Date.now())).i64(salt).bool(false).varInt(0).bytes(new Uint8Array(3)).i8(1));
  }

  private log(level: "info" | "warn" | "error", msg: string): void {
    this.events.log?.(level, msg);
  }
}
