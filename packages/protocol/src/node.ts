/** Node-only helpers: direct TCP transport and node:zlib (tests, tools). Not imported by the browser. */
import { Socket } from "node:net";
import { deflateSync, inflateSync } from "node:zlib";
import type { Transport } from "./connection";
import type { Zlib } from "./framing";

export const nodeZlib: Zlib = {
  inflate: async (d) => new Uint8Array(inflateSync(d)),
  deflate: async (d) => new Uint8Array(deflateSync(d)),
};

export function connectTcp(host: string, port: number, timeoutMs = 10000): Promise<Transport> {
  return new Promise((resolve, reject) => {
    const socket = new Socket();
    let open = false;
    const t: Transport = {
      send: (b) => {
        if (!socket.destroyed) socket.write(b);
      },
      close: () => socket.destroy(),
      onData: null,
      onClose: null,
    };
    socket.setNoDelay(true);
    socket.setTimeout(timeoutMs, () => {
      if (!open) socket.destroy(new Error(`Connect to ${host}:${port} timed out`));
    });
    socket.on("data", (d) => t.onData?.(new Uint8Array(d.buffer, d.byteOffset, d.byteLength)));
    socket.on("close", () => t.onClose?.("tcp closed"));
    socket.on("error", (e) => {
      if (!open) reject(e);
    });
    socket.connect(port, host, () => {
      open = true;
      socket.setTimeout(0);
      resolve(t);
    });
  });
}
