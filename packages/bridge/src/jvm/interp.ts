/**
 * A small JVM bytecode interpreter, just large enough to run the game's model-layer builders
 * (LayerDefinitions.createRoots and the animation definitions) from the player's own JAR at
 * import time. Game classes run as-is from the JAR. Java library classes are small stand-ins
 * ("natives"). Anything else outside the JAR (codecs, rendering, I/O) becomes an inert OPAQUE
 * value, so unrelated static setup cannot stop a run; unknown calls are recorded in `missing`.
 *
 * Value representation: int/float/char/short/byte/boolean = JS number, long = bigint,
 * double = JD (a wrapper, so category-2 stack rules work), null = null, String = JS string.
 */
import { type ClassFile, type MethodInfo, descArgs, parseClass, refOf } from "./classfile";
import { insnLength } from "./opcodes";

export class JObject {
  readonly fields: Record<string, unknown> = {};
  constructor(readonly cls: string) {}
}
export class JArray {
  constructor(readonly type: string, readonly a: unknown[]) {}
}
export class JD {
  constructor(readonly v: number) {}
}
export class JClassRef {
  constructor(readonly name: string) {}
}
export class JLambda {
  constructor(
    readonly iface: string,
    readonly method: string,
    readonly kind: number,
    readonly target: { owner: string; name: string; desc: string },
    readonly captured: unknown[],
  ) {}
}
/** Stand-ins for library objects. */
export class NList {
  constructor(public a: unknown[] = []) {}
}
export class NSet {
  constructor(public a: unknown[] = []) {}
}
export class NMap {
  constructor(public k: unknown[] = [], public v: unknown[] = []) {}
}
export class NEntry {
  constructor(readonly k: unknown, readonly v: unknown) {}
}
export class NIter {
  i = 0;
  constructor(readonly a: unknown[]) {}
}
export class NVec3 {
  constructor(public x = 0, public y = 0, public z = 0) {}
}
export class NOptional {
  constructor(readonly v: unknown) {}
}
export const OPAQUE = Object.freeze({ opaque: true });

const f32 = Math.fround;
const i32 = (x: number) => x | 0;
const isWide = (v: unknown) => typeof v === "bigint" || v instanceof JD;
const num = (v: unknown): number => (typeof v === "number" ? v : v instanceof JD ? v.v : typeof v === "bigint" ? Number(v) : 0);

function f2i(x: number): number {
  if (Number.isNaN(x)) return 0;
  if (x >= 2147483647) return 2147483647;
  if (x <= -2147483648) return -2147483648;
  return Math.trunc(x);
}

/** Java equality for map keys: records/strings/numbers by value, other objects by identity. */
export function jequals(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a instanceof JD && b instanceof JD) return a.v === b.v;
  if (a instanceof JObject && b instanceof JObject && a.cls === b.cls) {
    const ka = Object.keys(a.fields);
    return ka.length > 0 && ka.every((k) => jequals(a.fields[k], b.fields[k]));
  }
  return false;
}

class JavaError extends Error {}

export class Jvm {
  private readonly classes = new Map<string, ClassFile | null>();
  private readonly statics = new Map<string, Record<string, unknown>>();
  private readonly initialized = new Set<string>();
  /** Calls into code that is neither in the JAR nor a known library stand-in. */
  readonly missing = new Map<string, number>();
  steps = 0;
  maxSteps = 200_000_000;

  constructor(private readonly load: (name: string) => Uint8Array | null) {}

  cls(name: string): ClassFile | null {
    let c = this.classes.get(name);
    if (c === undefined) {
      const bytes = this.load(name);
      c = bytes ? parseClass(bytes) : null;
      this.classes.set(name, c);
    }
    return c;
  }

  private note(key: string): void {
    this.missing.set(key, (this.missing.get(key) ?? 0) + 1);
  }

  // ---- Classes, statics, objects ---------------------------------------------------------

  private defaultFor(desc: string): unknown {
    switch (desc[0]) {
      case "J": return 0n;
      case "D": return new JD(0);
      case "L": case "[": return null;
      default: return 0;
    }
  }

  ensureInit(name: string): void {
    if (this.initialized.has(name)) return;
    this.initialized.add(name);
    const c = this.cls(name);
    if (!c) return;
    const st: Record<string, unknown> = {};
    for (const f of c.fields) if (f.access & 8) st[f.name] = this.defaultFor(f.desc);
    this.statics.set(name, st);
    if (c.superName) this.ensureInit(c.superName);
    const clinit = c.methods.find((m) => m.name === "<clinit>");
    if (clinit) this.run(c, clinit, []);
  }

  /** Static field: the class that declares it (walking up), then its value. */
  private staticHolder(owner: string, name: string): string | null {
    for (let c: string | null = owner; c; ) {
      const cf = this.cls(c);
      if (!cf) return null;
      if (cf.fields.some((f) => f.name === name && f.access & 8)) return c;
      for (const i of cf.interfaces) {
        const h = this.staticHolder(i, name);
        if (h) return h;
      }
      c = cf.superName;
    }
    return null;
  }

  getStatic(owner: string, name: string): unknown {
    const h = this.staticHolder(owner, name);
    if (!h) return this.nativeStatic(owner, name);
    this.ensureInit(h);
    return this.statics.get(h)![name];
  }

  private putStatic(owner: string, name: string, v: unknown): void {
    const h = this.staticHolder(owner, name) ?? owner;
    this.ensureInit(h);
    let st = this.statics.get(h);
    if (!st) this.statics.set(h, (st = {}));
    st[name] = v;
  }

  newObject(name: string): JObject {
    this.ensureInit(name);
    const o = new JObject(name);
    for (let c: string | null = name; c; ) {
      const cf = this.cls(c);
      if (!cf) break;
      for (const f of cf.fields) if (!(f.access & 8) && !(f.name in o.fields)) o.fields[f.name] = this.defaultFor(f.desc);
      c = cf.superName;
    }
    return o;
  }

  isSubclass(name: string, of: string): boolean {
    if (name === of || of === "java/lang/Object") return true;
    const cf = this.cls(name);
    if (!cf) return false;
    if (cf.superName && this.isSubclass(cf.superName, of)) return true;
    return cf.interfaces.some((i) => this.isSubclass(i, of));
  }

  /** Method by name and descriptor in the class or its supertypes (default methods included). */
  findMethod(owner: string, name: string, desc: string): { cf: ClassFile; m: MethodInfo } | null {
    const seen = new Set<string>();
    const walk = (c: string | null): { cf: ClassFile; m: MethodInfo } | null => {
      while (c && !seen.has(c)) {
        seen.add(c);
        const cf = this.cls(c);
        if (!cf) return null;
        const m = cf.methods.find((x) => x.name === name && x.desc === desc && x.code);
        if (m) return { cf, m };
        for (const i of cf.interfaces) {
          const r = walk(i);
          if (r) return r;
        }
        c = cf.superName;
      }
      return null;
    };
    return walk(owner);
  }

