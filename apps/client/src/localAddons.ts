/**
 * Optional developer add-ons that live only on a developer's machine (apps/client/src/local/,
 * git-ignored). Any module there may export these hooks; without the folder every hook is absent
 * and the client uses its normal behaviour (the missing texture, no performance reports).
 */
export interface LocalAddons {
  /** Pixels for a block texture that was not imported. */
  blockTexture?: (name: string) => Uint8ClampedArray;
  /** Breaking stage pixels when destroy_stage_N was not imported. */
  crackTexture?: (stage: number) => Uint8ClampedArray;
  /** Icon pixels for an item without an imported texture. */
  itemIcon?: (name: string) => Uint8ClampedArray;
  /** Called once per frame with frame timings; `send` writes to the bridge (if it records). */
  frame?: (info: { gapMs: number; parts: Record<string, number>; scene: () => object; send: (o: object) => void }) => void;
}

const modules = import.meta.glob<LocalAddons>("./local/*.ts", { eager: true });
export const local: LocalAddons = Object.assign({}, ...Object.values(modules));
