import { ProtocolError, type Reader } from "./buffer";
import { readSlot, type ItemStack, type SlotContext } from "./slot";
import { readNetworkNbt } from "./nbt";

/**
 * Entity packets (protocol 777). Layouts follow minecraft.wiki "Java Edition protocol/Packets"; ids
 * of the movement packets were inferred from neighbouring known ids and confirmed live by parsing
 * every received packet of that id to its exact length (tools/live/entitycheck.ts, STATUS.md).
 */
export interface AddEntity {
  id: number;
  uuid: string;
  type: number;
  x: number;
  y: number;
  z: number;
  pitch: number;
  yaw: number;
  headYaw: number;
  data: number;
  /** Initial velocity (blocks per tick). */
  velocity: [number, number, number];
}

/** Angle byte → degrees in -180..180 (so interpolation never takes the long way round). */
const angle = (r: Reader) => {
  const d = (r.u8() * 360) / 256;
  return d >= 180 ? d - 360 : d;
};

/**
 * "LpVec3" velocity (26.x): one byte 0 = zero vector; otherwise 6 bytes packed (2 scale bits,
 * continuation bit, three 15-bit components), plus a VarInt of extra scale when the continuation
 * bit is set. Only its length matters here.
 */
/**
 * Reads an "LpVec3": byte a (0 = zero vector), byte b, u32 c; packed = c << 16 | b << 8 | a. Scale =
 * a & 3, plus (VarInt << 2) when a & 4. Components are 15-bit fields at bits 3, 18 and 33, each
 * mapped from 0..32766 to -1..1 and multiplied by the scale.
 */
export function readLpVec3(r: Reader): [number, number, number] {
  const a = r.u8();
  if (a === 0) return [0, 0, 0];
  const b = r.u8();
  const c = (r.u8() * 2 ** 24 + r.u8() * 2 ** 16 + r.u8() * 2 ** 8 + r.u8());
  const packed = c * 65536 + b * 256 + a;
  let scale = a & 3;
  if (a & 4) scale += r.varInt() * 4;
  const unpack = (shift: number) => (Math.min(Math.floor(packed / 2 ** shift) % 32768, 32766) * 2) / 32766 - 1;
  return [unpack(3) * scale, unpack(18) * scale, unpack(33) * scale];
}

/** Set Entity Motion (0x67): VarInt id, LpVec3 velocity (blocks per tick). */
export function decodeEntityMotion(r: Reader): { id: number; velocity: [number, number, number] } {
  return { id: r.varInt(), velocity: readLpVec3(r) };
}


export function decodeAddEntity(r: Reader): AddEntity {
  const id = r.varInt();
  const uuid = r.uuid();
  const type = r.varInt();
  const x = r.f64();
  const y = r.f64();
  const z = r.f64();
  const velocity = readLpVec3(r);
  const pitch = angle(r);
  const yaw = angle(r);
  const headYaw = angle(r);
  const data = r.varInt();
  return { id, uuid, type, x, y, z, pitch, yaw, headYaw, data, velocity };
}

export function decodeRemoveEntities(r: Reader): number[] {
  return r.prefixedArray(() => r.varInt(), 1 << 16);
}

export interface EntityMove {
  id: number;
  dx: number;
  dy: number;
  dz: number;
  yaw: number | null;
  pitch: number | null;
  onGround: boolean;
}

/**
 * Move Entity Position (0x36) / Position and Rotation (0x37), as observed live in 26.3:
 * VarInt id, u8 flags (bit 0 = on ground; bit 1 = a "kind" byte follows), [u8 kind], i16 dx, i16 dy,
 * i16 dz in 1/4096 blocks, then (0x37) Angle yaw, Angle pitch. Verified against absolute
 * entity_position_sync positions: kind 3 (and no kind byte) sums exactly at 1/4096 on all axes.
 * Kinds 1 and 2 are not understood; their x/z are applied and y is left to the next sync.
 */