  // ---- Invocation ------------------------------------------------------------------------

  /** Calls a static method of a game class (entry point for the importer). */
  callStatic(owner: string, name: string, desc: string, args: unknown[] = []): unknown {
    this.ensureInit(owner);
    const r = this.findMethod(owner, name, desc);
    if (!r) throw new Error(`no method ${owner}.${name}${desc}`);
    return this.run(r.cf, r.m, args);
  }

  /** Invokes `name` on a receiver (virtual dispatch), args without the receiver. */
  callVirtual(recv: unknown, owner: string, name: string, desc: string, args: unknown[]): unknown {
    if (recv instanceof JLambda) return this.callLambda(recv, args);
    if (recv instanceof JObject) {
      const r = this.findMethod(recv.cls, name, desc);
      if (r) return this.run(r.cf, r.m, [recv, ...args]);
      return this.nativeObjectMethod(recv, owner, name, desc, args);
    }
    return this.nativeInstance(recv, owner, name, desc, args);
  }

  callLambda(l: JLambda, args: unknown[]): unknown {
    const all = [...l.captured, ...args];
    const t = l.target;
    switch (l.kind) {
      case 6: // invokeStatic
        return this.invokeStatic(t.owner, t.name, t.desc, all);
      case 5: case 9: { // invokeVirtual / invokeInterface: first argument is the receiver
        const [recv, ...rest] = all;
        return this.callVirtual(recv, t.owner, t.name, t.desc, rest);
      }
      case 7: { // invokeSpecial (private instance method)
        const r = this.findMethod(t.owner, t.name, t.desc);
        return r ? this.run(r.cf, r.m, all) : OPAQUE;
      }
      case 8: { // newInvokeSpecial (constructor reference)
        const o = this.cls(t.owner) ? this.newObject(t.owner) : this.nativeNew(t.owner);
        this.invokeSpecial(o, t.owner, "<init>", t.desc, all);
        return o;
      }
      default:
        this.note(`lambda kind ${l.kind}`);
        return OPAQUE;
    }
  }

  invokeStatic(owner: string, name: string, desc: string, args: unknown[]): unknown {
    if (this.cls(owner)) {
      this.ensureInit(owner);
      const r = this.findMethod(owner, name, desc);
      if (r) return this.run(r.cf, r.m, args);
    }
    return this.nativeStaticCall(owner, name, desc, args);
  }

  private invokeSpecial(recv: unknown, owner: string, name: string, desc: string, args: unknown[]): unknown {
    if (this.cls(owner)) {
      const r = this.findMethod(owner, name, desc);
      if (r) return this.run(r.cf, r.m, [recv, ...args]);
    }
    if (name === "<init>") {
      if (recv instanceof JObject) {
        // Library superclass constructors: Enum keeps its name and ordinal.
        if (owner === "java/lang/Enum") {
          recv.fields.__name = args[0];
          recv.fields.__ordinal = args[1];
        }
        return undefined;
      }
      return this.nativeInit(recv, owner, desc, args);
    }
    return this.nativeInstance(recv, owner, name, desc, args);
  }

  // ---- The interpreter loop ----------------------------------------------------------------

  run(cf: ClassFile, m: MethodInfo, args: unknown[]): unknown {
    const code = m.code!;
    const dv = new DataView(code.buffer, code.byteOffset, code.byteLength);
    const locals: unknown[] = new Array(Math.max(m.maxLocals, 1)).fill(undefined);
    // Arguments: wide values (long/double) take two local slots.
    {
      let slot = 0, ai = 0;
      if (!(m.access & 8)) locals[slot++] = args[ai++];
      for (const t of descArgs(m.desc).args) {
        locals[slot] = args[ai++];
        slot += t === "J" || t === "D" ? 2 : 1;
      }
    }
    const stack: unknown[] = [];
    const pop = () => stack.pop();
    const push = (v: unknown) => void stack.push(v);
    const pool = cf.pool;
    const s16 = (o: number) => dv.getInt16(o);
    const u16 = (o: number) => dv.getUint16(o);
    let pc = 0;
    try {
      return this.loop(cf, m, code, dv, locals, stack, pop, push, pool, s16, u16);
    } catch (e) {
      const err = e as Error & { jtrace?: string[] };
      (err.jtrace ??= []).push(`${cf.name}.${m.name}`);
      throw err;
    }
    void pc;
  }

