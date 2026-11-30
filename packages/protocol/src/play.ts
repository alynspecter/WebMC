import { Reader, Writer, type BlockPos } from "./buffer";
import { readNetworkNbt } from "./nbt";
import { textToPlain, translate } from "./text";

/**
 * Play-state packet layouts used by the client (protocol 777, minecraft.wiki Packets page).
 * Decoders take the body after the packet ID; encoders write the body for ProtocolConnection.send.
 */

export interface SpawnInfo {
  dimensionType: number;
  dimensionName: string;
  /** 0 survival, 1 creative, 2 adventure, 3 spectator. */
  gameMode: number;
  /** 0 = undefined, otherwise game mode + 1. */
  previousGameMode: number;
  isDebug: boolean;
  isFlat: boolean;
  deathLocation: { dimension: string; pos: BlockPos } | null;
  portalCooldown: number;
  seaLevel: number;
}

export interface JoinGame extends SpawnInfo {
  entityId: number;
  hardcore: boolean;
  dimensionNames: string[];
  viewDistance: number;
  simulationDistance: number;
  reducedDebugInfo: boolean;
  enableRespawnScreen: boolean;
  onlineMode: boolean;
  enforcesSecureChat: boolean;
}

/** Shared section of Login (play) and Respawn: Dimension Type … Sea level. */
function decodeSpawnInfo(r: Reader): SpawnInfo {
  const dimensionType = r.varInt();
  const dimensionName = r.identifier();
  r.i64(); // hashed seed
  const gameMode = r.varInt();
  const previousGameMode = r.varInt();
  const isDebug = r.bool();
  const isFlat = r.bool();
  const hasDeath = r.bool();
  const deathLocation = hasDeath ? { dimension: r.identifier(), pos: r.position() } : null;
  const portalCooldown = r.varInt();
  const seaLevel = r.varInt();
  return { dimensionType, dimensionName, gameMode, previousGameMode, isDebug, isFlat, deathLocation, portalCooldown, seaLevel };
}

export function decodeLogin(r: Reader): JoinGame {
  const entityId = r.i32();
  const hardcore = r.bool();
  const dimensionNames = r.prefixedArray(() => r.identifier());
  r.varInt(); // max players (ignored)
  const viewDistance = r.varInt();
  const simulationDistance = r.varInt();
  const reducedDebugInfo = r.bool();
  const enableRespawnScreen = r.bool();
  r.bool(); // do limited crafting
  const spawn = decodeSpawnInfo(r);
  const onlineMode = r.bool();
  const enforcesSecureChat = r.bool();
  return { entityId, hardcore, dimensionNames, viewDistance, simulationDistance, reducedDebugInfo, enableRespawnScreen, ...spawn, onlineMode, enforcesSecureChat };
}

export interface Respawn extends SpawnInfo {
  /** 0x01 keep attributes, 0x02 keep metadata. */
  dataKept: number;
}

export function decodeRespawn(r: Reader): Respawn {
  const spawn = decodeSpawnInfo(r);
  return { ...spawn, dataKept: r.u8() };
}

export interface PlayerPosition {
  teleportId: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  pitch: number;
  /** Teleport Flags (Int): bit set = relative. 0x1 X, 0x2 Y, 0x4 Z, 0x8 yaw, 0x10 pitch, 0x20-0x80 velocity, 0x100 rotate velocity. */
  flags: number;
}

export function decodePlayerPosition(r: Reader): PlayerPosition {
  return {
    teleportId: r.varInt(),
    x: r.f64(),
    y: r.f64(),
    z: r.f64(),
    vx: r.f64(),
    vy: r.f64(),
    vz: r.f64(),
    yaw: r.f32(),
    pitch: r.f32(),
    flags: r.i32(),
  };
}

export const TeleportFlag = {
  X: 0x1,
  Y: 0x2,
  Z: 0x4,
  YAW: 0x8,
  PITCH: 0x10,
  VX: 0x20,
  VY: 0x40,
  VZ: 0x80,
  ROTATE_VELOCITY: 0x100,
} as const;

