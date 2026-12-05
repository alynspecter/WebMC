/**
 * Entity box models, written in the standard entity-model space (y down, origin 24 px above the
 * feet, front toward -z), with cubes laid out on the texture in the standard box-UV layout. Mesh
 * vertices are converted to entity-local blocks the way the vanilla renderer does
 * (scale -1, -1, 1 then lift by 1.501 blocks), so part data can be transcribed as-is.
 */
export interface Cube {
  /** Cube min corner relative to the part pivot, and size, in pixels. */
  o: [number, number, number];
  s: [number, number, number];
  uv: [number, number];
  mirror?: boolean;
  /** Grow the cube by this many pixels on every side (outer layers), or per axis [x, y, z]. */
  grow?: number | [number, number, number];
  /** Only these faces (0 down, 1 up, 2 west, 3 north, 4 east, 5 south); all when absent. */
  faces?: number[];
  /** Texture scale (the game's texScale): the UV layout is computed for a texture this many times larger. */
  ts?: [number, number];
}

export interface Part {
  /** Pivot (PartPose offset) and rest rotation (radians, applied Z·Y·X like vanilla). */
  at: [number, number, number];
  rot?: [number, number, number];
  /** Part scale (the game's PartPose scale), applied after the rotation. */
  scale?: [number, number, number];
  cubes: Cube[];
  role?: Role;
  children?: Part[];
}

export type Role = "head" | "body" | "armR" | "armL" | "legR" | "legL" | "legFR" | "legFL" | "legBR" | "legBL" | "wingR" | "wingL" | "tail";

export interface EntityModel {
  parts: Part[];
  texW: number;
  texH: number;
}

const c = (o: [number, number, number], s: [number, number, number], uv: [number, number], mirror = false, grow = 0): Cube => ({ o, s, uv, mirror, grow });

// ---- Model definitions (standard entity-model geometry) --------------------------------------

function humanoid(opts: { tex: [number, number]; leftLimbs: "mirror" | "player"; slim?: boolean; limb?: number; layers?: boolean }): EntityModel {
  const limb = opts.limb ?? 4;
  const half = limb / 2;
  const armW = opts.slim ? 3 : limb;
  const armY = opts.slim ? 2.5 : 2;
  const player = opts.leftLimbs === "player";
  const parts: Part[] = [
    { at: [0, 0, 0], role: "head", cubes: [c([-4, -8, -4], [8, 8, 8], [0, 0]), ...(opts.layers !== false ? [c([-4, -8, -4], [8, 8, 8], [32, 0], false, 0.5)] : [])] },
    { at: [0, 0, 0], role: "body", cubes: [c([-4, 0, -2], [8, 12, 4], [16, 16]), ...(player ? [c([-4, 0, -2], [8, 12, 4], [16, 32], false, 0.25)] : [])] },
    { at: [-5, armY, 0], role: "armR", cubes: [c([armW === 4 && limb === 4 ? -3 : -armW + 1, -2, -half], [armW, 12, limb], [40, 16]), ...(player ? [c([-armW + 1, -2, -2], [armW, 12, 4], [40, 32], false, 0.25)] : [])] },
    { at: [5, armY, 0], role: "armL", cubes: player ? [c([-1, -2, -2], [armW, 12, 4], [32, 48]), c([-1, -2, -2], [armW, 12, 4], [48, 48], false, 0.25)] : [c([-1, -2, -half], [armW, 12, limb], [40, 16], true)] },
    { at: [-1.9, 12, 0], role: "legR", cubes: [c([-half, 0, -half], [limb, 12, limb], [0, 16]), ...(player ? [c([-2, 0, -2], [4, 12, 4], [0, 32], false, 0.25)] : [])] },
    { at: [1.9, 12, 0], role: "legL", cubes: player ? [c([-2, 0, -2], [4, 12, 4], [16, 48]), c([-2, 0, -2], [4, 12, 4], [0, 48], false, 0.25)] : [c([-half, 0, -half], [limb, 12, limb], [0, 16], true)] },
  ];
  return { parts, texW: opts.tex[0], texH: opts.tex[1] };
}

/** Classic four-legged body (pig, sheep...): QuadrupedModel layout. */
function quadruped(legH: number, head: Part, body: Cube[], legX: number, legZb: number, legZf: number, tex: [number, number], extra: Part[] = []): EntityModel {
  const leg = (x: number, z: number, role: Role): Part => ({ at: [x, 24 - legH, z], role, cubes: [c([-2, 0, -2], [4, legH, 4], [0, 16])] });
  return {
    texW: tex[0],
    texH: tex[1],
    parts: [
      head,
      { at: [0, 17 - legH, 2], rot: [Math.PI / 2, 0, 0], cubes: body },
      leg(-legX, legZb, "legBR"), leg(legX, legZb, "legBL"), leg(-legX, legZf, "legFR"), leg(legX, legZf, "legFL"),
      ...extra,
    ],
  };
}

