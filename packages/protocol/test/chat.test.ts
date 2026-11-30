import { describe, expect, it } from "vitest";
import { Reader, decodePlayerChat, formatChat, textToPlain } from "../src/index";

// Live 26.3 capture (offline server, unsigned chat): the player "Player" typed "slab".
const CAPTURED = "00a01e3843e5213998958af459800e4d11000004736c6162000001a226b817630000000000000000000000010a0a000b636c69636b5f6576656e74080006616374696f6e000f737567676573745f636f6d6d616e64080007636f6d6d616e64000d2f74656c6c20506c617965722000080009696e73657274696f6e0006506c61796572080004746578740006506c617965720a000b686f7665725f6576656e740800046e616d650006506c61796572080006616374696f6e000b73686f775f656e74697479080002696400106d696e6563726166743a706c617965720b00047575696400000004a01e3843e5213998958af459800e4d11000000";

describe("chat", () => {
  it("decodes a captured Player Chat packet", () => {
    const r = new Reader(Uint8Array.from(Buffer.from(CAPTURED, "hex")));
    const m = decodePlayerChat(r);
    expect(m.content).toBe("slab");
    expect(m.senderName).toBe("Player");
    expect(m.chatType).toBe(0);
    expect(r.remaining).toBe(0);
    expect(formatChat(m, { key: "chat.type.text", params: ["sender", "content"] })).toBe("<Player> slab");
  });

  it("renders known translation keys in English", () => {
    expect(textToPlain({ translate: "container.chest" })).toBe("Chest");
    expect(textToPlain({ translate: "multiplayer.player.joined", with: ["Steve"] })).toBe("Steve joined the game");
    expect(textToPlain({ translate: "death.attack.player", with: ["Alex", "Steve"] })).toBe("Alex was slain by Steve");
    expect(textToPlain({ translate: "some.unknown.key" })).toBe("some.unknown.key");
  });
});

describe("player info (26.3 capture)", () => {
  it("reads a player's name and all eight actions", async () => {
    const { decodePlayerInfoUpdate } = await import("../src/index");
    const r = new Reader(Uint8Array.from(Buffer.from("ff01a01e3843e5213998958af459800e4d1106506c617965720000000100000001", "hex")));
    const [e] = decodePlayerInfoUpdate(r);
    expect(e.name).toBe("Player");
    expect(e.properties).toEqual([]);
    expect(e.listed).toBe(true);
    expect(r.remaining).toBe(0);
  });
});

describe("registry name fallback", () => {
  it("names untranslated entities in death messages", async () => {
    const { textToPlain } = await import("../src/text");
    const msg = { translate: "death.attack.mob", with: [{ text: "WCTest" }, { translate: "entity.minecraft.zombie_villager" }] };
    expect(textToPlain(msg as never)).toBe("WCTest was slain by Zombie Villager");
  });
});
