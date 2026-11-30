/**
 * Minimal Java class-file reader (JVM spec chapter 4): the constant pool, methods with their
 * bytecode, fields, and bootstrap methods. Used to read entity model definitions out of the
 * player's own game JAR at import time; nothing read here is stored in the repository.
 */

export type Const =
  | { tag: "utf8"; value: string }
  | { tag: "int"; value: number }
  | { tag: "float"; value: number }
  | { tag: "long"; value: bigint }
  | { tag: "double"; value: number }
  | { tag: "class"; name: number }
  | { tag: "string"; value: number }
  | { tag: "ref"; kind: "field" | "method" | "imethod"; cls: number; nat: number }
  | { tag: "nat"; name: number; desc: number }
  | { tag: "handle"; kind: number; ref: number }
  | { tag: "mtype"; desc: number }
  | { tag: "dynamic"; kind: "condy" | "indy"; bsm: number; nat: number }
  | { tag: "module" | "package"; name: number }
  | null;

export interface MethodInfo {
  name: string;
  desc: string;
  access: number;
  code: Uint8Array | null;
  maxLocals: number;
}

export interface ClassFile {
  name: string;
  access: number;
  superName: string | null;
  interfaces: string[];
  pool: Const[];
  methods: MethodInfo[];
  fields: Array<{ name: string; desc: string; access: number }>;
  bootstrap: Array<{ method: number; args: number[] }>;
}

export function parseClass(buf: Uint8Array): ClassFile {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let p = 0;
  const u1 = () => buf[p++];
  const u2 = () => ((p += 2), dv.getUint16(p - 2));
  const u4 = () => ((p += 4), dv.getUint32(p - 4));
  if (u4() !== 0xcafebabe) throw new Error("not a class file");
  p += 4; // minor, major
  const n = u2();
  const pool: Const[] = [null];
  for (let i = 1; i < n; i++) {
    const tag = u1();
    switch (tag) {
      case 1: {
        const len = u2();
        pool.push({ tag: "utf8", value: decodeModifiedUtf8(buf.subarray(p, p + len)) });
        p += len;
        break;
      }
      case 3: pool.push({ tag: "int", value: dv.getInt32((p += 4) - 4) }); break;
      case 4: pool.push({ tag: "float", value: dv.getFloat32((p += 4) - 4) }); break;
      case 5: pool.push({ tag: "long", value: dv.getBigInt64((p += 8) - 8) }, null); i++; break;
      case 6: pool.push({ tag: "double", value: dv.getFloat64((p += 8) - 8) }, null); i++; break;
      case 7: pool.push({ tag: "class", name: u2() }); break;
      case 8: pool.push({ tag: "string", value: u2() }); break;
      case 9: pool.push({ tag: "ref", kind: "field", cls: u2(), nat: u2() }); break;
      case 10: pool.push({ tag: "ref", kind: "method", cls: u2(), nat: u2() }); break;
      case 11: pool.push({ tag: "ref", kind: "imethod", cls: u2(), nat: u2() }); break;
      case 12: pool.push({ tag: "nat", name: u2(), desc: u2() }); break;
      case 15: pool.push({ tag: "handle", kind: u1(), ref: u2() }); break;
      case 16: pool.push({ tag: "mtype", desc: u2() }); break;
      case 17: pool.push({ tag: "dynamic", kind: "condy", bsm: u2(), nat: u2() }); break;
      case 18: pool.push({ tag: "dynamic", kind: "indy", bsm: u2(), nat: u2() }); break;
      case 19: pool.push({ tag: "module", name: u2() }); break;
      case 20: pool.push({ tag: "package", name: u2() }); break;
      default: throw new Error(`bad constant pool tag ${tag} at entry ${i}`);
    }
  }
  const utf = (i: number) => (pool[i] as { value: string }).value;
  const className = (i: number) => utf((pool[i] as { name: number }).name);
  const access = u2();
  const name = className(u2());
  const sup = u2();
  const superName = sup ? className(sup) : null;
  const nIf = u2();
  const interfaces: string[] = [];
  for (let i = 0; i < nIf; i++) interfaces.push(className(u2()));
  const skipAttrs = () => {
    const c = u2();
    for (let i = 0; i < c; i++) {
      u2();
      const len = u4(); // (not `p += u4()`: that reads p before u4 advances it)
      p += len;
    }
  };
  const fields: ClassFile["fields"] = [];
  const nFields = u2();
  for (let i = 0; i < nFields; i++) {
    const access = u2(), fname = utf(u2()), desc = utf(u2());
    fields.push({ name: fname, desc, access });
    skipAttrs();
  }
  const methods: MethodInfo[] = [];
  const nMethods = u2();
  for (let i = 0; i < nMethods; i++) {
    const access = u2(), mname = utf(u2()), desc = utf(u2());
    let code: Uint8Array | null = null, maxLocals = 0;
    const nA = u2();
    for (let a = 0; a < nA; a++) {
      const an = utf(u2()), len = u4(), end = p + len;
      if (an === "Code") {
        u2(); // max stack
        maxLocals = u2();
        const cl = u4();
        code = buf.subarray(p, p + cl);
      }
      p = end;
    }
    methods.push({ name: mname, desc, access, code, maxLocals });
  }
  const bootstrap: ClassFile["bootstrap"] = [];
  const nA = u2();
  for (let a = 0; a < nA; a++) {
    const an = utf(u2()), len = u4(), end = p + len;
    if (an === "BootstrapMethods") {
      const c = u2();
      for (let i = 0; i < c; i++) {
        const method = u2(), na = u2(), args: number[] = [];
        for (let k = 0; k < na; k++) args.push(u2());
        bootstrap.push({ method, args });
      }
    }
    p = end;
  }
  return { name, access, superName, interfaces, pool, methods, fields, bootstrap };
}

/** Java's modified UTF-8 (used in class files). */
function decodeModifiedUtf8(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; ) {
    const c = b[i++];
    if (c < 0x80) s += String.fromCharCode(c);
    else if ((c & 0xe0) === 0xc0) s += String.fromCharCode(((c & 0x1f) << 6) | (b[i++] & 0x3f));
    else s += String.fromCharCode(((c & 0x0f) << 12) | ((b[i++] & 0x3f) << 6) | (b[i++] & 0x3f));
  }
  return s;
}

/** Owner class, member name and descriptor of a field/method reference. */
export function refOf(cf: ClassFile, idx: number): { owner: string; name: string; desc: string } {
  const r = cf.pool[idx] as { tag: "ref"; cls: number; nat: number };
  const nat = cf.pool[r.nat] as { name: number; desc: number };
  const utf = (i: number) => (cf.pool[i] as { value: string }).value;
  return { owner: utf((cf.pool[r.cls] as { name: number }).name), name: utf(nat.name), desc: utf(nat.desc) };
}

/** Number of argument slots and whether the method returns a value, from a descriptor. */
export function descArgs(desc: string): { args: string[]; ret: string } {
  const args: string[] = [];
  let i = 1;
  while (desc[i] !== ")") {
    let j = i;
    while (desc[j] === "[") j++;
    if (desc[j] === "L") j = desc.indexOf(";", j);
    args.push(desc.slice(i, j + 1));
    i = j + 1;
  }
  return { args, ret: desc.slice(i + 1) };
}
