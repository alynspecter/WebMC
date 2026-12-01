import type { Box16 } from "./registry";
import { allFaces, boxUvFaces, type FaceName, type ModelElement, type ModelFace } from "./model";

/**
 * Geometry of non-cube blocks, from their block-state properties: render boxes, collision boxes
 * (what the server checks movement against, so they follow Java Edition's shapes exactly where
 * known) and outline boxes. Units are 1/16 block; north = -Z.
 *
 * The render geometry here is the fallback: with imported assets, blocks are drawn from the
 * game's own block models (jarModels.ts). Collision and outline boxes are always used.
 */
export interface BlockGeometry {
  render: Box16[];
  collision: Box16[];
  outline?: Box16[];
  /** Per render box: texture shift [x, y, z] (and 1 to rotate the top texture 90 degrees). */
  shift?: Array<[number, number, number] | [number, number, number, number]>;
  /** Overrides for the block's textures (e.g. door halves, signs drawn with planks). */
  textures?: Partial<Record<"all" | "top" | "bottom" | "side" | "north" | "south" | "west" | "east", string>>;
  /** Model elements drawn instead of the render boxes (which then only give outline and icons). */
  elements?: ModelElement[];
  /** Whole-model rotation of the elements (blockstate x/y degrees). */
  modelRot?: { x?: number; y?: number };
}

/** Blockstate y rotation for models defined facing south (block entities: chests). */
const Y_SOUTH: Record<string, number> = { south: 0, west: 90, north: 180, east: 270 };

/** Standing torch (vanilla template_torch): a 2x10 cap plus two full-texture planes (the glow ring of redstone torches shows on them). */
function torchModel(tex: string): ModelElement[] {
  return [
    { from: [7, 0, 7], to: [9, 10, 9], shade: false, faces: { down: { tex, uv: [7, 13, 9, 15] }, up: { tex, uv: [7, 6, 9, 8] } } },
    { from: [7, 0, 0], to: [9, 16, 16], shade: false, faces: { west: { tex, uv: [0, 0, 16, 16] }, east: { tex, uv: [0, 0, 16, 16] } } },
    { from: [0, 0, 7], to: [16, 16, 9], shade: false, faces: { north: { tex, uv: [0, 0, 16, 16] }, south: { tex, uv: [0, 0, 16, 16] } } },
  ];
}

/** Wall torch (vanilla template_torch_wall), defined leaning east off the west wall, tilted 22.5 degrees. */
function wallTorchModel(tex: string): ModelElement[] {
  const rotation = { origin: [0, 3.5, 8] as [number, number, number], axis: "z" as const, angle: -22.5 };
  return [
    { from: [-1, 3.5, 7], to: [1, 13.5, 9], shade: false, rotation, faces: { down: { tex, uv: [7, 13, 9, 15] }, up: { tex, uv: [7, 6, 9, 8] } } },
    { from: [-1, 3.5, 0], to: [1, 19.5, 16], shade: false, rotation, faces: { west: { tex, uv: [0, 0, 16, 16] }, east: { tex, uv: [0, 0, 16, 16] } } },
    { from: [-8, 3.5, 7], to: [8, 19.5, 9], shade: false, rotation, faces: { north: { tex, uv: [0, 0, 16, 16] }, south: { tex, uv: [0, 0, 16, 16] } } },
  ];
}
/** Wall torch model rotation (the model leans east): facing east 0, south 90, west 180, north 270. */
const Y_EAST: Record<string, number> = { east: 0, south: 90, west: 180, north: 270 };

function torchTexture(block: string, p: P): string {
  if (block.startsWith("redstone")) return p.lit === "false" ? "redstone_torch_off" : "redstone_torch";
  return block.replace("_wall_torch", "_torch").replace(/^wall_torch$/, "torch");
}

type P = Readonly<Record<string, string>>;
type Facing = "north" | "south" | "west" | "east";

/** Rotates a box defined for facing north about the block's vertical axis. */
export function rotY(b: Box16, facing: string): Box16 {
  const [x0, y0, z0, x1, y1, z1] = b;
  switch (facing) {
    case "east": return [16 - z1, y0, x0, 16 - z0, y1, x1];
    case "south": return [16 - x1, y0, 16 - z1, 16 - x0, y1, 16 - z0];
    case "west": return [z0, y0, 16 - x1, z1, y1, 16 - x0];
    default: return b;
  }
}
const flipY = (b: Box16): Box16 => [b[0], 16 - b[4], b[2], b[3], 16 - b[1], b[5]];
/** Shift that textures a small box as if it stood centred in the block from y = `y0`. */
const centred = (b: Box16, y0 = 0): [number, number, number] => [Math.round(b[0] - (8 - (b[3] - b[0]) / 2)), Math.round(b[1] - y0), Math.round(b[2] - (8 - (b[5] - b[2]) / 2))];
/** Rotates a box defined pointing up (+y) to one of the 6 directions. */
export function rot6(b: Box16, facing: string): Box16 {
  if (facing === "up") return b;
  if (facing === "down") return flipY(b);
  // Up -> north: y becomes -z.
  const north: Box16 = [b[0], b[2], 16 - b[4], b[3], b[5], 16 - b[1]];
  return rotY(north, facing);
}
const CW: Record<Facing, Facing> = { north: "east", east: "south", south: "west", west: "north" };
const CCW: Record<Facing, Facing> = { north: "west", west: "south", south: "east", east: "north" };

/** Stairs: bottom slab plus the step on the facing side; corner shapes per StairsShape. */
function stairs(p: P): BlockGeometry {
  const f = (p.facing ?? "north") as Facing;
  const top = p.half === "top";
  const steps: Box16[] = [];
  switch (p.shape) {
    case "outer_left": steps.push([0, 8, 0, 8, 16, 8]); break;
    case "outer_right": steps.push([8, 8, 0, 16, 16, 8]); break;
    case "inner_left": steps.push([0, 8, 0, 16, 16, 8], [0, 8, 8, 8, 16, 16]); break;
    case "inner_right": steps.push([0, 8, 0, 16, 16, 8], [8, 8, 8, 16, 16, 16]); break;
    default: steps.push([0, 8, 0, 16, 16, 8]);
  }
  let boxes: Box16[] = [[0, 0, 0, 16, 8, 16], ...steps.map((s) => rotY(s, f))];
  if (top) boxes = boxes.map(flipY);
  return { render: boxes, collision: boxes };
}