// Pig and cow use the classic layouts; the 26.x images are 64x64 with the classic areas in place.
const pig = quadruped(6, { at: [0, 12, -6], role: "head", cubes: [c([-4, -4, -8], [8, 8, 8], [0, 0]), c([-2, 0, -9], [4, 3, 1], [16, 16])] }, [c([-5, -10, -7], [10, 16, 8], [28, 8])], 3, 7, -5, [64, 64]);
const cow: EntityModel = {
  texW: 64, texH: 64,
  parts: [
    // 26.x cow head: the 8x8x6 head, the nose (6x3x1 at texture 1,33) and the horns.
    { at: [0, 4, -8], role: "head", cubes: [c([-4, -4, -6], [8, 8, 6], [0, 0]), c([-3, 1, -7], [6, 3, 1], [1, 33]), c([-5, -5, -5], [1, 3, 1], [22, 0]), c([4, -5, -5], [1, 3, 1], [22, 0])] },
    { at: [0, 5, 2], rot: [Math.PI / 2, 0, 0], cubes: [c([-6, -10, -7], [12, 18, 10], [18, 4]), c([-2, 2, -8], [4, 6, 1], [52, 0])] },
    { at: [-4, 12, 7], role: "legBR", cubes: [c([-2, 0, -2], [4, 12, 4], [0, 16])] },
    { at: [4, 12, 7], role: "legBL", cubes: [c([-2, 0, -2], [4, 12, 4], [0, 16])] },
    { at: [-4, 12, -6], role: "legFR", cubes: [c([-2, 0, -2], [4, 12, 4], [0, 16])] },
    { at: [4, 12, -6], role: "legFL", cubes: [c([-2, 0, -2], [4, 12, 4], [0, 16])] },
  ],
};
const sheep = quadruped(12, { at: [0, 6, -8], role: "head", cubes: [c([-3, -4, -6], [6, 6, 8], [0, 0])] }, [c([-4, -10, -7], [8, 16, 6], [28, 8])], 3, 7, -5, [64, 32]);
const polarBear: EntityModel = {
  texW: 128, texH: 64,
  parts: [
    { at: [0, 10, -16], role: "head", cubes: [c([-3.5, -3, -3], [7, 7, 7], [0, 0]), c([-2.5, 1, -6], [5, 3, 3], [0, 44]), c([-4.5, -4, -1], [2, 2, 1], [26, 0]), c([2.5, -4, -1], [2, 2, 1], [26, 0], true)] },
    { at: [-2, 9, 12], rot: [Math.PI / 2, 0, 0], cubes: [c([-5, -13, -7], [14, 14, 11], [0, 19]), c([-4, -25, -7], [12, 12, 10], [39, 0])] },
    { at: [-4.5, 14, 6], role: "legBR", cubes: [c([-2, 0, -2], [4, 10, 8], [50, 22])] },
    { at: [4.5, 14, 6], role: "legBL", cubes: [c([-2, 0, -2], [4, 10, 8], [50, 22], true)] },
    { at: [-3.5, 14, -8], role: "legFR", cubes: [c([-2, 0, -2], [4, 10, 6], [50, 40])] },
    { at: [3.5, 14, -8], role: "legFL", cubes: [c([-2, 0, -2], [4, 10, 6], [50, 40], true)] },
  ],
};
const chicken: EntityModel = {
  texW: 64, texH: 32,
  parts: [
    { at: [0, 15, -4], role: "head", cubes: [c([-2, -6, -2], [4, 6, 3], [0, 0]), c([-2, -4, -4], [4, 2, 2], [14, 0]), c([-1, -2, -3], [2, 2, 2], [14, 4])] },
    { at: [0, 16, 0], rot: [Math.PI / 2, 0, 0], cubes: [c([-3, -4, -3], [6, 8, 6], [0, 9])] },
    { at: [-2, 19, 1], role: "legR", cubes: [c([-1, 0, -3], [3, 5, 3], [26, 0])] },
    { at: [1, 19, 1], role: "legL", cubes: [c([-1, 0, -3], [3, 5, 3], [26, 0])] },
    { at: [-4, 13, 0], role: "wingR", cubes: [c([0, 0, -3], [1, 4, 6], [24, 13])] },
    { at: [4, 13, 0], role: "wingL", cubes: [c([-1, 0, -3], [1, 4, 6], [24, 13])] },
  ],
};
const creeper: EntityModel = {
  texW: 64, texH: 32,
  parts: [
    { at: [0, 6, 0], role: "head", cubes: [c([-4, -8, -4], [8, 8, 8], [0, 0])] },
    { at: [0, 6, 0], cubes: [c([-4, 0, -2], [8, 12, 4], [16, 16])] },
    { at: [-2, 18, 4], role: "legBR", cubes: [c([-2, 0, -2], [4, 6, 4], [0, 16])] },
    { at: [2, 18, 4], role: "legBL", cubes: [c([-2, 0, -2], [4, 6, 4], [0, 16])] },
    { at: [-2, 18, -4], role: "legFR", cubes: [c([-2, 0, -2], [4, 6, 4], [0, 16])] },
    { at: [2, 18, -4], role: "legFL", cubes: [c([-2, 0, -2], [4, 6, 4], [0, 16])] },
  ],
};
const spiderLeg = (x: number, z: number, yRot: number, zRot: number, right: boolean, role: Role): Part => ({
  at: [x, 15, z], rot: [0, yRot, zRot], role, cubes: [c(right ? [-15, -1, -1] : [-1, -1, -1], [16, 2, 2], [18, 0])],
});
const spider: EntityModel = {
  texW: 64, texH: 32,
  parts: [
    { at: [0, 15, -3], role: "head", cubes: [c([-4, -4, -8], [8, 8, 8], [32, 4])] },
    { at: [0, 15, 0], cubes: [c([-3, -3, -3], [6, 6, 6], [0, 0])] },
    { at: [0, 15, 9], cubes: [c([-5, -4, -6], [10, 8, 12], [0, 12])] },
    spiderLeg(-4, 2, Math.PI / 4, -Math.PI / 4, true, "legBR"), spiderLeg(4, 2, -Math.PI / 4, Math.PI / 4, false, "legBL"),
    spiderLeg(-4, 1, Math.PI / 8, -0.58119464, true, "legFL"), spiderLeg(4, 1, -Math.PI / 8, 0.58119464, false, "legFR"),
    spiderLeg(-4, 0, -Math.PI / 8, -0.58119464, true, "legBL"), spiderLeg(4, 0, Math.PI / 8, 0.58119464, false, "legBR"),
    spiderLeg(-4, -1, -Math.PI / 4, -Math.PI / 4, true, "legFR"), spiderLeg(4, -1, Math.PI / 4, Math.PI / 4, false, "legFL"),
  ],
};
const ironGolem: EntityModel = {
  texW: 128, texH: 128,
  parts: [
    { at: [0, -7, -2], role: "head", cubes: [c([-4, -12, -5.5], [8, 10, 8], [0, 0]), c([-1, -5, -7.5], [2, 4, 2], [24, 0])] },
    { at: [0, -7, 0], cubes: [c([-9, -2, -6], [18, 12, 11], [0, 40]), c([-4.5, 10, -3], [9, 5, 6], [0, 70], false, 0.5)] },
    { at: [0, -7, 0], role: "armR", cubes: [c([-13, -2.5, -3], [4, 30, 6], [60, 21])] },
    { at: [0, -7, 0], role: "armL", cubes: [c([9, -2.5, -3], [4, 30, 6], [60, 58])] },
    { at: [-4, 11, 0], role: "legR", cubes: [c([-3.5, -3, -3], [6, 16, 5], [37, 0])] },
    { at: [5, 11, 0], role: "legL", cubes: [c([-3.5, -3, -3], [6, 16, 5], [60, 0], true)] },
  ],
};
const villager: EntityModel = {
  texW: 64, texH: 64,
  parts: [
    { at: [0, 0, 0], role: "head", cubes: [c([-4, -10, -4], [8, 10, 8], [0, 0]), c([-1, -3, -6], [2, 4, 2], [24, 0])] },
    { at: [0, 0, 0], cubes: [c([-4, 0, -3], [8, 12, 6], [16, 20]), c([-4, 0, -3], [8, 20, 6], [0, 38], false, 0.5)] },
    { at: [0, 3, -1], rot: [-0.75, 0, 0], cubes: [c([-8, -2, -2], [4, 8, 4], [44, 22]), c([4, -2, -2], [4, 8, 4], [44, 22], true), c([-4, 2, -2], [8, 4, 4], [40, 38])] },
    { at: [-2, 12, 0], role: "legR", cubes: [c([-2, 0, -2], [4, 12, 4], [0, 22])] },
    { at: [2, 12, 0], role: "legL", cubes: [c([-2, 0, -2], [4, 12, 4], [0, 22], true)] },
  ],
};
const enderman: EntityModel = {
  texW: 64, texH: 32,
  parts: [
    // EndermanModel: head and hat at y -13, body at -14, 30 px limbs (legs from -5 to the ground).
    { at: [0, -13, 0], role: "head", cubes: [c([-4, -8, -4], [8, 8, 8], [0, 0]), c([-4, -8, -4], [8, 8, 8], [0, 16], false, -0.5)] },
    { at: [0, -14, 0], cubes: [c([-4, 0, -2], [8, 12, 4], [32, 16])] },
    { at: [-5, -12, 0], role: "armR", cubes: [c([-1, -2, -1], [2, 30, 2], [56, 0])] },
    { at: [5, -12, 0], role: "armL", cubes: [c([-1, -2, -1], [2, 30, 2], [56, 0], true)] },
    { at: [-2, -5, 0], role: "legR", cubes: [c([-1, 0, -1], [2, 30, 2], [56, 0])] },
    { at: [2, -5, 0], role: "legL", cubes: [c([-1, 0, -1], [2, 30, 2], [56, 0], true)] },
  ],
};
// ---- More mobs (vanilla model layouts; textures from textures/entity) -----------------------------

/** WolfModel (64x32). */
const wolf: EntityModel = {
  texW: 64, texH: 32,
  parts: [
    { at: [-1, 13.5, -7], role: "head", cubes: [c([-2, -3, -2], [6, 6, 4], [0, 0]), c([-2, -5, 0], [2, 2, 1], [16, 14]), c([2, -5, 0], [2, 2, 1], [16, 14]), c([-0.5, -0.001, -5], [3, 3, 4], [0, 10])] },
    { at: [0, 14, 2], rot: [Math.PI / 2, 0, 0], cubes: [c([-3, -2, -3], [6, 9, 6], [18, 14])] },
    { at: [-1, 14, -3], rot: [Math.PI / 2, 0, 0], cubes: [c([-3, -3, -3], [8, 6, 7], [21, 0])] },
    { at: [-2.5, 16, 7], role: "legBR", cubes: [c([0, 0, -1], [2, 8, 2], [0, 18])] },
    { at: [0.5, 16, 7], role: "legBL", cubes: [c([0, 0, -1], [2, 8, 2], [0, 18])] },
    { at: [-2.5, 16, -4], role: "legFR", cubes: [c([0, 0, -1], [2, 8, 2], [0, 18])] },
    { at: [0.5, 16, -4], role: "legFL", cubes: [c([0, 0, -1], [2, 8, 2], [0, 18])] },
    { at: [-1, 12, 8], rot: [Math.PI / 5, 0, 0], role: "tail", cubes: [c([0, 0, -1], [2, 8, 2], [9, 18])] },
  ],
};

