/** Minimal column-major 4x4 matrix helpers (WebGL convention). */
export type Mat4 = Float32Array;

export function perspective(fovYRad: number, aspect: number, near: number, far: number): Mat4 {
  const f = 1 / Math.tan(fovYRad / 2);
  const nf = 1 / (near - far);
  const m = new Float32Array(16);
  m[0] = f / aspect;
  m[5] = f;
  m[10] = (far + near) * nf;
  m[11] = -1;
  m[14] = 2 * far * near * nf;
  return m;
}

export function multiply(a: Mat4, b: Mat4): Mat4 {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      o[c * 4 + r] = s;
    }
  return o;
}

/**
 * Rotation-only view matrix for a camera at the origin (geometry is translated relative to the
 * camera on the CPU in double precision, which avoids float jitter far from 0,0).
 * yaw/pitch in degrees, Java Edition convention (yaw 0 = +Z, pitch +90 = down).
 */
export function viewRotation(yawDeg: number, pitchDeg: number): Mat4 {
  const y = (yawDeg * Math.PI) / 180;
  const p = (pitchDeg * Math.PI) / 180;
  // Forward vector; camera looks along it.
  const fx = -Math.sin(y) * Math.cos(p), fy = -Math.sin(p), fz = Math.cos(y) * Math.cos(p);
  // Right = forward x up(0,1,0), normalized.
  let rx = -fz, rz = fx;
  const rl = Math.hypot(rx, rz) || 1;
  rx /= rl;
  rz /= rl;
  const ry = 0;
  // Up = right x forward.
  const ux = ry * fz - rz * fy, uy = rz * fx - rx * fz, uz = rx * fy - ry * fx;
  const m = new Float32Array(16);
  m[0] = rx; m[4] = ry; m[8] = rz;
  m[1] = ux; m[5] = uy; m[9] = uz;
  m[2] = -fx; m[6] = -fy; m[10] = -fz;
  m[15] = 1;
  return m;
}

export function transformPoint(m: Mat4, x: number, y: number, z: number): [number, number, number, number] {
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
    m[3] * x + m[7] * y + m[11] * z + m[15],
  ];
}

/** Six planes (a,b,c,d) with inward normals, extracted from a view-projection matrix. */
export class Frustum {
  readonly planes = new Float32Array(24);

  update(vp: Mat4): void {
    const p = this.planes;
    const row = (i: number) => [vp[i], vp[4 + i], vp[8 + i], vp[12 + i]];
    const r0 = row(0), r1 = row(1), r2 = row(2), r3 = row(3);
    const set = (k: number, a: number[], sign: number) => {
      const x = r3[0] + sign * a[0], y = r3[1] + sign * a[1], z = r3[2] + sign * a[2], w = r3[3] + sign * a[3];
      const l = Math.hypot(x, y, z) || 1;
      p[k * 4] = x / l; p[k * 4 + 1] = y / l; p[k * 4 + 2] = z / l; p[k * 4 + 3] = w / l;
    };
    set(0, r0, 1); set(1, r0, -1); set(2, r1, 1); set(3, r1, -1); set(4, r2, 1); set(5, r2, -1);
  }

  /** Conservative box test: false only if the box is fully outside one plane. */
  intersectsBox(minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number): boolean {
    const p = this.planes;
    for (let i = 0; i < 6; i++) {
      const a = p[i * 4], b = p[i * 4 + 1], c = p[i * 4 + 2], d = p[i * 4 + 3];
      const x = a >= 0 ? maxX : minX, y = b >= 0 ? maxY : minY, z = c >= 0 ? maxZ : minZ;
      if (a * x + b * y + c * z + d < 0) return false;
    }
    return true;
  }
}
