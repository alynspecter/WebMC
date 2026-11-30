/**
 * Measures the 26.3 data component type ids on a live server where the probe account is an
 * operator: for each component, `/give <self> stone[<component>=<value>]` and read the component
 * type id from the slot update (the first added component), then `/clear`. Only the probe's own
 * inventory is touched.
 *
 * usage: tsx tools/live/compgive.ts <host> <port> [username=WebCraftProbe]
 * Writes tools/live/data/component-ids.json ({ name: id }).
 */
import { writeFileSync } from "node:fs";
import { ChunkStore, buildServerRegistry, buildBlockShapes, BLOCK_STATES, BLOCK_DEFAULTS } from "../../packages/engine/src/index";
import { ProtocolConnection, decodeChunk, ITEMS, DATA_COMPONENT_TYPES, Reader } from "../../packages/protocol/src/index";
import { connectTcp, nodeZlib } from "../../packages/protocol/src/node";
import { ServerSession } from "../../packages/session/src/index";

const [host, portStr, username = "WebCraftProbe"] = process.argv.slice(2);
const port = Number(portStr);

/** Component -> a value the /give syntax accepts (vanilla 1.21.5+ SNBT forms). */
const SAMPLES: Record<string, string> = {
  custom_data: "{a:1}", max_stack_size: "2", max_damage: "10", damage: "1", unbreakable: "{}", custom_name: '"x"', item_name: '"x"',
  item_model: '"minecraft:stone"', lore: '["x"]', rarity: '"rare"', enchantments: '{"minecraft:sharpness":1}',
  can_place_on: '{blocks:"stone"}', can_break: '{blocks:"stone"}',
  attribute_modifiers: '[{type:"attack_damage",amount:1,id:"a:b",operation:"add_value"}]', custom_model_data: "{floats:[1f]}",
  tooltip_display: "{hide_tooltip:true}", repair_cost: "1", enchantment_glint_override: "true", intangible_projectile: "{}",
  food: "{nutrition:1,saturation:1}", consumable: "{}", use_remainder: '{id:"stone"}', use_cooldown: "{seconds:1}",
  damage_resistant: '{types:"#minecraft:is_fire"}', tool: "{rules:[]}", weapon: "{}", enchantable: "{value:1}",
  equippable: '{slot:"head"}', repairable: '{items:"stone"}', glider: "{}", tooltip_style: '"a:b"', death_protection: "{}",
  blocks_attacks: "{}", stored_enchantments: '{"minecraft:sharpness":1}', dyed_color: "1", map_color: "1", map_id: "1",
  map_decorations: "{}", charged_projectiles: "[]", bundle_contents: "[]", potion_contents: '{potion:"water"}',
  potion_duration_scale: "1f", suspicious_stew_effects: "[]", writable_book_content: "{}",
  written_book_content: '{title:"a",author:"b"}', trim: '{material:"amethyst",pattern:"coast"}', debug_stick_state: "{}",
  entity_data: '{id:"pig"}', bucket_entity_data: "{}", block_entity_data: '{id:"chest"}', instrument: '"ponder_goat_horn"',
  provides_trim_material: '"amethyst"', ominous_bottle_amplifier: "1", jukebox_playable: '"13"',
  provides_banner_patterns: '"#minecraft:no_item_required"', recipes: "[]", lodestone_tracker: "{}",
  firework_explosion: '{shape:"star"}', fireworks: "{}", profile: '{name:"Steve"}', note_block_sound: '"a:b"',
  banner_patterns: "[]", base_color: '"red"', pot_decorations: "[]", container: "[]", block_state: "{}", bees: "[]",
  container_loot: '{loot_table:"a:b"}', break_sound: '"a:b"',
  "villager/variant": '"plains"', "wolf/variant": '"pale"', "wolf/sound_variant": '"classic"', "wolf/collar": '"red"',
  "fox/variant": '"red"', "salmon/size": '"small"', "parrot/variant": '"red_blue"', "tropical_fish/pattern": '"kob"',
  "tropical_fish/base_color": '"red"', "tropical_fish/pattern_color": '"red"', "mooshroom/variant": '"red"',
  "rabbit/variant": '"brown"', "pig/variant": '"temperate"', "cow/variant": '"temperate"', "chicken/variant": '"temperate"',
  "frog/variant": '"temperate"', "horse/variant": '"white"', "painting/variant": '"kebab"', "llama/variant": '"creamy"',
  "axolotl/variant": '"lucy"', "cat/variant": '"tabby"', "cat/collar": '"red"', "sheep/color": '"red"', "shulker/color": '"red"',
  // Possible later additions (tried; unknown names are simply rejected by the server).
  kinetic_weapon: "{}", piercing_weapon: "{}", swing_animation: "{}", attack_range: "{}", minimum_attack_charge: "1f",
  damage_type: '"generic"', use_effects: "{}", additional_trade_cost: "1", dye: '"red"', "zombie_nautilus/variant": '"temperate"',
};