/** OcelotModel / CatModel (64x32). */
const cat: EntityModel = {
  texW: 64, texH: 32,
  parts: [
    { at: [0, 15, -9], role: "head", cubes: [c([-2.5, -2, -3], [5, 4, 5], [0, 0]), c([-1.5, -0.001, -4], [3, 2, 2], [0, 24]), c([-2, -3, 0], [1, 1, 2], [0, 10]), c([1, -3, 0], [1, 1, 2], [6, 10])] },
    { at: [0, 12, -10], rot: [Math.PI / 2, 0, 0], cubes: [c([-2, 3, -8], [4, 16, 6], [20, 0])] },
    { at: [0, 15, 8], rot: [0.9, 0, 0], role: "tail", cubes: [c([-0.5, 0, 0], [1, 8, 1], [0, 15])] },
    { at: [0, 20, 14], rot: [1.7, 0, 0], cubes: [c([-0.5, 0, 0], [1, 8, 1], [4, 15])] },
    { at: [1.1, 18, 5], role: "legBL", cubes: [c([-1, 0, 1], [2, 6, 2], [8, 13])] },
    { at: [-1.1, 18, 5], role: "legBR", cubes: [c([-1, 0, 1], [2, 6, 2], [8, 13])] },
    { at: [1.2, 14.1, -5], role: "legFL", cubes: [c([-1, 0, 0], [2, 10, 2], [40, 0])] },
    { at: [-1.2, 14.1, -5], role: "legFR", cubes: [c([-1, 0, 0], [2, 10, 2], [40, 0])] },
  ],
};

/** AbstractEquineModel body (64x64): horses, donkeys, mules, skeleton and zombie horses. */
const horse: EntityModel = {
  texW: 64, texH: 64,
  parts: [
    {
      at: [0, 11, 5],
      cubes: [c([-5, -8, -17], [10, 10, 22], [0, 32], false, 0.05)],
      children: [{ at: [0, -5, 2], rot: [Math.PI / 6, 0, 0], role: "tail", cubes: [c([-1.5, 0, 0], [3, 14, 4], [42, 36])] }],
    },
    {
      at: [0, 4, -12],
      rot: [Math.PI / 6, 0, 0],
      role: "head",
      cubes: [
        c([-2.05, -6, -2], [4, 12, 7], [0, 35]),
        c([-3, -11, -2], [6, 5, 7], [0, 13]),
        c([-1, -11, 5.01], [2, 16, 2], [56, 36]),
        c([-2, -11, -7], [4, 5, 5], [0, 25]),
        c([0.55, -13, 4], [2, 3, 1], [19, 16], false, -0.001),
        c([-2.55, -13, 4], [2, 3, 1], [19, 16], false, -0.001),
      ],
    },
    { at: [4, 14, 7], role: "legBL", cubes: [c([-3, -1.01, -1], [4, 11, 4], [48, 21], true)] },
    { at: [-4, 14, 7], role: "legBR", cubes: [c([-1, -1.01, -1], [4, 11, 4], [48, 21])] },
    { at: [4, 14, -10], role: "legFL", cubes: [c([-3, -1.01, -1.9], [4, 11, 4], [48, 21], true)] },
    { at: [-4, 14, -10], role: "legFR", cubes: [c([-1, -1.01, -1.9], [4, 11, 4], [48, 21])] },
  ],
};

/** BatModel (32x32, the 1.20.3 model), wings spread. */
const bat: EntityModel = {
  texW: 32, texH: 32,
  parts: [
    {
      at: [0, 17, 0],
      cubes: [c([-1.5, 0, -1], [3, 5, 2], [0, 0])],
      children: [
        { at: [-1.5, 0, 0], cubes: [c([-2, -2, 0], [2, 7, 0], [12, 0])], children: [{ at: [-2, 0, 0], cubes: [c([-6, -2, 0], [6, 8, 0], [16, 0])] }] },
        { at: [1.5, 0, 0], cubes: [c([0, -2, 0], [2, 7, 0], [12, 7])], children: [{ at: [2, 0, 0], cubes: [c([0, -2, 0], [6, 8, 0], [16, 8])] }] },
        { at: [0, 5, 0], cubes: [c([-1.5, 0, 0], [3, 2, 0], [16, 16])] },
      ],
    },
    {
      at: [0, 17, 0],
      role: "head",
      cubes: [c([-2, -3, -1], [4, 3, 2], [0, 7])],
      children: [
        { at: [-1.5, -2, 0], cubes: [c([-2.5, -4, 0], [3, 5, 0], [1, 15])] },
        { at: [1.1, -3, 0], cubes: [c([-0.1, -3, 0], [3, 5, 0], [8, 15])] },
      ],
    },
  ],
};

/** TurtleModel (128x64). */
const turtle: EntityModel = {
  texW: 128, texH: 64,
  parts: [
    { at: [0, 19, -10], role: "head", cubes: [c([-3, -1, -3], [6, 5, 6], [3, 0])] },
    { at: [0, 11, -10], rot: [Math.PI / 2, 0, 0], cubes: [c([-9.5, 3, -10], [19, 20, 6], [7, 37]), c([-5.5, 3, -13], [11, 18, 3], [31, 1])] },
    { at: [-3.5, 22, 11], role: "legBR", cubes: [c([-2, 0, 0], [4, 1, 10], [1, 23])] },
    { at: [3.5, 22, 11], role: "legBL", cubes: [c([-2, 0, 0], [4, 1, 10], [1, 12])] },
    { at: [-5, 21, -4], role: "legFR", cubes: [c([-13, 0, -2], [13, 1, 5], [27, 30])] },
    { at: [5, 21, -4], role: "legFL", cubes: [c([0, 0, -2], [13, 1, 5], [27, 24])] },
  ],
};

/** AxolotlModel (64x64). */
const axolotl: EntityModel = {
  texW: 64, texH: 64,
  parts: [
    {
      at: [0, 20, 5],
      cubes: [c([-4, -2, -9], [8, 4, 10], [0, 11]), c([0, -3, -8], [0, 5, 9], [2, 17])],
      children: [
        {
          at: [0, 0, -9],
          role: "head",
          cubes: [c([-4, -3, -5], [8, 5, 5], [0, 1])],
          children: [
            { at: [0, -3, -1], cubes: [c([-4, -3, 0], [8, 3, 0], [3, 37])] },
            { at: [-4, 0, -1], cubes: [c([-3, -5, 0], [3, 7, 0], [0, 40])] },
            { at: [4, 0, -1], cubes: [c([0, -5, 0], [3, 7, 0], [11, 40])] },
          ],
        },
        { at: [-3.5, 1, -1], role: "legBR", cubes: [c([-1, 0, 0], [3, 5, 0], [2, 13])] },
        { at: [3.5, 1, -1], role: "legBL", cubes: [c([-2, 0, 0], [3, 5, 0], [2, 13])] },
        { at: [-3.5, 1, -8], role: "legFR", cubes: [c([-1, 0, 0], [3, 5, 0], [2, 13])] },
        { at: [3.5, 1, -8], role: "legFL", cubes: [c([-2, 0, 0], [3, 5, 0], [2, 13])] },
        { at: [0, 0, 1], role: "tail", cubes: [c([0, -3, 0], [0, 5, 12], [2, 19])] },
      ],
    },
  ],
};

/** ShulkerModel (64x64): base, lid (raised by peek) and head. */
export function shulkerModel(peek: number, age: number): EntityModel {
  const f1 = (0.5 + peek) * Math.PI;
  const bob = f1 > Math.PI ? Math.sin(age * 0.1) * 0.7 : 0;
  const lidY = 16 + Math.sin(f1) * 8 + bob;
  const f2 = -1 + Math.sin(f1);
  return {
    texW: 64, texH: 64,
    parts: [
      { at: [0, 24, 0], cubes: [c([-8, -8, -8], [16, 8, 16], [0, 28])] },
      { at: [0, lidY, 0], rot: [0, peek > 0.3 ? f2 * f2 * f2 * f2 * Math.PI * 0.125 : 0, 0], cubes: [c([-8, -16, -8], [16, 12, 16], [0, 0])] },
      { at: [0, 12, 0], role: "head", cubes: [c([-3, 0, -3], [6, 6, 6], [0, 52])] },
    ],
  };
}

