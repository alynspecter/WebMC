/**
 * First-fit free-list allocator over a linear range of units (quads in the GPU arena).
 * Adjacent free ranges are coalesced. Pure, so it is unit-tested without WebGL.
 */
export interface Allocation {
  start: number;
  size: number;
}

export class RangeAllocator {
  /** Sorted, non-overlapping, non-adjacent free ranges. */
  private free: Allocation[];
  capacity: number;
  used = 0;

  constructor(capacity: number) {
    this.capacity = capacity;
    this.free = capacity > 0 ? [{ start: 0, size: capacity }] : [];
  }

  /** Returns an allocation, or null if no free range is large enough (caller may grow). */
  alloc(size: number): Allocation | null {
    if (size <= 0) throw new Error("alloc size must be positive");
    for (let i = 0; i < this.free.length; i++) {
      const f = this.free[i];
      if (f.size >= size) {
        const a = { start: f.start, size };
        if (f.size === size) this.free.splice(i, 1);
        else {
          f.start += size;
          f.size -= size;
        }
        this.used += size;
        return a;
      }
    }
    return null;
  }

  release(a: Allocation): void {
    this.used -= a.size;
    let i = 0;
    while (i < this.free.length && this.free[i].start < a.start) i++;
    const prev = this.free[i - 1];
    const next = this.free[i];
    if (prev && prev.start + prev.size > a.start) throw new Error("double free / overlap");
    if (next && a.start + a.size > next.start) throw new Error("double free / overlap");
    if (prev && prev.start + prev.size === a.start) {
      prev.size += a.size;
      if (next && prev.start + prev.size === next.start) {
        prev.size += next.size;
        this.free.splice(i, 1);
      }
    } else if (next && a.start + a.size === next.start) {
      next.start = a.start;
      next.size += a.size;
    } else this.free.splice(i, 0, { start: a.start, size: a.size });
  }

  /** Extend capacity (existing allocations keep their offsets). */
  grow(newCapacity: number): void {
    if (newCapacity <= this.capacity) return;
    const extra: Allocation = { start: this.capacity, size: newCapacity - this.capacity };
    this.capacity = newCapacity;
    this.used += extra.size; // release() subtracts it again
    this.release(extra);
  }

  get freeRanges(): number {
    return this.free.length;
  }

  get largestFree(): number {
    return this.free.reduce((m, f) => Math.max(m, f.size), 0);
  }
}
