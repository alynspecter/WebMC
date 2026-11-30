/**
 * World coordinate conventions (match Java Edition so protocol data maps 1:1 later):
 * - X east, Y up, Z south. Blocks are 1 unit. World height Y in [-64, 319].
 * - A chunk column is 16x16 blocks; it holds 24 sections of 16^3.
 * - Local block index inside a section: (y << 8) | (z << 4) | x.
 */
export const CHUNK_SIZE = 16;
export const MIN_Y = -64;
export const WORLD_HEIGHT = 384;
export const MAX_Y = MIN_Y + WORLD_HEIGHT - 1;
export const SECTION_COUNT = WORLD_HEIGHT / 16;
export const SECTION_VOLUME = 4096;

/** Chunk coordinate containing world coordinate v (works for negatives and fractions). */
export function chunkCoord(v: number): number {
  return Math.floor(v) >> 4;
}

/** Coordinate inside the chunk/section, 0..15 (works for negatives). */
export function localCoord(v: number): number {
  return Math.floor(v) & 15;
}

export function sectionIndexForY(y: number): number {
  return (Math.floor(y) - MIN_Y) >> 4;
}

export function sectionBaseY(sectionIndex: number): number {
  return MIN_Y + sectionIndex * 16;
}

export function isValidY(y: number): boolean {
  return y >= MIN_Y && y <= MAX_Y;
}

export function blockIndex(lx: number, ly: number, lz: number): number {
  return (ly << 8) | (lz << 4) | lx;
}

const KEY_OFFSET = 1 << 21;
const KEY_SPAN = KEY_OFFSET * 2;

/** Unique numeric key for a chunk column (|cx|, |cz| < 2^21, i.e. about 33M blocks). */
export function columnKey(cx: number, cz: number): number {
  return (cx + KEY_OFFSET) * KEY_SPAN + (cz + KEY_OFFSET);
}

export function columnKeyToCoords(key: number): [number, number] {
  const cz = (key % KEY_SPAN) - KEY_OFFSET;
  const cx = Math.floor(key / KEY_SPAN) - KEY_OFFSET;
  return [cx, cz];
}

/** Unique key for a section: column key * 32 + section index. */
export function sectionKey(cx: number, sectionIndex: number, cz: number): number {
  return columnKey(cx, cz) * 32 + sectionIndex;
}

/** Face order used everywhere: 0 west(-X), 1 east(+X), 2 down(-Y), 3 up(+Y), 4 north(-Z), 5 south(+Z). */
export const FACE_WEST = 0;
export const FACE_EAST = 1;
export const FACE_DOWN = 2;
export const FACE_UP = 3;
export const FACE_NORTH = 4;
export const FACE_SOUTH = 5;

export const FACE_NORMALS: ReadonlyArray<readonly [number, number, number]> = [
  [-1, 0, 0],
  [1, 0, 0],
  [0, -1, 0],
  [0, 1, 0],
  [0, 0, -1],
  [0, 0, 1],
];

/**
 * Every section whose mesh can depend on block (x,y,z): the sections containing any of the
 * block's 26 neighbors (face culling and ambient occlusion). Usually 1, at most 8.
 */
export function sectionsAffectedByBlock(x: number, y: number, z: number): Array<[number, number, number]> {
  const out: Array<[number, number, number]> = [];
  const seen = new Set<number>();
  for (let dy = -1; dy <= 1; dy++) {
    const yy = y + dy;
    if (!isValidY(yy)) continue;
    const sy = sectionIndexForY(yy);
    for (let dz = -1; dz <= 1; dz++) {
      const cz = chunkCoord(z + dz);
      for (let dx = -1; dx <= 1; dx++) {
        const cx = chunkCoord(x + dx);
        const k = sectionKey(cx, sy, cz);
        if (!seen.has(k)) {
          seen.add(k);
          out.push([cx, sy, cz]);
        }
      }
    }
  }
  return out;
}