/** BlazeModel (64x32): head and twelve rods circling in three rings (animated by age). */
export function blazeModel(age: number): EntityModel {
  const rods: Part[] = [];
  let f = age * Math.PI * -0.1;
  for (let i = 0; i < 4; i++, f++) rods.push({ at: [Math.cos(f) * 9, -2 + Math.cos((i * 2 + age) * 0.25), Math.sin(f) * 9], cubes: [c([0, 0, 0], [2, 8, 2], [0, 16])] });
  f = Math.PI / 4 + age * Math.PI * 0.03;
  for (let i = 4; i < 8; i++, f++) rods.push({ at: [Math.cos(f) * 7, 2 + Math.cos((i * 2 + age) * 0.25), Math.sin(f) * 7], cubes: [c([0, 0, 0], [2, 8, 2], [0, 16])] });
  f = 0.47123894 + age * Math.PI * -0.05;
  for (let i = 8; i < 12; i++, f++) rods.push({ at: [Math.cos(f) * 5, 11 + Math.cos((i * 1.5 + age) * 0.5), Math.sin(f) * 5], cubes: [c([0, 0, 0], [2, 8, 2], [0, 16])] });
  return { texW: 64, texH: 32, parts: [{ at: [0, 0, 0], role: "head", cubes: [c([-4, -4, -4], [8, 8, 8], [0, 0])] }, ...rods] };
}

const slime = (outer: boolean): EntityModel => ({
  texW: 64, texH: 32,
  parts: [{ at: [0, 0, 0], cubes: outer ? [c([-4, 16, -4], [8, 8, 8], [0, 0])] : [c([-3, 17, -3], [6, 6, 6], [0, 16]), c([-3.25, 18, -3.5], [2, 2, 2], [32, 0]), c([1.25, 18, -3.5], [2, 2, 2], [32, 4]), c([0, 21, -3.5], [1, 1, 1], [32, 8])] }],
});
const cod: EntityModel = {
  texW: 32, texH: 32,
  parts: [{ at: [0, 22, 0], role: "tail", cubes: [c([-1, -2, 0], [2, 4, 7], [0, 0]), c([-1, -2, -3], [2, 4, 3], [11, 0]), c([0, -2, 7], [0, 4, 4], [22, 3]), c([0, -3, 0], [0, 1, 6], [20, -6])] }],
};
const salmon: EntityModel = {
  texW: 32, texH: 32,
  parts: [{ at: [0, 20, 0], role: "tail", cubes: [c([-1.5, -2.5, 0], [3, 5, 8], [0, 0]), c([-1.5, -2.5, 8], [3, 5, 8], [0, 13]), c([-1, -2, -3], [2, 4, 3], [22, 0]), c([0, -2.5, 16], [0, 5, 6], [20, 10]), c([0, -4.5, 5], [0, 2, 3], [4, 2])] }],
};
const squid: EntityModel = {
  texW: 64, texH: 32,
  parts: [
    { at: [0, 8, 0], cubes: [c([-6, -8, -6], [12, 16, 12], [0, 0])] },
    ...Array.from({ length: 8 }, (_, i): Part => {
      const a = (i * Math.PI * 2) / 8;
      return { at: [Math.cos(a) * 5, 15, Math.sin(a) * 5], rot: [0, -a + Math.PI / 2, 0], role: "tail", cubes: [c([-1, 0, -1], [2, 18, 2], [48, 0])] };
    }),
  ],
};

export const MODELS: Record<string, EntityModel> = {
  player: humanoid({ tex: [64, 64], leftLimbs: "player" }),
  player_slim: humanoid({ tex: [64, 64], leftLimbs: "player", slim: true }),
  zombie: humanoid({ tex: [64, 64], leftLimbs: "mirror" }),
  biped32: humanoid({ tex: [64, 32], leftLimbs: "mirror", layers: false }),
  skeleton: humanoid({ tex: [64, 32], leftLimbs: "mirror", limb: 2, layers: false }),
  illager: humanoid({ tex: [64, 64], leftLimbs: "mirror", layers: false }),
  pig, cow, sheep, polar_bear: polarBear, chicken, creeper, spider, iron_golem: ironGolem, villager, enderman,
  slime: slime(false), slime_outer: slime(true), cod, salmon, squid,
  wolf, cat, horse, bat, turtle, axolotl, shulker: shulkerModel(0, 0), blaze: blazeModel(0),
  box: { texW: 16, texH: 16, parts: [] },
  // LeashKnotModel: one 6x8x6 cube (32x32 texture), hanging from the origin.
  lead_knot: { texW: 32, texH: 32, parts: [{ at: [0, 0, 0], cubes: [c([-3, -8, -3], [6, 8, 6], [0, 0])] }] },
};

// ---- Looks (model, texture, fallback colour, size) per entity type ------------------------------

export interface EntityLook {
  model: string;
  texture: string | null;
  color: [number, number, number];
  width: number;
  height: number;
  scale?: number;
  /** Texture size when it differs from the model's layout size (larger 26.x images). */
  tex?: [number, number];
  /** Second, outer model drawn translucent (slime shells). */
  outer?: { model: string; texture: string };
  /** The game's baby model (26.x has one per mob), drawn at full scale instead of a shrunk adult. */
  baby?: string;
}

const L = (model: string, texture: string | null, color: [number, number, number], width: number, height: number, scale?: number, outer?: EntityLook["outer"], tex?: [number, number]): EntityLook => ({ model, texture, color, width, height, scale, outer, tex });

export const LOOKS: Record<string, EntityLook> = {
  player: L("player", "player/wide/steve", [200, 160, 130], 0.6, 1.8),
  zombie: L("zombie", "zombie/zombie", [80, 140, 90], 0.6, 1.95),
  husk: L("zombie", "zombie/husk", [170, 150, 100], 0.6, 1.95, 1.0625),
  drowned: L("zombie", "zombie/drowned", [70, 150, 150], 0.6, 1.95),
  zombie_villager: L("villager", "zombie_villager/zombie_villager", [80, 140, 90], 0.6, 1.95),
  skeleton: L("skeleton", "skeleton/skeleton", [200, 200, 200], 0.6, 1.99),
  stray: L("skeleton", "skeleton/stray", [170, 190, 190], 0.6, 1.99),
  bogged: L("skeleton", "skeleton/bogged", [120, 140, 90], 0.6, 1.99),
  parched: L("skeleton", "skeleton/parched", [200, 180, 140], 0.6, 1.99),
  wither_skeleton: L("skeleton", "skeleton/wither_skeleton", [40, 40, 40], 0.7, 2.4, 1.2),
  creeper: L("creeper", "creeper/creeper", [80, 170, 70], 0.6, 1.7),
  spider: L("spider", "spider/spider", [70, 60, 50], 1.4, 0.9),
  cave_spider: L("spider", "spider/cave_spider", [40, 70, 80], 0.7, 0.5, 0.7),
  enderman: L("enderman", "enderman/enderman", [20, 20, 20], 0.6, 2.9),
  witch: L("villager", "witch/witch", [100, 80, 120], 0.6, 1.95, undefined, undefined, [64, 128]),
  pillager: L("illager", "illager/pillager", [110, 110, 110], 0.6, 1.95),
  vindicator: L("illager", "illager/vindicator", [110, 110, 110], 0.6, 1.95),
  evoker: L("illager", "illager/evoker", [60, 60, 60], 0.6, 1.95),
  illusioner: L("illager", "illager/illusioner", [60, 60, 120], 0.6, 1.95),
  villager: L("villager", "villager/villager", [150, 110, 80], 0.6, 1.95),
  wandering_trader: L("villager", "wandering_trader/wandering_trader", [60, 80, 150], 0.6, 1.95),
  piglin: L("box", "piglin/piglin", [220, 160, 140], 0.6, 1.95),
  piglin_brute: L("box", "piglin/piglin_brute", [200, 150, 120], 0.6, 1.95),
  zombified_piglin: L("box", "piglin/zombified_piglin", [200, 140, 120], 0.6, 1.95),
  iron_golem: L("iron_golem", "iron_golem/iron_golem", [200, 200, 190], 1.4, 2.7),
  pig: L("pig", "pig/pig_temperate", [240, 160, 160], 0.9, 0.9),
  cow: L("cow", "cow/cow_temperate", [90, 60, 40], 0.9, 1.4),
  mooshroom: L("cow", "cow/mooshroom_red", [170, 30, 30], 0.9, 1.4),
  sheep: L("sheep", "sheep/sheep", [230, 230, 230], 0.9, 1.3),
  polar_bear: L("polar_bear", "bear/polarbear", [240, 240, 240], 1.4, 1.4),
  chicken: L("chicken", "chicken/chicken_temperate", [240, 240, 240], 0.4, 0.7),
  slime: L("slime", "slime/slime", [110, 200, 90], 1, 1, 2, { model: "slime_outer", texture: "slime/slime" }),
  // Magma cubes and piglins use the game's models (registered from the JAR's layers; see layerModels.ts).
  magma_cube: L("box", "slime/magmacube", [120, 30, 10], 0.52, 0.52),
  // Sulfur cube textures (128x128) use a layout not known here yet: drawn as a tinted cube.
  sulfur_cube: L("box", null, [220, 210, 60], 1, 1),
  squid: L("squid", "squid/squid", [40, 60, 110], 0.8, 0.8),
  glow_squid: L("squid", "squid/glow_squid", [40, 140, 140], 0.8, 0.8),
  cod: L("cod", "fish/cod", [170, 140, 100], 0.5, 0.3),
  salmon: L("salmon", "fish/salmon", [170, 60, 50], 0.7, 0.4),
  bat: L("bat", "bat/bat", [60, 50, 40], 0.5, 0.9),
  rabbit: L("box", null, [140, 110, 80], 0.4, 0.5),
  tropical_fish: L("box", null, [230, 140, 40], 0.5, 0.4),
  turtle: L("turtle", "turtle/turtle", [70, 130, 60], 1.2, 0.4),
  horse: L("horse", "horse/horse_brown", [130, 90, 50], 1.4, 1.6, 1.1),
  zombie_horse: L("horse", "horse/horse_zombie", [70, 110, 70], 1.4, 1.6, 1.1),
  skeleton_horse: L("horse", "horse/horse_skeleton", [200, 200, 200], 1.4, 1.6, 1.1),
  donkey: L("horse", "horse/donkey", [120, 100, 80], 1.4, 1.5, 0.87),
  mule: L("horse", "horse/mule", [110, 80, 60], 1.4, 1.6, 0.92),
  wolf: L("wolf", "wolf/wolf", [200, 200, 200], 0.6, 0.85),
  cat: L("box", "cat/cat_tabby", [210, 140, 60], 0.6, 0.7),
  ocelot: L("box", "cat/ocelot", [210, 170, 60], 0.6, 0.7),
  axolotl: L("axolotl", "axolotl/axolotl_lucy", [240, 150, 180], 0.75, 0.42),
  shulker: L("shulker", "shulker/shulker", [150, 100, 150], 1, 1),
  blaze: L("blaze", "blaze/blaze", [220, 160, 40], 0.6, 1.8),
  fox: L("box", null, [220, 120, 40], 0.6, 0.7),
  chest_minecart: L("box", null, [110, 110, 120], 0.98, 0.7),
  minecart: L("box", null, [110, 110, 120], 0.98, 0.7),
  leash_knot: L("lead_knot", "lead_knot/lead_knot", [150, 120, 80], 0.375, 0.5),
  armor_stand: L("box", null, [160, 130, 90], 0.5, 1.975),
};

