/** Unnamed clientbound packets whose first VarInt is the player's own entity id (from Login), with samples. */
import { Reader } from "../../packages/protocol/src/index";
import { captureLines } from "./lines";
const self = new Map<number, number>();
const counts = new Map<string, { n: number; ex: string[] }>();
for await (const p of captureLines(process.argv[2], ['"clientbound"'])) {
  if (p.state !== "play") continue;
  if (p.name === "login") { self.set(p.conn, new Reader(Uint8Array.from(Buffer.from(p.hex!, "hex"))).i32()); continue; }
  if (!/^0x/.test(p.name)) continue;
  const id = self.get(p.conn);
  if (id === undefined) continue;
  try {
    const r = new Reader(Uint8Array.from(Buffer.from(p.hex!, "hex")));
    if (r.varInt() !== id) continue;
  } catch { continue; }
  const c = counts.get(p.name) ?? { n: 0, ex: [] };
  c.n++;
  if (c.ex.length < 6) c.ex.push(p.hex!.slice(0, 40));
  counts.set(p.name, c);
}
for (const [k, v] of counts) console.log(k, v.n, v.ex.join(" | "));