  private loop(
    cf: ClassFile, m: MethodInfo, code: Uint8Array, dv: DataView, locals: unknown[], stack: unknown[],
    pop: () => unknown, push: (v: unknown) => void, pool: ClassFile["pool"], s16: (o: number) => number, u16: (o: number) => number,
  ): unknown {
    let pc = 0;
    for (;;) {
      if (++this.steps > this.maxSteps) throw new Error("step limit reached");
      const op = code[pc];
      let next = pc + insnLength(code, pc);
      switch (op) {
        case 0x00: break;
        case 0x01: push(null); break;
        case 0x02: case 0x03: case 0x04: case 0x05: case 0x06: case 0x07: case 0x08: push(op - 0x03); break;
        case 0x09: push(0n); break;
        case 0x0a: push(1n); break;
        case 0x0b: push(0); break;
        case 0x0c: push(1); break;
        case 0x0d: push(2); break;
        case 0x0e: push(new JD(0)); break;
        case 0x0f: push(new JD(1)); break;
        case 0x10: push((code[pc + 1] << 24) >> 24); break;
        case 0x11: push(s16(pc + 1)); break;
        case 0x12: case 0x13: case 0x14: {
          const k = pool[op === 0x12 ? code[pc + 1] : u16(pc + 1)]!;
          if (k.tag === "int" || k.tag === "float") push(k.value);
          else if (k.tag === "long") push(k.value);
          else if (k.tag === "double") push(new JD(k.value));
          else if (k.tag === "string") push((pool[k.value] as { value: string }).value);
          else if (k.tag === "class") push(new JClassRef((pool[k.name] as { value: string }).value));
          else push(OPAQUE);
          break;
        }
        case 0x15: case 0x16: case 0x17: case 0x18: case 0x19: push(locals[code[pc + 1]]); break;
        case 0x1a: case 0x1b: case 0x1c: case 0x1d: push(locals[op - 0x1a]); break;
        case 0x1e: case 0x1f: case 0x20: case 0x21: push(locals[op - 0x1e]); break;
        case 0x22: case 0x23: case 0x24: case 0x25: push(locals[op - 0x22]); break;
        case 0x26: case 0x27: case 0x28: case 0x29: push(locals[op - 0x26]); break;
        case 0x2a: case 0x2b: case 0x2c: case 0x2d: push(locals[op - 0x2a]); break;
        case 0x2e: case 0x2f: case 0x30: case 0x31: case 0x32: case 0x33: case 0x34: case 0x35: {
          const i = num(pop()), arr = pop();
          if (!(arr instanceof JArray)) { push(OPAQUE); break; }
          if (i < 0 || i >= arr.a.length) throw new JavaError(`array index ${i} out of bounds`);
          push(arr.a[i]);
          break;
        }
        case 0x36: case 0x37: case 0x38: case 0x39: case 0x3a: locals[code[pc + 1]] = pop(); break;
        case 0x3b: case 0x3c: case 0x3d: case 0x3e: locals[op - 0x3b] = pop(); break;
        case 0x3f: case 0x40: case 0x41: case 0x42: locals[op - 0x3f] = pop(); break;
        case 0x43: case 0x44: case 0x45: case 0x46: locals[op - 0x43] = pop(); break;
        case 0x47: case 0x48: case 0x49: case 0x4a: locals[op - 0x47] = pop(); break;
        case 0x4b: case 0x4c: case 0x4d: case 0x4e: locals[op - 0x4b] = pop(); break;
        case 0x4f: case 0x50: case 0x51: case 0x52: case 0x53: case 0x54: case 0x55: case 0x56: {
          const v = pop(), i = num(pop()), arr = pop();
          if (arr instanceof JArray) {
            if (i < 0 || i >= arr.a.length) throw new JavaError(`array index ${i} out of bounds`);
            arr.a[i] = op === 0x54 ? (num(v) << 24) >> 24 : op === 0x55 ? num(v) & 0xffff : op === 0x56 ? (num(v) << 16) >> 16 : v;
          }
          break;
        }
        case 0x57: pop(); break;
        case 0x58: if (isWide(stack[stack.length - 1])) pop(); else { pop(); pop(); } break;
        case 0x59: push(stack[stack.length - 1]); break;
        case 0x5a: { const a = pop(), b = pop(); push(a); push(b); push(a); break; }
        case 0x5b: {
          const a = pop(), b = pop();
          if (isWide(b)) { push(a); push(b); push(a); } else { const c = pop(); push(a); push(c); push(b); push(a); }
          break;
        }
        case 0x5c: {
          const a = stack[stack.length - 1];
          if (isWide(a)) push(a); else { const b = stack[stack.length - 2]; push(b); push(a); }
          break;
        }
        case 0x5d: {
          const a = pop();
          if (isWide(a)) { const b = pop(); push(a); push(b); push(a); }
          else { const b = pop(), c = pop(); push(b); push(a); push(c); push(b); push(a); }
          break;
        }
        case 0x5e: {
          const a = pop();
          if (isWide(a)) {
            const b = pop();
            if (isWide(b)) { push(a); push(b); push(a); } else { const c = pop(); push(a); push(c); push(b); push(a); }
          } else {
            const b = pop(), c = pop();
            if (isWide(c)) { push(b); push(a); push(c); push(b); push(a); }
            else { const d = pop(); push(b); push(a); push(d); push(c); push(b); push(a); }
          }
          break;
        }
        case 0x5f: { const a = pop(), b = pop(); push(a); push(b); break; }
        // Arithmetic.
        case 0x60: { const b = num(pop()), a = num(pop()); push(i32(a + b)); break; }
        case 0x61: { const b = pop() as bigint, a = pop() as bigint; push(BigInt.asIntN(64, a + b)); break; }
        case 0x62: { const b = num(pop()), a = num(pop()); push(f32(a + b)); break; }
        case 0x63: { const b = num(pop()), a = num(pop()); push(new JD(a + b)); break; }
        case 0x64: { const b = num(pop()), a = num(pop()); push(i32(a - b)); break; }
        case 0x65: { const b = pop() as bigint, a = pop() as bigint; push(BigInt.asIntN(64, a - b)); break; }
        case 0x66: { const b = num(pop()), a = num(pop()); push(f32(a - b)); break; }
        case 0x67: { const b = num(pop()), a = num(pop()); push(new JD(a - b)); break; }
        case 0x68: { const b = num(pop()), a = num(pop()); push(Math.imul(a, b)); break; }
        case 0x69: { const b = pop() as bigint, a = pop() as bigint; push(BigInt.asIntN(64, a * b)); break; }
        case 0x6a: { const b = num(pop()), a = num(pop()); push(f32(a * b)); break; }
        case 0x6b: { const b = num(pop()), a = num(pop()); push(new JD(a * b)); break; }
        case 0x6c: { const b = num(pop()), a = num(pop()); if (b === 0) throw new JavaError("/ by zero"); push(i32(Math.trunc(a / b))); break; }
        case 0x6d: { const b = pop() as bigint, a = pop() as bigint; if (b === 0n) throw new JavaError("/ by zero"); push(BigInt.asIntN(64, a / b)); break; }
        case 0x6e: { const b = num(pop()), a = num(pop()); push(f32(a / b)); break; }
        case 0x6f: { const b = num(pop()), a = num(pop()); push(new JD(a / b)); break; }
        case 0x70: { const b = num(pop()), a = num(pop()); if (b === 0) throw new JavaError("/ by zero"); push(i32(a % b)); break; }
        case 0x71: { const b = pop() as bigint, a = pop() as bigint; push(BigInt.asIntN(64, a % b)); break; }
        case 0x72: { const b = num(pop()), a = num(pop()); push(f32(a % b)); break; }
        case 0x73: { const b = num(pop()), a = num(pop()); push(new JD(a % b)); break; }
        case 0x74: push(i32(-num(pop()))); break;
        case 0x75: push(BigInt.asIntN(64, -(pop() as bigint))); break;
        case 0x76: push(f32(-num(pop()))); break;
        case 0x77: push(new JD(-num(pop()))); break;
        case 0x78: { const b = num(pop()), a = num(pop()); push(a << (b & 31)); break; }
        case 0x79: { const b = num(pop()), a = pop() as bigint; push(BigInt.asIntN(64, a << BigInt(b & 63))); break; }
        case 0x7a: { const b = num(pop()), a = num(pop()); push(a >> (b & 31)); break; }
        case 0x7b: { const b = num(pop()), a = pop() as bigint; push(a >> BigInt(b & 63)); break; }
        case 0x7c: { const b = num(pop()), a = num(pop()); push(i32(a >>> (b & 31))); break; }
        case 0x7d: { const b = num(pop()), a = pop() as bigint; push(BigInt.asIntN(64, BigInt.asUintN(64, a) >> BigInt(b & 63))); break; }
        case 0x7e: { const b = num(pop()), a = num(pop()); push(a & b); break; }
        case 0x7f: { const b = pop() as bigint, a = pop() as bigint; push(a & b); break; }
        case 0x80: { const b = num(pop()), a = num(pop()); push(a | b); break; }
        case 0x81: { const b = pop() as bigint, a = pop() as bigint; push(a | b); break; }
        case 0x82: { const b = num(pop()), a = num(pop()); push(a ^ b); break; }
        case 0x83: { const b = pop() as bigint, a = pop() as bigint; push(a ^ b); break; }
        case 0x84: { const i = code[pc + 1]; locals[i] = i32(num(locals[i]) + ((code[pc + 2] << 24) >> 24)); break; }
        // Conversions.
        case 0x85: push(BigInt(num(pop()))); break;
        case 0x86: push(f32(num(pop()))); break;
        case 0x87: push(new JD(num(pop()))); break;
        case 0x88: push(Number(BigInt.asIntN(32, pop() as bigint))); break;
        case 0x89: push(f32(Number(pop() as bigint))); break;
        case 0x8a: push(new JD(Number(pop() as bigint))); break;
        case 0x8b: push(f2i(num(pop()))); break;
        case 0x8c: { const x = num(pop()); push(Number.isNaN(x) ? 0n : BigInt(Math.trunc(Math.max(-9.2e18, Math.min(9.2e18, x))))); break; }
        case 0x8d: push(new JD(num(pop()))); break;
        case 0x8e: push(f2i(num(pop()))); break;
        case 0x8f: { const x = num(pop()); push(Number.isNaN(x) ? 0n : BigInt(Math.trunc(Math.max(-9.2e18, Math.min(9.2e18, x))))); break; }
        case 0x90: push(f32(num(pop()))); break;
        case 0x91: push((num(pop()) << 24) >> 24); break;
        case 0x92: push(num(pop()) & 0xffff); break;
        case 0x93: push((num(pop()) << 16) >> 16); break;
        // Comparisons.
        case 0x94: { const b = pop() as bigint, a = pop() as bigint; push(a > b ? 1 : a < b ? -1 : 0); break; }
        case 0x95: case 0x96: case 0x97: case 0x98: {
          const b = num(pop()), a = num(pop());
          push(Number.isNaN(a) || Number.isNaN(b) ? (op === 0x95 || op === 0x97 ? -1 : 1) : a > b ? 1 : a < b ? -1 : 0);
          break;
        }
        case 0x99: case 0x9a: case 0x9b: case 0x9c: case 0x9d: case 0x9e: {
          const v = num(pop());
          const t = op === 0x99 ? v === 0 : op === 0x9a ? v !== 0 : op === 0x9b ? v < 0 : op === 0x9c ? v >= 0 : op === 0x9d ? v > 0 : v <= 0;
          if (t) next = pc + s16(pc + 1);
          break;
        }
        case 0x9f: case 0xa0: case 0xa1: case 0xa2: case 0xa3: case 0xa4: {
          const b = num(pop()), a = num(pop());
          const t = op === 0x9f ? a === b : op === 0xa0 ? a !== b : op === 0xa1 ? a < b : op === 0xa2 ? a >= b : op === 0xa3 ? a > b : a <= b;
          if (t) next = pc + s16(pc + 1);
          break;
        }
        case 0xa5: case 0xa6: { const b = pop(), a = pop(); if ((a === b) === (op === 0xa5)) next = pc + s16(pc + 1); break; }
        case 0xa7: next = pc + s16(pc + 1); break;
        case 0xc8: next = pc + dv.getInt32(pc + 1); break;
        case 0xaa: {
          const key = num(pop());
          const p = (pc + 4) & ~3;
          const def = dv.getInt32(p), lo = dv.getInt32(p + 4), hi = dv.getInt32(p + 8);
          next = pc + (key < lo || key > hi ? def : dv.getInt32(p + 12 + (key - lo) * 4));
          break;
        }
        case 0xab: {
          const key = num(pop());
          const p = (pc + 4) & ~3;
          const n = dv.getInt32(p + 4);
          let off = dv.getInt32(p);
          for (let i = 0; i < n; i++) if (dv.getInt32(p + 8 + i * 8) === key) { off = dv.getInt32(p + 12 + i * 8); break; }
          next = pc + off;
          break;
        }
        case 0xac: case 0xad: case 0xae: case 0xaf: case 0xb0: return pop();
        case 0xb1: return undefined;
        // Fields.
        case 0xb2: { const r = refOf(cf, u16(pc + 1)); push(this.getStatic(r.owner, r.name)); break; }
        case 0xb3: { const r = refOf(cf, u16(pc + 1)); this.putStatic(r.owner, r.name, pop()); break; }
        case 0xb4: {
          const r = refOf(cf, u16(pc + 1)), o = pop();
          if (o instanceof JObject) push(r.name in o.fields ? o.fields[r.name] : this.defaultFor(r.desc));
          else if (o instanceof NVec3 && (r.name === "x" || r.name === "y" || r.name === "z")) push(o[r.name]);
          else if (o === null) throw new JavaError(`null.${r.name}`);
          else push(OPAQUE);
          break;
        }
        case 0xb5: {
          const r = refOf(cf, u16(pc + 1)), v = pop(), o = pop();
          if (o instanceof JObject) o.fields[r.name] = v;
          else if (o instanceof NVec3 && (r.name === "x" || r.name === "y" || r.name === "z")) o[r.name] = num(v);
          break;
        }
        // Calls.
        case 0xb6: case 0xb7: case 0xb8: case 0xb9: {
          const r = refOf(cf, u16(pc + 1));
          const n = descArgs(r.desc).args.length;
          const args = stack.splice(stack.length - n, n);
          let ret: unknown;
          if (op === 0xb8) ret = this.invokeStatic(r.owner, r.name, r.desc, args);
          else {
            const recv = pop();
            if (recv === null) throw new JavaError(`null.${r.name}()`);
            ret = op === 0xb7 ? this.invokeSpecial(recv, r.owner, r.name, r.desc, args) : this.callVirtual(recv, r.owner, r.name, r.desc, args);
          }
          if (descArgs(r.desc).ret !== "V") push(ret === undefined ? OPAQUE : ret);
          break;
        }
        case 0xba: push(this.invokeDynamic(cf, u16(pc + 1), stack)); break;
        // Objects and arrays.
        case 0xbb: {
          const name = (pool[(pool[u16(pc + 1)] as { name: number }).name] as { value: string }).value;
          push(this.cls(name) ? this.newObject(name) : this.nativeNew(name));
          break;
        }
        case 0xbc: { const n = num(pop()); const t = code[pc + 1]; push(new JArray(`[${"ZCFDBSIJ"[t - 4]}`, new Array(n).fill(t === 7 ? new JD(0) : t === 11 ? 0n : 0))); break; }
        case 0xbd: {
          const n = num(pop());
          const name = (pool[(pool[u16(pc + 1)] as { name: number }).name] as { value: string }).value;
          push(new JArray(`[L${name};`, new Array(n).fill(null)));
          break;
        }
        case 0xc5: {
          const dims = code[pc + 3];
          const sizes = stack.splice(stack.length - dims, dims).map(num);
          const make = (d: number): JArray => new JArray("[", Array.from({ length: sizes[d] }, () => (d + 1 < dims ? make(d + 1) : 0)));
          push(make(0));
          break;
        }
        case 0xbe: { const a = pop(); push(a instanceof JArray ? a.a.length : 0); break; }
        case 0xbf: { const e = pop(); throw new JavaError(`thrown ${e instanceof JObject ? e.cls : String(e)}: ${e instanceof JObject ? String(e.fields.__msg ?? "") : ""}`); }
        case 0xc0: break; // checkcast
        case 0xc1: {
          const name = (pool[(pool[u16(pc + 1)] as { name: number }).name] as { value: string }).value;
          const o = pop();
          push(o instanceof JObject ? (this.isSubclass(o.cls, name) ? 1 : 0) : o === null ? 0 : this.nativeInstanceOf(o, name) ? 1 : 0);
          break;
        }
        case 0xc2: case 0xc3: pop(); break;
        case 0xc6: if (pop() === null) next = pc + s16(pc + 1); break;
        case 0xc7: if (pop() !== null) next = pc + s16(pc + 1); break;
        case 0xc4: {
          const op2 = code[pc + 1], idx = u16(pc + 2);
          if (op2 === 0x84) locals[idx] = i32(num(locals[idx]) + s16(pc + 4));
          else if (op2 >= 0x15 && op2 <= 0x19) push(locals[idx]);
          else if (op2 >= 0x36 && op2 <= 0x3a) locals[idx] = pop();
          break;
        }
        default:
          throw new Error(`unsupported opcode 0x${op.toString(16)} in ${cf.name}.${m.name}`);
      }
      pc = next;
    }
  }

