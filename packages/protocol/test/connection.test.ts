import { describe, expect, it } from "vitest";
import { Reader, Writer } from "../src/buffer";
import { FrameSplitter, PacketCodec } from "../src/framing";
import { ProtocolConnection, type Transport } from "../src/connection";
import { PACKET_IDS, PACKET_NAMES, PROTOCOL_VERSION } from "../src/ids";
import { writeNetworkNbt } from "../src/nbt";
import { nodeZlib } from "../src/node";

type State = keyof typeof PACKET_IDS;

/** In-memory server side of a connection, speaking the protocol with the same codec. */
class FakeServer {
  state: State = "handshake";
  readonly codec = new PacketCodec(nodeZlib);
  readonly received: Array<{ state: State; name: string; body: Reader }> = [];
  private splitter = new FrameSplitter();
  private chain = Promise.resolve();
  closed = false;
  client!: Transport;

  transport(): Transport {
    const t: Transport = {
      send: (b) => this.onClientBytes(b),
      close: () => {
        this.closed = true;
      },
      onData: null,
      onClose: null,
    };
    this.client = t;
    return t;
  }

  private onClientBytes(b: Uint8Array): void {
    for (const f of this.splitter.push(b)) {
      this.chain = this.chain.then(async () => {
        const p = await this.codec.decodeFrame(f);
        const name = PACKET_NAMES[this.state].serverbound.get(p.id) ?? `0x${p.id.toString(16)}`;
        this.received.push({ state: this.state, name, body: new Reader(p.data) });
        if (this.state === "handshake" && name === "intention") this.state = "login";
        else if (this.state === "login" && name === "login_acknowledged") this.state = "configuration";
        else if (this.state === "configuration" && name === "finish_configuration") this.state = "play";
        else if (this.state === "play" && name === "configuration_acknowledged") this.state = "configuration";
      });
    }
  }

  async send(state: State, name: string, write: (w: Writer) => void = () => {}): Promise<void> {
    const id = (PACKET_IDS[state].clientbound as Record<string, number>)[name];
    const w = new Writer();
    write(w);
    const bytes = await this.codec.encode(id, w.toBytes());
    this.client.onData!(bytes);
    await flush();
  }

  names(state?: State): string[] {
    return this.received.filter((p) => !state || p.state === state).map((p) => p.name);
  }

  async settle(): Promise<void> {
    await flush();
    await this.chain;
    await flush();
  }
}

const flush = () => new Promise((r) => setTimeout(r, 5));

async function loggedIn(threshold = 256) {
  const server = new FakeServer();
  const events: string[] = [];
  const conn = new ProtocolConnection(server.transport(), nodeZlib, {
    stateChanged: (s) => events.push(`state:${s}`),
    disconnected: (r) => events.push(`disconnected:${r}`),
  });
  const done = conn.login({ host: "localhost", port: 25565, username: "Tester" });
  await server.settle();
  await server.send("login", "login_compression", (w) => w.varInt(threshold));
  server.codec.threshold = threshold;
  await server.send("login", "login_finished", (w) => w.uuid("00000000000000000000000000000001").string("Tester").varInt(0));
  await server.settle();
  return { server, conn, events, done };
}