const SIDES: Facing[] = ["north", "south", "west", "east"];

/** Fence: post plus two rails per connected side; collision 1.5 blocks tall. */
function fence(p: P): BlockGeometry {
  const render: Box16[] = [[6, 0, 6, 10, 16, 10]];
  const collision: Box16[] = [[6, 0, 6, 10, 24, 10]];
  const outline: Box16[] = [[6, 0, 6, 10, 16, 10]];
  for (const s of SIDES) {
    if (p[s] !== "true") continue;
    render.push(rotY([7, 12, 0, 9, 15, 6], s), rotY([7, 6, 0, 9, 9, 6], s));
    collision.push(rotY([6, 0, 0, 10, 24, 6], s));
    outline.push(rotY([6, 0, 0, 10, 16, 6], s));
  }
  return { render, collision, outline };
}

/** Walls: post when "up", arms low (14) or tall (16) per side; collision 1.5 blocks tall. */
function wall(p: P): BlockGeometry {
  const render: Box16[] = [];
  const collision: Box16[] = [];
  if (p.up !== "false") {
    render.push([4, 0, 4, 12, 16, 12]);
    collision.push([4, 0, 4, 12, 24, 12]);
  }
  for (const s of SIDES) {
    const v = p[s];
    if (!v || v === "none") continue;
    render.push(rotY([5, 0, 0, 11, v === "tall" ? 16 : 14, 8], s));
    collision.push(rotY([5, 0, 0, 11, 24, 8], s));
  }
  if (!render.length) render.push([4, 0, 4, 12, 16, 12]);
  return { render, collision, outline: render };
}

/** Panes and bars: centre post plus arms to connected sides. */
function pane(p: P): BlockGeometry {
  const boxes: Box16[] = [[7, 0, 7, 9, 16, 9]];
  for (const s of SIDES) if (p[s] === "true") boxes.push(rotY([7, 0, 0, 9, 16, 7], s));
  return { render: boxes, collision: boxes };
}

/** Fence gate: closed blocks movement (1.5 tall); open has no collision. */
function fenceGate(p: P): BlockGeometry {
  const f = (p.facing ?? "north") as Facing;
  const dy = p.in_wall === "true" ? -3 : 0;
  const open = p.open === "true";
  const posts: Box16[] = [[0, 5 + dy, 7, 2, 16 + dy, 9], [14, 5 + dy, 7, 16, 16 + dy, 9]];
  const bars: Box16[] = open ? [] : [[2, 6 + dy, 7, 14, 9 + dy, 9], [2, 12 + dy, 7, 14, 15 + dy, 9]];
  const render = [...posts, ...bars].map((b) => rotY(b, f));
  return { render, collision: open ? [] : [rotY([0, 0, 6, 16, 24, 10], f)], outline: [rotY([0, 0 + dy, 6, 16, 16 + dy, 10], f)] };
}

const DOOR_BOX: Record<Facing, Box16> = { north: [0, 0, 13, 16, 16, 16], south: [0, 0, 0, 16, 16, 3], west: [13, 0, 0, 16, 16, 16], east: [0, 0, 0, 3, 16, 16] };

/** Doors (DoorBlock.getShape): closed against the facing side; open swings to the hinge side. */
function door(block: string, p: P): BlockGeometry {
  const f = (p.facing ?? "north") as Facing;
  const dir = p.open === "true" ? (p.hinge === "right" ? CCW[f] : CW[f]) : f;
  const b = DOOR_BOX[dir];
  const tex = p.half === "upper" ? `${block}_top` : `${block}_bottom`;
  return { render: [b], collision: [b], textures: { all: tex } };
}

/** Trapdoors: closed lie at the bottom or top; open stand against the side opposite their facing. */
function trapdoor(p: P): BlockGeometry {
  let b: Box16;
  if (p.open === "true") b = DOOR_BOX[(p.facing ?? "north") as Facing];
  else b = p.half === "top" ? [0, 13, 0, 16, 16, 16] : [0, 0, 0, 16, 3, 16];
  return { render: [b], collision: [b] };
}

/** Ladder: a plate against the wall it hangs on (facing points away from the wall). */
function ladder(p: P): BlockGeometry {
  const f = (p.facing ?? "north") as Facing;
  return { render: [rotY([0, 0, 15, 16, 16, 16], f)], collision: [DOOR_BOX[f]], outline: [DOOR_BOX[f]] };
}

/** Wall-mounted thin things (wall torches, buttons...) rotated from a north-facing definition. */
const onWall = (b: Box16, facing: string): Box16 => rotY(b, facing);

function button(p: P): BlockGeometry {
  const pressed = p.powered === "true" ? 1 : 2;
  const f = (p.facing ?? "north") as Facing;
  let b: Box16;
  if (p.face === "floor") b = f === "north" || f === "south" ? [5, 0, 6, 11, pressed, 10] : [6, 0, 5, 10, pressed, 11];
  else if (p.face === "ceiling") b = f === "north" || f === "south" ? [5, 16 - pressed, 6, 11, 16, 10] : [6, 16 - pressed, 5, 10, 16, 11];
  else b = onWall([5, 6, 16 - pressed, 11, 10, 16], f);
  return { render: [b], collision: [] };
}

function lever(p: P): BlockGeometry {
  const f = (p.facing ?? "north") as Facing;
  let b: Box16;
  if (p.face === "floor") b = [5, 0, 4, 11, 3, 12];
  else if (p.face === "ceiling") b = [5, 13, 4, 11, 16, 12];
  else b = onWall([5, 4, 13, 11, 12, 16], f);
  return { render: [b, [7, b[1], 7, 9, Math.min(16, b[4] + 6), 9]], collision: [], outline: [b] };
}