export function decodeMoveEntity(r: Reader, rot: boolean): EntityMove {
  const id = r.varInt();
  const flags = r.u8();
  const kind = flags & 2 ? r.u8() : 3;
  const dx = r.i16() / 4096;
  const dy = r.i16() / 4096;
  const dz = r.i16() / 4096;
  const yaw = rot ? angle(r) : null;
  const pitch = rot ? angle(r) : null;
  // Kinds 1 and 2 are not fully understood; all three axes are applied (slimes bounce visibly),
  // and the periodic position sync corrects any drift.
  void kind;
  return { id, dx, dy, dz, yaw, pitch, onGround: (flags & 1) !== 0 };
}

/** Move Entity Rotation (0x39), observed live: VarInt id, u8 flags (bit 0 on ground), Angle yaw, Angle pitch. */
export function decodeMoveEntityRot(r: Reader): EntityMove {
  const id = r.varInt();
  const flags = r.u8();
  const yaw = angle(r);
  const pitch = angle(r);
  return { id, dx: 0, dy: 0, dz: 0, yaw, pitch, onGround: (flags & 1) !== 0 };
}

export function decodeRotateHead(r: Reader): { id: number; headYaw: number } {
  return { id: r.varInt(), headYaw: angle(r) };
}

export interface EntityTeleport {
  id: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  onGround: boolean;
}

/**
 * Entity Position Sync (0x23), observed live: VarInt id, two bytes (meaning unknown), Double
 * x/y/z, one byte (compact velocity), Float yaw, Float pitch, Bool on ground. 1358 of 1367 live
 * packets have this exact length; the 9 shorter ones use a form not understood yet and are skipped.
 */
export function decodePositionSync(r: Reader): EntityTeleport {
  const id = r.varInt();
  r.u8();
  r.u8();
  const x = r.f64(), y = r.f64(), z = r.f64();
  r.u8();
  const yaw = r.f32(), pitch = r.f32();
  const onGround = r.bool();
  if (r.pos !== r.end) throw new ProtocolError("entity_position_sync: unexpected length");
  return { id, x, y, z, yaw, pitch, onGround };
}

/** Set Equipment: VarInt id, then (Byte slot with bit 7 = more follow, Slot item) entries. */
export function decodeSetEquipment(r: Reader, ctx: SlotContext): { id: number; items: Map<number, ItemStack | null> } {
  const id = r.varInt();
  const items = new Map<number, ItemStack | null>();
  for (let n = 0; n < 16; n++) {
    const b = r.u8();
    items.set(b & 0x7f, readSlot(r, ctx));
    if (!(b & 0x80)) return { id, items };
  }
  throw new ProtocolError("Set Equipment: too many entries");
}

/** Take Item Entity: VarInt collected, VarInt collector, VarInt count. */
export function decodeTakeItem(r: Reader): { collected: number; collector: number; count: number } {
  return { collected: r.varInt(), collector: r.varInt(), count: r.varInt() };
}

/**
 * Entity-data serializer ids (26.3): the registration order of EntityDataSerializers.<clinit> in
 * the game JAR. The common ones were also confirmed by exact-length parsing of live captures.
 */
