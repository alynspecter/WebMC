import { SECTION_VOLUME } from "../core/coords";
import { AIR } from "../blocks/registry";

/**
 * 16^3 block storage. Sections holding a single block type (all air, all stone) store no array;
 * the array is allocated on the first differing write.
 */
export class Section {
  data: Uint16Array | null;
  uniform: number;
  private nonAir: number;

  private constructor(data: Uint16Array | null, uniform: number, nonAir: number) {
    this.data = data;
    this.uniform = uniform;
    this.nonAir = nonAir;
  }

  static filled(id: number = AIR): Section {
    return new Section(null, id, id === AIR ? 0 : SECTION_VOLUME);
  }

  /** Takes ownership of `data`; compacts it if uniform. */
  static fromData(data: Uint16Array): Section {
    if (data.length !== SECTION_VOLUME) throw new Error(`Section data must have ${SECTION_VOLUME} entries`);
    const first = data[0];
    let uniform = true;
    let nonAir = 0;
    for (let i = 0; i < SECTION_VOLUME; i++) {
      const v = data[i];
      if (v !== first) uniform = false;
      if (v !== AIR) nonAir++;
    }
    return uniform ? Section.filled(first) : new Section(data, 0, nonAir);
  }

  get(index: number): number {
    return this.data !== null ? this.data[index] : this.uniform;
  }

  /** Returns true if the stored value changed. */
  set(index: number, id: number): boolean {
    if (this.data === null) {
      if (id === this.uniform) return false;
      this.data = new Uint16Array(SECTION_VOLUME).fill(this.uniform);
    }
    const old = this.data[index];
    if (old === id) return false;
    this.data[index] = id;
    if (old === AIR) this.nonAir++;
    else if (id === AIR) this.nonAir--;
    return true;
  }

  get isEmpty(): boolean {
    return this.nonAir === 0;
  }

  get nonAirCount(): number {
    return this.nonAir;
  }

  /** True when the section is stored as a single value. */
  isUniform(): boolean {
    return this.data === null;
  }

  /** Drop the array of an expanded section that became uniform again. */
  compact(): void {
    if (this.data === null) return;
    const first = this.data[0];
    for (let i = 1; i < SECTION_VOLUME; i++) if (this.data[i] !== first) return;
    this.uniform = first;
    this.data = null;
  }

  /** Copy, for transfer to a worker or persistence. */
  toArray(): Uint16Array {
    return this.data !== null ? this.data.slice() : new Uint16Array(SECTION_VOLUME).fill(this.uniform);
  }
}
