import { afterEach, describe, expect, it } from "vitest";
import { createServer, type Server, type Socket } from "node:net";
import { WebSocket } from "ws";
import { startBridge, CLOSE, defaultOrigins, lanAddresses, targetAllowed, type Bridge } from "../src/bridge";

let cleanup: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const c of cleanup.reverse()) await c();
  cleanup = [];
});

/** TCP echo server that also records what it received; can push data on demand. */
async function tcpServer(): Promise<{ port: number; sockets: Socket[]; received: Buffer[]; server: Server }> {
  const sockets: Socket[] = [];
  const received: Buffer[] = [];
  const server = createServer((s) => {
    sockets.push(s);
    s.on("data", (d) => {
      received.push(d);
      s.write(d);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  cleanup.push(() => new Promise<void>((r) => { for (const s of sockets) s.destroy(); server.close(() => r()); }));
  return { port: (server.address() as { port: number }).port, sockets, received, server };
}

async function bridge(targets: string[], origins?: string[]): Promise<Bridge> {
  const b = await startBridge({ listenPort: 0, allowedTargets: targets, allowedOrigins: origins, log: () => {} });
  cleanup.push(() => b.close());
  return b;
}

function client(b: Bridge, origin?: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${b.port}`, origin ? { origin } : {});
    ws.once("open", () => resolve(ws));
    ws.once("error", reject);
    cleanup.push(() => ws.terminate());
  });
}

function nextText(ws: WebSocket): Promise<Record<string, string>> {
  return new Promise((r) => ws.once("message", (d, bin) => (bin ? null : r(JSON.parse(d.toString())))));
}
function closed(ws: WebSocket): Promise<number> {
  return new Promise((r) => ws.once("close", (code) => r(code)));
}

describe("bridge", () => {
  it("pipes bytes both ways without modification", async () => {
    const srv = await tcpServer();
    const b = await bridge([`127.0.0.1:${srv.port}`]);
    const ws = await client(b);
    ws.send(JSON.stringify({ op: "connect", host: "127.0.0.1", port: srv.port, token: b.token }));
    expect(await nextText(ws)).toEqual({ op: "connected" });
    const payload = Buffer.from(Array.from({ length: 70000 }, (_, i) => i % 251));
    const echoed: Buffer[] = [];
    const got = new Promise<void>((r) => ws.on("message", (d) => {
      echoed.push(d as Buffer);
      if (echoed.reduce((n, x) => n + x.length, 0) >= payload.length) r();
    }));
    ws.send(payload.subarray(0, 10));
    ws.send(payload.subarray(10));
    await got;
    expect(Buffer.concat(echoed).equals(payload)).toBe(true);
    expect(Buffer.concat(srv.received).equals(payload)).toBe(true);
  });

  it("needs no token when none is set", async () => {
    const srv = await tcpServer();
    const b = await bridge([`127.0.0.1:${srv.port}`]);
    expect(b.token).toBe("");
    const ws = await client(b);
    ws.send(JSON.stringify({ op: "connect", host: "127.0.0.1", port: srv.port }));
    expect(await nextText(ws)).toEqual({ op: "connected" });
  });

  it("rejects a wrong token when one is set", async () => {
    const srv = await tcpServer();
    const b = await startBridge({ listenPort: 0, token: "secret", allowedTargets: [`127.0.0.1:${srv.port}`], log: () => {} });
    cleanup.push(() => b.close());
    const ws = await client(b);
    const c = closed(ws);
    ws.send(JSON.stringify({ op: "connect", host: "127.0.0.1", port: srv.port, token: "nope" }));
    expect((await nextText(ws)).code).toBe("bad_token");
    expect(await c).toBe(CLOSE.FORBIDDEN);
    expect(srv.sockets).toHaveLength(0);
  });

  it("refuses targets outside the allowlist (no open proxy)", async () => {
    const srv = await tcpServer();
    const b = await bridge(["127.0.0.1:1"]);
    const ws = await client(b);
    ws.send(JSON.stringify({ op: "connect", host: "127.0.0.1", port: srv.port, token: b.token }));
    expect((await nextText(ws)).code).toBe("target_not_allowed");
    expect(srv.sockets).toHaveLength(0);
  });

  it("rejects disallowed browser origins at the HTTP upgrade", async () => {
    const b = await bridge(["*"], ["http://localhost:5173"]);
    await expect(client(b, "https://evil.example")).rejects.toThrow(/403/);
    const ok = await client(b, "http://localhost:5173");
    expect(ok.readyState).toBe(WebSocket.OPEN);
  });

  it("reports unreachable servers with the TCP error code", async () => {
    const srv = await tcpServer();
    const port = srv.port;
    await new Promise<void>((r) => srv.server.close(() => r()));
    const b = await bridge([`127.0.0.1:${port}`]);
    const ws = await client(b);
    const c = closed(ws);
    ws.send(JSON.stringify({ op: "connect", host: "127.0.0.1", port, token: b.token }));
    const err = await nextText(ws);
    expect(err.code).toBe("ECONNREFUSED");
    expect(err.message).toMatch(/connection refused/);
    expect(await c).toBe(CLOSE.UNREACHABLE);
  });

  it("closes the WebSocket when the server closes, and the TCP socket when the browser closes", async () => {
    const srv = await tcpServer();
    const b = await bridge([`127.0.0.1:${srv.port}`]);
    const ws = await client(b);
    ws.send(JSON.stringify({ op: "connect", host: "127.0.0.1", port: srv.port, token: b.token }));
    await nextText(ws);
    const c = closed(ws);
    srv.sockets[0].destroy();
    expect(await c).toBe(CLOSE.SERVER_CLOSED);

    const ws2 = await client(b);
    ws2.send(JSON.stringify({ op: "connect", host: "127.0.0.1", port: srv.port, token: b.token }));
    await nextText(ws2);
    const sock = srv.sockets[1];
    const tcpClosed = new Promise<void>((r) => sock.once("close", () => r()));
    ws2.close();
    await tcpClosed;
  });

  it("supports several simultaneous connections", async () => {
    const srv = await tcpServer();
    const b = await bridge([`127.0.0.1:${srv.port}`]);
    const clients = await Promise.all([client(b), client(b), client(b)]);
    for (const ws of clients) ws.send(JSON.stringify({ op: "connect", host: "127.0.0.1", port: srv.port, token: b.token }));
    await Promise.all(clients.map(nextText));
    expect(b.connections).toBe(3);
    expect(srv.sockets).toHaveLength(3);
  });

  it("lists this PC's network addresses and name as client origins only in LAN mode", () => {
    expect(defaultOrigins(false, ["192.168.1.20"], "GamePC")).toEqual(["http://localhost:5173", "http://localhost:4173", "http://127.0.0.1:5173", "http://127.0.0.1:4173"]);
    const lan = defaultOrigins(true, ["192.168.1.20"], "GamePC");
    expect(lan).toContain("http://192.168.1.20:5173");
    expect(lan).toContain("http://gamepc:5173");
    expect(lan).toContain("http://gamepc.local:4173");
    expect(lan).not.toContain("http://192.168.1.21:5173");
  });

  it("in LAN mode accepts the client served from this PC's network address, from several players", async () => {
    const ip = lanAddresses()[0];
    if (!ip) return; // no network on this machine
    const srv = await tcpServer();
    const b = await startBridge({ listenHost: "0.0.0.0", listenPort: 0, allowedTargets: [`127.0.0.1:${srv.port}`], log: () => {} });
    cleanup.push(() => b.close());
    const origin = `http://${ip}:5173`;
    const open = (o: string) =>
      new Promise<WebSocket>((resolve, reject) => {
        const ws = new WebSocket(`ws://${ip}:${b.port}`, { origin: o });
        ws.once("open", () => resolve(ws));
        ws.once("error", reject);
        cleanup.push(() => ws.terminate());
      });
    await expect(open("http://198.51.100.7:5173")).rejects.toThrow(/403/);
    const players = await Promise.all([open(origin), open(origin), open("http://127.0.0.1:5173")]);
    for (const ws of players) ws.send(JSON.stringify({ op: "connect", host: "127.0.0.1", port: srv.port, token: b.token }));
    expect(await Promise.all(players.map(nextText))).toEqual(players.map(() => ({ op: "connected" })));
    expect(b.connections).toBe(3);
  });

  it("outside LAN mode rejects a client page served from a network address", async () => {
    const b = await bridge(["*"]);
    await expect(client(b, "http://192.168.1.20:5173")).rejects.toThrow(/403/);
  });

  it("rejects (instead of crashing) when the port is already in use", async () => {
    const first = await bridge(["*"]);
    await expect(startBridge({ listenPort: first.port, log: () => {} })).rejects.toMatchObject({ code: "EADDRINUSE" });
  });

  it("explains a refused connection to localhost (IPv6 + IPv4 AggregateError) instead of an empty message", async () => {
    const srv = await tcpServer();
    const port = srv.port;
    await new Promise<void>((r) => srv.server.close(() => r()));
    const b = await bridge([`localhost:${port}`]);
    const ws = await client(b);
    ws.send(JSON.stringify({ op: "connect", host: "localhost", port, token: b.token }));
    const err = await nextText(ws);
    expect(err.code).toBe("ECONNREFUSED");
    expect(err.message).toBe(`Could not connect to localhost:${port}: connection refused (nothing is listening on that host and port; check the server address and port)`);
  });

  it("matches wildcard allowlist entries within the host or port part only", () => {
    const list = ["play.example.net:45152", "203.0.113.*:45152", "localhost:*"];
    expect(targetAllowed(list, "203.0.113.27:45152")).toBe(true);
    expect(targetAllowed(list, "203.0.113.25:45152")).toBe(true);
    expect(targetAllowed(list, "203.0.114.27:45152")).toBe(false);
    expect(targetAllowed(list, "203.0.113.27:25565")).toBe(false);
    expect(targetAllowed(list, "203.0.113.27.evil.com:45152")).toBe(false); // "*" stays within one label
    expect(targetAllowed(list, "x.203.0.113.27:45152")).toBe(false);
    expect(targetAllowed(list, "localhost:1234")).toBe(true);
    expect(targetAllowed(list, "evil.com:45152")).toBe(false);
    expect(targetAllowed(["*"], "anything:1")).toBe(true);
  });

  it("rejects binary data before the connect request", async () => {
    const b = await bridge(["*"]);
    const ws = await client(b);
    const c = closed(ws);
    ws.send(Buffer.from([1, 2, 3]));
    expect(await c).toBe(CLOSE.BAD_REQUEST);
  });
});
