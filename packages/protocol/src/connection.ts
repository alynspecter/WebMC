import { ProtocolError, Reader, Writer } from "./buffer";
import { FrameSplitter, PacketCodec, type Zlib } from "./framing";
import { PACKET_NAMES, PROTOCOL_VERSION, packetId, type ConnectionState } from "./ids";
import { readNetworkNbt, type NbtValue } from "./nbt";
import { jsonTextToPlain, textToPlain } from "./text";
import { offlineUuid } from "./md5";

/** Byte transport (WebSocket through the bridge in the browser, TCP in Node tests/tools). */
export interface Transport {
  send(bytes: Uint8Array): void;
  close(reason?: string): void;
  onData: ((bytes: Uint8Array) => void) | null;
  onClose: ((reason: string) => void) | null;
}

export interface ClientSettings {
  locale: string;
  viewDistance: number;
  chatMode: 0 | 1 | 2;
  chatColors: boolean;
  skinParts: number;
  mainHand: 0 | 1;
  textFiltering: boolean;
  allowServerListings: boolean;
  particleStatus: 0 | 1 | 2;
}

export const DEFAULT_CLIENT_SETTINGS: ClientSettings = {
  locale: "en_us",
  viewDistance: 8,
  chatMode: 0,
  chatColors: true,
  skinParts: 0x7f,
  mainHand: 1,
  textFiltering: false,
  allowServerListings: true,
  particleStatus: 0,
};

export interface RegistryEntries {
  names: string[];
  data: Array<NbtValue | null>;
}

export interface GameProfile {
  uuid: string;
  name: string;
}

export type LogLevel = "info" | "warn" | "error";

export interface ConnectionListener {
  stateChanged?(state: ConnectionState | "closed"): void;
  /** Every play-state packet (after the connection handled its own: keep-alive, ping, configuration switch). */
  playPacket?(name: string | undefined, id: number, body: Reader): void;
  /** The server asked to re-enter configuration (world will be resent). */
  reconfiguring?(): void;
  /** The server requires the Code of Conduct to be acknowledged before configuration continues. */
  codeOfConduct?(text: string, accept: () => void): void;
  disconnected?(reason: string, byServer: boolean): void;
  log?(level: LogLevel, message: string): void;
}

export interface LoginOptions {
  host: string;
  port: number;
  username: string;
  settings?: Partial<ClientSettings>;
  brand?: string;
  /** Milliseconds without any inbound packet before the client gives up (vanilla: 30 s). */
  timeoutMs?: number;
  /** Handshake intent: 2 = login (default), 3 = login after a Transfer packet. */
  intent?: 2 | 3;
}

/**
 * Java Edition connection: framing, compression and the Handshake → Login → Configuration ⇄ Play
 * state machine. Packets the client must answer during login/configuration are handled here, so a
 * session layer only deals with Play. Packets illegal in the current state close the connection.
 */
export class ProtocolConnection {
  state: ConnectionState | "closed" = "handshake";
  profile: GameProfile | null = null;
  /** Server software brand (minecraft:brand plugin channel), e.g. "vanilla" or "Paper". */
  serverBrand: string | null = null;
  /** Set when the server sent a Transfer packet; the connection is closed and the caller should reconnect there. */
  transferTarget: { host: string; port: number } | null = null;
  readonly registries = new Map<string, RegistryEntries>();
  readonly enabledFeatures: string[] = [];
  /** Latest Update Tags: registry → tag name → registry ids (as the server resolved them). */
  readonly tags = new Map<string, Map<string, number[]>>();
  /** Counts of packets received that the client does not interpret (name or 0xID → count). */
  readonly unhandled = new Map<string, number>();
  private readonly splitter = new FrameSplitter();
  private readonly codec: PacketCodec;
  private inbound: Uint8Array[] = [];
  private processing = false;
  private sendChain: Promise<void> = Promise.resolve();
  private settings: ClientSettings = DEFAULT_CLIENT_SETTINGS;
  private brand = "webcraft";
  private timeoutMs = 30000;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private closeReason: string | null = null;

