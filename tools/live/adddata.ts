import { readFileSync } from "node:fs";
import { Reader } from "../../packages/protocol/src/buffer";
import { decodeAddEntity } from "../../packages/protocol/src/entities";
import { ENTITY_TYPES } from "../../packages/protocol/src/data/entities.generated";
const stream = JSON.parse(readFileSync("tools/live/data/entity-stream.json", "utf8")) as Array<[number, string]>;
for (const [pid, hex] of stream) if (pid === 0x01) { const a = decodeAddEntity(new Reader(Uint8Array.from(Buffer.from(hex, "hex")))); const t = ENTITY_TYPES[a.type]; if (/frame|painting/.test(t)) console.log(t, a.id, "data", a.data, a.x.toFixed(2), a.y.toFixed(2), a.z.toFixed(2), "yaw", a.yaw, "pitch", a.pitch); }
