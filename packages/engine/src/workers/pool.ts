/**
 * Generic priority worker pool. Lower priority value runs first. Each job is one postMessage to an
 * idle worker; the worker must reply { id, ok, result | error }.
 */
interface Job {
  id: number;
  msg: unknown;
  transfer: Transferable[];
  priority: number;
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
}

export interface PoolStats {
  workers: number;
  busy: number;
  queued: number;
  completed: number;
}

export class WorkerPool {
  private readonly workers: Worker[] = [];
  private readonly idle: Worker[] = [];
  private readonly running = new Map<Worker, Job>();
  private queue: Job[] = [];
  private nextId = 1;
  private completed = 0;

  constructor(factory: () => Worker, size: number, initMessage?: unknown) {
    for (let i = 0; i < size; i++) {
      const w = factory();
      w.onmessage = (ev: MessageEvent) => this.onMessage(w, ev.data as { id: number; ok: boolean; result?: unknown; error?: string });
      w.onerror = (ev) => {
        const job = this.running.get(w);
        this.running.delete(w);
        this.idle.push(w);
        job?.reject(new Error(`Worker error: ${ev.message}`));
        this.dispatch();
      };
      if (initMessage !== undefined) w.postMessage({ id: 0, type: "init", ...(initMessage as object) });
      this.workers.push(w);
      this.idle.push(w);
    }
  }

  run<T>(msg: object, transfer: Transferable[] = [], priority = 0): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const job: Job = { id: this.nextId++, msg, transfer, priority, resolve: resolve as (v: unknown) => void, reject };
      // Binary insert keeps the queue sorted by priority (stable for equal priorities).
      let lo = 0, hi = this.queue.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (this.queue[mid].priority <= priority) lo = mid + 1;
        else hi = mid;
      }
      this.queue.splice(lo, 0, job);
      this.dispatch();
    });
  }

  private dispatch(): void {
    while (this.idle.length && this.queue.length) {
      const w = this.idle.pop()!;
      const job = this.queue.shift()!;
      this.running.set(w, job);
      w.postMessage({ id: job.id, ...(job.msg as object) }, job.transfer);
    }
  }

  private onMessage(w: Worker, data: { id: number; ok: boolean; result?: unknown; error?: string }): void {
    if (data.id === 0) return; // init ack
    const job = this.running.get(w);
    this.running.delete(w);
    this.idle.push(w);
    this.completed++;
    if (job) {
      if (data.ok) job.resolve(data.result);
      else job.reject(new Error(data.error ?? "worker job failed"));
    }
    this.dispatch();
  }

  get stats(): PoolStats {
    return { workers: this.workers.length, busy: this.running.size, queued: this.queue.length, completed: this.completed };
  }

  /** Drop queued (not running) jobs, e.g. on disconnect. */
  clearQueue(): void {
    const q = this.queue;
    this.queue = [];
    for (const j of q) j.reject(new Error("cancelled"));
  }

  terminate(): void {
    this.clearQueue();
    for (const w of this.workers) w.terminate();
  }
}
