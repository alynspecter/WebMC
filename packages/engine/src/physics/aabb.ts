/** Axis-aligned box in world coordinates. Immutable-style helpers return new boxes. */
export class AABB {
  constructor(
    public minX: number,
    public minY: number,
    public minZ: number,
    public maxX: number,
    public maxY: number,
    public maxZ: number,
  ) {}

  static entity(x: number, y: number, z: number, width: number, height: number): AABB {
    const h = width / 2;
    return new AABB(x - h, y, z - h, x + h, y + height, z + h);
  }

  offset(dx: number, dy: number, dz: number): AABB {
    return new AABB(this.minX + dx, this.minY + dy, this.minZ + dz, this.maxX + dx, this.maxY + dy, this.maxZ + dz);
  }

  /** Grow towards the motion vector (covers the swept volume). */
  expandTowards(dx: number, dy: number, dz: number): AABB {
    return new AABB(
      dx < 0 ? this.minX + dx : this.minX,
      dy < 0 ? this.minY + dy : this.minY,
      dz < 0 ? this.minZ + dz : this.minZ,
      dx > 0 ? this.maxX + dx : this.maxX,
      dy > 0 ? this.maxY + dy : this.maxY,
      dz > 0 ? this.maxZ + dz : this.maxZ,
    );
  }

  intersects(o: AABB): boolean {
    return this.minX < o.maxX && this.maxX > o.minX && this.minY < o.maxY && this.maxY > o.minY && this.minZ < o.maxZ && this.maxZ > o.minZ;
  }

  /** Largest |dx| this box can move along X before hitting `o` (o is an obstacle). */
  clipX(o: AABB, dx: number): number {
    if (this.maxY <= o.minY || this.minY >= o.maxY || this.maxZ <= o.minZ || this.minZ >= o.maxZ) return dx;
    if (dx > 0 && this.maxX <= o.minX) return Math.min(dx, o.minX - this.maxX);
    if (dx < 0 && this.minX >= o.maxX) return Math.max(dx, o.maxX - this.minX);
    return dx;
  }

  clipY(o: AABB, dy: number): number {
    if (this.maxX <= o.minX || this.minX >= o.maxX || this.maxZ <= o.minZ || this.minZ >= o.maxZ) return dy;
    if (dy > 0 && this.maxY <= o.minY) return Math.min(dy, o.minY - this.maxY);
    if (dy < 0 && this.minY >= o.maxY) return Math.max(dy, o.maxY - this.minY);
    return dy;
  }

  clipZ(o: AABB, dz: number): number {
    if (this.maxX <= o.minX || this.minX >= o.maxX || this.maxY <= o.minY || this.minY >= o.maxY) return dz;
    if (dz > 0 && this.maxZ <= o.minZ) return Math.min(dz, o.minZ - this.maxZ);
    if (dz < 0 && this.minZ >= o.maxZ) return Math.max(dz, o.maxZ - this.minZ);
    return dz;
  }
}