/**
 * Candle sticks per count [x, z, height]: placed so the wick tops match vanilla's candle particle
 * offsets (CandleBlock.PARTICLE_OFFSETS: flame 2 px above the stick) inside the vanilla shapes.
 */
const CANDLE_LAYOUT: Array<Array<[number, number, number]>> = [
  [[7, 7, 6]],
  [[5, 7, 5], [9, 6, 6]],
  [[7, 9, 3], [5, 7, 5], [8, 6, 6]],
  [[6, 8, 3], [9, 8, 5], [5, 5, 5], [8, 5, 6]],
];

/** Candles: one to four sticks with crossed-plane wicks; the stick sits in columns 0-1 of the texture. */
function candles(block: string, p: P): BlockGeometry {
  const n = Math.max(1, Math.min(4, Number(p.candles ?? 1)));
  const tex = block === "candle" && p.lit === "true" ? "candle_lit" : block;
  const elements: ModelElement[] = [];
  const render: Box16[] = [];
  for (const [x, z, h] of CANDLE_LAYOUT[n - 1]) {
    const side: ModelFace = { tex, uv: [0, 8, 2, 8 + h] };
    elements.push({ from: [x, 0, z], to: [x + 2, h, z + 2], faces: { north: side, south: side, west: side, east: side, up: { tex, uv: [0, 6, 2, 8] }, down: { tex, uv: [0, 14, 2, 16] } } });
    for (const angle of [45, -45]) {
      const wick: ModelFace = { tex, uv: [0, 5, 1, 6] };
      elements.push({ from: [x + 0.5, h, z + 1], to: [x + 1.5, h + 1, z + 1], shade: false, rotation: { origin: [x + 1, h, z + 1], axis: "y", angle }, faces: { north: wick, south: wick } });
    }
    render.push([x, 0, z, x + 2, h, z + 2]);
  }
  // Vanilla candle shapes (collision and outline): the server checks movement against these.
  const shape: Box16 = ([[7, 0, 7, 9, 6, 9], [5, 0, 6, 11, 6, 9], [5, 0, 6, 10, 6, 11], [5, 0, 5, 11, 6, 10]] as Box16[])[n - 1];
  return { render, collision: [shape], outline: [shape], elements };
}

/** Top-of-flame position of each lit candle (block-relative, for flame particles). */
export function candleFlames(p: P): Array<[number, number, number]> {
  if (p.lit !== "true") return [];
  const n = Math.max(1, Math.min(4, Number(p.candles ?? 1)));
  return CANDLE_LAYOUT[n - 1].map(([x, z, h]) => [(x + 1) / 16, (h + 2) / 16, (z + 1) / 16]);
}

const AXIS_ROD = (axis: string | undefined, r: number): Box16 =>
  axis === "x" ? [0, 8 - r, 8 - r, 16, 8 + r, 8 + r] : axis === "z" ? [8 - r, 8 - r, 0, 8 + r, 8 + r, 16] : [8 - r, 0, 8 - r, 8 + r, 16, 8 + r];

/** Facing (6 directions) → axis for rods. */
const AXIS_OF: Record<string, string> = { north: "z", south: "z", east: "x", west: "x", up: "y", down: "y" };

/** Sign rotation quarter -> facing used to rotate a north-defined box (the board is symmetric). */
const ROT16 = ["south", "west", "north", "east"];

/**
 * Redstone dust (vanilla multipart): a dot when isolated or turning a corner, a half line toward
 * each connected side (line0 north/south, line1 east/west), and a line up the wall for "up".
 * Textures are tinted by power: "<texture>@p<power>".
 */
function redstoneWire(p: P): BlockGeometry {
  const pw = Math.max(0, Math.min(15, Number(p.power ?? 0)));
  const t = (name: string) => `${name}@p${pw}`;
  const on = (s: string) => !!p[s] && p[s] !== "none";
  const y = 0.25;
  const elements: ModelElement[] = [];
  const corner = (on("north") || on("south")) && (on("east") || on("west"));
  if (!["north", "south", "east", "west"].some(on) || corner) elements.push({ from: [0, y, 0], to: [16, y, 16], faces: { up: { tex: t("redstone_dust_dot"), uv: [0, 0, 16, 16] } } });
  if (on("north")) elements.push({ from: [0, y, 0], to: [16, y, 8], faces: { up: { tex: t("redstone_dust_line0"), uv: [0, 0, 16, 8] } } });
  if (on("south")) elements.push({ from: [0, y, 8], to: [16, y, 16], faces: { up: { tex: t("redstone_dust_line0"), uv: [0, 8, 16, 16] } } });
  if (on("west")) elements.push({ from: [0, y, 0], to: [8, y, 16], faces: { up: { tex: t("redstone_dust_line1"), uv: [0, 8, 16, 16], rot: 90 } } });
  if (on("east")) elements.push({ from: [8, y, 0], to: [16, y, 16], faces: { up: { tex: t("redstone_dust_line1"), uv: [0, 0, 16, 8], rot: 90 } } });
  // Up the wall: a vertical line just in front of the side block.
  const wallFace: Record<string, [ModelElement["from"], ModelElement["to"], FaceName]> = {
    north: [[0, 0, y], [16, 16, y], "south"],
    south: [[0, 0, 16 - y], [16, 16, 16 - y], "north"],
    west: [[y, 0, 0], [y, 16, 16], "east"],
    east: [[16 - y, 0, 0], [16 - y, 16, 16], "west"],
  };
  for (const s of ["north", "south", "west", "east"]) {
    if (p[s] !== "up") continue;
    const [from, to, face] = wallFace[s];
    elements.push({ from, to, faces: { [face]: { tex: t("redstone_dust_line0"), uv: [0, 0, 16, 16] } } });
  }
  return { render: [[0, 0, 0, 16, 1, 16]], collision: [], outline: [[0, 0, 0, 16, 1, 16]], elements };
}