  // ---- invokedynamic ---------------------------------------------------------------------

  private invokeDynamic(cf: ClassFile, idx: number, stack: unknown[]): unknown {
    const d = cf.pool[idx] as { bsm: number; nat: number };
    const nat = cf.pool[d.nat] as { name: number; desc: number };
    const name = (cf.pool[nat.name] as { value: string }).value;
    const desc = (cf.pool[nat.desc] as { value: string }).value;
    const { args: argTypes, ret } = descArgs(desc);
    const args = stack.splice(stack.length - argTypes.length, argTypes.length);
    const bs = cf.bootstrap[d.bsm];
    const handle = cf.pool[bs.method] as { kind: number; ref: number };
    const bsm = refOf(cf, handle.ref);
    if (bsm.owner === "java/lang/invoke/LambdaMetafactory") {
      const impl = cf.pool[bs.args[1]] as { kind: number; ref: number };
      return new JLambda(ret.slice(1, -1), name, impl.kind, refOf(cf, impl.ref), args);
    }
    if (bsm.owner === "java/lang/invoke/StringConcatFactory") {
      const recipeConst = cf.pool[bs.args[0]] as { value: number };
      const recipe = (cf.pool[recipeConst.value] as { value: string }).value;
      let ai = 0, out = "";
      for (const ch of recipe) out += ch === "\u0001" ? this.str(args[ai++]) : ch;
      return out;
    }
    if (bsm.owner === "java/lang/runtime/ObjectMethods") {
      const [a, b] = args;
      if (name === "equals") return jequals(a, b) ? 1 : 0;
      if (name === "hashCode") return a instanceof JObject ? Object.keys(a.fields).length : 0;
      if (name === "toString") return a instanceof JObject ? `${a.cls}[...]` : String(a);
    }
    this.note(`indy ${bsm.owner}.${bsm.name}`);
    return OPAQUE;
  }