  constructor(
    private readonly transport: Transport,
    zlib: Zlib,
    private readonly listener: ConnectionListener = {},
  ) {
    this.codec = new PacketCodec(zlib);
    transport.onData = (b) => this.receive(b);
    transport.onClose = (r) => this.finish(this.closeReason ?? `Connection closed: ${r}`, this.closeReason === null);
  }

  get compressionThreshold(): number {
    return this.codec.threshold;
  }

  /** Begin an offline-mode login. Resolves when the Play state is entered. */
  login(opts: LoginOptions): Promise<void> {
    this.settings = { ...DEFAULT_CLIENT_SETTINGS, ...opts.settings };
    if (opts.brand) this.brand = opts.brand;
    if (opts.timeoutMs) this.timeoutMs = opts.timeoutMs;
    if (!/^[A-Za-z0-9_]{1,16}$/.test(opts.username)) return Promise.reject(new Error("Username must be 1-16 characters of A-Z, a-z, 0-9, _"));
    return new Promise((resolve, reject) => {
      const prev = { ...this.listener };
      this.listener.stateChanged = (s) => {
        prev.stateChanged?.(s);
        if (s === "play") resolve();
      };
      this.listener.disconnected = (reason, byServer) => {
        prev.disconnected?.(reason, byServer);
        reject(new Error(reason));
      };
      this.send("intention", (w) => w.varInt(PROTOCOL_VERSION).string(opts.host, 255).u16(opts.port).varInt(opts.intent ?? 2));
      this.setState("login");
      this.send("hello", (w) => w.string(opts.username, 16).uuid(offlineUuid(opts.username)));
      this.armTimeout();
    });
  }

  /** Encode and queue a serverbound packet for the current state. */
  send(name: string, write: (w: Writer) => void = () => {}): void {
    if (this.state === "closed") return;
    const id = packetId(this.state, "serverbound", name);
    const w = new Writer();
    write(w);
    const body = w.toBytes();
    const threshold = this.codec.threshold;
    this.sendChain = this.sendChain
      .then(async () => {
        const saved = this.codec.threshold;
        this.codec.threshold = threshold;
        try {
          const bytes = await this.codec.encode(id, body);
          if (this.state !== "closed") this.transport.send(bytes);
        } finally {
          this.codec.threshold = saved;
        }
      })
      .catch((e) => this.fail(`Failed to send ${name}: ${(e as Error).message}`));
  }

  disconnect(reason = "Disconnected"): void {
    this.closeReason = reason;
    this.transport.close(reason);
    this.finish(reason, false);
  }

  // ---------------------------------------------------------------------------------------------

  private receive(bytes: Uint8Array): void {
    if (this.state === "closed") return;
    try {
      this.inbound.push(...this.splitter.push(bytes));
    } catch (e) {
      this.fail((e as Error).message);
      return;
    }
    void this.pump();
  }

  /** Decodes frames strictly in order; a packet may change compression or state for the next one. */
  private async pump(): Promise<void> {
    if (this.processing) return;
    this.processing = true;
    try {
      while (this.inbound.length && this.state !== "closed") {
        const frame = this.inbound.shift()!;
        const pkt = await this.codec.decodeFrame(frame);
        this.armTimeout();
        this.dispatch(pkt.id, new Reader(pkt.data));
      }
    } catch (e) {
      this.fail(e instanceof ProtocolError ? `Protocol error: ${e.message}` : `Error handling packet: ${(e as Error).message}`);
    } finally {
      this.processing = false;
    }
  }

  private dispatch(id: number, r: Reader): void {
    const state = this.state;
    if (state === "closed" || state === "handshake" || state === "status") {
      throw new ProtocolError(`Unexpected packet 0x${id.toString(16)} in state ${state}`);
    }
    const name = PACKET_NAMES[state].clientbound.get(id);
    switch (state) {
      case "login":
        return this.handleLogin(name, id, r);
      case "configuration":
        return this.handleConfiguration(name, id, r);
      case "play":
        return this.handlePlay(name, id, r);
    }
  }

