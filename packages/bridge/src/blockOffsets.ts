/**
 * Random render offsets of blocks (flowers, grass, bamboo, dripstone, ...), read from the game's
 * classes in the player's JAR at import time:
 *   - Blocks.<clinit> builds each block's properties inline; an `.offsetType(OffsetType.XZ|XYZ)`
 *     call belongs to the block stored by the next `putstatic Blocks.<NAME>`.
 *   - Maximum offsets: BlockBehaviour.getMaxHorizontalOffset / getMaxVerticalOffset (constants),
 *     overridden by SmallDripleafBlock (vertical) and SpeleothemBlock (horizontal, computed from
 *     its shape: 0.125 in 26.3; read when it is a constant).
 * Result: block name -> [type (1 XZ, 2 XYZ), maxHorizontal, maxVertical].
 */
import { parseClass, refOf, type ClassFile } from "./jvm/classfile";
import { OP_NAMES, insnLength } from "./jvm/opcodes";

/** A method that just returns a float constant (ldc / fconst), or null. */
function floatConstant(cf: ClassFile | null, method: string): number | null {
  const m = cf?.methods.find((x) => x.name === method && x.code);
  if (!m?.code) return null;
  const op = OP_NAMES[m.code[0]];
  if (op === "ldc" || op === "ldc_w") {
    const k = cf!.pool[op === "ldc" ? m.code[1] : (m.code[1] << 8) | m.code[2]];
    return k && k.tag === "float" ? k.value : null;
  }
  if (op?.startsWith("fconst_")) return Number(op.slice(-1));
  return null;
}

export function extractBlockOffsets(load: (cls: string) => Uint8Array | null): Record<string, [number, number, number]> {
  const cls = (n: string) => {
    const b = load(n);
    return b ? parseClass(b) : null;
  };
  const blocks = cls("net/minecraft/world/level/block/Blocks");
  const init = blocks?.methods.find((m) => m.name === "<clinit>")?.code;
  if (!blocks || !init) return {};
  const base = cls("net/minecraft/world/level/block/state/BlockBehaviour");
  const maxH = floatConstant(base, "getMaxHorizontalOffset") ?? 0.25;
  const maxV = floatConstant(base, "getMaxVerticalOffset") ?? 0.2;
  const dripleafV = floatConstant(cls("net/minecraft/world/level/block/SmallDripleafBlock"), "getMaxVerticalOffset") ?? maxV;
  const speleothemH = floatConstant(cls("net/minecraft/world/level/block/SpeleothemBlock"), "getMaxHorizontalOffset") ?? 0.125;

  const out: Record<string, [number, number, number]> = {};
  let pending = 0;
  for (let pc = 0; pc < init.length; pc += insnLength(init, pc)) {
    const op = OP_NAMES[init[pc]];
    if (op !== "getstatic" && op !== "putstatic") continue;
    const r = refOf(blocks, (init[pc + 1] << 8) | init[pc + 2]);
    if (op === "getstatic" && r.owner.endsWith("BlockBehaviour$OffsetType")) pending = r.name === "XZ" ? 1 : r.name === "XYZ" ? 2 : 0;
    else if (op === "putstatic" && pending && r.owner === "net/minecraft/world/level/block/Blocks") {
      const name = r.name.toLowerCase();
      const h = name === "pointed_dripstone" || name === "sulfur_spike" ? speleothemH : maxH;
      const v = name === "small_dripleaf" ? dripleafV : maxV;
      out[name] = [pending, h, v];
      pending = 0;
    }
  }
  return out;
}