/** Resolve a Synchronize Player Position against the current state (relative flags). */
export function applyTeleport(
  cur: { x: number; y: number; z: number; vx: number; vy: number; vz: number; yaw: number; pitch: number },
  p: PlayerPosition,
): { x: number; y: number; z: number; vx: number; vy: number; vz: number; yaw: number; pitch: number } {
  const rel = (bit: number, base: number, v: number) => ((p.flags & bit) !== 0 ? base + v : v);
  const yaw = rel(TeleportFlag.YAW, cur.yaw, p.yaw);
  const pitch = rel(TeleportFlag.PITCH, cur.pitch, p.pitch);
  let { vx, vy, vz } = cur;
  if (p.flags & TeleportFlag.ROTATE_VELOCITY) {
    const d = ((yaw - cur.yaw) * Math.PI) / 180;
    const c = Math.cos(d), s = Math.sin(d);
    [vx, vz] = [vx * c - vz * s, vx * s + vz * c];
  }
  return {
    x: rel(TeleportFlag.X, cur.x, p.x),
    y: rel(TeleportFlag.Y, cur.y, p.y),
    z: rel(TeleportFlag.Z, cur.z, p.z),
    vx: rel(TeleportFlag.VX, vx, p.vx),
    vy: rel(TeleportFlag.VY, vy, p.vy),
    vz: rel(TeleportFlag.VZ, vz, p.vz),
    yaw,
    pitch,
  };
}

export function decodeBlockUpdate(r: Reader): { pos: BlockPos; state: number } {
  return { pos: r.position(), state: r.varInt() };
}

export function decodeSectionBlocksUpdate(r: Reader): { section: bigint; blocks: bigint[] } {
  const section = r.i64();
  const blocks = r.prefixedArray(() => r.varLong(), 4096);
  return { section, blocks };
}

export function decodeForgetChunk(r: Reader): { x: number; z: number } {
  const z = r.i32(); // Z first: read by the client as one long with Z in the upper 32 bits
  const x = r.i32();
  return { x, z };
}

export function decodeGameEvent(r: Reader): { event: number; value: number } {
  return { event: r.u8(), value: r.f32() };
}
export const GameEvent = { CHANGE_GAME_MODE: 3, WIN_GAME: 4, RAIN_LEVEL: 7, THUNDER_LEVEL: 8, IMMEDIATE_RESPAWN: 11, START_WAITING_FOR_CHUNKS: 13 } as const;

export function decodeSetHealth(r: Reader): { health: number; food: number; saturation: number } {
  return { health: r.f32(), food: r.varInt(), saturation: r.f32() };
}

/** Player Abilities: Flags Byte (0x1 invulnerable, 0x2 flying, 0x4 allow flying, 0x8 instant break), Flying Speed, FOV modifier. */
export function decodeAbilities(r: Reader): { invulnerable: boolean; flying: boolean; mayFly: boolean; instabuild: boolean; flySpeed: number; fovModifier: number } {
  const f = r.i8();
  return { invulnerable: (f & 1) !== 0, flying: (f & 2) !== 0, mayFly: (f & 4) !== 0, instabuild: (f & 8) !== 0, flySpeed: r.f32(), fovModifier: r.f32() };
}

export function decodeSystemChat(r: Reader): { text: string; overlay: boolean } {
  return { text: textToPlain(readNetworkNbt(r)), overlay: r.bool() };
}

/**
 * Player Chat (26.3; layout matches live captures): global index, sender UUID, index, optional
 * 256-byte signature, message, timestamp, salt, last-seen list, optional unsigned content, filter
 * mask, chat type (registry holder, id + 1; 0 = inline definition), sender name, optional target.
 */