  private handleLogin(name: string | undefined, id: number, r: Reader): void {
    switch (name) {
      case "login_disconnect":
        return this.serverDisconnect(jsonTextToPlain(r.string(262144)));
      case "hello":
        return this.fail("The server is in online mode (it sent an encryption request). Only offline-mode servers are supported so far.");
      case "login_compression":
        this.codec.threshold = r.varInt();
        this.log("info", `Compression threshold ${this.codec.threshold}`);
        return;
      case "custom_query": {
        const messageId = r.varInt();
        const channel = r.identifier();
        this.log("info", `Login plugin request on ${channel}; answering "not understood"`);
        this.send("custom_query_answer", (w) => w.varInt(messageId).bool(false));
        return;
      }
      case "cookie_request": {
        const key = r.identifier();
        this.send("cookie_response", (w) => w.string(key).bool(false));
        return;
      }
      case "login_finished": {
        const uuid = r.uuid();
        const username = r.string(16);
        r.prefixedArray(() => {
          r.string(64);
          r.string(32767);
          r.prefixedOptional(() => r.string(1024));
        }, 16);
        this.profile = { uuid, name: username };
        this.send("login_acknowledged");
        this.setState("configuration");
        this.send("custom_payload", (w) => w.string("minecraft:brand").string(this.brand));
        this.sendClientInformation();
        return;
      }
      default:
        throw new ProtocolError(`Unexpected login packet 0x${id.toString(16)}`);
    }
  }

  private handleConfiguration(name: string | undefined, id: number, r: Reader): void {
    switch (name) {
      case "disconnect":
        return this.serverDisconnect(textToPlain(readNetworkNbt(r)));
      case "keep_alive": {
        const v = r.i64();
        this.send("keep_alive", (w) => w.i64(v));
        return;
      }
      case "ping": {
        const v = r.i32();
        this.send("pong", (w) => w.i32(v));
        return;
      }
      case "select_known_packs":
        // Claim no known packs, so the server sends complete registry data (dimension heights etc.).
        this.send("select_known_packs", (w) => w.varInt(0));
        return;
      case "registry_data": {
        const reg = r.identifier();
        const names: string[] = [];
        const data: Array<NbtValue | null> = [];
        r.prefixedArray(() => {
          names.push(r.identifier());
          data.push(r.prefixedOptional(() => readNetworkNbt(r)));
        });
        this.registries.set(reg, { names, data });
        return;
      }
      case "update_enabled_features":
        this.enabledFeatures.length = 0;
        this.enabledFeatures.push(...r.prefixedArray(() => r.identifier()));
        return;
      case "cookie_request": {
        const key = r.identifier();
        this.send("cookie_response", (w) => w.string(key).bool(false));
        return;
      }
      case "resource_pack_push": {
        const uuid = r.uuid();
        this.log("warn", "Server offered a resource pack; declining (resource packs are not supported yet)");
        this.send("resource_pack", (w) => w.uuid(uuid).varInt(1));
        return;
      }
      case "code_of_conduct": {
        const text = r.string(32767);
        let accepted = false;
        const accept = () => {
          if (accepted || this.state !== "configuration") return;
          accepted = true;
          this.send("accept_code_of_conduct");
        };
        if (this.listener.codeOfConduct) this.listener.codeOfConduct(text, accept);
        else this.fail("The server requires accepting its Code of Conduct, and no UI is attached to show it.");
        return;
      }
      case "finish_configuration":
        this.send("finish_configuration");
        this.setState("play");
        return;
      case "transfer":
        return this.handleTransfer(r);
      case "custom_payload": {
        const channel = r.identifier();
        if (channel === "minecraft:brand") this.serverBrand = r.string(32767);
        this.count(`custom_payload:${channel}`);
        return;
      }
      case "update_tags":
        this.readTags(r);
        return;
      case "reset_chat":
      case "store_cookie":
      case "resource_pack_pop":
      case "post_effects":
      case "custom_report_details":
      case "server_links":
      case "show_dialog":
      case "clear_dialog":
        this.count(name);
        return;
      default:
        this.count(name ?? `configuration:0x${id.toString(16)}`);
    }
  }