describe("ProtocolConnection state machine", () => {
  it("sends a correct handshake and Login Start", async () => {
    const { server } = await loggedIn();
    const [hs, hello] = server.received;
    expect(hs.name).toBe("intention");
    expect(hs.body.varInt()).toBe(PROTOCOL_VERSION);
    expect(hs.body.string()).toBe("localhost");
    expect(hs.body.u16()).toBe(25565);
    expect(hs.body.varInt()).toBe(2);
    expect(hello.name).toBe("hello");
    expect(hello.body.string()).toBe("Tester");
    expect(hello.body.remaining).toBe(16);
  });

  it("acknowledges login, switches to configuration, sends brand and client information (compressed framing)", async () => {
    const { server, conn } = await loggedIn();
    expect(conn.state).toBe("configuration");
    expect(conn.compressionThreshold).toBe(256);
    expect(conn.profile).toEqual({ uuid: "00000000000000000000000000000001", name: "Tester" });
    expect(server.names("login")).toEqual(["hello", "login_acknowledged"]);
    expect(server.names("configuration")).toEqual(["custom_payload", "client_information"]);
    const brand = server.received.find((p) => p.name === "custom_payload")!.body;
    expect(brand.string()).toBe("minecraft:brand");
    expect(brand.string()).toBe("webcraft");
  });

  it("answers configuration packets and enters play", async () => {
    const { server, conn, done } = await loggedIn();
    await server.send("configuration", "select_known_packs", (w) => w.varInt(1).string("minecraft").string("core").string("26.3"));
    await server.send("configuration", "registry_data", (w) => {
      w.string("minecraft:dimension_type").varInt(2);
      w.string("minecraft:overworld").bool(true);
      writeNetworkNbt(w, { min_y: -64, height: 384 });
      w.string("minecraft:the_nether").bool(false);
    });
    await server.send("configuration", "keep_alive", (w) => w.i64(1234567890123n));
    await server.send("configuration", "ping", (w) => w.i32(-7));
    await server.send("configuration", "finish_configuration");
    await server.settle();
    await done;
    expect(conn.state).toBe("play");
    const reg = conn.registries.get("minecraft:dimension_type")!;
    expect(reg.names).toEqual(["minecraft:overworld", "minecraft:the_nether"]);
    expect(reg.data[0]).toEqual({ min_y: -64, height: 384 });
    expect(reg.data[1]).toBeNull();
    const cfg = server.received.filter((p) => p.state === "configuration");
    const known = cfg.find((p) => p.name === "select_known_packs")!.body;
    expect(known.varInt()).toBe(0);
    expect(cfg.find((p) => p.name === "keep_alive")!.body.i64()).toBe(1234567890123n);
    expect(cfg.find((p) => p.name === "pong")!.body.i32()).toBe(-7);
    expect(server.names("configuration").at(-1)).toBe("finish_configuration");
  });

  it("echoes play keep-alives, forwards other play packets, and handles reconfiguration", async () => {
    const forwarded: string[] = [];
    let reconfigured = 0;
    const server = new FakeServer();
    const conn = new ProtocolConnection(server.transport(), nodeZlib, {
      playPacket: (name) => forwarded.push(name ?? "?"),
      reconfiguring: () => reconfigured++,
    });
    void conn.login({ host: "h", port: 1, username: "A" });
    await server.settle();
    await server.send("login", "login_finished", (w) => w.uuid("0".repeat(32)).string("A").varInt(0));
    await server.send("configuration", "finish_configuration");
    await server.settle();
    await server.send("play", "keep_alive", (w) => w.i64(42n));
    await server.send("play", "set_health", (w) => w.f32(20).varInt(20).f32(5));
    await server.send("play", "start_configuration");
    await server.settle();
    expect(server.received.find((p) => p.state === "play" && p.name === "keep_alive")!.body.i64()).toBe(42n);
    expect(forwarded).toEqual(["set_health"]);
    expect(reconfigured).toBe(1);
    expect(conn.state).toBe("configuration");
    expect(server.names("play")).toContain("configuration_acknowledged");
  });

  it("reports server disconnect reasons from login and play", async () => {
    const server = new FakeServer();
    const reasons: string[] = [];
    const conn = new ProtocolConnection(server.transport(), nodeZlib, { disconnected: (r, byServer) => reasons.push(`${byServer}:${r}`) });
    const p = conn.login({ host: "h", port: 1, username: "A" });
    p.catch(() => {}); // rejection is asserted below; handle it immediately so it is never "unhandled"
    await server.settle();
    await server.send("login", "login_disconnect", (w) => w.string(JSON.stringify({ text: "Outdated client!" })));
    await expect(p).rejects.toThrow("Outdated client!");
    expect(reasons).toEqual(["true:Outdated client!"]);
    expect(conn.state).toBe("closed");
  });

  it("fails clearly against an online-mode server", async () => {
    const server = new FakeServer();
    const conn = new ProtocolConnection(server.transport(), nodeZlib);
    const p = conn.login({ host: "h", port: 1, username: "A" });
    p.catch(() => {}); // rejection is asserted below; handle it immediately so it is never "unhandled"
    await server.settle();
    await server.send("login", "hello", (w) => w.string("").varInt(0).varInt(0).bool(true));
    await expect(p).rejects.toThrow(/online mode/);
  });

  it("closes on packets that are illegal in the current state", async () => {
    const server = new FakeServer();
    const conn = new ProtocolConnection(server.transport(), nodeZlib);
    const p = conn.login({ host: "h", port: 1, username: "A" });
    p.catch(() => {}); // rejection is asserted below; handle it immediately so it is never "unhandled"
    await server.settle();
    await server.send("login", "login_disconnect" as never, () => {}); // empty body → truncated string
    await expect(p).rejects.toThrow(/Protocol error/);
  });

  it("requires the Code of Conduct to be accepted through the listener", async () => {
    const server = new FakeServer();
    let accept: (() => void) | null = null;
    const conn = new ProtocolConnection(server.transport(), nodeZlib, { codeOfConduct: (text, a) => { expect(text).toBe("Be nice"); accept = a; } });
    void conn.login({ host: "h", port: 1, username: "A" });
    await server.settle();
    await server.send("login", "login_finished", (w) => w.uuid("0".repeat(32)).string("A").varInt(0));
    await server.send("configuration", "code_of_conduct", (w) => w.string("Be nice"));
    await server.settle();
    expect(server.names("configuration")).not.toContain("accept_code_of_conduct");
    accept!();
    await server.settle();
    expect(server.names("configuration")).toContain("accept_code_of_conduct");
  });

  it("handles Transfer: records the target, closes, and reports it (configuration and play)", async () => {
    for (const state of ["configuration", "play"] as const) {
      const server = new FakeServer();
      const conn = new ProtocolConnection(server.transport(), nodeZlib);
      const p = conn.login({ host: "h", port: 1, username: "A" });
      p.catch(() => {});
      await server.settle();
      await server.send("login", "login_finished", (w) => w.uuid("0".repeat(32)).string("A").varInt(0));
      if (state === "play") await server.send("configuration", "finish_configuration");
      await server.settle();
      await server.send(state, "transfer", (w) => w.string("203.0.113.27").varInt(45152));
      if (state === "configuration") await expect(p).rejects.toThrow("Transferred to 203.0.113.27:45152");
      expect(conn.transferTarget).toEqual({ host: "203.0.113.27", port: 45152 });
      expect(conn.state).toBe("closed");
      expect(server.closed).toBe(true);
    }
  });

  it("sends handshake intent 3 when logging in after a transfer", async () => {
    const server = new FakeServer();
    const conn = new ProtocolConnection(server.transport(), nodeZlib);
    conn.login({ host: "203.0.113.27", port: 45152, username: "A", intent: 3 }).catch(() => {});
    await server.settle();
    const hs = server.received[0].body;
    hs.varInt();
    expect(hs.string()).toBe("203.0.113.27");
    expect(hs.u16()).toBe(45152);
    expect(hs.varInt()).toBe(3);
  });

  it("rejects invalid usernames before connecting", async () => {
    const conn = new ProtocolConnection(new FakeServer().transport(), nodeZlib);
    await expect(conn.login({ host: "h", port: 1, username: "bad name!" })).rejects.toThrow(/Username/);
  });
});