function tripwire(p: P): BlockGeometry {
  const ns = p.north === "true" || p.south === "true";
  const ew = p.east === "true" || p.west === "true" || !ns;
  const render: Box16[] = [];
  const shift: Array<[number, number, number, number]> = [];
  // tripwire.png: the string pattern runs along x in rows 0-7. Thin strips sampling rows 0-2.
  if (ew) { render.push([0, 1, 7, 16, 2, 9]); shift.push([0, -14, 7, 0]); }
  if (ns) { render.push([7, 1, 0, 9, 2, 16]); shift.push([7, -14, 0, 1]); }
  return { render, collision: [], outline: [[0, 1, 0, 16, 2, 16]], shift };
}

/** Blockstate rotation for models defined facing north, all six directions (pistons). */
const ROT6: Record<string, { x?: number; y?: number }> = { north: {}, east: { y: 90 }, south: { y: 180 }, west: { y: 270 }, up: { x: 270 }, down: { x: 90 } };

/** Piston head (vanilla piston_head): 4 px plate and the arm reaching back into the base block. */
function pistonHead(p: P): BlockGeometry {
  const f = p.facing ?? "up";
  const plate = rot6([0, 12, 0, 16, 16, 16], f);
  const arm = rot6([6, 0, 6, 10, 12, 10], f);
  const top = p.type === "sticky" ? "piston_top_sticky" : "piston_top";
  const side: ModelFace = { tex: "piston_side", uv: [0, 0, 16, 4] };
  const armEnd = p.short === "true" ? 16 : 20;
  const armFace = (rot: number): ModelFace => ({ tex: "piston_side", uv: [0, 0, 16, 4], rot });
  const elements: ModelElement[] = [
    { from: [0, 0, 0], to: [16, 16, 4], faces: { north: { tex: top }, south: { tex: top }, up: side, down: { ...side, rot: 180 }, west: { ...side, rot: 270 }, east: { ...side, rot: 90 } } },
    { from: [6, 6, 4], to: [10, 10, armEnd], faces: { up: armFace(270), down: armFace(90), west: armFace(0), east: armFace(180) } },
  ];
  return { render: [plate, arm], collision: [plate, arm], elements, modelRot: ROT6[f] };
}

/** Extended piston base (vanilla piston_base): 12 px deep with the inner face toward the head. */
function pistonBase(p: P): BlockGeometry {
  const f = p.facing ?? "up";
  const b = rot6([0, 0, 0, 16, 12, 16], f);
  const side: ModelFace = { tex: "piston_side", uv: [0, 4, 16, 16] };
  const elements: ModelElement[] = [
    { from: [0, 0, 4], to: [16, 16, 16], faces: { north: { tex: "piston_inner" }, south: { tex: "piston_bottom" }, up: { ...side, rot: 180 }, down: side, west: { ...side, rot: 90 }, east: { ...side, rot: 270 } } },
  ];
  return { render: [b], collision: [b], elements, modelRot: ROT6[f] };
}

/** Anvil (vanilla shapes; model long along z, turned for an x-axis facing); the top face uses <anvil>_top. */
function anvil(block: string, p: P): BlockGeometry {
  const xAxis = p.facing === "east" || p.facing === "west";
  const boxes: Box16[] = xAxis
    ? [[2, 0, 2, 14, 4, 14], [3, 4, 4, 13, 5, 12], [4, 5, 6, 12, 10, 10], [0, 10, 3, 16, 16, 13]]
    : [[2, 0, 2, 14, 4, 14], [4, 4, 3, 12, 5, 13], [6, 5, 4, 10, 10, 12], [3, 10, 0, 13, 16, 16]];
  const body = "anvil";
  const top = block === "anvil" ? "anvil_top" : `${block}_top`;
  const elements: ModelElement[] = [
    { from: [2, 0, 2], to: [14, 4, 14], faces: allFaces(body) },
    { from: [4, 4, 3], to: [12, 5, 13], faces: allFaces(body) },
    { from: [6, 5, 4], to: [10, 10, 12], faces: allFaces(body) },
    { from: [3, 10, 0], to: [13, 16, 16], faces: { ...allFaces(body, ["up"]), up: { tex: top } } },
  ];
  return { render: boxes, collision: boxes, elements, modelRot: { y: xAxis ? 90 : 0 } };
}

/**
 * Campfire: two logs along z, two across on top, the ash/coal strip, and (lit) two crossed fire
 * planes. campfire_log: bark in rows 0-3, the log end at 0-3 x 4-7, coals in rows 8-15. Faces
 * toward the fire use the glowing log texture when lit.
 */
