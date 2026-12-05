# WebCraft status

Target: Minecraft Java Edition 26.3, protocol 777. The client is multiplayer-only.

Run it with:

```
npm install
npm run bridge
npm run dev
```

You don't need Minecraft installed, and the project reads no game files.

Evidence levels:
- **unit**: covered by Vitest.
- **fixture**: works against `tools/fixture-server.ts`. This fixture uses our own encoders, so it only proves the client agrees with itself.
- **live**: confirmed against a real server.

## Pass 23: sharing checks, chunk loading, held special items, game menus (2026-12-04)

- **No token needed:** the bridge checks a token only when `bridge.config.json` sets one; the example config and the launcher no longer need it, and the printed links carry one only when set. The origin check (pages from this PC or, in LAN mode, its network addresses) still applies.
- **Startup checks** (`packages/bridge/src/lanCheck.ts`): in LAN mode the bridge reports what would stop other PCs connecting, with the fix for each: no network address; a Windows firewall profile for the current network kind (Private, Public, Domain) with no inbound allow rule, or a block rule, for this node.exe (prints the `New-NetFirewallRule` command to run as administrator); and folders the bridge cannot write. Nothing is changed automatically. This PC: no problems found.
- **Chunks appearing late:** meshing was started by frames, at most two jobs per frame, so about 130 sections/s; a section only jumped ahead when a block in it changed. Finished jobs now send the next job at once, main-thread preparation has a time budget per 16 ms window, and a timer keeps the queue moving when no frames run. Live: the whole loaded area (2,888 meshes, 4,816 empty sections) finished in under 2 s, at 1 fps in a hidden pane.
- **Held special items:** chests, shields, banners, heads, the conduit, decorated pots and copper golem statues are drawn in the hand (first and third person) from the same entity models as their icons, placed by the item model's `firstperson_*` / `thirdperson_*` display transforms. The off-hand item is drawn too, mirrored like the game (left-hand transforms, falling back to the right-hand ones).
- **Bed:** the "Leave Bed" button is gone; Shift (sneak) leaves the bed, as in the game. Esc also leaves it.
- **Menus:** the pause, death, disconnected and code-of-conduct screens use the game's titles and button labels ("Game Menu", "Back to Game", "Disconnect", "You Died!", "Respawn", "Title Screen", "Back to Server List") and the game's button sprites from the imported textures. Status lines that were not from the game moved from the chat to the browser console.
- **Chat commands:** "/" opens the chat with "/" typed, also on keyboard layouts where "/" is on another key; the browser's quick find no longer takes "/" or "'". Up/Down recall sent messages. Commands go out as `chat_command` (checked live with /msg).
- **Not done:** the death screen does not show the death message or score; the menus use the browser font, not the game's.

## Pass 22: several players over the local network (2026-12-04)

- **LAN mode** (`"lan": true` in `bridge.config.json`, or `WEBCRAFT_LAN=1`):
  - the bridge and the Vite client server listen on every interface instead of 127.0.0.1;
  - the bridge accepts client pages served from this PC's network addresses and host name, on top of localhost. Before, a page opened from another PC was refused at the WebSocket upgrade (403), and the servers could not be reached from other PCs at all;
  - the token is optional (see Pass 23);
  - the bridge and the launcher print the address other PCs open;
  - a page opened from another PC points its bridge field at the PC that served it.
- **Connection printout:** the bridge window and the client window (Vite) both print a "How to connect" block on start: the link for this PC and, in LAN mode, the link for other PCs (with the token, if one is set), or, with LAN mode off, that other PCs cannot connect and how to turn it on.
- **Several players:** each WebSocket already had its own TCP connection; the bridge now logs where each player connects from and how many are active.
- **Checked:** unit tests for the LAN origin list, for a LAN-mode bridge serving three players at once, and for refusing a LAN page outside LAN mode. Live: one player in the game at localhost while a second connection through 192.168.1.234, with that address as its page origin, reached the server (status showed the first player online); a page origin from another address was refused. Not checked from a second physical PC.

## Pass 21: item icons from the game's item models (2026-12-04)

- **Item icons are drawn the way the game draws them** (`apps/client/src/itemModels.ts`, live):
  - the import now also writes `assets/models/items.json`: the JAR's 1,658 item model definitions (`items/*.json`) and 1,309 item models (`models/item/**`);
  - a definition is followed to its models: composites, conditions (`has_component`, `damaged`), selects (the `gui` display context; others take their fallback) and range dispatches (value 0);
  - flat items stack their `layer0..N` textures, each tinted by its tint source (constant, dye, potion, firework, grass);
  - 3D models are turned by their `display.gui` transform, lit like the GUI (top brightest, left lighter than right, or front-lit) and painted back to front.
- **Fixed by this:** arrows and tipped arrows had lost their shaft (the old code drew only one layer); tipped arrows, potions, leather armour and firework stars now tint only the right layer; stairs, fences, walls, doors, pressure plates, buttons, candles, lanterns, signs and other shaped blocks show their real shapes.
- **Special items** (`apps/client/src/specialItems.ts`, live): chests, shulker boxes, banners (flag in the dye colour), mob and player heads, the shield, the conduit, the decorated pot and copper golem statues are drawn from the same entity models the game uses (`entity_layers.json`) and their entity textures, placed by the definition's `transformation`.
- **Texture names without `#`:** a model face may name its texture variable without the `#` (heavy_core says `"all"`). Both the icon renderer and the in-world block models now resolve it as a variable; heavy_core showed the missing texture before.
- **Checked:** every one of the 1,631 items in the creative tabs was drawn on a contact sheet and looked over page by page; none is missing a definition, a model or a texture.
- **Not done:** banner patterns, shield patterns and decorated pot sherds are not drawn yet (plain banners, shields and pots are); compasses, clocks and other animated item textures show their first frame.

## Pass 20: publishing cleanup (2026-12-04)

- **Kept off GitHub:** the packet capture tool, the client's per-second performance reports (both could write gigabytes over long sessions) and the procedural stand-in textures. They now live in git-ignored `local/` folders and still work on a developer's machine.
- **What a published copy does instead:**
  - any texture not imported from the JAR shows the game's magenta-and-black missing texture;
  - a missing breaking stage is left blank;
  - `captureDir` prints a notice and records nothing.
- **Checked both ways.** Without the `local/` folders: typecheck clean, 307 tests pass, the client builds (with `creative_tabs.json`) and the bridge starts. With them: 312 tests pass, capture records again, and the client played live on the test server with all 831 item textures.
- Earlier commits still hold the old copies of these files in the repository history.

## Pass 19: creative inventory (2026-12-04)

- **Creative inventory:** pressing E in creative mode opens the game's creative screen.
  - **Tabs and order:** Building Blocks, Colored Blocks, Natural, Functional, Redstone, Tools & Utilities, Combat, Food & Drinks, Ingredients, Spawn Eggs, Search and Survival Inventory, in the game's order. The asset import reads them from `CreativeModeTabs` in the player's JAR into `assets/models/creative_tabs.json`; existing imports gain the file on the next start.
  - **Generated stacks:** every potion, splash and lingering potion and tipped arrow; max-level enchanted books, with all levels in Search; ominous bottles I–V; rockets of flight 1–3.
  - **Search:** filters by English name.
  - **Survival Inventory tab:** armour, offhand and the delete slot (shift-click clears the inventory).
  - **Controls:** left click takes one, shift-click a full stack, middle click a full stack, and right click on the list removes one. Keys 1–9 put the hovered item in the hotbar, and Q drops it. Clicking outside the window drops the cursor stack.
  - **Server:** changes are sent with Set Creative Mode Slot, using the untrusted slot form with length-prefixed components (unit).
