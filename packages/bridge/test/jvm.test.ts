import { describe, expect, it } from "vitest";
import { parseClass } from "../src/jvm/classfile";
import { Jvm, NList } from "../src/jvm/interp";
import { insnLength } from "../src/jvm/opcodes";

/**
 * Assembles a minimal class file by hand (no Java compiler needed):
 *   class T {
 *     static int f(int n) { int s = 0; for (int i = 0; i < n; i++) s += i * i; return s; }
 *     static Object g() { return java.util.List.of("a", "b"); }
 *   }
 */
function buildClass(): Uint8Array {
  const pool: number[][] = [];
  const add = (bytes: number[]) => (pool.push(bytes), pool.length); // returns the 1-based index
  const hi = (v: number) => [v >> 8, v & 255];
  const utf = (s: string) => add([1, ...hi(s.length), ...[...s].map((c) => c.charCodeAt(0))]);
  const cls = (name: string) => add([7, ...hi(utf(name))]);
  const str = (s: string) => add([8, ...hi(utf(s))]);
  const T = cls("T"), OBJ = cls("java/lang/Object");
  const F = utf("f"), FD = utf("(I)I"), CODE = utf("Code"), G = utf("g"), GD = utf("()Ljava/lang/Object;");
  const LIST = cls("java/util/List");
  const NAT = add([12, ...hi(utf("of")), ...hi(utf("(Ljava/lang/Object;Ljava/lang/Object;)Ljava/util/List;"))]);
  const MREF = add([11, ...hi(LIST), ...hi(NAT)]);
  const A = str("a"), B = str("b");

  const out: number[] = [];
  const u2 = (v: number) => out.push(...hi(v));
  const u4 = (v: number) => (u2(v >>> 16), u2(v & 0xffff));
  u4(0xcafebabe); u2(0); u2(52);
  u2(pool.length + 1);
  for (const p of pool) out.push(...p);
  u2(0x21); u2(T); u2(OBJ); u2(0); u2(0); // access, this, super, interfaces, fields
  const method = (name: number, desc: number, code: number[], maxLocals: number) => {
    u2(0x09); u2(name); u2(desc); u2(1);
    u2(CODE); u4(12 + code.length); u2(4); u2(maxLocals); u4(code.length); out.push(...code); u2(0); u2(0);
  };
  u2(2);
  // f: iconst_0 istore_1 iconst_0 istore_2 | iload_2 iload_0 if_icmpge +15 | iload_1 iload_2 iload_2 imul iadd istore_1 | iinc 2 1 goto -14 | iload_1 ireturn
  method(F, FD, [0x03, 0x3c, 0x03, 0x3d, 0x1c, 0x1a, 0xa2, 0x00, 0x0f, 0x1b, 0x1c, 0x1c, 0x68, 0x60, 0x3c, 0x84, 0x02, 0x01, 0xa7, 0xff, 0xf2, 0x1b, 0xac], 3);
  // g: ldc "a"; ldc "b"; invokeinterface-style static List.of(Object, Object); areturn
  method(G, GD, [0x12, A, 0x12, B, 0xb8, ...hi(MREF), 0xb0], 0);
  u2(0); // class attributes
  return Uint8Array.from(out);
}

describe("JVM class reader and interpreter", () => {
  it("parses a hand-assembled class", () => {
    const cf = parseClass(buildClass());
    expect(cf.name).toBe("T");
    expect(cf.superName).toBe("java/lang/Object");
    expect(cf.methods.map((m) => m.name)).toEqual(["f", "g"]);
    const code = cf.methods[0].code!;
    let n = 0;
    for (let pc = 0; pc < code.length; pc += insnLength(code, pc)) n++;
    expect(n).toBe(17); // instructions in f
  });

  it("runs loops, locals, arithmetic and library stand-ins", () => {
    const bytes = buildClass();
    const vm = new Jvm((name) => (name === "T" ? bytes : null));
    expect(vm.callStatic("T", "f", "(I)I", [10])).toBe(285); // 0² + 1² + ... + 9²
    expect(vm.callStatic("T", "f", "(I)I", [0])).toBe(0);
    const list = vm.callStatic("T", "g", "()Ljava/lang/Object;");
    expect(list).toBeInstanceOf(NList);
    expect((list as NList).a).toEqual(["a", "b"]);
    expect(vm.missing.size).toBe(0);
  });
});
