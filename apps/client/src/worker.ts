/// <reference lib="webworker" />
import { meshSection, type RenderTable } from "@webcraft/engine";
import { decodeChunk } from "@webcraft/protocol";

/** Worker: chunk packet decoding and section meshing, off the main thread. */
let table: RenderTable | null = null;
const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = (ev: MessageEvent) => {
  const msg = ev.data as { id: number; type: string; [k: string]: unknown };
  try {
    if (msg.type === "init") {
      table = msg.table as RenderTable;
      ctx.postMessage({ id: 0, ok: true });
      return;
    }
    if (msg.type === "mesh") {
      if (!table) throw new Error("mesh worker not initialized");
      const m = meshSection(msg.padded as Uint16Array, table, msg.light as Uint8Array | undefined, msg.tints as Uint32Array | undefined, msg.origin as [number, number, number] | undefined);
      ctx.postMessage({ id: msg.id, ok: true, result: m }, [m.opaque.buffer, m.translucent.buffer]);
      return;
    }
    if (msg.type === "decode") {
      const c = decodeChunk(msg.body as Uint8Array, msg.sectionCount as number);
      const transfer: ArrayBuffer[] = [];
      for (const s of c.sections) if (s.states) transfer.push(s.states.buffer as ArrayBuffer);
      ctx.postMessage({ id: msg.id, ok: true, result: c }, transfer);
      return;
    }
    throw new Error(`unknown job ${msg.type}`);
  } catch (e) {
    ctx.postMessage({ id: msg.id, ok: false, error: (e as Error).message });
  }
};
