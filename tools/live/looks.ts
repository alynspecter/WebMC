import { ENTITY_TYPES } from "../../packages/protocol/src/index";
import { LOOKS, NOT_DRAWN } from "../../packages/engine/src/index";
const missing = ENTITY_TYPES.filter((t) => !LOOKS[t] && !NOT_DRAWN.has(t));
const boxes = Object.entries(LOOKS).filter(([, l]) => l.model === "box").map(([t]) => t);
console.log("no look:", missing.join(" "));
console.log("box model:", boxes.join(" "));