export interface ChatMessage {
  sender: string;
  content: string;
  /** Chat type registry id (-1 for an inline definition, see inlineKey). */
  chatType: number;
  inlineKey: string | null;
  senderName: string;
  targetName: string | null;
}
export function decodePlayerChat(r: Reader): ChatMessage {
  r.varInt();
  const sender = r.uuid();
  r.varInt();
  if (r.bool()) r.bytes(256);
  const body = r.string(256);
  r.i64();
  r.i64();
  r.prefixedArray(() => {
    if (r.varInt() === 0) r.bytes(256);
  }, 20);
  const unsigned = r.prefixedOptional(() => readNetworkNbt(r));
  const filter = r.varInt();
  if (filter === 2) r.bitSet();
  const { id, inlineKey } = readChatType(r);
  const senderName = textToPlain(readNetworkNbt(r));
  const target = r.prefixedOptional(() => textToPlain(readNetworkNbt(r)));
  return { sender, content: unsigned !== null ? textToPlain(unsigned) : body, chatType: id, inlineKey, senderName, targetName: target };
}

/** Disguised Chat: unsigned message component, chat type, sender name, optional target. */
export function decodeDisguisedChat(r: Reader): ChatMessage {
  const content = textToPlain(readNetworkNbt(r));
  const { id, inlineKey } = readChatType(r);
  const senderName = textToPlain(readNetworkNbt(r));
  const target = r.prefixedOptional(() => textToPlain(readNetworkNbt(r)));
  return { sender: "", content, chatType: id, inlineKey, senderName, targetName: target };
}

function readChatType(r: Reader): { id: number; inlineKey: string | null } {
  const h = r.varInt();
  if (h > 0) return { id: h - 1, inlineKey: null };
  // Inline chat type: chat decoration (translation key, parameters, style), narration decoration.
  const key = r.string();
  r.prefixedArray(() => r.varInt());
  readNetworkNbt(r);
  r.string();
  r.prefixedArray(() => r.varInt());
  readNetworkNbt(r);
  return { id: -1, inlineKey: key };
}

/** The chat line as the vanilla client shows it, from the chat type's decoration. */
export function formatChat(m: ChatMessage, decoration: { key: string; params: string[] } | null): string {
  const d = decoration ?? { key: m.inlineKey ?? "chat.type.text", params: ["sender", "content"] };
  const args = d.params.map((p) => (p === "sender" ? m.senderName : p === "target" ? (m.targetName ?? "") : m.content));
  return translate(d.key, args);
}

/**
 * Player Info Update (26.3, layout confirmed on live captures): a 1-byte action set, then per
 * player the UUID and, in action order, add_player (name, properties), initialize_chat,
 * game mode, listed, latency, display name, list order, show hat.
 */
export interface PlayerInfoEntry {
  uuid: string;
  name?: string;
  /** Profile properties (a "textures" property carries the skin when the server sends one). */
  properties?: Array<{ name: string; value: string; signature: string | null }>;
  gameMode?: number;
  listed?: boolean;
  latency?: number;
  displayName?: string | null;
}
export function decodePlayerInfoUpdate(r: Reader): PlayerInfoEntry[] {
  const actions = r.u8();
  return r.prefixedArray(() => {
    const e: PlayerInfoEntry = { uuid: r.uuid() };
    if (actions & 1) {
      e.name = r.string(16);
      e.properties = r.prefixedArray(() => ({ name: r.string(64), value: r.string(32767), signature: r.prefixedOptional(() => r.string(1024)) }), 16);
    }
    if (actions & 2) r.prefixedOptional(() => {
      r.uuid();
      r.i64();
      r.bytes(r.varInt());
      r.bytes(r.varInt());
    });
    if (actions & 4) e.gameMode = r.varInt();
    if (actions & 8) e.listed = r.bool();
    if (actions & 16) e.latency = r.varInt();
    if (actions & 32) e.displayName = r.prefixedOptional(() => textToPlain(readNetworkNbt(r)));
    if (actions & 64) r.varInt();
    if (actions & 128) r.bool();
    return e;
  }, 1024);
}