/** Look for an entity type: known look, or a neutral box of a generic size. */
export function lookFor(type: string): EntityLook {
  return LOOKS[type] ?? L("box", null, [150, 150, 150], 0.6, 1);
}

/** Entities not drawn as mobs: items, frames and paintings are drawn by the scene; markers never. */
export const NOT_DRAWN = new Set(["item", "item_frame", "glow_item_frame", "painting", "experience_orb", "marker", "interaction", "area_effect_cloud", "lightning_bolt", "block_display", "item_display", "text_display", "ominous_item_spawner"]);

// ---- Mesh building ------------------------------------------------------------------------------

/** Vertex layout: x y z (blocks, entity-local), u v (0..1), shade. 6 floats. */
export const ENTITY_FLOATS = 6;

export type Pose = Partial<Record<Role, [number, number, number]>> & {
  /** Pivot overrides (model pixels), e.g. crouching moves the legs back and the head down. */
  at?: Partial<Record<Role, [number, number, number]>>;
};

type V3 = [number, number, number];
/** Rotation Z·Y·X applied to v (x first), like PoseStack.mulPose(rotationZYX). */
function rotZYX(v: V3, r: V3): V3 {
  let [x, y, z] = v;
  if (r[0]) { const cs = Math.cos(r[0]), sn = Math.sin(r[0]); [y, z] = [y * cs - z * sn, y * sn + z * cs]; }
  if (r[1]) { const cs = Math.cos(r[1]), sn = Math.sin(r[1]); [x, z] = [x * cs + z * sn, -x * sn + z * cs]; }
  if (r[2]) { const cs = Math.cos(r[2]), sn = Math.sin(r[2]); [x, y] = [x * cs - y * sn, x * sn + y * cs]; }
  return [x, y, z];
}

/** Face shading by world-ish direction (top bright, sides dimmer). */
const SHADE = { down: 0.5, up: 1, north: 0.8, south: 0.8, west: 0.6, east: 0.6 };

/**
 * Appends one cube's 6 faces as triangles. Corner and UV assignment follow the standard cube
 * builder: each face's 4 corners get (u2,v1), (u1,v1), (u1,v2), (u2,v2).
 */
function pushCube(out: number[], cube: Cube, xf: (p: V3) => V3, texW: number, texH: number, uvOverride?: [number, number, number, number], only?: (face: number) => boolean): void {
  const g = cube.grow ?? 0;
  const gx = typeof g === "number" ? g : g[0], gy = typeof g === "number" ? g : g[1], gz = typeof g === "number" ? g : g[2];
  if (cube.ts) {
    texW *= cube.ts[0];
    texH *= cube.ts[1];
  }
  if (cube.faces && !only) {
    const faces = cube.faces;
    only = (f) => faces.includes(f);
  }
  let x0 = cube.o[0] - gx, x1 = cube.o[0] + cube.s[0] + gx;
  const y0 = cube.o[1] - gy, y1 = cube.o[1] + cube.s[1] + gy;
  const z0 = cube.o[2] - gz, z1 = cube.o[2] + cube.s[2] + gz;
  if (cube.mirror) [x0, x1] = [x1, x0];
  const A: V3 = [x0, y0, z0], B: V3 = [x1, y0, z0], C: V3 = [x1, y1, z0], D: V3 = [x0, y1, z0];
  const E: V3 = [x0, y0, z1], F: V3 = [x1, y0, z1], G: V3 = [x1, y1, z1], H: V3 = [x0, y1, z1];
  const [w, h, d] = cube.s.map((n) => Math.floor(n)) as V3;
  const u = cube.uv[0], v = cube.uv[1];
  const j = u, k = u + d, l = u + d + w, m = u + d + w + w, n = u + d + w + d, o = u + d + w + d + w;
  const p = v, q = v + d, r = v + d + h;
  const faces: Array<[V3[], number, number, number, number, number]> = [
    [[F, E, A, B], k, p, l, q, SHADE.up], // model "down" (y min) is the visual top
    [[C, D, H, G], l, q, m, p, SHADE.down],
    [[A, E, H, D], j, q, k, r, SHADE.west],
    [[B, A, D, C], k, q, l, r, SHADE.north],
    [[F, B, C, G], l, q, n, r, SHADE.east],
    [[E, F, G, H], n, q, o, r, SHADE.south],
  ];
  for (let fi = 0; fi < faces.length; fi++) {
    if (only && !only(fi)) continue;
    const [vs, u1, v1, u2, v2, shade] = faces[fi];
    const uv: Array<[number, number]> = uvOverride
      ? [[uvOverride[2], uvOverride[1]], [uvOverride[0], uvOverride[1]], [uvOverride[0], uvOverride[3]], [uvOverride[2], uvOverride[3]]]
      : [[u2 / texW, v1 / texH], [u1 / texW, v1 / texH], [u1 / texW, v2 / texH], [u2 / texW, v2 / texH]];
    const pts = vs.map(xf);
    for (const i of [0, 1, 2, 0, 2, 3]) out.push(pts[i][0], pts[i][1], pts[i][2], uv[i][0], uv[i][1], shade);
  }
}

/** Model space (pixels, y down) → entity-local blocks (y up, feet at 0), like the renderer's scale(-1,-1,1). */
const toLocal = (p: V3, s: number): V3 => [(-p[0] / 16) * s, (24 - p[1]) / 16 * s, (p[2] / 16) * s];

