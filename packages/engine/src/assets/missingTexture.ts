/** Texture size in pixels (block and item textures are 16x16). */
export const TEX_SIZE = 16;

/**
 * The game's "missing texture": magenta and black squares, 8x8 pixels each. Shown for any block
 * or item texture that was not imported from the player's JAR, so a gap is easy to spot.
 */
export function missingTexture(): Uint8ClampedArray {
  const px = new Uint8ClampedArray(TEX_SIZE * TEX_SIZE * 4);
  for (let y = 0; y < TEX_SIZE; y++)
    for (let x = 0; x < TEX_SIZE; x++) {
      const i = (y * TEX_SIZE + x) * 4;
      const magenta = (x < 8) !== (y < 8);
      px[i] = magenta ? 248 : 0;
      px[i + 2] = magenta ? 248 : 0;
      px[i + 3] = 255;
    }
  return px;
}
