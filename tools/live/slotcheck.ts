/** Decodes every container/slot/entity-equipment packet in a capture with our slot reader and reports failures. */
import { Reader, decodeContainerContent, readSlot, DATA_COMPONENT_TYPES } from "../../packages/protocol/src/index";
import { captureLines } from "./lines";
const ctx = { componentNames: DATA_COMPONENT_TYPES };
const fails = new Map<string, { n: number; example: string }>();
let ok = 0;
for await (const p of captureLines(process.argv[2], ['"container_set_content"', '"container_set_slot"', '"set_cursor_item"', '"set_player_inventory"'])) {
  if (p.dir !== "clientbound") continue;
  const b = Uint8Array.from(Buffer.from(p.hex!, "hex"));
  try {
    const r = new Reader(b);
    if (p.name === "container_set_content") {
      const c = decodeContainerContent(r, ctx);
      if (!c.complete) throw new Error("incomplete");
    } else if (p.name === "container_set_slot") {
      r.varInt(); r.varInt(); r.i16(); readSlot(r, ctx);
    } else if (p.name === "set_cursor_item") readSlot(r, ctx);
    else { r.varInt(); readSlot(r, ctx); }
    if (r.remaining !== 0) throw new Error(`${r.remaining} bytes left`);
    ok++;
  } catch (e) {
    const k = `${p.name}: ${(e as Error).message}`;
    const f = fails.get(k) ?? { n: 0, example: p.hex!.slice(0, 400) };
    f.n++;
    fails.set(k, f);
  }
}
console.log({ ok });
for (const [k, v] of fails) console.log(v.n, k, "\n  ", v.example);