function campfire(block: string, p: P): BlockGeometry {
  const lit = p.lit !== "false";
  const soul = block.startsWith("soul_");
  const log = "campfire_log";
  const glow = lit ? (soul ? "soul_campfire_log_lit" : "campfire_log_lit") : log;
  const bark = (tex: string, rot = 0): ModelFace => ({ tex, uv: [0, 0, 16, 4], rot });
  const end: ModelFace = { tex: log, uv: [0, 4, 4, 8] };
  const elements: ModelElement[] = [
    // Lower logs along z: ends north/south, glowing side toward the centre.
    { from: [1, 0, 0], to: [5, 4, 16], faces: { north: end, south: end, east: { tex: glow, uv: [0, 1, 16, 5] }, west: bark(log), up: bark(log, 90), down: bark(log, 90) } },
    { from: [11, 0, 0], to: [15, 4, 16], faces: { north: end, south: end, west: { tex: glow, uv: [0, 1, 16, 5] }, east: bark(log), up: bark(log, 90), down: bark(log, 90) } },
    // Upper logs along x.
    { from: [0, 3, 1], to: [16, 7, 5], faces: { west: end, east: end, south: bark(glow), north: bark(log), up: bark(glow, 180), down: bark(log) } },
    { from: [0, 3, 11], to: [16, 7, 15], faces: { west: end, east: end, north: bark(glow), south: bark(log), up: bark(glow, 180), down: bark(log) } },
    // Ash and coals between the lower logs.
    { from: [5, 0, 0], to: [11, 1, 16], faces: { north: { tex: log, uv: [0, 15, 6, 16] }, south: { tex: log, uv: [10, 15, 16, 16] }, up: { tex: glow, uv: [0, 8, 16, 14], rot: 90 }, down: { tex: log, uv: [0, 8, 16, 14], rot: 90 } } },
  ];
  if (lit) {
    const fire = soul ? "soul_campfire_fire" : "campfire_fire";
    const plane: ModelFace = { tex: fire, uv: [0, 0, 16, 16] };
    const rotation = { origin: [8, 8, 8] as [number, number, number], axis: "y" as const, angle: 45, rescale: true };
    elements.push(
      { from: [0.8, 1, 8], to: [15.2, 17, 8], shade: false, rotation, faces: { north: plane, south: plane } },
      { from: [8, 1, 0.8], to: [8, 17, 15.2], shade: false, rotation, faces: { west: plane, east: plane } },
    );
  }
  const logs: Box16[] = [[1, 0, 0, 5, 4, 16], [11, 0, 0, 15, 4, 16], [0, 3, 1, 16, 7, 5], [0, 3, 11, 16, 7, 15], [5, 0, 0, 11, 1, 16]];
  const f = p.facing ?? "north";
  return { render: logs.map((b) => rotY(b, f)), collision: [[0, 0, 0, 16, 7, 16]], outline: [[0, 0, 0, 16, 7, 16]], elements, modelRot: { y: Y_SOUTH[f] ?? 0 } };
}

/**
 * Chests as their block-entity model (vanilla ChestModel: bottom 14x10x14, lid 14x5x14 at y 9,
 * latch 2x4x1), textured from textures/entity/chest/<variant>[_left|_right].png. Defined facing
 * south; double chests use the 15-wide half models.
 */
function chest(block: string, p: P): BlockGeometry {
  const variant =
    block === "ender_chest" ? "ender"
    : block === "trapped_chest" ? "trapped"
    : block.endsWith("copper_chest") ? (block.replace(/^waxed_/, "").replace("_chest", "").replace(/^(exposed|weathered|oxidized)_copper$/, "copper_$1"))
    : "normal";
  const type = block === "ender_chest" ? "single" : (p.type ?? "single");
  const path = `entity/chest/${variant}${type === "left" ? "_left" : type === "right" ? "_right" : ""}`;
  let x0 = 1, x1 = 15, lock: [number, number] = [7, 9];
  if (type === "left") { x0 = 0; x1 = 15; lock = [0, 1]; }
  if (type === "right") { x0 = 1; x1 = 16; lock = [15, 16]; }
  const w = x1 - x0;
  const elements: ModelElement[] = [
    { from: [x0, 0, 1], to: [x1, 10, 15], faces: boxUvFaces(path, 0, 19, w, 10, 14) },
    { from: [x0, 9, 1], to: [x1, 14, 15], faces: boxUvFaces(path, 0, 0, w, 5, 14) },
    { from: [lock[0], 7, 15], to: [lock[1], 11, 16], faces: boxUvFaces(path, 0, 0, lock[1] - lock[0], 4, 1) },
  ];
  const f = p.facing ?? "north";
  const yr = Y_SOUTH[f] ?? 0;
  // Collision and outline: vanilla shapes (single 1..15; halves reach the shared side).
  // rotY turns clockwise from north; the chest model is defined facing south.
  const turn: Record<string, string> = { south: "north", west: "east", north: "south", east: "west" };
  const shape = rotY([x0, 0, 1, x1, 14, 15], turn[f] ?? "north");
  return { render: [shape], collision: [shape], outline: [shape], elements, modelRot: { y: yr } };
}

const WOOD = /^(oak|spruce|birch|jungle|acacia|cherry|dark_oak|pale_oak|mangrove|bamboo|crimson|warped|poplar)_/;
const planksOf = (block: string): string => {
  const m = WOOD.exec(block);
  return m ? `${m[1]}_planks` : "oak_planks";
};

/**
 * Multiface blocks (glow lichen, sculk vein, vines, resin clumps): a flat plane 0.1 px off each
 * face the block covers, visible from both sides (vanilla multiface models).
 */
function multiface(block: string, p: P): BlockGeometry {
  const tex = block;
  const f: ModelFace = { tex, uv: [0, 0, 16, 16] };
  const d = 0.1;
  const planes: Record<string, ModelElement> = {
    north: { from: [0, 0, d], to: [16, 16, d], faces: { north: f, south: f } },
    south: { from: [0, 0, 16 - d], to: [16, 16, 16 - d], faces: { north: f, south: f } },
    west: { from: [d, 0, 0], to: [d, 16, 16], faces: { west: f, east: f } },
    east: { from: [16 - d, 0, 0], to: [16 - d, 16, 16], faces: { west: f, east: f } },
    up: { from: [0, 16 - d, 0], to: [16, 16 - d, 16], faces: { up: f, down: f } },
    down: { from: [0, d, 0], to: [16, d, 16], faces: { up: f, down: f } },
  };
  const outlines: Record<string, Box16> = { north: [0, 0, 0, 16, 16, 1], south: [0, 0, 15, 16, 16, 16], west: [0, 0, 0, 1, 16, 16], east: [15, 0, 0, 16, 16, 16], up: [0, 15, 0, 16, 16, 16], down: [0, 0, 0, 16, 1, 16] };
  const on = Object.keys(planes).filter((k) => p[k] === "true");
  const sides = on.length ? on : ["north"];
  return { render: sides.map((k) => outlines[k]), collision: [], outline: sides.map((k) => outlines[k]), elements: sides.map((k) => planes[k]) };
}

