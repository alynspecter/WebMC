/**
 * Creative inventory tabs, read from the game's classes in the player's JAR at import time
 * (nothing read here is stored in the repository):
 *   - CreativeModeTabs.bootstrap registers each tab: key, row and column, title key, icon lambda,
 *     display-items lambda, and flags (alignedRight, type).
 *   - Each display-items lambda adds items in order: `Items.X` followed by `Output.accept`, plus
 *     helpers for coloured sets (registerColoredItems / ColorCollection.forEach), copper
 *     families (weathering and waxed states), and generated stacks (potions, enchanted books,
 *     goat horns, ...), which are written as markers for the client to expand.
 *   - Item ids come from Items.<clinit>: the BlockItemIds / ItemIds constant each field is
 *     registered with, whose id string is in that class's <clinit> (a few Items field names
 *     differ from their ids).
 */
import { parseClass, refOf, type ClassFile } from "./jvm/classfile";
import { OP_NAMES, insnLength } from "./jvm/opcodes";

/** An item id, or a generated set: {gen: "potions", item: "potion"}. */
export type CreativeEntry = string | { gen: string; item?: string };

export interface CreativeTab {
  /** Registry name ("building_blocks"). */
  id: string;
  /** Translation key of the title ("itemGroup.buildingBlocks"). */
  title: string;
  row: "top" | "bottom";
  column: number;
  alignedRight: boolean;
  /** "category", "search", "hotbar" or "inventory". */
  type: string;
  icon: string | null;
  items: CreativeEntry[];
}

/** DyeColor names in ColorCollection order (VALUES). */
const COLORS = ["white", "orange", "magenta", "light_blue", "yellow", "lime", "pink", "gray", "light_gray", "cyan", "purple", "blue", "brown", "green", "red", "black"];
const COPPER_PREFIX = ["", "exposed_", "weathered_", "oxidized_"];

type Value = { kind: "plain"; id: string } | { kind: "colored"; base: string } | { kind: "copper"; names: string[]; mode: "all" | "weathering" | "waxed" } | { kind: "skip" };

const TAB = "net/minecraft/world/item/CreativeModeTabs";
const ITEMS = "net/minecraft/world/item/Items";

const cpIndex = (code: Uint8Array, pc: number) => (code[pc + 1] << 8) | code[pc + 2];

/** Items field -> what it holds (an item id, a coloured set, or a copper family). */
function itemFields(cls: (n: string) => ClassFile | null): Map<string, Value> {
  // Id constants: BlockItemIds / ItemIds field -> id string and kind.
  const ids = new Map<string, Value>();
  for (const name of ["net/minecraft/references/BlockItemIds", "net/minecraft/references/ItemIds"]) {
    const cf = cls(name);
    const init = cf?.methods.find((m) => m.name === "<clinit>")?.code;
    if (!cf || !init) continue;
    let strings: string[] = [];
    let creator = "";
    for (let pc = 0; pc < init.length; pc += insnLength(init, pc)) {
      const op = OP_NAMES[init[pc]];
      if (op === "ldc" || op === "ldc_w") {
        const k = cf.pool[op === "ldc" ? init[pc + 1] : cpIndex(init, pc)];
        if (k?.tag === "string") {
          const s = cf.pool[k.value];
          if (s?.tag === "utf8") strings.push(s.value);
        }
      } else if (op === "invokestatic" || op === "invokespecial" || op === "invokevirtual") {
        creator = refOf(cf, cpIndex(init, pc)).name;
      } else if (op === "putstatic") {
        const f = refOf(cf, cpIndex(init, pc)).name;
        const last = strings[strings.length - 1];
        const short = name.split("/").pop()!;
        if (creator === "createSimpleColored" && last) ids.set(`${short}.${f}`, { kind: "colored", base: last });
        else if (creator === "createSimpleCopper" && last) ids.set(`${short}.${f}`, { kind: "copper", names: [last, last, last, last], mode: "all" });
        else if (creator === "map" && f === "COPPER_BLOCK") ids.set(`${short}.${f}`, { kind: "copper", names: ["copper_block", "copper", "copper", "copper"], mode: "all" });
        else if (creator === "create" && last) ids.set(`${short}.${f}`, { kind: "plain", id: last });
        strings = [];
        creator = "";
      }
    }
  }
  const out = new Map<string, Value>();
  const items = cls(ITEMS);
  const init = items?.methods.find((m) => m.name === "<clinit>")?.code;
  if (!items || !init) return out;
  let ref: string | null = null;
  for (let pc = 0; pc < init.length; pc += insnLength(init, pc)) {
    const op = OP_NAMES[init[pc]];
    if (op !== "getstatic" && op !== "putstatic") continue;
    const r = refOf(items, cpIndex(init, pc));
    const owner = r.owner.split("/").pop()!;
    if (op === "getstatic" && (owner === "BlockItemIds" || owner === "ItemIds") && !ref) ref = `${owner}.${r.name}`;
    else if (op === "putstatic" && r.owner === ITEMS) {
      const v = ref ? ids.get(ref) : undefined;
      out.set(r.name, v ?? { kind: "plain", id: r.name.toLowerCase() });
      ref = null;
    }
  }
  return out;
}

