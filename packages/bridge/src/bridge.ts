import { createServer, type IncomingMessage } from "node:http";
import { connect as tcpConnect, type Socket } from "node:net";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { WebSocketServer, type WebSocket, type RawData } from "ws";

/**
 * WebSocket ↔ TCP byte pipe for the browser client. It does not parse, modify or inject Minecraft
 * packets: after the control handshake every binary frame is forwarded verbatim.
 *
 * Control protocol (text frames):
 *   browser → bridge   {"op":"connect","host":"…","port":25565,"token":"…"}   (first frame, within 5 s)
 *   bridge → browser   {"op":"connected"} | {"op":"error","code":"…","message":"…"}
 * Close codes: 1000 normal, 4001 bad request, 4003 forbidden, 4004 unreachable, 4008 timeout, 4010 server closed.
 */
export interface BridgeOptions {
  /** Interface to listen on. Default 127.0.0.1 (local only). */
  listenHost?: string;
  /** Port to listen on; 0 picks a free port. Default 8787. */
  listenPort?: number;
  /** Required token; generated if omitted. */
  token?: string;
  /**
   * Optional "host:port" patterns the bridge may dial. Omitted or empty: any server. The bridge only
   * listens on 127.0.0.1 and needs the token from an allowed browser origin, so it is not an open proxy.
   */
  allowedTargets?: string[];
  /** Allowed browser Origins. Requests without an Origin header (non-browser clients) are allowed. */
  allowedOrigins?: string[];
  connectTimeoutMs?: number;
  /** Pause reading from TCP when this many bytes are queued towards the browser. */
  highWaterMark?: number;
  log?: (msg: string) => void;
  /** Sees a copy of every relayed byte (for packet capture). Never changes what is relayed. */
  tap?: BridgeTap;
}

/** Called with each chunk the bridge relays, and with "close" when a connection ends. */
export type BridgeTap = (conn: number, dir: "serverbound" | "clientbound" | "close" | "telemetry", bytes: Uint8Array) => void;

export interface Bridge {
  readonly port: number;
  readonly token: string;
  readonly connections: number;
  close(): Promise<void>;
}

export const CLOSE = { NORMAL: 1000, BAD_REQUEST: 4001, FORBIDDEN: 4003, UNREACHABLE: 4004, TIMEOUT: 4008, SERVER_CLOSED: 4010 } as const;

