/** Minimal column-major 4x4 matrices for composing entity and item transforms. */
export type M4 = Float32Array;
export const ident = (): M4 => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
export function mul(a: M4, b: M4): M4 {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return o;
}
export const T = (x: number, y: number, z: number): M4 => { const m = ident(); m[12] = x; m[13] = y; m[14] = z; return m; };
export const S = (x: number, y = x, z = x): M4 => { const m = ident(); m[0] = x; m[5] = y; m[10] = z; return m; };
const D = Math.PI / 180;
/** Rotations in degrees, right-handed (like Axis.XP/YP/ZP.rotationDegrees). */
export const RX = (deg: number): M4 => { const c = Math.cos(deg * D), s = Math.sin(deg * D); return new Float32Array([1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]); };
export const RY = (deg: number): M4 => { const c = Math.cos(deg * D), s = Math.sin(deg * D); return new Float32Array([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]); };
export const RZ = (deg: number): M4 => { const c = Math.cos(deg * D), s = Math.sin(deg * D); return new Float32Array([c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]); };
export const chain = (...ms: M4[]): M4 => ms.reduce((a, b) => mul(a, b));