function pushPart(out: number[], part: Part, pose: Pose, model: EntityModel, s: number, parent: (p: V3) => V3, tex: [number, number]): void {
  const extra = part.role ? pose[part.role] : undefined;
  const r: V3 = [(part.rot?.[0] ?? 0) + (extra?.[0] ?? 0), (part.rot?.[1] ?? 0) + (extra?.[1] ?? 0), (part.rot?.[2] ?? 0) + (extra?.[2] ?? 0)];
  const xf = (p: V3): V3 => {
    const q = rotZYX(p, r);
    const at = (part.role && pose.at?.[part.role]) || part.at;
    return parent([q[0] + at[0], q[1] + at[1], q[2] + at[2]]);
  };
  for (const cube of part.cubes) pushCube(out, cube, xf, tex[0], tex[1]);
  for (const ch of part.children ?? []) pushPart(out, ch, pose, model, s, xf, tex);
}

/**
 * Reference builder (closures per vertex). Kept for tests: buildModel must match it exactly.
 * @internal
 */
export function buildModelReference(model: EntityModel, pose: Pose = {}, look?: EntityLook): number[] {
  const out: number[] = [];
  const s = look?.scale ?? 1;
  if (model.parts.length === 0 && look) {
    const w = look.width * 16, h = look.height * 16;
    pushCube(out, { o: [-w / 2, 24 - h, -w / 2], s: [w, h, w], uv: [0, 0] }, (p) => toLocal(p, 1), 1, 1, [0, 0, 1, 1]);
    return out;
  }
  const tex: [number, number] = look?.tex ?? [model.texW, model.texH];
  for (const p of model.parts) pushPart(out, p, pose, model, s, (q) => toLocal(q, s), tex);
  return out;
}

// ---- Fast model building ---------------------------------------------------------------------
// The per-frame cost of entities was dominated by building models vertex by vertex through nested
// closures. Instead, each part's cubes are built once in the part's own space ("rest" vertices,
// cached per model and texture size), and every frame only one 3x4 matrix per part is composed
// (parent · translate(pivot) · Rz · Ry · Rx, the same order as rotZYX) and applied.

interface RestPart {
  part: Part;
  /** Cube vertices relative to the part pivot (pixels), ENTITY_FLOATS each. */
  verts: Float32Array;
  children: RestPart[];
}

const restCache = new WeakMap<EntityModel, Map<string, { parts: RestPart[]; floats: number }>>();

function restOf(model: EntityModel, tex: [number, number]): { parts: RestPart[]; floats: number } {
  const key = `${tex[0]}x${tex[1]}`;
  let byTex = restCache.get(model);
  if (!byTex) restCache.set(model, (byTex = new Map()));
  let r = byTex.get(key);
  if (r) return r;
  let floats = 0;
  const build = (part: Part): RestPart => {
    const out: number[] = [];
    for (const cube of part.cubes) pushCube(out, cube, (p) => p, tex[0], tex[1]);
    floats += out.length;
    return { part, verts: new Float32Array(out), children: (part.children ?? []).map(build) };
  };
  r = { parts: model.parts.map(build), floats };
  byTex.set(key, r);
  return r;
}

/** m = a · b for 3x4 affine matrices stored row-major [r00 r01 r02 t0, r10 ... , r20 ... t2]. */
function mul34(a: Float64Array, b: Float64Array, out: Float64Array): void {
  for (let i = 0; i < 3; i++) {
    const a0 = a[i * 4], a1 = a[i * 4 + 1], a2 = a[i * 4 + 2], a3 = a[i * 4 + 3];
    out[i * 4] = a0 * b[0] + a1 * b[4] + a2 * b[8];
    out[i * 4 + 1] = a0 * b[1] + a1 * b[5] + a2 * b[9];
    out[i * 4 + 2] = a0 * b[2] + a1 * b[6] + a2 * b[10];
    out[i * 4 + 3] = a0 * b[3] + a1 * b[7] + a2 * b[11] + a3;
  }
}

/** translate(at) · Rz(r2) · Ry(r1) · Rx(r0) · scale(sc). */
function partMatrix(at: readonly number[], r0: number, r1: number, r2: number, out: Float64Array, sc?: readonly number[]): void {
  const cx = Math.cos(r0), sx = Math.sin(r0), cy = Math.cos(r1), sy = Math.sin(r1), cz = Math.cos(r2), sz = Math.sin(r2);
  const kx = sc?.[0] ?? 1, ky = sc?.[1] ?? 1, kz = sc?.[2] ?? 1;
  // Rz·Ry·Rx, columns scaled.
  out[0] = cz * cy * kx; out[1] = (cz * sy * sx - sz * cx) * ky; out[2] = (cz * sy * cx + sz * sx) * kz; out[3] = at[0];
  out[4] = sz * cy * kx; out[5] = (sz * sy * sx + cz * cx) * ky; out[6] = (sz * sy * cx - cz * sx) * kz; out[7] = at[1];
  out[8] = -sy * kx; out[9] = cy * sx * ky; out[10] = cy * cx * kz; out[11] = at[2];
}

function emitPart(rp: RestPart, parent: Float64Array, pose: Pose, out: Float32Array, at: { o: number }): void {
  const part = rp.part;
  const extra = part.role ? pose[part.role] : undefined;
  const pivot = (part.role && pose.at?.[part.role]) || part.at;
  const local = new Float64Array(12);
  partMatrix(pivot, (part.rot?.[0] ?? 0) + (extra?.[0] ?? 0), (part.rot?.[1] ?? 0) + (extra?.[1] ?? 0), (part.rot?.[2] ?? 0) + (extra?.[2] ?? 0), local, part.scale);
  const m = new Float64Array(12);
  mul34(parent, local, m);
  const v = rp.verts;
  let o = at.o;
  for (let i = 0; i < v.length; i += ENTITY_FLOATS) {
    const x = v[i], y = v[i + 1], z = v[i + 2];
    out[o] = m[0] * x + m[1] * y + m[2] * z + m[3];
    out[o + 1] = m[4] * x + m[5] * y + m[6] * z + m[7];
    out[o + 2] = m[8] * x + m[9] * y + m[10] * z + m[11];
    out[o + 3] = v[i + 3];
    out[o + 4] = v[i + 4];
    out[o + 5] = v[i + 5];
    o += ENTITY_FLOATS;
  }
  at.o = o;
  for (const ch of rp.children) emitPart(ch, m, pose, out, at);
}

/** Builds the vertices of a model in a pose (entity-local blocks, facing -z). */
export function buildModel(model: EntityModel, pose: Pose = {}, look?: EntityLook): Float32Array {
  if (model.parts.length === 0) return new Float32Array(buildModelReference(model, pose, look));
  const s = look?.scale ?? 1;
  const tex: [number, number] = look?.tex ?? [model.texW, model.texH];
  const rest = restOf(model, tex);
  const out = new Float32Array(rest.floats);
  // Model space (pixels, y down) → entity-local blocks (y up, feet at 0): see toLocal.
  const k = s / 16;
  const root = new Float64Array([-k, 0, 0, 0, 0, -k, 0, 24 * k, 0, 0, k, 0]);
  const at = { o: 0 };
  for (const rp of rest.parts) emitPart(rp, root, pose, out, at);
  return out;
}

/** Item cube / flat sprite in entity-local blocks (1 block wide, centred, from y 0). */
export function itemShape(flat: boolean): Float32Array {
  const out: number[] = [];
  const cube: Cube = flat ? { o: [-8, 8, -0.5], s: [16, 16, 1], uv: [0, 0] } : { o: [-8, 8, -8], s: [16, 16, 16], uv: [0, 0] };
  pushCube(out, cube, (p) => toLocal(p, 1), 1, 1, [0, 0, 1, 1]);
  return new Float32Array(out);
}

/** First-person right arm (player skin), hanging from y 0, in view-space blocks. */
export function firstPersonArm(slim: boolean): Float32Array {
  const out: number[] = [];
  const w = slim ? 3 : 4;
  pushCube(out, { o: [-w + 1, -2, -2], s: [w, 12, 4], uv: [40, 16] }, (p) => [-p[0] / 16, -p[1] / 16, p[2] / 16], 64, 64);
  return new Float32Array(out);
}