  str(v: unknown): string {
    if (typeof v === "string") return v;
    if (v === null) return "null";
    if (v instanceof JD) return String(v.v);
    if (v instanceof JObject) {
      if (typeof v.fields.__name === "string") return v.fields.__name;
      if (typeof v.fields.namespace === "string") return `${v.fields.namespace}:${v.fields.path}`;
      const r = this.findMethod(v.cls, "toString", "()Ljava/lang/String;");
      if (r) {
        const s = this.run(r.cf, r.m, [v]);
        if (typeof s === "string") return s;
      }
      return v.cls;
    }
    return String(v);
  }

  // ---- Library stand-ins -------------------------------------------------------------------

  private nativeStatic(owner: string, name: string): unknown {
    if (owner === "java/lang/Math" && name === "PI") return new JD(Math.PI);
    if (owner === "java/lang/Float" && name === "MAX_VALUE") return 3.4028234663852886e38;
    if (owner === "java/lang/Float" && name === "MIN_VALUE") return 1.401298464324817e-45;
    if (owner === "java/lang/Integer" && name === "MAX_VALUE") return 2147483647;
    if (owner === "java/lang/Integer" && name === "MIN_VALUE") return -2147483648;
    if (owner === "java/lang/Boolean" && name === "TRUE") return 1;
    if (owner === "java/lang/Boolean" && name === "FALSE") return 0;
    this.note(`static ${owner}.${name}`);
    return OPAQUE;
  }

  private nativeNew(owner: string): unknown {
    switch (owner) {
      case "java/util/ArrayList": case "java/util/LinkedList": return new NList();
      case "java/util/HashMap": case "java/util/LinkedHashMap": case "java/util/TreeMap": case "java/util/EnumMap": case "it/unimi/dsi/fastutil/objects/Object2ObjectArrayMap": case "it/unimi/dsi/fastutil/objects/Object2ObjectOpenHashMap": return new NMap();
      case "java/util/HashSet": case "java/util/LinkedHashSet": return new NSet();
      case "org/joml/Vector3f": return new NVec3();
      case "java/lang/StringBuilder": return new JObject("java/lang/StringBuilder");
    }
    if (/Exception$|Error$/.test(owner)) return new JObject(owner);
    this.note(`new ${owner}`);
    return OPAQUE;
  }

