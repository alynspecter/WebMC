/** Lists entity looks whose texture file is missing from assets/textures/entity (after an import). */
import { existsSync } from "node:fs";
import { LOOKS } from "../../packages/engine/src/entity/models";
const missing: string[] = [];
for (const [name, look] of Object.entries(LOOKS)) {
  for (const t of [look.texture, look.outer?.texture]) if (t && !existsSync(`assets/textures/entity/${t}.png`)) missing.push(`${name}: entity/${t}.png`);
}
console.log(missing.length ? missing.join("\n") : "all entity textures present");