/** Walk and look animation: legs and arms swing with walk distance, head follows the look. */
/**
 * Walk pose like HumanoidModel/QuadrupedModel.setupAnim: legs cos(limb * 0.6662) * 1.4 * amount,
 * arms cos(...) * 2 * amount * 0.5, and the idle arm bob (AnimationUtils.bobArms).
 */
export function poseFor(walkDist: number, walkSpeed: number, headYawRel: number, pitch: number, age: number, opts: { armsForward?: boolean } = {}): Pose {
  const phase = walkDist * 0.6662;
  const amount = Math.min(1, walkSpeed);
  const a = Math.cos(phase) * 1.4 * amount;
  const b = Math.cos(phase + Math.PI) * 1.4 * amount;
  const armA = Math.cos(phase) * amount, armB = Math.cos(phase + Math.PI) * amount;
  const armBase = opts.armsForward ? -Math.PI / 2 : 0;
  const bobZ = Math.cos(age * 0.09) * 0.05 + 0.05, bobX = Math.sin(age * 0.067) * 0.05;
  return {
    head: [(pitch * Math.PI) / 180, (headYawRel * Math.PI) / 180, 0],
    armR: [armBase + (opts.armsForward ? 0 : armB) + bobX, 0, bobZ],
    armL: [armBase + (opts.armsForward ? 0 : armA) - bobX, 0, -bobZ],
    legR: [a, 0, 0],
    legL: [b, 0, 0],
    legFR: [a, 0, 0],
    legBL: [a, 0, 0],
    legFL: [b, 0, 0],
    legBR: [b, 0, 0],
    wingR: [0, 0, walkSpeed > 0.05 ? Math.sin(age * 1.2) * 0.6 : 0],
    wingL: [0, 0, walkSpeed > 0.05 ? -Math.sin(age * 1.2) * 0.6 : 0],
    tail: [0, Math.sin(age * 0.3) * 0.2, 0],
  };
}

/** Vanilla-style default skin choice by UUID (UUID.hashCode mod skin count). */
export const DEFAULT_SKINS = ["slim/alex", "slim/ari", "slim/efe", "slim/kai", "slim/makena", "slim/noor", "slim/steve", "slim/sunny", "slim/zuri", "wide/alex", "wide/ari", "wide/efe", "wide/kai", "wide/makena", "wide/noor", "wide/steve", "wide/sunny", "wide/zuri"];
export function defaultSkin(uuid: string): { texture: string; slim: boolean } {
  const hex = uuid.replace(/-/g, "").padStart(32, "0");
  const hi = BigInt.asIntN(64, BigInt(`0x${hex.slice(0, 16)}`));
  const lo = BigInt.asIntN(64, BigInt(`0x${hex.slice(16)}`));
  const x = hi ^ lo;
  const h = Number(BigInt.asIntN(32, (x >> 32n) ^ x));
  const i = ((h % DEFAULT_SKINS.length) + DEFAULT_SKINS.length) % DEFAULT_SKINS.length;
  return { texture: `player/${DEFAULT_SKINS[i]}`, slim: DEFAULT_SKINS[i].startsWith("slim") };
}

/**
 * The two parts of a panel: the front face (the picture) and the rest (sides and back), so the
 * sides can use another texture (painting back, frame wood) instead of a stretched picture.
 */
export function panelParts(w: number, h: number, depth = 1 / 16): { front: Float32Array; rest: Float32Array } {
  const W = w * 16, H = h * 16, D = depth * 16;
  const cube = { o: [-W / 2, 24 - H / 2, -D / 2] as V3, s: [W, H, D] as V3, uv: [0, 0] as [number, number] };
  const front: number[] = [], rest: number[] = [];
  pushCube(front, cube, (p) => toLocal(p, 1), 1, 1, [0, 0, 1, 1], (f) => f === 3);
  pushCube(rest, cube, (p) => toLocal(p, 1), 1, 1, [0, 0, 1, 1], (f) => f !== 3);
  return { front: new Float32Array(front), rest: new Float32Array(rest) };
}

/** Flat panel w×h blocks, `depth` thick, centred on the origin, facing -z (paintings, frames). */
export function panel(w: number, h: number, depth = 1 / 16): Float32Array {
  const out: number[] = [];
  const W = w * 16, H = h * 16, D = depth * 16;
  pushCube(out, { o: [-W / 2, 24 - H / 2, -D / 2], s: [W, H, D], uv: [0, 0] }, (p) => toLocal(p, 1), 1, 1, [0, 0, 1, 1]);
  return new Float32Array(out);
}

// ---- Armour, sheep wool, llama ---------------------------------------------------------------

/**
 * Armour layer models (64x32 equipment textures) on the humanoid pivots: helmet and chestplate
 * grow cubes by 1 px, leggings by 0.5 px (separate texture), boots by 1 px.
 */
export function armorModel(slot: "head" | "chest" | "legs" | "feet"): EntityModel {
  const g = slot === "legs" ? 0.5 : 1;
  const parts: Part[] = [];
  if (slot === "head") parts.push({ at: [0, 0, 0], role: "head", cubes: [c([-4, -8, -4], [8, 8, 8], [0, 0], false, g)] });
  if (slot === "chest" || slot === "legs") parts.push({ at: [0, 0, 0], cubes: [c([-4, 0, -2], [8, 12, 4], [16, 16], false, g)] });
  if (slot === "chest") {
    parts.push({ at: [-5, 2, 0], role: "armR", cubes: [c([-3, -2, -2], [4, 12, 4], [40, 16], false, g)] });
    parts.push({ at: [5, 2, 0], role: "armL", cubes: [c([-1, -2, -2], [4, 12, 4], [40, 16], true, g)] });
  }
  if (slot === "legs" || slot === "feet") {
    parts.push({ at: [-1.9, 12, 0], role: "legR", cubes: [c([-2, 0, -2], [4, 12, 4], [0, 16], false, g)] });
    parts.push({ at: [1.9, 12, 0], role: "legL", cubes: [c([-2, 0, -2], [4, 12, 4], [0, 16], true, g)] });
  }
  return { texW: 64, texH: 32, parts };
}

/** Sheep wool layer (sheep_wool.png), drawn over the sheep unless it is sheared. */
MODELS.sheep_wool = {
  texW: 64, texH: 32,
  parts: [
    { at: [0, 6, -8], role: "head", cubes: [c([-3, -4, -4], [6, 6, 6], [0, 0], false, 0.6)] },
    { at: [0, 5, 2], rot: [Math.PI / 2, 0, 0], cubes: [c([-4, -10, -7], [8, 16, 6], [28, 8], false, 1.75)] },
    { at: [-3, 12, 7], role: "legBR", cubes: [c([-2, 0, -2], [4, 6, 4], [0, 16], false, 0.5)] },
    { at: [3, 12, 7], role: "legBL", cubes: [c([-2, 0, -2], [4, 6, 4], [0, 16], false, 0.5)] },
    { at: [-3, 12, -5], role: "legFR", cubes: [c([-2, 0, -2], [4, 6, 4], [0, 16], false, 0.5)] },
    { at: [3, 12, -5], role: "legFL", cubes: [c([-2, 0, -2], [4, 6, 4], [0, 16], false, 0.5)] },
  ],
};

MODELS.llama = {
  texW: 128, texH: 64,
  parts: [
    { at: [0, 7, -6], role: "head", cubes: [c([-2, -14, -10], [4, 4, 9], [0, 0]), c([-4, -16, -6], [8, 18, 6], [0, 14]), c([-4, -19, -4], [3, 3, 2], [17, 0]), c([1, -19, -4], [3, 3, 2], [17, 0])] },
    { at: [0, 5, 2], rot: [Math.PI / 2, 0, 0], cubes: [c([-6, -10, -7], [12, 18, 10], [29, 0])] },
    { at: [-3.5, 10, 6], role: "legBR", cubes: [c([-2, 0, -2], [4, 14, 4], [29, 29])] },
    { at: [3.5, 10, 6], role: "legBL", cubes: [c([-2, 0, -2], [4, 14, 4], [29, 29])] },
    { at: [-3.5, 10, -5], role: "legFR", cubes: [c([-2, 0, -2], [4, 14, 4], [29, 29])] },
    { at: [3.5, 10, -5], role: "legFL", cubes: [c([-2, 0, -2], [4, 14, 4], [29, 29])] },
  ],
};
LOOKS.llama = { model: "llama", texture: "llama/llama_creamy", color: [200, 180, 140], width: 0.9, height: 1.87 };
LOOKS.trader_llama = { model: "llama", texture: "llama/llama_creamy", color: [200, 180, 140], width: 0.9, height: 1.87 };

