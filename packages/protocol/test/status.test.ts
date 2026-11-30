import { describe, expect, it } from "vitest";
import { Writer } from "../src/buffer";
import { PacketCodec } from "../src/framing";
import { queryStatus } from "../src/status";
import { textToPlain, stripFormatting } from "../src/text";
import type { Transport } from "../src/connection";
import { nodeZlib } from "../src/node";

const statusJson = { version: { name: "26.3", protocol: 777 }, players: { max: 20, online: 0 }, description: "§7Welcome to §aTest§7!" };

/** Server stub that answers the status request; optionally closes right after the response (as some proxies do). */
function stub(closeAfterResponse: boolean, answerPing: boolean): Transport {
  const codec = new PacketCodec(nodeZlib);
  let requests = 0;
  const t: Transport = {
    onData: null,
    onClose: null,
    close: () => {},
    send: () => {
      requests++;
      if (requests === 2) {
        void codec.encode(0, new Writer().string(JSON.stringify(statusJson)).toBytes()).then((b) => {
          t.onData?.(b);
          if (closeAfterResponse) t.onClose?.("closed by server"); // close arrives in the same turn as the data
        });
      } else if (requests === 3 && answerPing) {
        void codec.encode(1, new Writer().i64(1n).toBytes()).then((b) => t.onData?.(b));
      }
    },
  };
  return t;
}

describe("status query", () => {
  it("measures latency with ping/pong", async () => {
    const st = await queryStatus(stub(false, true), nodeZlib, "h", 1);
    expect(st.protocol).toBe(777);
    expect(st.pongReceived).toBe(true);
  });

  it("succeeds when the server closes right after the status response (regression: live server)", async () => {
    const st = await queryStatus(stub(true, false), nodeZlib, "h", 1);
    expect(st.versionName).toBe("26.3");
    expect(st.pongReceived).toBe(false);
    expect(textToPlain(st.json.description)).toBe("Welcome to Test!");
  });

  it("still fails cleanly when the connection closes before any response", async () => {
    const t: Transport = { onData: null, onClose: null, close: () => {}, send: () => setTimeout(() => t.onClose?.("refused"), 0) };
    await expect(queryStatus(t, nodeZlib, "h", 1)).rejects.toThrow(/closed during status/);
  });

  it("strips legacy formatting codes", () => {
    expect(stripFormatting("§l§cBold red§r text §x§1")).toBe("Bold red text ");
    expect(textToPlain({ text: "§aHi", extra: [{ text: " §bthere" }] })).toBe("Hi there");
  });

  it("renders wrapped primitive arguments ({\"\": 1}) from the live server", () => {
    expect(textToPlain({ translate: "commands.attribute.value.get.success", with: [{ translate: "attribute.name.block_break_speed" }, { text: "P" }, { "": 1 }] })).toBe("commands.attribute.value.get.success [attribute.name.block_break_speed, P, 1]");
  });
});