  private nativeInit(recv: unknown, owner: string, _desc: string, args: unknown[]): unknown {
    if (recv instanceof NVec3 && args.length === 3) {
      recv.x = num(args[0]);
      recv.y = num(args[1]);
      recv.z = num(args[2]);
    } else if (recv instanceof NList && args[0] instanceof NList) recv.a = [...args[0].a];
    else if (recv instanceof NList && args[0] instanceof NSet) recv.a = [...args[0].a];
    else if (recv instanceof NMap && args[0] instanceof NMap) {
      recv.k = [...args[0].k];
      recv.v = [...args[0].v];
    }
    void owner;
    return undefined;
  }

  private nativeInstanceOf(o: unknown, name: string): boolean {
    if (o instanceof NList) return /List|Collection|Iterable/.test(name);
    if (o instanceof NSet) return /Set|Collection|Iterable/.test(name);
    if (o instanceof NMap) return /Map/.test(name);
    if (o instanceof JLambda) return o.iface === name;
    if (typeof o === "string") return name === "java/lang/String" || name === "java/lang/CharSequence";
    if (typeof o === "number") return /Number|Integer|Float|Short|Byte|Character|Boolean/.test(name);
    return false;
  }

  private toArray(v: unknown): unknown[] {
    if (v instanceof NList || v instanceof NSet || v instanceof JArray) return v.a;
    if (v instanceof NMap) return v.k;
    return [];
  }

  private mapPut(m: NMap, k: unknown, v: unknown): unknown {
    const i = m.k.findIndex((x) => jequals(x, k));
    if (i >= 0) {
      const old = m.v[i];
      m.v[i] = v;
      return old;
    }
    m.k.push(k);
    m.v.push(v);
    return null;
  }

  private nativeStaticCall(owner: string, name: string, desc: string, args: unknown[]): unknown {
    const a = args;
    switch (owner) {
      case "java/lang/Math": case "java/lang/StrictMath": {
        const x = num(a[0]), y = num(a[1]);
        const dbl = desc.includes("D)") || desc.endsWith(")D");
        const wrap = (r: number) => (dbl ? new JD(r) : desc.endsWith(")F") ? f32(r) : r);
        switch (name) {
          case "sin": return new JD(Math.sin(x));
          case "cos": return new JD(Math.cos(x));
          case "tan": return new JD(Math.tan(x));
          case "atan": return new JD(Math.atan(x));
          case "asin": return new JD(Math.asin(x));
          case "acos": return new JD(Math.acos(x));
          case "exp": return new JD(Math.exp(x));
          case "log": return new JD(Math.log(x));
          case "atan2": return new JD(Math.atan2(x, y));
          case "sqrt": return new JD(Math.sqrt(x));
          case "pow": return new JD(Math.pow(x, y));
          case "toRadians": return new JD((x * Math.PI) / 180);
          case "toDegrees": return new JD((x * 180) / Math.PI);
          case "floor": return new JD(Math.floor(x));
          case "ceil": return new JD(Math.ceil(x));
          case "round": return desc.endsWith(")J") ? BigInt(Math.round(x)) : Math.floor(x + 0.5);
          case "abs": return typeof a[0] === "bigint" ? (a[0] < 0n ? -a[0] : a[0]) : wrap(Math.abs(x));
          case "min": return typeof a[0] === "bigint" ? ((a[0] as bigint) < (a[1] as bigint) ? a[0] : a[1]) : wrap(Math.min(x, y));
          case "max": return typeof a[0] === "bigint" ? ((a[0] as bigint) > (a[1] as bigint) ? a[0] : a[1]) : wrap(Math.max(x, y));
          case "signum": return wrap(Math.sign(x));
          case "clamp": return wrap(Math.min(Math.max(x, y), num(a[2])));
          case "floorDiv": return Math.floor(x / y);
          case "floorMod": return ((x % y) + y) % y;
        }
        break;
      }
      case "java/lang/Float":
        if (name === "valueOf") return num(a[0]);
        if (name === "floatToIntBits" || name === "floatToRawIntBits") { const dv = new DataView(new ArrayBuffer(4)); dv.setFloat32(0, num(a[0])); return dv.getInt32(0); }
        if (name === "intBitsToFloat") { const dv = new DataView(new ArrayBuffer(4)); dv.setInt32(0, num(a[0])); return dv.getFloat32(0); }
        if (name === "compare") return Math.sign(num(a[0]) - num(a[1]));
        if (name === "isNaN") return Number.isNaN(num(a[0])) ? 1 : 0;
        if (name === "toString") return String(num(a[0]));
        break;
      case "java/lang/Integer": case "java/lang/Short": case "java/lang/Byte": case "java/lang/Character": case "java/lang/Boolean":
        if (name === "valueOf") return a[0];
        if (name === "toString") return String(a[0]);
        if (name === "compare") return Math.sign(num(a[0]) - num(a[1]));
        if (name === "hashCode") return num(a[0]);
        break;
      case "java/lang/Double":
        if (name === "valueOf") return a[0];
        break;
      case "java/lang/String":
        if (name === "valueOf") return this.str(a[0]);
        if (name === "format") return this.str(a[0]);
        break;
      case "java/util/Objects":
        if (name === "requireNonNull" || name === "requireNonNullElse") return a[0] ?? a[1];
        if (name === "equals") return jequals(a[0], a[1]) ? 1 : 0;
        if (name === "hash" || name === "hashCode") return 0;
        break;
      case "java/util/List": case "com/google/common/collect/ImmutableList": case "com/google/common/collect/Lists":
        if (name === "of" || name === "newArrayList") return new NList(a.length === 1 && a[0] instanceof JArray ? [...a[0].a] : [...a]);
        if (name === "copyOf") return new NList([...this.toArray(a[0])]);
        break;
      case "java/util/Set": case "com/google/common/collect/ImmutableSet": case "com/google/common/collect/Sets":
        if (name === "of" || name === "newHashSet") return new NSet(a.length === 1 && a[0] instanceof JArray ? [...a[0].a] : [...a]);
        if (name === "copyOf") return new NSet([...this.toArray(a[0])]);
        break;
      case "java/util/EnumSet": {
        if (name === "allOf") return new NSet([...this.enumValues((a[0] as JClassRef).name)]);
        if (name === "noneOf") return new NSet();
        if (name === "of") return new NSet(a.length === 1 && a[0] instanceof JArray ? [...a[0].a] : [...a].flatMap((x) => (x instanceof JArray ? x.a : [x])));
        if (name === "copyOf") return new NSet([...this.toArray(a[0])]);
        if (name === "complementOf") return new NSet();
        break;
      }
      case "java/util/Map": case "com/google/common/collect/ImmutableMap": case "com/google/common/collect/Maps":
        if (name === "of") { const m = new NMap(); for (let i = 0; i + 1 < a.length; i += 2) this.mapPut(m, a[i], a[i + 1]); return m; }
        if (name === "builder" || name === "newHashMap" || name === "newEnumMap" || name === "newLinkedHashMap" || name === "newTreeMap") {
          // The copying overloads (newEnumMap(Map), newHashMap(Map)) keep the entries.
          return a[0] instanceof NMap ? new NMap([...a[0].k], [...a[0].v]) : new NMap();
        }
        if (name === "copyOf") return a[0] instanceof NMap ? new NMap([...a[0].k], [...a[0].v]) : new NMap();
        if (name === "entry") return new NEntry(a[0], a[1]);
        break;
      case "java/util/Arrays":
        if (name === "asList") return new NList([...(a[0] as JArray).a]);
        if (name === "setAll" && a[0] instanceof JArray && a[1] instanceof JLambda) {
          const arr = a[0];
          for (let i = 0; i < arr.a.length; i++) arr.a[i] = this.callLambda(a[1], [i]);
          return undefined;
        }
        if (name === "fill" && a[0] instanceof JArray) { a[0].a.fill(a[a.length - 1]); return undefined; }
        if (name === "stream") return new NList([...(a[0] as JArray).a]);
        break;
      case "java/util/Optional":
        if (name === "of" || name === "ofNullable") return new NOptional(a[0]);
        if (name === "empty") return new NOptional(null);
        break;
      case "java/util/stream/Collectors":
        if (name === "toMap") { const c = new JObject("collector:toMap"); c.fields.k = a[0]; c.fields.v = a[1]; return c; }
        if (name === "toList" || name === "toSet") return new JObject("collector:list");
        break;
      case "java/lang/Enum":
        if (name === "valueOf") return this.enumValues((a[0] as JClassRef).name).find((e) => e instanceof JObject && e.fields.__name === a[1]) ?? null;
        break;
    }
    this.note(`call ${owner}.${name}`);
    return OPAQUE;
  }