/** Sculk sensor (vanilla shape: the lower half): base plus four crossed tendril pairs on top. */
function sculkSensor(block: string, p: P): BlockGeometry {
  const calibrated = block === "calibrated_sculk_sensor";
  const top = calibrated ? "calibrated_sculk_sensor_top" : "sculk_sensor_top";
  const side: ModelFace = { tex: calibrated ? "calibrated_sculk_sensor_input_side" : "sculk_sensor_side", uv: [0, 8, 16, 16] };
  const tendril = p.sculk_sensor_phase === "active" ? "sculk_sensor_tendril_active" : "sculk_sensor_tendril_inactive";
  const elements: ModelElement[] = [{ from: [0, 0, 0], to: [16, 8, 16], faces: { up: { tex: top }, down: { tex: "sculk_sensor_bottom" }, north: side, south: side, west: side, east: side } }];
  for (const [cx, cz] of [[3, 3], [13, 3], [3, 13], [13, 13]]) {
    for (const angle of [45, -45]) {
      const t: ModelFace = { tex: tendril, uv: [4, 8, 12, 16] };
      elements.push({ from: [cx - 4, 8, cz], to: [cx + 4, 16, cz], shade: false, rotation: { origin: [cx, 8, cz], axis: "y", angle }, faces: { north: t, south: t } });
    }
  }
  if (calibrated) {
    const a: ModelFace = { tex: "calibrated_sculk_sensor_amethyst", uv: [0, 0, 16, 16] };
    elements.push({ from: [0, 8, 8], to: [16, 24, 8], shade: false, rotation: { origin: [8, 8, 8], axis: "y", angle: 45 }, faces: { north: a, south: a } });
    elements.push({ from: [8, 8, 0], to: [8, 24, 16], shade: false, rotation: { origin: [8, 8, 8], axis: "y", angle: 45 }, faces: { west: a, east: a } });
  }
  const shape: Box16 = [0, 0, 0, 16, 8, 16];
  return { render: [shape], collision: [shape], outline: [shape], elements };
}

/** End rod (vanilla end_rod model): 4x4 base plate and a 2x2 rod, turned to its facing. Shape 6..10. */
function endRod(p: P): BlockGeometry {
  const tex = "end_rod";
  const side: ModelFace = { tex, uv: [0, 0, 2, 15] };
  const baseSide: ModelFace = { tex, uv: [2, 6, 6, 7] };
  const elements: ModelElement[] = [
    { from: [6, 0, 6], to: [10, 1, 10], shade: false, faces: { down: { tex, uv: [6, 6, 2, 2] }, up: { tex, uv: [2, 2, 6, 6] }, north: baseSide, south: baseSide, west: baseSide, east: baseSide } },
    { from: [7, 1, 7], to: [9, 16, 9], shade: false, faces: { up: { tex, uv: [2, 0, 4, 2] }, north: side, south: side, west: side, east: side } },
  ];
  const f = p.facing ?? "up";
  const rot: Record<string, { x?: number; y?: number }> = { up: {}, down: { x: 180 }, north: { x: 90 }, south: { x: 90, y: 180 }, west: { x: 90, y: 270 }, east: { x: 90, y: 90 } };
  const r = AXIS_ROD(AXIS_OF[f], 2);
  return { render: [r], collision: [r], outline: [r], elements, modelRot: rot[f] };
}

/** Nether portal (vanilla nether_portal_ns/_ew): a 4 px thick sheet across the portal axis; no collision. */
function netherPortal(p: P): BlockGeometry {
  const tex = "nether_portal";
  const f: ModelFace = { tex, uv: [0, 0, 16, 16] };
  const ns = p.axis !== "z";
  const b: Box16 = ns ? [0, 0, 6, 16, 16, 10] : [6, 0, 0, 10, 16, 16];
  const elements: ModelElement[] = [ns ? { from: [0, 0, 6], to: [16, 16, 10], shade: false, faces: { north: f, south: f } } : { from: [6, 0, 0], to: [10, 16, 16], shade: false, faces: { west: f, east: f } }];
  return { render: [b], collision: [], outline: [b], elements };
}

/** End portal: the star surface at 12/16 (the vanilla end portal effect, drawn with entity/end_portal). */
function endPortal(): BlockGeometry {
  const tex = "crop:entity/end_portal/end_portal:0:0:16:16";
  const f: ModelFace = { tex, uv: [0, 0, 16, 16] };
  return { render: [[0, 6, 0, 16, 12, 16]], collision: [], outline: [[0, 6, 0, 16, 12, 16]], elements: [{ from: [0, 12, 0], to: [16, 12, 16], shade: false, faces: { up: f, down: f } }] };
}

/** End portal frame (vanilla end_portal_frame[_filled]): 13 px block, eye on top when filled. */
function endPortalFrame(p: P): BlockGeometry {
  const side: ModelFace = { tex: "end_portal_frame_side", uv: [0, 3, 16, 16] };
  const elements: ModelElement[] = [
    { from: [0, 0, 0], to: [16, 13, 16], faces: { up: { tex: "end_portal_frame_top" }, down: { tex: "end_stone" }, north: side, south: side, west: side, east: side } },
  ];
  if (p.eye === "true") {
    const eyeSide: ModelFace = { tex: "end_portal_frame_eye", uv: [4, 0, 12, 3] };
    elements.push({ from: [4, 13, 4], to: [12, 16, 12], faces: { up: { tex: "end_portal_frame_eye", uv: [4, 4, 12, 12] }, north: eyeSide, south: eyeSide, west: eyeSide, east: eyeSide } });
  }
  const f = p.facing ?? "north";
  const shape: Box16[] = p.eye === "true" ? [[0, 0, 0, 16, 13, 16], [4, 13, 4, 12, 16, 12]] : [[0, 0, 0, 16, 13, 16]];
  return { render: shape, collision: shape, outline: shape, elements, modelRot: { y: ({ north: 0, east: 90, south: 180, west: 270 } as Record<string, number>)[f] ?? 0 } };
}