- **Live (test server):**
  - taking stacks into the hotbar, half-stack pickup, placing into the main inventory, the delete slot and E to close all work;
  - Search for "diamond" gave 16 results;
  - after a reconnect the server still had a 64 oak log stack, a Swiftness potion, an enchanted book and Poison tipped arrows with their components.
- **Not done:**
  - Saved Hotbars and Operator Utilities tabs: optional in the game, left out here;
  - goat horn, suspicious stew and painting variants: one plain item each;
  - the ominous banner.
- **Existing bug seen while testing:** chest items (and the Survival Inventory tab icon) draw as plain cubes, because the item icon code does not draw the game's chest models.

## Pass 18: play-test fixes (2026-12-04)

Fixes from a second tester's report. "Live" means checked on the test server in this pass; "unit" means covered by a new test.

- **No server address in the config:** the bridge now connects to any server when `allowedTargets` is empty or missing (the default). It still listens only on 127.0.0.1 and needs the token from an allowed browser origin. `allowedTargets` still works as an optional limit. Live: joined the test server, including its Transfer to a raw IP, with no list.
- **Seeing through the world next to shaped blocks** (pointed dripstone, sulfur spike, amethyst clusters and buds, chorus plants and flowers, pots, hoppers, composter, ...): these fell through to "cube" and were marked opaque, so neighbours hid their faces and the blocks blocked light. A model block now counts as opaque only if its quads close all six sides. The same fix stops chorus and filled composters from drawing black, since their own cell had no light. Unit.
- **Water drawn as flowing:** the surface used to drop at any non-opaque neighbour. Vanilla `getHeight` ignores "legacy solid" neighbours, those whose collision bounds average ≥ 0.729 or are full height, such as ice, glass, farmland and leaves. Still water beside ice and the 2x1 farm water in villages are now level. Unit, and checked live at the frozen river.
- **Soul sand and mud:** collision is 14 px high, as on the server, with a full outline.
- **Entity IDs:** `enderman` and `end_crystal` were swapped, so were `splash_potion` and `lingering_potion`. `cushion` (new in 26.x) was missing and `fishing_bobber` sits last. The list now comes from `EntityTypes.<clinit>` in the JAR. Unit, and live: an enderman spawned as an enderman.
- **Entity data:** the decoder knew 13 of the 44 serializers and stopped at the first unknown one, losing every later field. It now reads all of them except particles and profiles (order from `EntityDataSerializers.<clinit>`). Field slots were checked against the JAR. In 26.3 slimes and magma cubes are ageable (size moved to slot 18), sheep wool is 18, axolotl variant 18 and horse variant 19. Unit.
- **Mobs:**
  - **Babies:** use the game's baby models (`<mob>_baby` layers) and `_baby` textures; other babies draw at half size.
  - **Slimes and magma cubes:** sized by their size value, with the game's jump squish. Magma cubes, piglins, piglin brutes, zombified piglins, cats and ocelots now use the extracted models.
  - **Variant textures:** cat, wolf (wild or tame), pig, cow, chicken, frog and zombie nautilus textures come from the server's registries. Live: cold cows loaded `cow_cold`.
  - **Iron golem cracks:** shown by health (live: a golem at 37/100 showed `crackiness_medium`).
  - **Saddles:** drawn from equipment slot 7 with the game's `#saddle` layer and texture, e.g. striders.
  - **Burning mobs:** show flames.
  - **Ender dragon:** faces its flight direction, with wing flaps following the game's `flapTime` (slower when flying fast, halved while perched).
  - **End crystals:** spin and bob over their base and draw the healing beam to their target.
  - **Shulkers:** turned to the face they're attached to.
  - **Shulker bullets:** use the game's model and spark texture.
- **Player:**
  - **Getting out of bed:** sneak, Esc, or the Leave Bed button sends Player Command 0 (STOP_SLEEPING). You could not leave before.
  - **In bed:** the screen fades to dark blue like the game, and the eye sits low on the bed.
  - **First-person fire overlay** while burning.
  - **Eating at full hunger:** the food no longer stays raised after eating.
- **Items:**
  - **Potions:** colours, names ("Splash Potion of Poison") and tipped arrow names come from the potion registry and effect colours read from the JAR (live).
  - **Enchanted items:** show a glint tint in the hotbar and screens. It's static; the game's is animated.
  - **Inventory:** lists active effects with icon, level and time left (live).
  - **Villager trades:** a trade's use count goes up locally when its result is taken, so used-up trades show as out of stock, as the game's client does.
- **Texture loading:** the client started about 2,100 texture downloads at once and the browser refused most of them. Only 70 of 831 item textures loaded, so most items showed generated icons. Downloads are now limited to 48 at a time, with one retry, and the manifest lists which block textures are animated, which removed about 1,700 `.mcmeta` requests that returned 404. Live: 831 of 831 items.
- **Chunks blank until hit:** a failed or cancelled mesh job now re-queues its section, a few times at most; before, the section stayed blank until a block in it changed. The tester's exact cause isn't confirmed.
- **Not done** from the report:
  - spear animation and attack;
  - locator bar;
  - spawner mob and particles;
  - blaze projectile visibility;
  - composter, nautilus, end crystal explosion and other particles;
  - dragon head and neck chain, dragon head block;
  - sulfur cube details;
  - rare ghost items and a nether chunk that didn't load;
  - the snow-corner kick;
  - the held amethyst model;
  - armour on baby models.

## Pass 17: ice, flowing lava, portal overlay (2026-11-30)

- **Water under ice showed through in dark-blue patches:** ice top faces were merged into large quads. Nearby sections sort translucent quads by their centres, and a big merged ice quad could sort behind the small water quads under it, so the water was drawn over the ice. Translucent cube faces (ice, glass, slime) are no longer merged, as in the game.
  - Checked live on a frozen river (81 ice-over-water cells): the patches are gone.
- **Flowing water and lava textures:** `water_flow` and `lava_flow` are 32 px textures that the game samples 16 px per block at full resolution. They were shrunk to 16 px, which dropped every other pixel and lost the flow pattern; a full-resolution 16 px region is used now. Not checked live, since there's no flowing lava near the test spawn.
- **Nether portal overlay:** the animated `nether_portal` texture over the screen while standing in a portal, as vanilla `Gui.renderPortalOverlay` does. Intensity rises 0.0125 per tick inside (full after 4 s) and falls 0.05 per tick outside; alpha is `i^4·0.8 + 0.2` below full.
  - Checked live by forcing the in-portal state: 50 ticks gave intensity 0.625 and alpha 0.32, with the overlay drawn under the hotbar.
  - Not done: the screen wobble.

## Pass 16: random block variants and offsets (2026-11-30)

- **Random variants:** blocks with weighted variants now pick per position, like the game. That's stone, deepslate, dirt, sand, red sand, netherrack (16 variants), bedrock, podzol, mycelium, concrete powder, lily pads, sea pickles, fire, bamboo, chorus and turtle eggs.
  - The seed formula, the random generator and the pick were read from 26.3's code.
  - The TypeScript port matches the game's own `Mth.getSeed` and `SingleThreadedRandomSource`, run in the interpreter: 400 positions, 1,600 draws, 0 mismatches (local check). Unit tests include `java.util.Random` reference values.
- **Full cubes keep merged faces and smooth lighting:** each variant's faces are stored as texture plus rotate/mirror transform, and the merge key includes the transform. Rotated logs and furnaces also moved back from the quad path to merged faces. Bottom faces now match the game's orientation; they used to be mirrored.
- **Offsets:** flowers, grass, ferns, tall plants, bamboo, roots, dripstone, eyeblossoms, dry grass and small dripleaf are shifted by the game's position-based offset. 39 blocks are listed by the importer from the JAR's `Blocks` class, with maximum offsets from the block classes (dripstone 0.125, small dripleaf vertical 0.1).
- **Cost:** meshing 931 real sections took 1.71 ms each, against 2.26 ms on the old hand path, with 10% more opaque quads because random rotations break up some merges.
- **Checked live:** grass tufts are irregularly placed and sunk. Stone variation couldn't be judged in the dark cave tested.
- **Not done:** outlines and hitboxes of offset plants aren't shifted with them (the game shifts the outline too).