export const SER = {
  BYTE: 0, VARINT: 1, VARLONG: 2, FLOAT: 3, STRING: 4, COMPONENT: 5, OPT_COMPONENT: 6, ITEM: 7, BOOL: 8,
  ROTATIONS: 9, BLOCK_POS: 10, OPT_BLOCK_POS: 11, DIRECTION: 12, OPT_LIVING_ENTITY: 13, BLOCK_STATE: 14,
  OPT_BLOCK_STATE: 15, PARTICLE: 16, PARTICLES: 17, VILLAGER_DATA: 18, OPT_UNSIGNED_INT: 19, POSE: 20,
  CAT_VARIANT: 21, CAT_SOUND: 22, COW_VARIANT: 23, COW_SOUND: 24, WOLF_VARIANT: 25, WOLF_SOUND: 26, FROG_VARIANT: 27,
  PIG_VARIANT: 28, PIG_SOUND: 29, CHICKEN_VARIANT: 30, CHICKEN_SOUND: 31, ZOMBIE_NAUTILUS_VARIANT: 32,
  OPT_GLOBAL_POS: 33, PAINTING: 34, SNIFFER_STATE: 35, ARMADILLO_STATE: 36, COPPER_GOLEM_STATE: 37,
  WEATHERING_COPPER_STATE: 38, VECTOR3: 39, QUATERNION: 40, RESOLVABLE_PROFILE: 41, HUMANOID_ARM: 42, DYE_COLOR: 43,
} as const;
/** Serializers whose value is one VarInt (ids, enums, registry holders). */
const VARINT_SERS = new Set<number>([
  SER.VARINT, SER.DIRECTION, SER.BLOCK_STATE, SER.OPT_BLOCK_STATE, SER.OPT_UNSIGNED_INT, SER.POSE,
  SER.CAT_VARIANT, SER.CAT_SOUND, SER.COW_VARIANT, SER.COW_SOUND, SER.WOLF_VARIANT, SER.WOLF_SOUND, SER.FROG_VARIANT,
  SER.PIG_VARIANT, SER.PIG_SOUND, SER.CHICKEN_VARIANT, SER.CHICKEN_SOUND, SER.ZOMBIE_NAUTILUS_VARIANT, SER.PAINTING,
  SER.SNIFFER_STATE, SER.ARMADILLO_STATE, SER.COPPER_GOLEM_STATE, SER.WEATHERING_COPPER_STATE, SER.HUMANOID_ARM, SER.DYE_COLOR,
]);
/** Kept for callers that only need the item serializer. */
export const ITEM_STACK_SERIALIZER = SER.ITEM;

export interface EntityDataEntry {
  index: number;
  serializer: number;
  value: unknown;
}

/**
 * Set Entity Data: VarInt id, then (u8 index, VarInt serializer, value) entries ending with 0xff.
 * Entries with a serializer not listed in SER stop the read (later entries can't be located);
 * the entries read so far are returned with `complete: false`.
 */
export function decodeEntityData(r: Reader, ctx: SlotContext): { id: number; entries: EntityDataEntry[]; complete: boolean } {
  const id = r.varInt();
  const entries: EntityDataEntry[] = [];
  for (let n = 0; n < 256; n++) {
    const index = r.u8();
    if (index === 0xff) return { id, entries, complete: true };
    const serializer = r.varInt();
    let value: unknown;
    switch (serializer) {
      case SER.BYTE: value = r.u8(); break;
      case SER.VARLONG: value = r.varLong(); break;
      case SER.VILLAGER_DATA: value = { type: r.varInt(), profession: r.varInt(), level: r.varInt() }; break;
      case SER.FLOAT: value = r.f32(); break;
      case SER.STRING: value = r.string(); break;
      case SER.BOOL: value = r.bool(); break;
      case SER.ITEM: value = readSlot(r, ctx); break;
      case SER.COMPONENT: value = readNetworkNbt(r); break;
      case SER.OPT_COMPONENT: value = r.bool() ? readNetworkNbt(r) : null; break;
      case SER.ROTATIONS: case SER.VECTOR3: value = [r.f32(), r.f32(), r.f32()]; break;
      case SER.QUATERNION: value = [r.f32(), r.f32(), r.f32(), r.f32()]; break;
      case SER.BLOCK_POS: value = r.position(); break;
      case SER.OPT_BLOCK_POS: value = r.bool() ? r.position() : null; break;
      case SER.OPT_LIVING_ENTITY: value = r.bool() ? r.uuid() : null; break;
      case SER.OPT_GLOBAL_POS: value = r.bool() ? { dimension: r.identifier(), pos: r.position() } : null; break;
      default:
        if (VARINT_SERS.has(serializer)) {
          value = r.varInt();
          break;
        }
        // Particles and profiles have variable layouts not decoded here; later entries are lost.
        return { id, entries, complete: false };
    }
    entries.push({ index, serializer, value });
  }
  return { id, entries, complete: false };
}