  /** Update Tags: Prefixed Array of (Registry Identifier, Prefixed Array of (Tag Identifier, Prefixed Array of VarInt)). */
  readTags(r: Reader): void {
    r.prefixedArray(() => {
      const registry = r.identifier();
      const map = new Map<string, number[]>();
      r.prefixedArray(() => {
        const tag = r.identifier();
        map.set(tag, r.prefixedArray(() => r.varInt(), 1 << 16));
      }, 1 << 16);
      this.tags.set(registry, map);
    }, 1024);
  }

  private handlePlay(name: string | undefined, id: number, r: Reader): void {
    switch (name) {
      case "keep_alive": {
        const v = r.i64();
        this.send("keep_alive", (w) => w.i64(v));
        return;
      }
      case "ping": {
        const v = r.i32();
        this.send("pong", (w) => w.i32(v));
        return;
      }
      case "disconnect":
        return this.serverDisconnect(textToPlain(readNetworkNbt(r)));
      case "start_configuration":
        this.send("configuration_acknowledged");
        this.setState("configuration");
        this.listener.reconfiguring?.();
        this.sendClientInformation();
        return;
      case "cookie_request": {
        const key = r.identifier();
        this.send("cookie_response", (w) => w.string(key).bool(false));
        return;
      }
      case "transfer":
        return this.handleTransfer(r);
      default:
        if (this.listener.playPacket) this.listener.playPacket(name, id, r);
        else this.count(name ?? `play:0x${id.toString(16)}`);
    }
  }

  /**
   * Transfer (configuration 0x0C / play 0x84): Host String, Port VarInt. The client must close this
   * connection and log in to the target with handshake intent 3. Hosting proxies (e.g. exaroton) use
   * it to send players to the node actually running the server.
   */
  private handleTransfer(r: Reader): void {
    const host = r.string(32767);
    const port = r.varInt();
    this.transferTarget = { host, port };
    this.log("info", `Server transferred this client to ${host}:${port}`);
    this.closeReason = `Transferred to ${host}:${port}`;
    this.transport.close("transfer");
    this.finish(this.closeReason, true);
  }

  /** Called by the session layer for play packets it ignores, so they are visible in diagnostics. */
  count(name: string): void {
    this.unhandled.set(name, (this.unhandled.get(name) ?? 0) + 1);
  }

  sendClientInformation(): void {
    const s = this.settings;
    this.send("client_information", (w) =>
      w
        .string(s.locale, 16)
        .i8(s.viewDistance)
        .varInt(s.chatMode)
        .bool(s.chatColors)
        .u8(s.skinParts)
        .varInt(s.mainHand)
        .bool(s.textFiltering)
        .bool(s.allowServerListings)
        .varInt(s.particleStatus),
    );
  }

  private setState(s: ConnectionState | "closed"): void {
    this.state = s;
    this.listener.stateChanged?.(s);
  }

  private armTimeout(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.fail(`Timed out: no data from the server for ${this.timeoutMs / 1000} s`), this.timeoutMs);
  }

  private log(level: LogLevel, msg: string): void {
    this.listener.log?.(level, msg);
  }

  private serverDisconnect(reason: string): void {
    this.closeReason = reason;
    this.transport.close("server disconnect");
    this.finish(reason, true);
  }

  private fail(reason: string): void {
    if (this.state === "closed") return;
    this.log("error", reason);
    this.closeReason = reason;
    this.transport.close(reason);
    this.finish(reason, false);
  }

  private finish(reason: string, byServer: boolean): void {
    if (this.state === "closed") return;
    if (this.timer) clearTimeout(this.timer);
    this.setState("closed");
    this.listener.disconnected?.(reason, byServer);
  }
}