## Pass 15: block models from the player's JAR (2026-11-30)

- **Before:** every non-cube block shape was rebuilt by hand in `geometry.ts` (end portal frame, torches, anvils and so on), and odd blocks had to be found and fixed one by one.
- **Now:** the importer bundles the JAR's 1,288 blockstates and 2,883 block models into `assets/models/blocks.json` (1.8 MB, not published). Existing imports get it automatically.
- **Resolver** (`engine/src/blocks/jarModels.ts`): variants and multipart conditions, parent models, texture variables (including 26.x `sprite` objects), x/y rotation, uvlock, element rotation, face UV and rotation, named cullfaces, tintindex and shade-direction overrides. Unit-tested.
- **Coverage:**
  - 32,159 block states are drawn from the game's model quads.
  - 3,093 plain cubes keep the merged-face path with the model's textures.
  - The rest are liquids, air, and blocks the game draws in code (chests, beds, signs, banners, shulker boxes, skulls), which keep the hand shapes. So do the grass block (overlay tint) and redstone wire (power colours).
- **Physics:** collision, outlines and solidity are unchanged; they still come from the existing classification.
- **Size:**
  - The render table stores each model piece once (multipart blocks share pieces): 86,191 quads, 6.9 MB. Without sharing it was 427k quads, about 34 MB.
  - Texture-array layers dropped to 1,698 from 1,813, because face textures now come from the model.
  - Building the registry takes about 1.7 s at startup.
- **Checked live** on the test server: end portal frames with eyes (correct facing), anvils, a corner wool stair, fences, trapdoors, a barrel and campfires.
- **Not done:** random variants (weighted models, such as rotated stone or grass) use the first entry. Flower/grass random offsets and the `ambientocclusion: false` flag aren't applied.

## Pass 14: mob models from the player's JAR (2026-11-30)

- **Why only some mobs had models:** the JAR holds model files for blocks and items (4,195) but none for mobs. Mob geometry is built in the game's code (282 model classes), so the 53 models so far were written by hand.
- **Now extracted at import time, like the textures:**
  - A class-file reader and a small JVM bytecode interpreter (`packages/bridge/src/jvm/`) run the game's own `LayerDefinitions.createRoots` from the player's JAR.
  - That produces all 361 model layers in about 1 s, written to `assets/models/entity_layers.json`. It isn't in the repository: no decompiling, no Java source, nothing published.
  - Existing imports get the file added automatically from the same JAR.
- **Accuracy:** the extracted geometry matches the hand-made models cube for cube (size and UV) for creeper, cow, pig, chicken, spider, zombie, iron golem, wolf, bat and blaze.
  - The extracted data also includes parts I had skipped: the villager's hat and the turtle's egg belly.
  - Built meshes are identical for creeper, zombie, iron golem, enderman, bat and horse. For cow, pig, chicken, spider and others the differences are texture-mirror flags on some legs, meaning the hand models had small mirror mistakes.
- **In the game:** 76 more entity types now use the game's models. Checked live with locally placed entities:
  - **Mobs:** ghast, warden, ender dragon, wither, sniffer, camel, ravager, panda, hoglin, zoglin, goat, strider, creaking, breeze, snow golem, copper golem, allay, bee, fox, rabbit, frog, parrot, armadillo, dolphin, guardian, elder guardian, phantom, vex, silverfish, endermite, tadpole, tropical fish, pufferfish, sulfur cube.
  - **Other entities:** every boat and chest boat, every minecart, armor stand, trident, wind charge, shulker bullet, end crystal, evoker fangs, wither skull, llama spit.
- **Textures:** chosen from the imported entity textures by the game's naming (`<type>/<type>`, boats `boat/<wood>`), with a short override list (ender dragon, frog, parrot, rabbit, vex, ravager, zoglin and a few more).
- **Animation:** extracted models get the generic walk and head-look animation through their part names (`head`, `*_leg`, `*_wing`, `tail`).
- **Not done:**
  - the game's keyframe animations (warden, frog, camel, sniffer, armadillo, breeze, creaking and others are data-like and could be extracted the same way);
  - procedural animations (ghast tentacles, dragon flight);
  - baby models (`*_baby` layers exist);
  - texture variants (rabbit colour, frog and parrot type);
  - switching the 53 hand-made models to the extracted ones.
- **Tests:**
  - **Interpreter:** runs a hand-assembled class file (loops, locals, arithmetic, library stand-ins).
  - **Layer conversion:** pivots, roles, scale, visible faces, registration and texture guessing.
  - 298 tests in total.

## Pass 13: assets from the player's own JAR, ready to publish (2026-11-30)

The rule against touching the official game JAR has changed: at the user's request, textures and data are now imported from each player's own Minecraft 26.3 client JAR instead of being kept in the project. That way the repository ships no Mojang files.

- **Importer** (`packages/bridge/src/assets.ts`, `npm run import-assets`):
  - Copies `assets/minecraft/textures/**` into `assets/textures/`, adding a `_list.json` listing in every folder, and `data/minecraft/**` into `assets/data/`.
  - Runs automatically when assets are missing: in the bridge on startup, and in `start-webcraft.bat`, which asks for a path if the default JAR is missing.
  - JAR lookup order: `--jar`, then `"minecraftJar"` in `bridge.config.json`, then `WEBCRAFT_MINECRAFT_JAR`, then the launcher default for Windows, macOS or Linux. An explicit path that doesn't exist is reported before falling back.
  - Uses a built-in ZIP reader (no new dependency), skips unsafe entry names, writes to a temporary folder and swaps it in when done, and leaves a `.imported.json` stamp.
  - Unit-tested with a synthetic JAR. Checked live with the default path and with a custom path containing a space.
- **Live import** from `%APPDATA%\.minecraft\versions\26.3\26.3.jar`: 4,182 textures and 9,883 data files in 16 s. Compared byte by byte with the previous folders:
  - `data/` is identical (9,883/9,883);
  - `textures/` matches in 4,335 files, including all 170 old `_list.json` listings;
  - the differences are 7 title-screen panoramas (unused by the client) and 10 files that exist only in the newer JAR (poplar signs, map icons), so the old folder came from a slightly different build.
- **Client:** loads from the new location (`/textures/` URLs unchanged; `vite.config.ts` now serves `assets/textures`). Checked live: 1,800 block textures loaded, no failed texture requests.
- **Fixed:** the bat and blaze models pointed at `entity/bat.png` / `entity/blaze.png`; the files are `entity/bat/bat.png` and `entity/blaze/blaze.png`. `tools/live/looktex.ts` now checks every mob's texture path against the import: all present.
- **Removed:** the old `textures/` and `data/` folders (backed up, then deleted once the import was verified). Dev tools in `tools/live` now read `assets/data` and `assets/textures`.
- **Ready to publish:**
  - Added `.gitignore`: `assets/`, `node_modules/`, build output, `bridge.config.json`, `tools/live/data/` captures, `.claude/`.
  - Added `README.md`: setup, the JAR import, bug reports, and a not-affiliated notice.
  - `bridge.config.example.json` now has a `minecraftJar` entry.
  - The test server's hostname and IP in tests and docs are replaced with reserved example addresses.
  - No git repository was created.

## Pass 12: loading lag (2026-11-30)

All live numbers below come from the built-in browser on the same hardware as your telemetry: integrated AMD Radeon, Direct3D 11 through ANGLE, 6 cores. Frames were driven by hand, with a 1-pixel `readPixels` after each one so the times include GPU work.