/** Dragon egg (vanilla model: a stack of shrinking boxes). Shape 1..15. */
function dragonEgg(): BlockGeometry {
  const boxes: Box16[] = [[6, 15, 6, 10, 16, 10], [5, 14, 5, 11, 15, 11], [5, 13, 5, 11, 14, 11], [3, 11, 3, 13, 13, 13], [2, 8, 2, 14, 11, 14], [1, 3, 1, 15, 8, 15], [2, 1, 2, 14, 3, 14], [3, 0, 3, 13, 1, 13]];
  const elements: ModelElement[] = boxes.map((b) => ({ from: [b[0], b[1], b[2]], to: [b[3], b[4], b[5]], faces: allFaces("dragon_egg") }));
  return { render: [[1, 0, 1, 15, 16, 15]], collision: [[1, 0, 1, 15, 16, 15]], outline: [[1, 0, 1, 15, 16, 15]], elements };
}

/**
 * Brewing stand: three base plates, the rod, and three bottle planes (brewing_stand texture:
 * filled bottle on the left half, empty hook on the right).
 */
function brewingStand(p: P): BlockGeometry {
  const base: Box16[] = [[9, 0, 5, 15, 2, 11], [2, 0, 1, 8, 2, 7], [2, 0, 9, 8, 2, 15]];
  const elements: ModelElement[] = base.map((b) => ({ from: [b[0], b[1], b[2]], to: [b[3], b[4], b[5]], faces: allFaces("brewing_stand_base") }));
  const rod: ModelFace = { tex: "brewing_stand", uv: [7, 2, 9, 16] };
  elements.push({ from: [7, 0, 7], to: [9, 14, 9], faces: { up: { tex: "brewing_stand", uv: [7, 2, 9, 4] }, north: rod, south: rod, west: rod, east: rod } });
  const bottle = (i: number): ModelFace => ({ tex: "brewing_stand", uv: p[`has_bottle_${i}`] === "true" ? [0, 0, 8, 16] : [8, 0, 16, 16] });
  elements.push({ from: [8, 0, 8], to: [16, 16, 8], shade: false, faces: { north: bottle(0), south: bottle(0) } });
  elements.push({ from: [0, 0, 8], to: [8, 16, 8], shade: false, rotation: { origin: [8, 8, 8], axis: "y", angle: 45 }, faces: { north: bottle(1), south: bottle(1) } });
  elements.push({ from: [0, 0, 8], to: [8, 16, 8], shade: false, rotation: { origin: [8, 8, 8], axis: "y", angle: -45 }, faces: { north: bottle(2), south: bottle(2) } });
  return { render: [...base, [7, 0, 7, 9, 14, 9]], collision: [[0, 0, 0, 16, 2, 16], [7, 0, 7, 9, 14, 9]], outline: [[0, 0, 0, 16, 2, 16], [7, 0, 7, 9, 14, 9]], elements };
}

/**
 * Shelf mushroom (26.x): a shelf growing out of the wall it faces away from. The model layout of
 * its 32x32 texture is not known; top and sides are taken from the matching areas (approximate).
 */
function shelfMushroom(p: P): BlockGeometry {
  const tex = "shelf_mushroom_stage1";
  const top: ModelFace = { tex, uv: [0, 0, 7, 3] };
  const side: ModelFace = { tex, uv: [0, 3, 7, 5] };
  const f = p.facing ?? "north";
  const b: Box16 = [1, 6, 8, 15, 10, 16];
  const elements: ModelElement[] = [{ from: [1, 6, 8], to: [15, 10, 16], faces: { up: top, down: top, north: side, south: side, west: side, east: side } }];
  const r = rotY(b, f);
  return { render: [r], collision: [r], outline: [r], elements, modelRot: { y: ({ north: 0, east: 90, south: 180, west: 270 } as Record<string, number>)[f] ?? 0 } };
}

