import type { Transport } from "@webcraft/protocol";

/**
 * Transport over the local bridge: one WebSocket per server connection. The first frame asks the
 * bridge to dial host:port; after {"op":"connected"} every binary frame is raw TCP bytes.
 */
export function connectViaBridge(bridgeUrl: string, token: string, host: string, port: number, timeoutMs = 15000): Promise<Transport> {
  return new Promise((resolve, reject) => {
    let ws: WebSocket;
    try {
      ws = new WebSocket(bridgeUrl);
    } catch (e) {
      reject(new Error(`Bad bridge URL ${bridgeUrl}: ${(e as Error).message}`));
      return;
    }
    ws.binaryType = "arraybuffer";
    let connected = false;
    const t: Transport & { telemetry(o: object): void } = {
      send: (b) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(b as Uint8Array<ArrayBuffer>);
      },
      close: () => ws.close(1000),
      // Performance reports for the bridge's capture file (ignored by bridges without capture).
      telemetry: (o: object) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ op: "telemetry", ...o }));
      },
      onData: null,
      onClose: null,
    };
    const timer = setTimeout(() => {
      if (!connected) {
        ws.close();
        reject(new Error("Timed out connecting through the bridge"));
      }
    }, timeoutMs);
    ws.onopen = () => ws.send(JSON.stringify({ op: "connect", host, port, token }));
    ws.onmessage = (ev) => {
      if (typeof ev.data === "string") {
        const m = JSON.parse(ev.data) as { op: string; code?: string; message?: string };
        if (m.op === "connected") {
          connected = true;
          clearTimeout(timer);
          resolve(t);
        } else if (m.op === "error") {
          clearTimeout(timer);
          const err = new Error(`Bridge: ${m.message ?? m.code}`);
          if (!connected) reject(err);
          else t.onClose?.(err.message);
        }
        return;
      }
      t.onData?.(new Uint8Array(ev.data as ArrayBuffer));
    };
    ws.onerror = () => {
      if (!connected) {
        clearTimeout(timer);
        reject(new Error(`Could not reach the bridge at ${bridgeUrl}. Is it running? (npm run bridge)`));
      }
    };
    ws.onclose = (ev) => {
      clearTimeout(timer);
      if (connected) t.onClose?.(ev.reason || `bridge closed (${ev.code})`);
      else reject(new Error(ev.reason || `Bridge closed the connection (${ev.code})`));
    };
  });
}