- **Your captures:**
  - `bridge-2026-11-30T07-12-47` (784 s): median 59 fps, p10 43. The new per-part telemetry shows the slow seconds were not JavaScript: about 6.8 ms per frame, with the main thread busy about 25% of each second.
  - The low seconds lined up with chunk loading: about 1,300 sections queued, 11 chunks/s, and up to 270 block updates/s.
- **Cause: GPU stalls on mesh uploads.** Writing a section mesh into the single 160 MB vertex arena added a fixed ~10 ms to that frame (5.1 → 16 ms), whether it was 1 upload or 8.
  - Checked:
    - Separate test buffers up to 192 MB, drawn every frame, take uploads for free.
    - The same arena copied into a fresh DYNAMIC buffer takes uploads for free but draws 2.3 ms slower.
    - A STATIC copy draws fast but has the 10 ms penalty.
  - Conclusion: ANGLE treats an idle buffer as static storage, and each later write re-copies all of it.
  - Not the cause: the write path (DVE's staging buffer + `copyBufferSubData`: no change) and the mesh workers' CPU load (skipping uploads removed the stall).
- **Fix: fixed 2.6 MB geometry pages** (DVE's buffer pages and Sodium's regions; see ARCHITECTURE).
  - Frame plus one upload: 15.6 → 6.0 ms.
  - During a full remesh: median frame 16 → 6.5 ms, and frames over 16.7 ms went from 469 of 1,447 to 0 of 1,457.
  - Steady frames are unchanged (about 5.5 ms).
  - The 48 MB index buffer is no longer rebuilt each time the arena grew.
- **Mesh-job prep on the main thread** (padded block, light and tint copies): 0.26 → about 0.10 ms per section. Unit tests require identical output to the old code. In the browser this is 1.6 → 0.48 ms per frame during a remesh.
- **Light engine:** no per-cell allocation for the dirty sections. Replaying the 14-minute capture (`tools/live/replayperf.ts`, real session code in Node) gives:
  - light work: 6.5 → 4.2 ms per second of play;
  - mesh-job prep: 19.9 → 9.1 ms/s;
  - an identical number of remesh jobs (59,312), so the dirty sections are unchanged.
- **Render scale:** little effect on this GPU at 1280×960 (5.3 → 4.9 ms at 50%). Steady frames here are geometry and draw-call bound, not pixel-bound.
- **Reviewed from DivineVoxelEngine and not adopted:**
  - SharedArrayBuffer chunk data in workers: the copy it avoids is now about 0.5 ms/frame during heavy loading, and it needs cross-origin isolation headers.
  - Float vertex attributes: our packed 20-byte vertices are smaller.
  - The WebGPU ray renderer (`vlox-quantum`): this client targets WebGL2 and Firefox.
  - The zip of the core engine was missing its submodules, so its mesher wasn't available to compare.
- **New tools:**
  - `tools/live/replayperf.ts`: main-thread cost of a capture, per packet type.
  - `tools/live/padbench.ts`: mesh-job prep per section.

## Pass 11: performance (2026-11-29)

All numbers below were measured in the built-in browser on a 6-core machine, against the live test server at render distance 10. Frames were driven by hand because the pane was in the background. The times are main-thread JavaScript per frame, not GPU time.

- **Your capture (`bridge-2026-11-30T06-36-04`):**
  - 362 seconds: median 60 fps, p10 43.
  - The dips line up with 13–18 ms of JavaScript per frame, with 1,000–1,800 draw calls and 300–500k quads.
  - This was CPU-bound, not texture-bound. The block textures are already 16×16.
- **Profile:** entities took 4.2 ms of a 5.7 ms frame. `scene.build` (re-posing every model vertex by vertex) alone took 3.5 ms. World drawing took 1.1 ms.
- **Entity models:** each part is now one matrix applied to cached cubes. It matches the old builder within 1e-4 for every model and pose (unit test). `scene.build` went from 3.46 to 1.38 ms.
- **Entity draws:** one upload per pass, with repeated texture and uniform changes skipped. Glowing particles are merged into one draw per texture.
- **Occlusion culling** (vanilla's and Sodium's section-graph method; see ARCHITECTURE):
  - Checked by pixels: 12 surface views and 24 views from cave air came out identical with culling on and off.
  - The walk takes about 1 ms and runs only when the camera changes section, or while sections change.
  - In a cave: 436 → 45 draw calls, 128k → 14k quads, frame 1.75 → 1.07 ms.
  - Looking down at the surface: 1,132 → 686 draw calls.
- **Entity culling:** entities outside the frustum, or in sections the walk did not reach, are skipped. That's about 55 → 18 mobs built per frame here.
- **Loading:** at most `max(cores / 3, cores - 6)` mesh jobs run in game (all 4 workers behind the loading screen). The mesh queue is no longer sorted every frame.
  - During a full remesh, frames over 12 ms went from 618 of 846 to 3 over 16 ms of 2,253. The median was 2.6 ms.
  - The initial load still takes about 11 s.
- **Steady frame:** 5.65 ms → about 2.8 ms at the surface, about 1.1 ms in caves.
- **Render scale setting** (100 / 75 / 50%) on the connect screen, for GPU-limited machines. Not measured: the pane cannot show GPU time.
- **Telemetry:** the per-second reports now include average time per part and the CPU core count.
- **Also fixed:** untranslated entity names in death messages ("entity.minecraft.zombie" now shows as "Zombie").
- **Reviewed and not adopted:**
  - Sodium's per-facing quad groups. They need multi-draw, which Firefox lacks; without it, draw calls would triple.
  - Lithium and Starlight (server-side logic and light): our tick and light cost about 0.3 ms.
  - FerriteCore (Java memory layout).

## Pass 10 (2026-11-29, from the real-client capture)

The capture is `tools/live/data/capture.jsonl`, connection 84, with chat markers for each step. The WebCraft side of the same session is in `captures/bridge-2026-11-30T04-29-42-347Z.jsonl`.

- **Interact (serverbound 0x1a):** VarInt entity, VarInt hand, LpVec3 hit location, bool sneaking. The real client sent it for every step:
  - rotating an item frame;
  - taking a lead off a fence and leading a cow;
  - tying a lead to a fence;
  - leading a wild animal and unleashing it;
  - opening a villager.

  WebCraft now sends it on a fresh right-click on an entity, with a zero location and no swing (as captured). Unit and typecheck only; not tested live.
- **Picking:** items, XP orbs, projectiles and displays no longer take clicks (vanilla isPickable).
- **Trading:**
  - Open Screen menu 19 is `merchant`.
  - Merchant Offers (clientbound 0x35) is decoded exactly. Fixture tests use two captured packets: 2 and 4 offers, one with a cost B and an explorer map.
  - Select Trade is serverbound 0x34 (VarInt index). The server then fills the payment slots.
  - The trading screen is new, drawn from `villager.png` (276×166). It has 7 scrollable trade buttons, prices adjusted by demand and special price, the experience bar, out-of-stock marks and tooltips. Not tested live.
- **Other players' swings:** the server sends no Animate for these. Every swing (hitting air, hitting a mob) arrived as clientbound 0x7b: VarInt entity plus `00 01 06`. It is now read as a 6-tick arm swing. The meaning of the trailing bytes is unknown.
- **Pickups:** Take Item Entity (clientbound 0x7f) is VarInt collected entity, VarInt collector, VarInt count. Collected items and XP orbs now fly to the collector for 3 ticks, and partial pickups stay. Unit-tested.
- **Other ids seen** (named, not used): 0x24 pick block, 0x25 pick entity, 0x39 creative slot, 0x0f command suggestion.
- **Skins:** in this session the server sent a `textures` property for both players, and the user confirmed the WebCraft player showed the real skin. Live.

## Pass 9 (2026-11-29, after the seventh play test)

- **Biome colours:** chunk biomes are now kept. Grass, foliage, dry foliage and water are tinted per biome from `textures/colormap` and the biome registry, with a 5×5 blend. This covers the red `dappled_forest` grass and the bush. Unit-tested; checked live in the test client.
- **Plants and blocks:**
  - `red_shrub` is now a cross model, so there are no see-through cubes.
  - New models: end rod (collision 6..10, which was the cause of the kick), end portal and frame (eye), nether portal, dragon egg and brewing stand. The shelf mushroom shape is approximate.
  - Painting and item frame sides now use the back texture.
- **Translucent:** liquids are drawn first. Nearby sections (up to 48 blocks) sort their quads back to front, so flowing water over ice is visible. Not re-tested live.
- **Movement:** all of these are unit-tested for sprinting only; the rest have not been tested live.
  - Hunger sprint rule (food > 6 or may fly), with a new unit test.
  - Sprint-swimming and the crawl pose (0.6 high) under trapdoors.
  - Levitation, slow falling and jump boost effects (update_mob_effect 0x87 / remove 0x4f).
  - Speed attribute (26).
  - Elytra gliding: a jump in mid-air with an elytra sends Player Command 6.
- **Combat:** holding attack on air no longer repeats swings. Creepers flash and swell (entity data). Unit and fixture only.
- **Mob models:** new models for wolf, cat/ocelot, horse family, bat, turtle, axolotl, shulker (lid by peek), blaze (rotating rods) and lead knot. The polar bear upper body and enderman pivots are fixed. All were checked by rendering locally placed entities in the test client.
  - **Still box-only:** ender dragon, rabbit (layout unknown), sulfur cube, shulker bullet, ghast, bee, panda, goat, guardian, phantom, strider, hoglin, dolphin, parrot, frog, camel, sniffer, warden, breeze, allay, armadillo, creaking and copper golem.
- **Players:**
  - Nametags come from Player Info Update (0x44, 8 actions, decoded from captures).
  - Skins are fetched through the bridge (`GET /skin/<hash>`, textures.minecraft.net only) when the server sends a `textures` property. The test server sends none, so this is unverified live.
- **Rendering:** XP orbs and thrown items (snowball, egg, ender pearl, …) are drawn as camera-facing sprites. Potion icons now composite the liquid overlay.
- **Items:** the data component table was re-measured live (117 ids) and readers were added. 1904/1904 captured item packets now decode, including the End city chest loot that caused "needed 4 bytes, have 0".
- **FPS:** from 5193 telemetry seconds, the median is 60 fps and p10 is 56. Only 3 frames took over 50 ms; the long gaps were the tab in the background.
- **Not done (needs a real-client capture):** the entity Interact packet (item frames, unleash, leading), villager trading (merchant offers), and other players' swing/mining.

## Pass 8 (2026-11-30, after the sixth play test)

- **Shulker kicks (4 in the capture):** a shulker at 53,81,51 faces up; its opening/closing lid (Block Event 0x07, live capture) grows its collision 0.5 block upward, onto the path. The client now tracks lids (0.1 per tick, opening started on our own click, closing held 2 ticks) and collides with them. Not re-tested live.
- **Players:** limb animation interpolated per frame with vanilla's walk formula and the idle arm bob. Skins: the server sends no skin data and both players have offline (v3) UUIDs, so vanilla also shows default skins; real skins would need a Mojang name lookup (not done, needs the user's OK). No swing/mining packets of other players exist in any capture yet.
- **FPS tracker:** the client sends a per-second report and a breakdown for every frame over 80 ms; the bridge writes them into the capture (`dir: "client"`). Summary: `npx tsx tools/live/perf.ts`.
- **Fixed:** campfire food (block entity type 32, Items only); animated textures were never served (`.mcmeta` was blocked by the dev server); smoke drawn after the translucent world; water sides inset (no z-fight with snow layers) and skipped against ice/glass; right-clicks on entities no longer use the block behind (frames stopped breaking); drag-placing shows the split live.
- **Signs:** the captured sign data literally says "WORDSWORDSWORDS" / "Blank -->"; rendered with textures/font/ascii.png.
- **Not done:** entity Interact packet (frames, unleash), mob models for animals without one, other players' swing/mining (needs a capture).

