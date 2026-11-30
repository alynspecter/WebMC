/**
 * Names server registry ids by tag signature. The project's data/tags/<registry>/ folder has named
 * tags; a live dump (tools/live/data/tags.json, from `DUMP_TAGS=... tsx tools/probe.ts`) has the
 * same tags as numeric ids. A name whose set of containing tags equals an id's set is a candidate
 * for that id. Ids whose candidate set is ambiguous are resolved in the order of `current` names.
 *
 * usage: tsx tools/live/names.ts block|item   — prints ids where the current table disagrees
 */
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";

export function loadNamedTags(dir: string): Map<string, Set<string>> {
  const raw = new Map<string, string[]>();
  const walk = (d: string, prefix: string) => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p, `${prefix}${f}/`);
      else if (f.endsWith(".json")) raw.set(`minecraft:${prefix}${f.slice(0, -5)}`, (JSON.parse(readFileSync(p, "utf8")).values ?? []).map((v: string | { id: string }) => (typeof v === "string" ? v : v.id)));
    }
  };
  walk(dir, "");
  const resolved = new Map<string, Set<string>>();
  const resolve = (t: string, stack: string[] = []): Set<string> => {
    const done = resolved.get(t);
    if (done) return done;
    const out = new Set<string>();
    if (stack.includes(t)) return out;
    for (const v of raw.get(t) ?? []) {
      if (v.startsWith("#")) for (const x of resolve(v.slice(1), [...stack, t])) out.add(x);
      else out.add(v.replace(/^minecraft:/, ""));
    }
    resolved.set(t, out);
    return out;
  };
  for (const t of raw.keys()) resolve(t);
  return resolved;
}

export interface NameMatch {
  /** server id → candidate names (equal tag signature). */
  candidates: Map<number, string[]>;
  /** server ids that are in no named tag. */
  untagged: number[];
}

export function matchNames(named: Map<string, Set<string>>, numeric: Record<string, number[]>, count: number): NameMatch {
  const tagNames = Object.keys(numeric).filter((t) => named.has(t));
  const sigOfId = new Map<number, string>();
  for (let i = 0; i < count; i++) sigOfId.set(i, "");
  const idSets = new Map<string, Set<number>>(tagNames.map((t) => [t, new Set(numeric[t])]));
  for (let i = 0; i < count; i++) sigOfId.set(i, tagNames.filter((t) => idSets.get(t)!.has(i)).join("|"));
  const names = new Set<string>();
  for (const t of tagNames) for (const n of named.get(t)!) names.add(n);
  const bySig = new Map<string, string[]>();
  for (const n of names) {
    const sig = tagNames.filter((t) => named.get(t)!.has(n)).join("|");
    (bySig.get(sig) ?? bySig.set(sig, []).get(sig)!).push(n);
  }
  const candidates = new Map<number, string[]>();
  const untagged: number[] = [];
  for (let i = 0; i < count; i++) {
    const sig = sigOfId.get(i)!;
    if (!sig) untagged.push(i);
    else candidates.set(i, bySig.get(sig) ?? []);
  }
  return { candidates, untagged };
}

if (process.argv[1]?.endsWith("names.ts")) {
  const reg = process.argv[2] === "item" ? "item" : "block";
  const root = process.cwd().endsWith("data") ? ".." : ".";
  const named = loadNamedTags(join(root, "assets/data/tags", reg));
  const dump = JSON.parse(readFileSync(join(root, "tools/live/data/tags.json"), "utf8"))[`minecraft:${reg}`] as Record<string, number[]>;
  let max = 0;
  for (const v of Object.values(dump)) for (const i of v) max = Math.max(max, i);
  const current: string[] =
    reg === "block"
      ? (await import("../../packages/engine/src/data/blockDefs")).BLOCK_DEFINITIONS.map((b) => b.name)
      : (await import("../../packages/protocol/src/data/registries")).ITEMS.map((n) => n.replace("minecraft:", ""));
  const { candidates } = matchNames(named, dump, max + 1);
  let bad = 0;
  for (const [i, c] of candidates) {
    if (c.length && !c.includes(current[i])) {
      bad++;
      if (bad <= Number(process.argv[3] ?? 80)) console.log(String(i).padStart(5), (current[i] ?? "-").padEnd(36), "→", c.length > 6 ? `${c.slice(0, 6).join(" ")} …(${c.length})` : c.join(" "));
    }
  }
  console.log(`${reg}: ${max + 1} server ids, ${candidates.size} tagged, ${bad} disagree with the current table${existsSync(join(root, "assets/data/tags", reg)) ? "" : " (no named tags!)"}`);
}