/** Dye colours (DyeColor texture diffuse colours), index = colour id. */
export const DYE_RGB: Array<[number, number, number]> = [
  [0xf9, 0xff, 0xfe], [0xf9, 0x80, 0x1d], [0xc7, 0x4e, 0xbd], [0x3a, 0xb3, 0xda], [0xfe, 0xd8, 0x3d], [0x80, 0xc7, 0x1f],
  [0xf3, 0x8b, 0xaa], [0x47, 0x4f, 0x52], [0x9d, 0x9d, 0x97], [0x16, 0x9c, 0x9c], [0x89, 0x32, 0xb8], [0x3c, 0x44, 0xaa],
  [0x83, 0x54, 0x32], [0x5e, 0x7c, 0x16], [0xb0, 0x2e, 0x26], [0x1d, 0x1d, 0x21],
];

/**
 * 3D item model from a 16x16 icon, like the game's generated item models: every opaque pixel is
 * a 1/16 square on the front and back (z = ±1/32), plus edge faces where it borders transparency.
 * Unit-model space: x 0..1 left to right, y 0..1 bottom to top, centred on z = 0.5 - shifted so
 * the model is centred at the origin (x -0.5..0.5, y -0.5..0.5).
 */
export function extrudedItem(px: Uint8ClampedArray | Uint8Array): Float32Array {
  const out: number[] = [];
  const solid = (x: number, y: number) => x >= 0 && y >= 0 && x < 16 && y < 16 && px[(y * 16 + x) * 4 + 3] > 16;
  const z0 = -1 / 32, z1 = 1 / 32;
  const quad = (a: V3, b: V3, cc: V3, d: V3, u: number, v: number, shade: number) => {
    for (const p of [a, b, cc, a, cc, d]) out.push(p[0], p[1], p[2], u, v, shade);
  };
  for (let y = 0; y < 16; y++)
    for (let x = 0; x < 16; x++) {
      if (!solid(x, y)) continue;
      const u = (x + 0.5) / 16, v = (y + 0.5) / 16;
      const X0 = x / 16 - 0.5, X1 = (x + 1) / 16 - 0.5;
      const Y1 = 0.5 - y / 16, Y0 = 0.5 - (y + 1) / 16;
      quad([X0, Y0, z1], [X1, Y0, z1], [X1, Y1, z1], [X0, Y1, z1], u, v, 1);
      quad([X1, Y0, z0], [X0, Y0, z0], [X0, Y1, z0], [X1, Y1, z0], u, v, 0.8);
      if (!solid(x - 1, y)) quad([X0, Y0, z0], [X0, Y0, z1], [X0, Y1, z1], [X0, Y1, z0], u, v, 0.6);
      if (!solid(x + 1, y)) quad([X1, Y0, z1], [X1, Y0, z0], [X1, Y1, z0], [X1, Y1, z1], u, v, 0.6);
      if (!solid(x, y - 1)) quad([X0, Y1, z1], [X1, Y1, z1], [X1, Y1, z0], [X0, Y1, z0], u, v, 1);
      if (!solid(x, y + 1)) quad([X0, Y0, z0], [X1, Y0, z0], [X1, Y0, z1], [X0, Y0, z1], u, v, 0.5);
    }
  return new Float32Array(out);
}

/** Unit cube centred on the origin (held and dropped blocks), whole texture on each face. */
export function centredCube(): Float32Array {
  const v = itemShape(false);
  for (let i = 1; i < v.length; i += ENTITY_FLOATS) v[i] -= 0.5;
  return v;
}

/** First-person right arm vertices in the hand's model space (pixels / 16, no flip), for vanilla transforms. */
export function armModelSpace(slim: boolean): Float32Array {
  const out: number[] = [];
  const w = slim ? 3 : 4;
  const pivot: V3 = [-5, slim ? 2.5 : 2, 0];
  pushCube(out, { o: [slim ? -2 : -3, -2, -2], s: [w, 12, 4], uv: [40, 16] }, (p) => [(p[0] + pivot[0]) / 16, (p[1] + pivot[1]) / 16, (p[2] + pivot[2]) / 16], 64, 64);
  return new Float32Array(out);
}

/**
 * Item-model boxes for a block item (1/16 units): fences and walls in their inventory form, other
 * box-shaped blocks as their default state, plain cubes as a full box.
 */
export function inventoryBoxes(block: string, defaultBoxes: ReadonlyArray<readonly number[]>): Array<readonly number[]> {
  if (block.endsWith("_fence") || block === "nether_brick_fence") return [[6, 0, 0, 10, 16, 4], [6, 0, 12, 10, 16, 16], [7, 13, 0, 9, 15, 16], [7, 5, 0, 9, 7, 16]];
  if (block.endsWith("_wall")) return [[4, 0, 4, 12, 16, 12], [5, 0, 0, 11, 13, 16]];
  if (block.endsWith("_fence_gate")) return [[0, 5, 7, 2, 16, 9], [14, 5, 7, 16, 16, 9], [2, 6, 7, 14, 9, 9], [2, 12, 7, 14, 15, 9]];
  if (block.endsWith("_button")) return [[5, 6, 6, 11, 10, 10]];
  if (block.endsWith("_pressure_plate")) return [[1, 6, 1, 15, 7, 15]];
  return defaultBoxes.length ? [...defaultBoxes] : [[0, 0, 0, 16, 16, 16]];
}

/**
 * Mesh of block boxes (1/16 units) centred on the origin, textured block-relative like the world
 * mesher. With `atlas`, each face samples its own tile of a 6-tile strip in the order of
 * ATLAS_FACES (up, down, north, south, west, east) so every side gets its own texture.
 */
export const ATLAS_FACES = [3, 2, 4, 5, 0, 1] as const;
export function boxesMesh(boxes: ReadonlyArray<readonly number[]>, atlas = false): Float32Array {
  const out: number[] = [];
  for (const b of boxes) {
    const [x0, y0, z0, x1, y1, z1] = b.map((v) => v / 16);
    const P = (x: number, y: number, z: number): V3 => [x - 0.5, y - 0.5, z - 0.5];
    // [corners, uv per corner (block-relative), shade]
    const faces: Array<[V3[], Array<[number, number]>, number]> = [
      [[P(x0, y1, z0), P(x1, y1, z0), P(x1, y1, z1), P(x0, y1, z1)], [[x0, z0], [x1, z0], [x1, z1], [x0, z1]], 1],
      [[P(x0, y0, z1), P(x1, y0, z1), P(x1, y0, z0), P(x0, y0, z0)], [[x0, z1], [x1, z1], [x1, z0], [x0, z0]], 0.5],
      [[P(x1, y1, z0), P(x0, y1, z0), P(x0, y0, z0), P(x1, y0, z0)], [[1 - x1, 1 - y1], [1 - x0, 1 - y1], [1 - x0, 1 - y0], [1 - x1, 1 - y0]], 0.8],
      [[P(x0, y1, z1), P(x1, y1, z1), P(x1, y0, z1), P(x0, y0, z1)], [[x0, 1 - y1], [x1, 1 - y1], [x1, 1 - y0], [x0, 1 - y0]], 0.8],
      [[P(x0, y1, z0), P(x0, y1, z1), P(x0, y0, z1), P(x0, y0, z0)], [[z0, 1 - y1], [z1, 1 - y1], [z1, 1 - y0], [z0, 1 - y0]], 0.6],
      [[P(x1, y1, z1), P(x1, y1, z0), P(x1, y0, z0), P(x1, y0, z1)], [[1 - z1, 1 - y1], [1 - z0, 1 - y1], [1 - z0, 1 - y0], [1 - z1, 1 - y0]], 0.6],
    ];
    faces.forEach(([pts, uv, shade], tile) => {
      for (const i of [0, 1, 2, 0, 2, 3]) {
        const u = atlas ? (tile + Math.min(0.999, Math.max(0.001, uv[i][0]))) / 6 : uv[i][0];
        out.push(pts[i][0], pts[i][1], pts[i][2], u, uv[i][1], shade);
      }
    });
  }
  return new Float32Array(out);
}