## Pass 7 (2026-11-29, after the fifth play test)

Evidence as before: **unit**, **live (capture)** = layout confirmed in recorded packets, **live (render)** = looked at in a test client (blocks placed client-side only).

- **Fixed regressions from pass 6:** the breaking-crack overlay used the old vertex packing (now drawn again); lead knots were lit from the block under them (black); water quads were drawn twice in the unculled translucent pass (too dark), and water was drawn after ice in the same section (showed through ice). Water is now first in each section's translucent list.
- **Performance:** padded block and light copies read each column once (0.14 ms per section in a benchmark); particles capped at 1,000, culled behind the camera and beyond 48 blocks; mobs behind the camera are not built. Texture mipmaps (lower resolution far away) were already on.
- **Animated textures:** every block texture with a `.mcmeta` animates (water, lava, fire, campfire fire and logs, sculk, portals...), frame timing from the mcmeta; only the animated layer and its mip levels are updated. **live (render)**
- **Flowing water:** the flowing texture is turned downhill from the surface slope (vanilla LiquidBlockRenderer UVs); level water uses the still texture. Waterlogged blocks and seagrass/kelp have water drawn around them. **unit** + **live (render)**
- **Models:** glow lichen, sculk vein, vines and resin clumps as planes on their faces; sculk sensors (half-height base with tendrils); cows have the 26.x nose; mooshrooms carry their mushrooms (vanilla offsets). **live (render)** (mooshroom, sculk sensor)
- **Items:** torches, levers, ladders, rails and similar are flat items from the block texture; held/dropped block items have each face's own texture; inventory block icons use the vanilla GUI angle (east face left, north face right).
- **Screens:** the game's bitmap font (`textures/font/ascii.png`, vanilla glyph widths) for counts, titles, tooltips, the XP level and sign text (sign text decoded from captures was already right); furnace/smoker/blast furnace flame and arrow from Set Container Property (0x13, **live (capture)**); drag-placing (quick craft, mode 5) with left/right drag. **unit** (drag split)
- **Player and mobs:** body rotation computed client-side (vanilla tickHeadTurn: follows movement, dragged when the head turns past 50 degrees), so heads no longer spin through bodies; arm swing from the Animate packet (0x02; animation 1 is inferred to be the main-hand swing in 26.3); crouch pose (body tilt, legs back, head down); arm raised when holding an item; villagers show their biome and profession outfits and level badge (villager data serializer 18, **live (capture)**); cow variant serializers 23/24 no longer stop entity data.
- **Gameplay view:** sprint/fly FOV and bow zoom (vanilla FOV modifier, eased); vanilla eating animation; food can't be eaten with a full hunger bar (except golden apples, chorus fruit, drinks, creative).
- **Time:** the 26.3 time sync usually carries no clocks; the clocks now run locally at their rate, and the clock item and sky follow the overworld clock. **live (capture)**
- **Campfires** show the items cooking on them (block entity Items, vanilla CampfireRenderer placement). Item frames turn their item by its rotation.
- **Not possible from here:** other players' skins: the server sends no skin data (none of 172 captured Player Info packets has a textures property), so default skins by UUID are correct for this server. Right-clicking entities (placing into frames, rotating, unleashing, trading) still needs a capture of the Interact packet. Axolotl and sulfur cube models are not done yet.

## Pass 6: lighting (2026-11-29)

