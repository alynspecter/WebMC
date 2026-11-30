/**
 * Block-change prediction bookkeeping, following the vanilla client's sequence model:
 *  - When the client predicts a change (e.g. breaking a block) it records the state the server
 *    last confirmed for that position and the action's sequence number.
 *  - Server block updates for a predicted position only update that recorded state.
 *  - Acknowledge Block Change (sequence N) finalizes every prediction with sequence <= N by
 *    restoring the recorded server state, so a rejected action snaps back and an accepted one stays.
 */
export interface WorldWriter {
  getBlock(x: number, y: number, z: number): number;
  /** Write without treating the change as a new prediction. */
  setBlock(x: number, y: number, z: number, id: number): void;
}

interface Pending {
  sequence: number;
  serverState: number;
  x: number;
  y: number;
  z: number;
}

const key = (x: number, y: number, z: number) => `${x},${y},${z}`;

export class BlockPredictions {
  private readonly pending = new Map<string, Pending>();
  private seq = 0;

  constructor(private readonly world: WorldWriter) {}

  /** Next sequence number for an interaction packet (Player Action / Use Item On / Use Item). */
  nextSequence(): number {
    this.seq = (this.seq + 1) | 0;
    return this.seq;
  }

  get currentSequence(): number {
    return this.seq;
  }

  /** Apply a predicted block change for the interaction with `sequence`. */
  predict(x: number, y: number, z: number, newId: number, sequence: number): void {
    const k = key(x, y, z);
    const existing = this.pending.get(k);
    if (existing) existing.sequence = sequence;
    else this.pending.set(k, { sequence, serverState: this.world.getBlock(x, y, z), x, y, z });
    this.world.setBlock(x, y, z, newId);
  }

  /** A server block update. Returns true if it was absorbed by a pending prediction. */
  serverUpdate(x: number, y: number, z: number, id: number): boolean {
    const p = this.pending.get(key(x, y, z));
    if (!p) return false;
    p.serverState = id;
    return true;
  }

  acknowledge(sequence: number): void {
    for (const [k, p] of this.pending) {
      if (p.sequence <= sequence) {
        this.pending.delete(k);
        if (this.world.getBlock(p.x, p.y, p.z) !== p.serverState) this.world.setBlock(p.x, p.y, p.z, p.serverState);
      }
    }
  }

  get size(): number {
    return this.pending.size;
  }

  clear(): void {
    this.pending.clear();
  }
}