const registry = buildServerRegistry(BLOCK_STATES);
const store = new ChunkStore();
let lastComponent: number | null = null;
let chatSeen = "";
const transport = await connectTcp(host, port);
let session!: ServerSession;
const conn = new ProtocolConnection(transport, nodeZlib, {
  playPacket: (name, id, r) => {
    if (name === "container_set_slot" || name === "set_player_inventory") {
      const c = new Reader(r.buf, r.pos, r.end);
      if (name === "container_set_slot") { c.varInt(); c.varInt(); c.i16(); } else c.varInt();
      const count = c.varInt();
      if (count > 0) {
        c.varInt(); // item
        const added = c.varInt();
        c.varInt(); // removed
        if (added > 0) lastComponent = c.varInt();
      }
    }
    try {
      session.handlePacket(name, id, r);
    } catch { /* the session's own (possibly wrong) table may fail; the raw read above is what counts */ }
  },
  reconfiguring: () => session.onReconfigure(),
  codeOfConduct: (_t, accept) => accept(),
  disconnected: (reason) => console.log(`disconnected: ${reason}`),
  log: () => {},
});
session = new ServerSession(conn, store, registry, buildBlockShapes(registry), { decode: async (b, n) => decodeChunk(b, n) }, {
  chat: (t) => (chatSeen = t),
  log: () => {},
}, { componentNames: DATA_COMPONENT_TYPES, itemNames: ITEMS, blockDefaults: BLOCK_DEFAULTS });
await conn.login({ host, port, username, timeoutMs: 30000 });
const idle = { forward: 0, strafe: 0, jump: false, sneak: false, sprint: false };
const tick = async (n: number) => {
  for (let i = 0; i < n; i++) {
    session.tick(idle, { yaw: 0, pitch: 0 });
    await new Promise((res) => setTimeout(res, 50));
  }
};
await tick(60);
session.chat(`/clear ${username}`);
await tick(10);
const found: Record<string, number> = {};
const rejected: Record<string, string> = {};
for (const [name, value] of Object.entries(SAMPLES)) {
  if (conn.state === "closed") break;
  lastComponent = null;
  chatSeen = "";
  session.chat(`/give ${username} stone[minecraft:${name}=${value}] 1`);
  for (let i = 0; i < 30 && lastComponent === null && !/Unknown|Incorrect|expected|Malformed|invalid/i.test(chatSeen); i++) await tick(1);
  if (lastComponent !== null) found[name] = lastComponent;
  else rejected[name] = chatSeen.slice(0, 120);
  session.chat(`/clear ${username}`);
  await tick(3);
}
writeFileSync("tools/live/data/component-ids.json", JSON.stringify(found, null, 1));
console.log(JSON.stringify(Object.fromEntries(Object.entries(found).sort((a, b) => a[1] - b[1]))));
console.log("rejected:", JSON.stringify(rejected));
conn.disconnect("component probe finished");
process.exit(0);