export function decodeBlockDestruction(r: Reader): { entityId: number; pos: BlockPos; stage: number } {
  return { entityId: r.varInt(), pos: r.position(), stage: r.u8() };
}

// ---- Serverbound -----------------------------------------------------------------------------

export const MoveFlag = { ON_GROUND: 0x1, HORIZONTAL_COLLISION: 0x2 } as const;

/** Confirm Teleportation (26.3 adds the resulting position and rotation). */
export const writeAcceptTeleport = (id: number, x: number, y: number, z: number, yaw: number, pitch: number) => (w: Writer) =>
  w.varInt(id).f64(x).f64(y).f64(z).f32(yaw).f32(pitch);
export const writeMovePos = (x: number, y: number, z: number, flags: number) => (w: Writer) => w.f64(x).f64(y).f64(z).u8(flags);
export const writeMovePosRot = (x: number, y: number, z: number, yaw: number, pitch: number, flags: number) => (w: Writer) =>
  w.f64(x).f64(y).f64(z).f32(yaw).f32(pitch).u8(flags);
export const writeMoveRot = (yaw: number, pitch: number, flags: number) => (w: Writer) => w.f32(yaw).f32(pitch).u8(flags);
export const writeMoveStatus = (flags: number) => (w: Writer) => w.u8(flags);

/**
 * Player Action status for 26.3 (protocol 777).
 * VERIFIED from a capture of the real 26.3 client mining a block in survival: START = 0, FINISH = 3.
 * The wiki table (0 start, 1 cancel, 2 finish, ...) is out of date for 777: an entry was inserted
 * before "finished digging", and a vanilla server acknowledges status 2 without destroying the block.
 * CANCEL = 1 is assumed unchanged (UNVERIFIED until a cancelled dig is captured).
 */
/**
 * Player Action statuses. START/CANCEL/FINISH were captured from the real 26.3 client (FINISH is 3,
 * one later than in older versions). DROP_ALL/DROP_ITEM assume the same +1 shift: UNVERIFIED until
 * a capture confirms them (tools/sniff-proxy.ts --out).
 */
export const DigStatus = { START: 0, CANCEL: 1, FINISH: 3, DROP_ALL: 4, DROP_ITEM: 5, RELEASE_USE: 6 } as const;
/** Face: 0 -Y, 1 +Y, 2 -Z, 3 +Z, 4 -X, 5 +X. */
export const writePlayerAction = (status: number, pos: BlockPos, face: number, sequence: number) => (w: Writer) =>
  w.varInt(status).position(pos).i8(face).varInt(sequence);

export const writeUseItemOn = (hand: 0 | 1, pos: BlockPos, face: number, cx: number, cy: number, cz: number, insideBlock: boolean, sequence: number) => (w: Writer) =>
  w.varInt(hand).position(pos).varInt(face).f32(cx).f32(cy).f32(cz).bool(insideBlock).bool(false).varInt(sequence);

export const writeUseItem = (hand: 0 | 1, sequence: number, yaw: number, pitch: number) => (w: Writer) => w.varInt(hand).varInt(sequence).f32(yaw).f32(pitch);

export const writeSetCarriedItem = (slot: number) => (w: Writer) => w.i16(slot);

/** Player Input flags: 0x1 fwd, 0x2 back, 0x4 left, 0x8 right, 0x10 jump, 0x20 sneak, 0x40 sprint. */
export const writePlayerInput = (flags: number) => (w: Writer) => w.u8(flags);

/** Player Command action ids are listed on the wiki; Stage 1 only uses start/stop sprint. UNVERIFIED ids below. */
export const writeChunkBatchReceived = (chunksPerTick: number) => (w: Writer) => w.f32(chunksPerTick);

/** Client Command (client_command): action 0 = perform respawn. UNVERIFIED for 777 (long-standing layout). */
export const writeClientCommand = (action: number) => (w: Writer) => w.varInt(action);

/** Chat Command (unsigned): the command without the leading slash. */
export const writeChatCommand = (command: string) => (w: Writer) => w.string(command, 32767);