  /** Enum constants of a game enum, in declaration order. */
  enumValues(cls: string): unknown[] {
    this.ensureInit(cls);
    const st = this.statics.get(cls) ?? {};
    const vals = Object.values(st).filter((v): v is JObject => v instanceof JObject && v.cls.split("$")[0] === cls.split("$")[0] && typeof v.fields.__ordinal === "number");
    return [...new Set(vals)].sort((x, y) => (x.fields.__ordinal as number) - (y.fields.__ordinal as number));
  }

  private nativeObjectMethod(o: JObject, owner: string, name: string, desc: string, args: unknown[]): unknown {
    if (name === "ordinal") return o.fields.__ordinal ?? 0;
    if (name === "name" || name === "toString") return this.str(o);
    if (name === "equals") return jequals(o, args[0]) ? 1 : 0;
    if (name === "hashCode") return 0;
    if (name === "getClass") return new JClassRef(o.cls);
    if (name === "compareTo") return num(o.fields.__ordinal) - num((args[0] as JObject)?.fields?.__ordinal);
    if (name === "getMessage") return o.fields.__msg ?? null;
    this.note(`method ${owner}.${name} on ${o.cls}`);
    return descArgs(desc).ret === "V" ? undefined : OPAQUE;
  }

  private nativeInstance(recv: unknown, owner: string, name: string, desc: string, args: unknown[]): unknown {
    const a = args;
    if (recv === OPAQUE) return descArgs(desc).ret === "V" ? undefined : OPAQUE;
    if (recv instanceof JArray && name === "clone") return new JArray(recv.type, [...recv.a]);
    if (typeof recv === "number") {
      if (/Value$/.test(name)) return name === "doubleValue" ? new JD(recv) : name === "longValue" ? BigInt(Math.trunc(recv)) : recv;
      if (name === "equals") return recv === a[0] ? 1 : 0;
      if (name === "hashCode") return recv | 0;
      if (name === "compareTo") return Math.sign(recv - num(a[0]));
    }
    if (recv instanceof JD && /Value$/.test(name)) return name === "doubleValue" ? recv : recv.v;
    if (typeof recv === "string") {
      switch (name) {
        case "equals": return recv === a[0] ? 1 : 0;
        case "hashCode": { let h = 0; for (let i = 0; i < recv.length; i++) h = (Math.imul(h, 31) + recv.charCodeAt(i)) | 0; return h; }
        case "length": return recv.length;
        case "isEmpty": return recv.length === 0 ? 1 : 0;
        case "charAt": return recv.charCodeAt(num(a[0]));
        case "indexOf": return typeof a[0] === "string" ? recv.indexOf(a[0]) : recv.indexOf(String.fromCharCode(num(a[0])));
        case "substring": return recv.substring(num(a[0]), a.length > 1 ? num(a[1]) : undefined);
        case "startsWith": return recv.startsWith(a[0] as string) ? 1 : 0;
        case "endsWith": return recv.endsWith(a[0] as string) ? 1 : 0;
        case "contains": return recv.includes(a[0] as string) ? 1 : 0;
        case "toLowerCase": return recv.toLowerCase();
        case "toUpperCase": return recv.toUpperCase();
        case "concat": return recv + (a[0] as string);
        case "replace": return recv.split(this.str(a[0])).join(this.str(a[1]));
        case "toString": case "intern": case "strip": return recv;
        case "chars": return OPAQUE;
      }
    }
    if (recv instanceof NVec3) {
      switch (name) {
        case "x": return recv.x;
        case "y": return recv.y;
        case "z": return recv.z;
        case "set": if (a.length === 3) { recv.x = num(a[0]); recv.y = num(a[1]); recv.z = num(a[2]); } else if (a[0] instanceof NVec3) { recv.x = a[0].x; recv.y = a[0].y; recv.z = a[0].z; } return recv;
        case "mul": {
          const t = a.length === 2 && a[1] instanceof NVec3 ? a[1] : desc.includes("Vector3f;)") && a.length === 1 ? recv : recv;
          if (a.length === 1 && typeof a[0] === "number") { t.x = f32(recv.x * a[0]); t.y = f32(recv.y * a[0]); t.z = f32(recv.z * a[0]); }
          else if (a.length >= 3) { t.x = f32(recv.x * num(a[0])); t.y = f32(recv.y * num(a[1])); t.z = f32(recv.z * num(a[2])); }
          else if (a[0] instanceof NVec3) { const r = a.length === 2 && a[1] instanceof NVec3 ? a[1] : recv; r.x = f32(recv.x * a[0].x); r.y = f32(recv.y * a[0].y); r.z = f32(recv.z * a[0].z); return r; }
          return t;
        }
        case "add": {
          const d = a.length >= 3 ? new NVec3(num(a[0]), num(a[1]), num(a[2])) : (a[0] as NVec3);
          const r = a.length === 2 && a[1] instanceof NVec3 ? a[1] : a.length === 4 && a[3] instanceof NVec3 ? a[3] : recv;
          r.x = f32(recv.x + d.x); r.y = f32(recv.y + d.y); r.z = f32(recv.z + d.z);
          return r;
        }
        case "sub": {
          const d = a.length >= 3 ? new NVec3(num(a[0]), num(a[1]), num(a[2])) : (a[0] as NVec3);
          const r = a.length === 2 && a[1] instanceof NVec3 ? a[1] : recv;
          r.x = f32(recv.x - d.x); r.y = f32(recv.y - d.y); r.z = f32(recv.z - d.z);
          return r;
        }
        case "lerp": {
          const o = a[0] as NVec3, t = num(a[1]);
          const r = a[2] instanceof NVec3 ? a[2] : recv;
          r.x = f32(recv.x + (o.x - recv.x) * t); r.y = f32(recv.y + (o.y - recv.y) * t); r.z = f32(recv.z + (o.z - recv.z) * t);
          return r;
        }
        case "equals": return a[0] instanceof NVec3 && a[0].x === recv.x && a[0].y === recv.y && a[0].z === recv.z ? 1 : 0;
      }
    }
    if (recv instanceof NList || recv instanceof NSet) {
      const arr = recv.a;
      switch (name) {
        case "add":
          if (a.length === 2) { arr.splice(num(a[0]), 0, a[1]); return undefined; }
          if (recv instanceof NSet && arr.some((x) => jequals(x, a[0]))) return 0;
          arr.push(a[0]);
          return 1;
        case "addAll": arr.push(...this.toArray(a[0])); return 1;
        case "get": return arr[num(a[0])];
        case "set": { const old = arr[num(a[0])]; arr[num(a[0])] = a[1]; return old; }
        case "size": return arr.length;
        case "isEmpty": return arr.length === 0 ? 1 : 0;
        case "contains": return arr.some((x) => jequals(x, a[0])) ? 1 : 0;
        case "iterator": case "listIterator": return new NIter(arr);
        case "stream": return new NList([...arr]);
        case "toList": case "build": return new NList([...arr]);
        case "copyOf": return new NList([...arr]);
        case "remove": { const i = typeof a[0] === "number" && recv instanceof NList ? num(a[0]) : arr.findIndex((x) => jequals(x, a[0])); return i >= 0 ? arr.splice(i, 1)[0] : null; }
        case "clear": arr.length = 0; return undefined;
        case "indexOf": return arr.findIndex((x) => jequals(x, a[0]));
        case "toArray": return new JArray("[Ljava/lang/Object;", [...arr]);
        case "forEach": for (const x of [...arr]) this.callLambda(a[0] as JLambda, [x]); return undefined;
        case "map": return new NList(arr.map((x) => this.callLambda(a[0] as JLambda, [x])));
        case "filter": return new NList(arr.filter((x) => num(this.callLambda(a[0] as JLambda, [x])) !== 0));
        case "collect": return this.collect(arr, a[0]);
        case "equals": return a[0] === recv ? 1 : 0;
        case "hashCode": return arr.length;
        case "getFirst": return arr[0];
        case "getLast": return arr[arr.length - 1];
      }
    }
    if (recv instanceof NMap) {
      switch (name) {
        case "put": return this.mapPut(recv, a[0], a[1]);
        case "putIfAbsent": { const i = recv.k.findIndex((x) => jequals(x, a[0])); return i >= 0 ? recv.v[i] : (this.mapPut(recv, a[0], a[1]), null); }
        case "putAll": if (a[0] instanceof NMap) a[0].k.forEach((k, i) => this.mapPut(recv, k, (a[0] as NMap).v[i])); return recv;
        case "get": { const i = recv.k.findIndex((x) => jequals(x, a[0])); return i >= 0 ? recv.v[i] : null; }
        case "getOrDefault": { const i = recv.k.findIndex((x) => jequals(x, a[0])); return i >= 0 ? recv.v[i] : a[1]; }
        case "containsKey": return recv.k.some((x) => jequals(x, a[0])) ? 1 : 0;
        case "remove": { const i = recv.k.findIndex((x) => jequals(x, a[0])); if (i < 0) return null; recv.k.splice(i, 1); return recv.v.splice(i, 1)[0]; }
        case "size": return recv.k.length;
        case "isEmpty": return recv.k.length === 0 ? 1 : 0;
        case "keySet": return new NSet([...recv.k]);
        case "values": return new NList([...recv.v]);
        case "entrySet": return new NSet(recv.k.map((k, i) => new NEntry(k, recv.v[i])));
        case "build": case "buildOrThrow": case "buildKeepingLast": return recv;
        case "forEach": recv.k.forEach((k, i) => this.callLambda(a[0] as JLambda, [k, recv.v[i]])); return undefined;
        case "computeIfAbsent": {
          const i = recv.k.findIndex((x) => jequals(x, a[0]));
          if (i >= 0) return recv.v[i];
          const v = this.callLambda(a[1] as JLambda, [a[0]]);
          this.mapPut(recv, a[0], v);
          return v;
        }
      }
    }
    if (recv instanceof NEntry) {
      if (name === "getKey") return recv.k;
      if (name === "getValue") return recv.v;
    }
    if (recv instanceof NIter) {
      if (name === "hasNext") return recv.i < recv.a.length ? 1 : 0;
      if (name === "next") return recv.a[recv.i++];
    }
    if (recv instanceof NOptional) {
      if (name === "map") return new NOptional(recv.v === null ? null : this.callLambda(a[0] as JLambda, [recv.v]));
      if (name === "orElse") return recv.v ?? a[0];
      if (name === "isPresent") return recv.v !== null ? 1 : 0;
      if (name === "get" || name === "orElseThrow") return recv.v;
    }
    if (recv instanceof JClassRef && name === "getEnumConstants") return new JArray(`[L${recv.name};`, this.enumValues(recv.name));
    this.note(`method ${owner}.${name}`);
    return descArgs(desc).ret === "V" ? undefined : OPAQUE;
  }

  private collect(arr: unknown[], collector: unknown): unknown {
    // Collectors are opaque; the common case in model code is toMap(key, value) or toList.
    if (collector instanceof JObject && collector.cls === "collector:toMap") {
      const m = new NMap();
      for (const x of arr) this.mapPut(m, this.callLambda(collector.fields.k as JLambda, [x]), this.callLambda(collector.fields.v as JLambda, [x]));
      return m;
    }
    return new NList([...arr]);
  }
}