- **Light data:** chunk packets carry sky and block light per section. In 26.3 the four light masks are a byte count plus little-endian bytes (not longs): every chunk in six captures (2,400+) now decodes with no bytes left over, and the number of set bits matches the arrays sent. **live (captures)** + **unit**
- **Storage:** nibble arrays per section (`world/light.ts`). Sections without sky data read like vanilla: the bottom layer of the next section above with data, or 15 under open sky.
- **Light engine (`world/lightEngine.ts`):** the captures contain no Update Light packets when blocks change, so (like the vanilla client) light is recomputed locally after every block change: remove, then spread again, for sky and block light; sky 15 falls straight down through clear blocks; leaves, water, ice, cobweb, slime and honey dim by one more. Emission values per block state follow vanilla (torch 14, glowstone 15, redstone torch 7, candles 3 per candle, ...). Update Light is still handled if a server sends it. **unit**
- **Rendering:** smooth lighting per face corner (average of the clear cells around the corner, like ambient occlusion), a vanilla-style lightmap (f / (4 - 3f), sky scaled by time of day, slightly warm block light, default gamma), the same curve on the CPU for entities, signs, smoke and the hand. **unit** + **live (render)**: a closed test room and a 24-block tunnel built client-side only, and daylight terrain.
- **Not done:** light does not flicker; the nether and end (no sky light sent) are lit as open sky times the dimension brightness.

## Pass 5 (2026-11-29, after the fourth play test)

Evidence: **unit** for every item marked so; **live (render)** means I placed the blocks client-side only (not sent to the server) in a test client connected to the real server, and looked at them with a dev camera (`window.webcraft.game.devCamera`, dev builds only).

