import { readFileSync } from "node:fs";
import { Reader } from "../../packages/protocol/src/buffer";
const stream = JSON.parse(readFileSync("tools/live/data/entity-stream.json", "utf8")) as Array<[number, string]>;
const want = Number(process.argv[2] ?? 0);
let n = 0;
for (const [pid, hex] of stream) {
  const r = new Reader(Uint8Array.from(Buffer.from(hex, "hex")));
  const id = r.varInt();
  if (id !== want || ![0x01, 0x23, 0x36, 0x37, 0x67].includes(pid)) continue;
  let info = "";
  if (pid === 0x01) { r.uuid(); r.varInt(); info = `ADD ${r.f64().toFixed(4)} ${r.f64().toFixed(4)} ${r.f64().toFixed(4)}`; }
  else if (pid === 0x23) { r.u8(); if (r.end - r.pos > 33) r.u8(); info = `SYNC ${r.f64().toFixed(4)} ${r.f64().toFixed(4)} ${r.f64().toFixed(4)}`; }
  else info = `${pid === 0x67 ? "MOTION" : pid === 0x36 ? "POS" : "POSROT"} ${hex.slice(String(hex).length - (r.end - r.pos) * 2).replace(/(..)/g, "$1 ")}`;
  console.log(info);
  if (++n > 4000) break;
}