function tokenMatches(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * "localhost" resolves to both ::1 and 127.0.0.1; when both attempts fail Node raises an
 * AggregateError whose message is empty and whose code is on the inner errors.
 */
function tcpErrorCode(e: NodeJS.ErrnoException): string {
  if (e.code) return e.code;
  const inner = (e as unknown as { errors?: NodeJS.ErrnoException[] }).errors;
  return inner?.find((x) => x.code)?.code ?? "tcp_error";
}

export function describeTcpError(code: string, e: Error): string {
  switch (code) {
    case "ECONNREFUSED":
      return "connection refused (nothing is listening on that host and port; check the server address and port)";
    case "ENOTFOUND":
    case "EAI_AGAIN":
      return "host name not found (check the server address)";
    case "ETIMEDOUT":
      return "timed out (server offline, or a firewall is blocking it)";
    case "ECONNRESET":
      return "the server reset the connection";
    case "EHOSTUNREACH":
    case "ENETUNREACH":
      return "host unreachable (network problem)";
    default:
      return e.message || code;
  }
}

/**
 * Allowlist entries are "host:port", where host and port may contain "*" wildcards. A "*" matches
 * within one dot-separated label only, e.g. "203.0.113.*:45152" (a hosting provider whose node
 * address changes between restarts) matches 203.0.113.27 but never 203.0.113.27.evil.com.
 * A bare "*" allows everything (not recommended).
 */
export function targetAllowed(patterns: Iterable<string>, target: string): boolean {
  const [host, port] = splitTarget(target);
  for (const p of patterns) {
    if (p === "*") return true;
    const [ph, pp] = splitTarget(p);
    if (globMatch(ph, host) && globMatch(pp, port)) return true;
  }
  return false;
}

function splitTarget(t: string): [string, string] {
  const i = t.lastIndexOf(":");
  return i < 0 ? [t, ""] : [t.slice(0, i), t.slice(i + 1)];
}

function globMatch(pattern: string, value: string): boolean {
  const escape = (x: string) => x.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
  // "*" matches within one dot-separated label only, so "1.2.3.*" can never match "1.2.3.4.evil.com".
  const re = new RegExp("^" + pattern.split("*").map(escape).join("[^:.]*") + "$");
  return re.test(value);
}

function normalizeTarget(host: string, port: number): string {
  return `${host.toLowerCase()}:${port}`;
}

export function startBridge(opts: BridgeOptions = {}): Promise<Bridge> {
  const token = opts.token ?? randomBytes(18).toString("base64url");
  const allowedTargets = new Set((opts.allowedTargets?.length ? opts.allowedTargets : ["*"]).map((t) => t.toLowerCase()));
  const allowedOrigins = new Set(opts.allowedOrigins ?? ["http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:4173", "http://127.0.0.1:4173"]);
  const log = opts.log ?? ((m: string) => console.log(m));
  const highWater = opts.highWaterMark ?? 8 * 1024 * 1024;
  const connectTimeout = opts.connectTimeoutMs ?? 10000;
  let nextId = 1;
  const safeTap = (id: number, dir: Parameters<BridgeTap>[1], b: Uint8Array) => {
    try {
      opts.tap?.(id, dir, b);
    } catch (e) {
      log(`[bridge] capture error: ${(e as Error).message}`);
    }
  };
  let active = 0;

  const http = createServer((req, res) => {
    // Player skins: the server's profile "textures" property points at textures.minecraft.net,
    // which browsers cannot read pixels from (no CORS). The bridge fetches only from that host.
    const m = /^\/skin\/([0-9a-f]{20,80})$/.exec(req.url ?? "");
    if (m && req.method === "GET") {
      fetch(`https://textures.minecraft.net/texture/${m[1]}`)
        .then(async (r) => {
          if (!r.ok) throw new Error(String(r.status));
          const body = Buffer.from(await r.arrayBuffer());
          res.writeHead(200, { "content-type": "image/png", "access-control-allow-origin": "*", "cache-control": "max-age=86400" });
          res.end(body);
        })
        .catch(() => {
          res.writeHead(404, { "access-control-allow-origin": "*" });
          res.end();
        });
      return;
    }
    res.writeHead(426, { "content-type": "text/plain" });
    res.end("WebCraft bridge: WebSocket only\n");
  });
  const wss = new WebSocketServer({
    server: http,
    maxPayload: 16 * 1024 * 1024,
    verifyClient: (info: { origin: string; req: IncomingMessage }, cb: (ok: boolean, code?: number, msg?: string) => void) => {
      const origin = info.origin;
      if (origin && !allowedOrigins.has(origin)) {
        log(`[bridge] rejected connection from origin ${origin}`);
        cb(false, 403, "Origin not allowed");
        return;
      }
      cb(true);
    },
  });

  wss.on("connection", (ws: WebSocket) => {
    const id = nextId++;
    active++;
    let tcp: Socket | null = null;
    let closed = false;
    const tag = `[bridge #${id}]`;

    const finish = (code: number, reason: string) => {
      if (closed) return;
      closed = true;
      active--;
      safeTap(id, "close", new Uint8Array(0));
      log(`${tag} closed (${code}) ${reason}`);
      tcp?.destroy();
      if (ws.readyState === ws.OPEN || ws.readyState === ws.CONNECTING) ws.close(code, reason.slice(0, 120));
    };
    const fail = (code: number, errCode: string, message: string) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ op: "error", code: errCode, message }));
      finish(code, message);
    };

    const controlTimer = setTimeout(() => fail(CLOSE.TIMEOUT, "timeout", "No connect request received"), 5000);

    ws.once("message", (data: RawData, isBinary: boolean) => {
      clearTimeout(controlTimer);
      if (isBinary) return fail(CLOSE.BAD_REQUEST, "bad_request", "First frame must be a JSON connect request");
      let req: { op?: string; host?: string; port?: number; token?: string };
      try {
        req = JSON.parse(data.toString());
      } catch {
        return fail(CLOSE.BAD_REQUEST, "bad_request", "Connect request is not valid JSON");
      }
      if (req.op !== "connect" || typeof req.host !== "string" || !Number.isInteger(req.port) || req.port! < 1 || req.port! > 65535) {
        return fail(CLOSE.BAD_REQUEST, "bad_request", "Expected {op:'connect', host, port, token}");
      }
      if (typeof req.token !== "string" || !tokenMatches(req.token, token)) {
        return fail(CLOSE.FORBIDDEN, "bad_token", "Bridge token missing or wrong");
      }
      const target = normalizeTarget(req.host, req.port!);
      if (!targetAllowed(allowedTargets, target)) {
        return fail(CLOSE.FORBIDDEN, "target_not_allowed", `Target ${target} is not in the bridge allowlist`);
      }
      log(`${tag} connecting to ${target}`);
      const socket = tcpConnect({ host: req.host, port: req.port! });
      tcp = socket;
      socket.setNoDelay(true);
      const connectTimer = setTimeout(() => {
        socket.destroy();
        fail(CLOSE.UNREACHABLE, "timeout", `Connecting to ${target} timed out`);
      }, connectTimeout);

      socket.once("connect", () => {
        clearTimeout(connectTimer);
        if (closed) {
          socket.destroy();
          return;
        }
        log(`${tag} connected to ${target}`);
        ws.send(JSON.stringify({ op: "connected" }));
        ws.on("message", (msg: RawData, binary: boolean) => {
          if (!binary) {
            // The one text frame allowed after connect: client performance reports for captures.
            const text = msg.toString();
            if (text.length < 65536 && text.startsWith('{"op":"telemetry"')) {
              safeTap(id, "telemetry", Buffer.from(text));
              return;
            }
            return fail(CLOSE.BAD_REQUEST, "bad_request", "Text frames are not allowed after connect");
          }
          const buf = Array.isArray(msg) ? Buffer.concat(msg) : Buffer.from(msg as ArrayBuffer);
          safeTap(id, "serverbound", buf);
          if (!socket.write(buf)) {
            ws.pause();
            socket.once("drain", () => ws.resume());
          }
        });
      });
      socket.on("data", (chunk: Buffer) => {
        if (ws.readyState !== ws.OPEN) return;
        ws.send(chunk, { binary: true });
        safeTap(id, "clientbound", chunk);
        if (ws.bufferedAmount > highWater) {
          socket.pause();
          const check = setInterval(() => {
            if (closed || ws.bufferedAmount < highWater / 2) {
              clearInterval(check);
              if (!closed) socket.resume();
            }
          }, 10);
        }
      });
      socket.on("error", (e: NodeJS.ErrnoException) => {
        clearTimeout(connectTimer);
        const code = tcpErrorCode(e);
        fail(CLOSE.UNREACHABLE, code, `Could not connect to ${target}: ${describeTcpError(code, e)}`);
      });
      socket.on("close", () => {
        clearTimeout(connectTimer);
        finish(CLOSE.SERVER_CLOSED, "Server closed the connection");
      });
    });

    ws.on("close", (code: number) => finish(code === 1005 ? CLOSE.NORMAL : code, "Browser closed the connection"));
    ws.on("error", (e: Error) => finish(CLOSE.NORMAL, `WebSocket error: ${e.message}`));
  });

  return new Promise((resolve, reject) => {
    // ws re-emits the HTTP server's listen errors (e.g. EADDRINUSE); without a listener Node crashes
    // with an unhandled 'error' event instead of rejecting this promise.
    wss.on("error", reject);
    http.once("error", reject);
    http.listen(opts.listenPort ?? 8787, opts.listenHost ?? "127.0.0.1", () => {
      const addr = http.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      resolve({
        port,
        token,
        get connections() {
          return active;
        },
        close: () =>
          new Promise<void>((r) => {
            for (const c of wss.clients) c.terminate();
            wss.close();
            http.close(() => r());
          }),
      });
    });
  });
}