- **Captures without the proxy:** the bridge records every connection it relays when `bridge.config.json` has `"captureDir"` (one JSON-lines file per bridge run in `tools/live/data/captures`). `tools/live/replaykick.ts` replays the newest capture by default. **live**
- **Slab kick (captured):** WebCraft crouched one tick early and stepped under a 1.5-high slab while the server still used the standing box. The pose now updates at the end of the tick (vanilla `updatePlayerPose`). **unit** (regression test of the captured spot)
- **Chat:** Player Chat and Disguised Chat are decoded (layout from live captures) and shown with the server's chat-type format, so your own and others' messages appear. **unit** (byte-exact on a captured packet)
- **Translations:** a small English table for container titles ("Chest", "Large Chest", ...), chat formats, joins and common deaths. Other keys still show as `key [args]`. **unit**
- **Sprint:** double-tap W follows vanilla `sprintTriggerTime` (a 7-tick window, checked per tick); glancing collisions no longer cancel sprinting (vanilla `minorHorizontalCollision`). Double-tap was confirmed live before the rework; the reworked logic is not live-tested yet.
- **Block movement properties:** slime bounces (not while sneaking) and is sticky, beds bounce at 0.66, ice/packed/blue ice are slippery, soul sand and honey slow you, honey lowers jumps. **unit**
- **Items:** durability bar (vanilla colours, shown once damaged) instead of "(damage N)"; vanilla-style tooltips with rarity colour, enchantments (from the server's enchantment registry), lore, and attack damage/speed or armour per item; English item names. Values for durability, damage and armour are hand-written vanilla defaults. Not live-checked.
- **Item frames:** the hit box was centred on the block corner (frames arrive at block coordinates) and so hit the neighbouring frame; it is now the vanilla frame box against the wall. Right-clicking entities (placing items in frames, trading) still needs the Interact packet layout, which has not been captured.
- **Compasses and clocks** animate in frames, hands and inventories (spawn from Set Default Spawn Position, layout from a live capture; death location from Login/Respawn).
- **Block models:** a vanilla-style element model (cuboids, per-face texture/UV/rotation, element rotation, blockstate x/y), baked into the section meshes; vertex positions now 1/256 block. Used for torches (full planes with the redstone glow ring), wall torches (22.5° tilt), candles (all sides, wicks), chains (crossed planes), campfires (logs, coals, fire), anvils (with `anvil_top`), piston heads and bases, redstone dust (dot, lines, up the wall, tinted by power), and chests (the block-entity model with the entity chest textures cropped per face; single and double). **unit** + **live (render)**
- **Particles:** vanilla ambient emitters (667 random samples within 16 and 32 blocks per tick): torch flame and smoke, redstone torch dust, candle small flames, campfire lava pops and cosy smoke. **live (render)**
- **Water:** surfaces use vanilla corner-height averaging, so neighbouring levels meet without the steps and gaps; surfaces and sides are drawn from both sides. **unit** + **live (render)**
- **Leads:** Set Entity Link is 0x66 (found in five captures: leashed cows held by leash knots and players). Leash knots use their model and texture; leads are drawn like vanilla's leash renderer. **live (render)**
- **View:** walking bob, hurt tilt and death tilt as in vanilla GameRenderer (bobView, bobHurt; the hurt direction is not known yet, so the tilt always rolls the same way); air bubbles above the food bar. Not live-checked.
- **Still missing:** the Interact packet (frames, villagers), the hurt direction packet.

## Pass 4 (2026-11-29, after the third play test)

- **Item textures:** `textures/item` (832 files) is now used for icons, held items and dropped items. A few items use aliases, such as `clock_00` and `crossbow_standby`, and leather armour is tinted. 1,025 block items have no item texture of their own. They are drawn as isometric 3D block icons and as 3D block models in hands and on the ground. Fences, walls, gates, buttons and pressure plates use their inventory shapes.
- **Dropped items and projectiles** are simulated on the client like vanilla: spawn velocity (now decoded from Add Entity) and Set Entity Motion, then gravity, drag and landing on blocks. Server position packets still correct them.
- **Slimes and sulfur cubes bounce:** the vertical deltas of move packets with kind byte 1/2 are now applied.
- **Breaking overlay** uses the included `destroy_stage_0..9` textures.
- **Item frames:** the frame texture on the back, with a birch border. That texture is now loaded; it was missing before.
- **Bamboo fences and gates** use bamboo planks.
- **Candles** have wicks, and lit candles use the lit texture.
- **Eating, drinking, bows, shields:** Use Item is sent once while the button is held, instead of every 4 ticks, which restarted eating on the server. Release Use (player action 6) is sent for bows, crossbows and tridents; that status is UNVERIFIED. First-person eating bob added.
- **Own damage:** a red screen flash when health drops.
- **Movement kicks, found with a capture of WebCraft itself** (`tools/live/data/capture-webcraft.jsonl`, replayed with `tools/live/replaykick.ts`):
  - **Fence kick:** lit candles stood on top of the fences. Vanilla candles have collision, and two candles reach x = 72.6875, past the fence post. WebCraft gave candles no collision, so it walked 0.06 blocks further than the server allowed. The server teleported it back, it did it again, and the server kicked (26.3 kicks on repeated invalid moves). Candles now use the vanilla candle shapes. In the replay, exactly the rejected positions now collide, and the position the server sent the player back to is clear.
  - **Slab kick, captured** (`tools/live/data/captures/bridge-2026-11-29T09-51-47-631Z.jsonl`): a top slab 1.5 blocks above the floor, with the player flush against its edge. On the tick shift went down, WebCraft switched to the 1.5-high crouching box *before* moving and stepped under the slab. Vanilla updates the pose at the end of the tick, so the server checked that move with the standing box, rejected it and teleported the player back. After a few rejections it kicked. The pose now updates after the move, like vanilla's `updatePlayerPose`, and the player stays crouched while there is no room to stand. Edge back-off follows the sneak key. A regression test rebuilds the captured layout; not yet re-tested live.
  - **Captures from normal play:** the bridge records every packet it relays when `bridge.config.json` has `"captureDir"` (set to `tools/live/data/captures`, one file per bridge run), so sessions started with `start-webcraft.bat` are captured too. Live-checked with a status ping through a test bridge. `npx tsx tools/live/replaykick.ts` replays the newest one, and checks both the standing and the crouching box.
  - **Other collision:** every other block's collision is either vanilla's or larger, which stops the player early and is never rejected.

**Still open:** campfire flames (a cross shape inside a box block), the bat model, the 26.x cow face, flame particles, putting items into item frames (needs the Interact packet layout from a capture), and anvil and iron-bar details I can't verify without seeing them.

## Pass 3 (2026-11-29, after the second play test)

- **Item table measured live:** `tools/live/itemgive.ts` gave the op probe account each item with `/give` and read its id from the slot update. **1,653 of 1,654 ids are measured** (stick = 1060, raw_copper_block = 114, ...). Id 1140 (between the axolotl and tadpole buckets) is unknown: the server rejects `nautilus_bucket`. Only the probe's own inventory was touched (`/clear` after each item).
- **Ghost items:** placing a block and dropping an item now remove it from the hand locally, like the vanilla client. The server sends no slot update for these.
- **Inventory screen:** its keys are handled in the capture phase, so the E that closes it no longer reopens it. The screen also shows a front view of your skin.
- **Heads:** entity angles are normalised to −180..180, so heads no longer spin when looking up or down.
- **Water:** the surface height follows the level (amount 8 − level over 9). Flowing water uses the flow texture. Faces between water of different levels are culled. Water pushes the player along its flow (vanilla's flow rule, 0.014 per tick).
- **Knockback:** Set Entity Motion for the local player sets its velocity. The 26.x compact velocity format was decoded and checked against 473 live packets; the most common vertical value is −0.0784, which is vanilla's resting value.
- **Hurt flash:** Damage Event (0x19) turns the entity red for 10 ticks.
- **Entities:**
  - Falling blocks are drawn.
  - Armour on players and mobs (all materials) is drawn.
  - Sheep wool is drawn in its dye colour (skipped when sheared), and llamas have a model.
  - Held and dropped items are extruded 3D models.
  - Held items use vanilla's first- and third-person transforms, and so does the first-person arm.
- **Blocks:**
  - Boxes can shift and rotate their texture, which fixes candles, wall torches, lanterns, chains and the tripwire hook.
  - Redstone dust is red and follows its connections.
  - The redstone lamp shows its lit texture when powered.
  - Tripwire strings run along their connections.
  - Extended pistons have a thin base, and piston heads have a plate and an arm in all 6 directions.
  - The anvil, campfire and sign shapes follow their state.
- **Sign text:** read from block-entity data (chunk packets and Block Entity Data 0x06) and drawn as a text panel on standing and wall signs.

**Still open:**
- **Item textures:** `textures/item` has 2 PNGs.
- **Player skins:** the server sends no skin data (offline mode), so default skins are correct here.
- **Cow face:** the 26.x cow model layout is unknown.
- **Hanging-sign text** isn't drawn.
- **Llamas** always use the creamy texture.
- **Projectiles** aren't drawn.
- **Drag-spreading** items in screens isn't implemented.

## Latest pass (2026-11-28, after the first play test)

Fixed or added (unit-tested; built; live-probed for protocol parts; not yet re-tested by playing):

- **Movement kicks:** fences, walls, panes, stairs, doors, trapdoors, fence gates and ladders now have their real collision shapes (`packages/engine/src/blocks/geometry.ts`). Fences and walls are 1.5 blocks tall, as the server expects. **Ladder/vine climbing** works the vanilla way: speed clamps, sneak to hold, climb when pushing into the ladder or jumping. Climbable blocks come from the server's `minecraft:climbable` tag.
- **Block shapes and textures:** blocks can now be drawn as several boxes. Fences connect. Stairs have corner shapes. Doors and trapdoors open toward the correct side and use their top/bottom textures. Torches, ladders, buttons, levers, candles, chains, rods, signs, banners, beds and chests now have shapes. State textures cover pistons, dispensers, droppers, observers, furnaces, crops by age, double plants, dripstone/sulfur spikes and more (`blockTextures.ts`). **All 1,365 block texture names resolve to real files in `textures/block`** (`tools/live/missingtex.ts`).
- **Break timing:** a hardness table and tool rules (type and tier from the server's `mineable/*` and `incorrect_for_*_tool` tags, efficiency, in-air and underwater penalties), recomputed every tick. Snow by hand now takes 0.5 s.
- **Crack overlay** covers only the block's actual outline boxes.
- **Arm swing** lasts 300 ms like vanilla. It used to be 6 *frames*.
- **Entities** (live-verified packet layouts, see `tools/live/entitycheck.ts`): spawn, remove, move (26.x flag-byte layout), rotation, head rotation, position sync, equipment and entity data. Entity type ids were solved from live tags (`entities.generated.ts`).
- **Entity rendering:** models are written in vanilla model space with the standard box-UV layout: player (wide and slim, with outer layers), zombie types, skeleton types, illagers, villager, witch, creeper, spider, enderman, pig, cow, sheep, chicken, polar bear, iron golem, slime, squid, cod and salmon. Textures use the 26.x paths (`cow_temperate`, `pig_temperate`...). **Item frames** draw with their item, and **paintings** draw at the right size with the variant from the server's `painting_variant` registry. Dropped items spin and bob. Mobs and players hold their main-hand item. Players use the default skin chosen by UUID.
- **Nametags** show for named entities that have them always visible, or when the entity is under the crosshair.
- **HUD** uses the real GUI sprites (hotbar, selection, hearts, food, experience, crosshair). Set Experience is now parsed.

**Confirmed by a real-client capture (2026-11-28, `tools/live/data/capture.jsonl`, split with `tools/live/segments.ts`):**
- **Attack:** the `attack` packet (0x01) carries the VarInt entity id, followed by the arm swing.
- **Drop:** Player Action status 5 drops one item and 4 drops the stack, with zero position, face and sequence.
- **Containers:**
  - Open Screen is 0x3c: window id, menu type (2 = 9×3 chest), then the title.
  - Container Click is 0x12: window, state id, i16 slot, i8 button, mode, changed slots as hashed stacks, then the carried hashed stack.
  - Container Close is 0x13 with the window id.
  - `writeContainerClick` reproduces three captured clicks byte for byte (`containers.test.ts`).
- **Ladder climbing:** the real client rises 0.1176 blocks per tick with the horizontal-collision flag set, which matches our physics.

**Added from the capture:** inventory (E) and container screens drawn with the real `gui/container` textures. They cover chests of every size, shulker boxes, crafting table, furnaces, dispenser and dropper, hopper, brewing stand, anvil, grindstone, stonecutter, smithing table and enchanting table, with a fallback layout for others.
- **Controls:** left and right click, shift-click, double-click collect, number keys and F to swap, Q and Ctrl+Q to throw, clicking outside to drop, and Esc or E to close.
- **Prediction:** plain stacks are predicted locally. Crafting results, shift-clicks, and stacks with components wait for the server's correction.
- **Not done:** drag-spreading (holding and dragging across slots) isn't implemented.

**Not done yet:**
- **Water flow levels and water push.**
- **Arrows and projectiles; bows and other 3D held-item models.**
- **Real player skins:** the server sends skin URLs, which would need fetching through the bridge.
- **The sulfur cube model:** its 128×128 texture layout is unknown, so it's drawn as a tinted cube.
- **Box-only models:** rabbit, wolf, cat, fox, horse, bat and turtle.
- **Potted plants, mob heads and sign text** are approximate.
- **Item textures:** `textures/item` has 2 PNGs, so most item icons are still procedural.
- **Movement packets:** move packets whose "kind" byte is 1 or 2 (about 7%) aren't fully understood; their y is taken from the next sync.

## Changes in this pass (2026-11-28)

- Removed the dependency on `local-data/`, which had been generated from the 26.3 JAR. These are now gone: the `extract-data` and `import-pack` scripts, the JAR-comparison tests, `/local-data/` serving, and the launcher's extraction step.
- Added a self-contained block-state table (`packages/engine/src/data/blockDefs.ts`). After the live check below it has 1286 blocks and 35,723 states.
- Added self-contained item and data-component registries (`packages/protocol/src/data/registries.ts`). Items are generated from `data/` plus the live check (`items.generated.ts`).
- Textures now load from the included `textures/` folder (`/textures/`) and are copied into builds.
- Update Tags is now parsed in both the configuration and play states. At login the client logs a **block table check** and an **item table check** against the server's tags.
- Fixed the workspace links in `node_modules/@webcraft/*`. They pointed at an old project folder, which broke the session tests and typecheck. Running `npm install` re-linked them.

## Live check (2026-11-28)

The test server was a hosted Paper/Velocity lobby, then a transfer to a vanilla-like 26.3 backend. `tools/probe.ts` dumped two things:

- the server's tags (`DUMP_TAGS`);
- a state-id histogram of 329 loaded overworld chunks (`DUMP_STATES`).

Both are saved in `tools/live/data/`, along with the raw `update_recipes` packet (`DUMP_RAW`).

The table was then aligned in two ways:

- **Block order** comes from tags. `tools/live/align.ts` maps every block whose tag membership is predictable onto the server's block ids.
- **State counts** come from the histogram. Natural terrain is a set of known blocks with characteristic distributions, for example water levels, lava levels, bedrock, ores, geodes, mineshaft fences and rails, and single-face glow lichen. `tools/live/hist.ts`, `range.ts`, `ids.ts` and `blk.ts` show the decoded names.

Result:

- **Block table check: 9/9 tags match.** The table has the server's block count (1286).
- 0 unknown states and 0 decode errors across 329 chunks.
- The 31 anchor states in `blockDefs.test.ts` are the live values.

### What was missing (now added, with real names)

Names come from the project's `data/` folder (`data/tags`, `data/loot_table`, worldgen). `tools/live/names.ts` gives each server block id the set of named tags that contain it and matches it to the block names with the same set. **All 1285 tagged server blocks agree with the table.** Block 0 (air) is the only untagged one.

| Addition | Evidence |
|---|---|
| **Poplar** wood family: planks, sapling, log (right after mangrove log), stripped log, wood, stripped wood, signs, hanging signs, pressure plate, trapdoor, button, stairs, slab, fence gate, fence, door, shelf, potted sapling | tags (13th member of every `wooden_*` tag) + histogram (+114 states at the sign group) |
| `red_poplar_leaves`, `orange_poplar_leaves`, `yellow_poplar_leaves` | histogram (+84) + `data/tags/block/leaves.json`; the order of the three follows that file (assumed) |
| `straw_bed` after the beds | tag signature |
| `red_shrub` after `bush` | tag signature |
| `golden_dandelion` after dandelion, plus its pot | tag signature |
| Wool stairs and slabs, concrete stairs and slabs (16 each) | `wool_stairs`, `wool_slabs`, `concrete_stairs`, `concrete_slabs` |
| `shelf_mushroom` after cocoa (8 states live; properties assumed to be facing + waterlogged) | tag signature + histogram |
| **Sulfur** family (sulfur, potent_sulfur, sulfur, polished and brick slab/stairs/wall, chiseled) and **cinnabar** family (13 blocks) after tuff | loot tables (14 vs 13 blocks tells which is which) + histogram (1239 and 1234 states) |
| `sulfur_spike` after pointed dripstone | `speleothems` tag + histogram |
| Order fixes: purpur slab, waxed copper blocks before copper ore, cut-copper stairs/slabs grouping, smooth stone before cut red sandstone slab | tags |

### Still uncertain in the block table

- **`note_block`** has 200 more states live than its 23 known instruments give (4 more instruments). Their names and positions are unknown, so they appear as `unknown_1..4` at the end of the list. Only note blocks are affected.
- **`potent_sulfur`** has 5 states live. `data/` names only the value `wet`, so the other four are `unknown_1..4`.
- **Order within groups of identical blocks** is assumed. For example, the 13 shelves and the 8 copper blocks before copper ore have identical tags and state counts, so a wrong guess only swaps names inside the group.

## Item table (live: matches)

`packages/protocol/src/data/items.generated.ts` holds 1653 items and is generated by `tools/live/items.ts`:

- **Candidate names per id:** item tags (`data/tags/item` names vs live ids), plus the recipe **property sets** from the live `update_recipes` packet (furnace, blast furnace, smoker and campfire inputs, smithing base/template/addition, brewing), rebuilt by name from `data/recipe`. This pins every tagged id to a group of equal-signature names, and every group balances.
- **Item names:** `data/tags`, `data/recipe` and `data/loot_table`, the previous list (for creative-only items), and five new spawn eggs (`camel_husk`, `nautilus`, `parched`, `sulfur_cube`, `zombie_nautilus`: new mobs in `data/loot_table/entities`).
- **Order within groups and untagged runs** follows the previous list. New items are ranked after the block registered before them.
- **Independent check:** 66 item ids are pinned exactly by constraint-solving the live stonecutter recipes against `data/recipe` (`tools/live/pins.ts`). **The table agrees with all 66.**
- **Live:** the item table check reports 7/7 tags. This is consistent but not independent, because the table was built from those tags.
- **Uncertain:** the 14 ids in `UNCERTAIN_ITEM_IDS` sit in runs where the name and slot counts did not reconcile (around netherite horse armor, the buckets, the nautilus armors, totem/shulker shell, nautilus shell / heart of the sea). Order inside large equal-signature groups outside the stonecutter pins (for example dyes, sherds and spawn eggs) follows the previous list and is not independently confirmed.

The session still switches item names and placement prediction off whenever the item check fails.

## Static registries

- Data component types (`DATA_COMPONENT_TYPES`): follows the 1.21.5 layout and is not live-checked. Components added after 1.21.5 are missing. A slot that uses one stops parsing; `decodeContainerContent` keeps the slots it read before that point and reports the error.
- Items (`ITEMS`): generated, see "Item table" above.
- Packet IDs (`ids.ts`): from the minecraft.wiki 26.3 page. Earlier sessions tested them live.

## Textures

- The loader, tinting, name mapping and the procedural fallback are unit-tested.
- **The included `textures/block/` currently holds only 2 PNGs** (`hay_block_side`, `sulfur_spike_up_tip_merge`) plus 102 `.mcmeta` files, and `textures/item/` holds 4 PNGs. Every other block and item uses procedural textures until those PNGs are added to `textures/`.
- Images become 16×16 texture-array layers. Animated strips use their first frame. Block textures larger than 16 px are scaled down to 16 px, not kept at full size.

## Features

| Feature | Evidence |
|---|---|
| VarInt/VarLong, framing, compression, NBT, UUID/position | unit |
| Handshake, status, login, configuration, play, keep-alive, transfer | unit + fixture + **live** (2026-11-28: lobby → transfer → backend; the probe follows the transfer by hand with `INTENT=3`) |
| Registry data, Update Tags | unit + **live** (15 tag registries received) |
| Chunk decoding (palettes), block updates, section updates | unit + fixture + **live** (329 chunks, 0 decode errors, 0 unknown states) |
| Meshing (greedy, AO, culling), frustum culling, incremental remesh, liquids, boxes/crosses | unit |
| Movement, collision, jump, sprint, sneak, flight | unit + fixture |
| Digging, placement, block-change prediction, sequence acks | unit |
| Inventory sync, hotbar selection | unit (slot ids marked UNVERIFIED in code) |
| Chat and commands (unsigned) | unit |
| Death, respawn, dimension change | unit |
| Bridge (token, allowlist, real sockets) | unit (real `ws` and TCP) |
| Lighting (server light data + client light engine) | unit + live (render) |

## Approximate geometry

Block shapes come from `blocks/geometry.ts` (boxes, or element models for the blocks listed in pass 5). Blocks not covered there still render as cubes (see `blocks/serverBlocks.ts`).