const copperIds = (v: Extract<Value, { kind: "copper" }>, mode: "weathering" | "waxed"): string[] =>
  v.names.map((n, i) => `${mode === "waxed" ? "waxed_" : ""}${COPPER_PREFIX[i]}${n}`);

export function extractCreativeTabs(load: (cls: string) => Uint8Array | null): CreativeTab[] {
  const cache = new Map<string, ClassFile | null>();
  const cls = (n: string) => {
    if (!cache.has(n)) {
      const b = load(n);
      cache.set(n, b ? parseClass(b) : null);
    }
    return cache.get(n)!;
  };
  const tabs = cls(TAB);
  if (!tabs) return [];
  const fields = itemFields(cls);
  const method = (name: string) => tabs.methods.find((m) => m.name === name && m.code);
  const fieldValue = (name: string): Value => fields.get(name) ?? { kind: "plain", id: name.toLowerCase() };

  /** The implementation method of an invokedynamic in CreativeModeTabs, if it is one of its own. */
  const indyTarget = (code: Uint8Array, pc: number): string | null => {
    const d = tabs.pool[cpIndex(code, pc)];
    if (!d || d.tag !== "dynamic") return null;
    for (const a of tabs.bootstrap[d.bsm]?.args ?? []) {
      const h = tabs.pool[a];
      if (h?.tag === "handle") {
        const r = refOf(tabs, h.ref);
        return r.owner === TAB ? r.name : null;
      }
    }
    return null;
  };

  // Colour order of the coloured-blocks tab: the DyeColor list built in bootstrap.
  const tabColors: string[] = [];
  const boot = method("bootstrap")?.code;
  if (boot) {
    for (let pc = 0; pc < boot.length; pc += insnLength(boot, pc)) {
      if (OP_NAMES[boot[pc]] !== "getstatic") continue;
      const r = refOf(tabs, cpIndex(boot, pc));
      if (r.owner.endsWith("/DyeColor")) tabColors.push(r.name.toLowerCase());
    }
  }
  const listColors = tabColors.length === 16 ? tabColors : COLORS;

  // Copper families helper: the Items it passes on, in order.
  const families: Value[] = [];
  const fam = method("copperBlockFamilies")?.code;
  if (fam) {
    for (let pc = 0; pc < fam.length; pc += insnLength(fam, pc)) {
      if (OP_NAMES[fam[pc]] !== "getstatic") continue;
      const r = refOf(tabs, cpIndex(fam, pc));
      if (r.owner === ITEMS) families.push(fieldValue(r.name));
    }
  }

  const GENERATORS: Record<string, string> = {
    generatePotionEffectTypes: "potions",
    generateInstrumentTypes: "instruments",
    generateEnchantmentBookTypesOnlyMaxLevel: "books_max",
    generateEnchantmentBookTypesAllLevels: "books_all",
    generateSuspiciousStews: "stews",
    generateOminousBottles: "ominous_bottles",
    generateFireworksAllDurations: "fireworks",
    generatePresetPaintings: "paintings",
  };

  const walk = (name: string, out: CreativeEntry[], depth: number) => {
    const code = method(name)?.code;
    if (!code || depth > 4) return;
    const stack: Value[] = [];
    let lastLambda: string | null = null;
    const popPlain = (): string | undefined => {
      for (let i = stack.length - 1; i >= 0; i--) {
        const v = stack[i];
        if (v.kind === "plain") {
          stack.splice(i, 1);
          return v.id;
        }
      }
      return undefined;
    };
    const popKind = <K extends Value["kind"]>(kind: K): Extract<Value, { kind: K }> | undefined => {
      for (let i = stack.length - 1; i >= 0; i--) if (stack[i].kind === kind) return stack.splice(i, 1)[0] as Extract<Value, { kind: K }>;
      return undefined;
    };
    for (let pc = 0; pc < code.length; pc += insnLength(code, pc)) {
      const op = OP_NAMES[code[pc]];
      if (op === "getstatic") {
        const r = refOf(tabs, cpIndex(code, pc));
        if (r.owner === ITEMS) stack.push({ ...fieldValue(r.name) } as Value);
        continue;
      }
      if (op === "invokedynamic") {
        lastLambda = indyTarget(code, pc);
        // Lambdas that add items (Optional.ifPresent(lookup -> ...)) are walked in place.
        const d = lastLambda ? method(lastLambda) : undefined;
        if (lastLambda && d && /CreativeModeTab\$Output/.test(d.desc) && !/WeatheringCopperCollection|ColorCollection|DyeColor/.test(d.desc)) walk(lastLambda, out, depth + 1);
        continue;
      }
      if (!op.startsWith("invoke")) continue;
      const r = refOf(tabs, cpIndex(code, pc));
      const owner = r.owner.split("/").pop()!;
      if (owner === "CreativeModeTab$Output" && r.name === "accept") {
        const v = stack.pop();
        if (v?.kind === "plain") out.push(v.id);
      } else if (r.owner === TAB && r.name === "registerColoredItems") {
        const v = popKind("colored");
        if (v) for (const c of listColors) out.push(`${c}_${v.base}`);
      } else if (owner === "ColorCollection" && r.name === "forEach") {
        const v = popKind("colored");
        if (v) for (const c of COLORS) out.push(`${c}_${v.base}`);
      } else if (owner === "WeatheringCopperCollection" && (r.name === "weathering" || r.name === "waxed")) {
        const v = stack[stack.length - 1];
        if (v?.kind === "copper") v.mode = r.name;
      } else if (owner === "WeatheringCopperCollection$ByState" && r.name === "forEach") {
        const v = popKind("copper");
        if (v) out.push(...copperIds(v, v.mode === "waxed" ? "waxed" : "weathering"));
      } else if (owner === "WeatheringCopperCollection$ByState" && r.name === "unaffected") {
        const v = popKind("copper");
        if (v) stack.push({ kind: "plain", id: copperIds(v, v.mode === "waxed" ? "waxed" : "weathering")[0] });
      } else if (owner === "WeatheringCopperCollection" && r.name === "forEach") {
        const v = popKind("copper");
        if (v) out.push(...copperIds(v, "weathering"), ...copperIds(v, "waxed"));
      } else if (r.owner === TAB && r.name === "copperBlockFamilies") {
        const target = lastLambda ? method(lastLambda) : undefined;
        let waxed = false;
        const tc = target?.code;
        if (tc) for (let i = 0; i < tc.length; i += insnLength(tc, i)) if (OP_NAMES[tc[i]] === "invokevirtual" && refOf(tabs, cpIndex(tc, i)).name === "waxed") waxed = true;
        for (const f of families) if (f.kind === "copper") out.push(...copperIds(f, waxed ? "waxed" : "weathering"));
      } else if (r.owner === TAB && GENERATORS[r.name]) {
        const item = r.name === "generatePotionEffectTypes" || r.name === "generateInstrumentTypes" ? popPlain() : undefined;
        out.push(item ? { gen: GENERATORS[r.name], item } : { gen: GENERATORS[r.name] });
      } else if (owner === "Raid" && r.name === "getOminousBannerInstance") {
        stack.push({ kind: "skip" });
      }
    }
  };

  // bootstrap: one builder chain per tab.
  const result: CreativeTab[] = [];
  if (!boot) return result;
  let cur: Partial<CreativeTab> & { lambdas: string[] } = { lambdas: [] };
  let lastInt = 0;
  for (let pc = 0; pc < boot.length; pc += insnLength(boot, pc)) {
    const op = OP_NAMES[boot[pc]];
    if (op.startsWith("iconst_")) lastInt = op === "iconst_m1" ? -1 : Number(op.slice(7));
    else if (op === "bipush") lastInt = (boot[pc + 1] << 24) >> 24;
    else if (op === "ldc" || op === "ldc_w") {
      const k = tabs.pool[op === "ldc" ? boot[pc + 1] : cpIndex(boot, pc)];
      if (k?.tag === "string") {
        const s = tabs.pool[k.value];
        if (s?.tag === "utf8") cur.title = s.value;
      }
    } else if (op === "getstatic") {
      const r = refOf(tabs, cpIndex(boot, pc));
      if (r.owner === TAB && /^[A-Z_]+$/.test(r.name) && !r.name.endsWith("_BACKGROUND")) cur = { lambdas: [], id: r.name.toLowerCase() };
      else if (r.owner.endsWith("CreativeModeTab$Row")) cur.row = r.name === "TOP" ? "top" : "bottom";
      else if (r.owner.endsWith("CreativeModeTab$Type")) cur.type = r.name.toLowerCase();
    } else if (op === "invokedynamic") {
      const t = indyTarget(boot, pc);
      if (t) cur.lambdas.push(t);
    } else if (op.startsWith("invoke")) {
      const r = refOf(tabs, cpIndex(boot, pc));
      if (r.name === "builder" && r.owner.endsWith("CreativeModeTab")) cur.column = lastInt;
      else if (r.name === "alignedRight") cur.alignedRight = true;
      else if (r.name === "register" && cur.id) {
        // Lambdas in order: icon, then display items (absent for hotbar/inventory).
        const [iconLambda, itemsLambda] = cur.lambdas;
        let icon: string | null = null;
        const ic = iconLambda ? method(iconLambda)?.code : undefined;
        if (ic) {
          for (let i = 0; i < ic.length && !icon; i += insnLength(ic, i)) {
            if (OP_NAMES[ic[i]] !== "getstatic") continue;
            const rr = refOf(tabs, cpIndex(ic, i));
            if (rr.owner === ITEMS) {
              const v = fieldValue(rr.name);
              icon = v.kind === "plain" ? v.id : null;
            } else if (rr.owner.endsWith("/Blocks")) icon = rr.name.toLowerCase();
          }
        }
        const items: CreativeEntry[] = [];
        if (itemsLambda) walk(itemsLambda, items, 0);
        result.push({ id: cur.id, title: cur.title ?? cur.id, row: cur.row ?? "top", column: cur.column ?? 0, alignedRight: !!cur.alignedRight, type: cur.type ?? "category", icon, items });
        cur = { lambdas: [] };
      }
    }
  }
  return result;
}
