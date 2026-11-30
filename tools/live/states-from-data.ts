/** Collects every {id, properties} / {Name, Properties} block state used in assets/data/ JSON and prints property values per block. */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
const out = new Map<string, Map<string, Set<string>>>();
const visit = (v: unknown) => {
  if (Array.isArray(v)) return v.forEach(visit);
  if (!v || typeof v !== "object") return;
  const o = v as Record<string, unknown>;
  const id = (o.id ?? o.Name) as unknown;
  const props = (o.properties ?? o.Properties) as unknown;
  if (typeof id === "string" && props && typeof props === "object") {
    const b = out.get(id) ?? out.set(id, new Map()).get(id)!;
    for (const [k, val] of Object.entries(props as Record<string, unknown>)) (b.get(k) ?? b.set(k, new Set()).get(k)!).add(String(val));
  }
  for (const x of Object.values(o)) visit(x);
};
const walk = (d: string) => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (f.endsWith(".json")) try { visit(JSON.parse(readFileSync(p, "utf8"))); } catch {}
  }
};
walk("assets/data");
const filter = process.argv[2] ? new RegExp(process.argv[2]) : null;
for (const [id, props] of [...out].sort()) if (!filter || filter.test(id)) console.log(id, [...props].map(([k, v]) => `${k}=${[...v].join("/")}`).join(" "));