/** Geometry for the block, or null when it is a plain cube/cross/liquid handled elsewhere. */
export function geometryFor(block: string, p: P | null): BlockGeometry | null {
  const props = p ?? {};
  if (/^(glow_lichen|sculk_vein|vine|resin_clump)$/.test(block)) return multiface(block, props);
  if (block === "end_rod") return endRod(props);
  if (block === "nether_portal") return netherPortal(props);
  if (block === "end_portal") return endPortal();
  if (block === "end_portal_frame") return endPortalFrame(props);
  if (block === "dragon_egg") return dragonEgg();
  if (block === "brewing_stand") return brewingStand(props);
  if (block === "shelf_mushroom") return shelfMushroom(props);
  if (block === "sculk_sensor" || block === "calibrated_sculk_sensor") return sculkSensor(block, props);
  if (block.endsWith("_stairs")) return stairs(props);
  if (block.endsWith("_fence_gate")) return fenceGate(props);
  if (block.endsWith("_fence")) return fence(props);
  if (block.endsWith("_wall") && "up" in props) return wall(props);
  if (block.endsWith("_pane") || block.endsWith("_bars") || block === "iron_bars") return pane(props);
  if (block.endsWith("_door")) return door(block, props);
  if (block.endsWith("_trapdoor")) return trapdoor(props);
  if (block === "ladder") return ladder(props);
  if (block.endsWith("_button")) return button(props);
  if (block === "lever") return lever(props);
  if (block === "candle" || block.endsWith("_candle")) return candles(block, props);
  if (block === "torch" || block === "soul_torch" || block === "redstone_torch" || block === "copper_torch")
    return { render: [[6, 0, 6, 10, 10, 10]], collision: [], outline: [[6, 0, 6, 10, 10, 10]], elements: torchModel(torchTexture(block, props)) };
  if (block === "redstone_wire") return redstoneWire(props);
  if (block === "tripwire") return tripwire(props);
  if (block === "piston_head") return pistonHead(props);
  if ((block === "piston" || block === "sticky_piston") && props.extended === "true") return pistonBase(props);
  if (block.endsWith("anvil")) return anvil(block, props);
  if (block === "campfire" || block === "soul_campfire") return campfire(block, props);
  if (block === "lantern" || block === "soul_lantern" || block.endsWith("copper_lantern")) {
    const hanging = props.hanging === "true";
    const body: Box16 = hanging ? [5, 1, 5, 11, 8, 11] : [5, 0, 5, 11, 7, 11];
    const cap: Box16 = hanging ? [6, 8, 6, 10, 10, 10] : [6, 7, 6, 10, 9, 10];
    // lantern.png: body pixels at x 0-5, y 2-14; cap at x 0-3, y 0-1.
    return { render: [body, cap], collision: [[5, 0, 5, 11, hanging ? 10 : 9, 11]], shift: [[5, body[1] - 2, 5], [6, cap[1] - 14, 6]] };
  }
  if (block.endsWith("wall_torch")) {
    // Vanilla WallTorchBlock shapes (defined for facing north: against the south side of the block).
    const f = props.facing ?? "north";
    const b = onWall([5.5, 3, 11, 10.5, 13, 16], f);
    return { render: [b], collision: [], outline: [b], elements: wallTorchModel(torchTexture(block, props)), modelRot: { y: Y_EAST[f] ?? 0 } };
  }
  if (block.endsWith("chain") && "axis" in props) {
    // Vanilla chain: two crossed 3 px planes (links in texture columns 0-2 and 3-5), turned to the axis.
    const tex = block.replace(/^waxed_/, "");
    const rotation = { origin: [8, 8, 8] as [number, number, number], axis: "y" as const, angle: 45 };
    const elements: ModelElement[] = [
      { from: [6.5, 0, 8], to: [9.5, 16, 8], rotation, faces: { north: { tex, uv: [0, 0, 3, 16] }, south: { tex, uv: [0, 0, 3, 16] } } },
      { from: [8, 0, 6.5], to: [8, 16, 9.5], rotation, faces: { west: { tex, uv: [3, 0, 6, 16] }, east: { tex, uv: [3, 0, 6, 16] } } },
    ];
    const r = AXIS_ROD(props.axis, 1.5);
    return { render: [r], collision: [r], elements, modelRot: props.axis === "x" ? { x: 90, y: 90 } : props.axis === "z" ? { x: 90 } : {} };
  }
  if (block === "end_rod" || block.endsWith("lightning_rod")) {
    const r = AXIS_ROD(AXIS_OF[props.facing ?? "up"], block === "end_rod" ? 1 : 2);
    return { render: [r], collision: [r] };
  }
  if (block === "tripwire") return { render: [[0, 1, 0, 16, 1, 16]], collision: [], outline: [[0, 1, 0, 16, 2, 16]] };
  if (block === "tripwire_hook") {
    const f = props.facing ?? "north";
    const plate = onWall([6, 1, 14, 10, 9, 16], f);
    const hook = onWall([7, 4, 10, 9, 6, 14], f);
    return { render: [plate, hook], collision: [], outline: [plate], shift: [centred(plate), centred(hook)] };
  }
  // Signs: board and post drawn with the wood's planks (the real sign texture is an entity texture).
  if (block.endsWith("_wall_hanging_sign")) {
    const f = props.facing ?? "north";
    const b: Box16 = f === "north" || f === "south" ? [1, 0, 7, 15, 10, 9] : [7, 0, 1, 9, 10, 15];
    return { render: [b, f === "north" || f === "south" ? [0, 14, 6, 16, 16, 10] : [6, 14, 0, 10, 16, 16]], collision: [], outline: [b], textures: { all: planksOf(block) } };
  }
  if (block.endsWith("_hanging_sign")) {
    const dir = ROT16[Math.round(Number(props.rotation ?? 0) / 4) % 4];
    return { render: [rotY([1, 0, 7, 15, 10, 9], dir), rotY([1, 14, 7, 15, 16, 9], dir)], collision: [], outline: [rotY([1, 0, 7, 15, 10, 9], dir)], textures: { all: planksOf(block) } };
  }
  if (block.endsWith("_wall_sign")) {
    const b = onWall([0, 4, 14, 16, 12, 16], props.facing ?? "north");
    return { render: [b], collision: [], textures: { all: planksOf(block) } };
  }
  if (block.endsWith("_sign")) {
    // Standing sign: rotation 0 faces south, 4 west, 8 north, 12 east (nearest of the four).
    const dir = ROT16[Math.round(Number(props.rotation ?? 0) / 4) % 4];
    return { render: [[7, 0, 7, 9, 9, 9], rotY([0, 9, 7, 16, 16, 9], dir)], collision: [], outline: [[4, 0, 4, 12, 16, 12]], textures: { all: planksOf(block) } };
  }
  if (block.endsWith("_wall_banner")) {
    const color = block.replace("_wall_banner", "");
    const b = onWall([0, 0, 14, 16, 16, 15], props.facing ?? "north");
    return { render: [b], collision: [], textures: { all: `${color}_wool` } };
  }
  if (block.endsWith("_banner")) {
    const color = block.replace("_banner", "");
    return { render: [[7, 0, 7, 9, 16, 9], [1, 4, 8, 15, 16, 9]], collision: [], outline: [[4, 0, 4, 12, 16, 12]], textures: { all: `${color}_wool` } };
  }
  if (block.endsWith("_bed")) {
    const color = block.replace("_bed", "");
    return { render: [[0, 3, 0, 16, 9, 16]], collision: [[0, 0, 0, 16, 9, 16]], textures: { top: `${color}_wool`, side: `${color}_wool`, bottom: planksOf("oak_") } };
  }
  if (/^(chest|trapped_chest|ender_chest)$/.test(block) || block.endsWith("copper_chest")) return chest(block, props);
  if (block === "lily_pad") return { render: [[0, 0, 0, 16, 1, 16]], collision: [[1, 0, 1, 15, 1.5, 15]], outline: [[1, 0, 1, 15, 1, 15]] };
  return null;
}
