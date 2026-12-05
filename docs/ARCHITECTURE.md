# WebCraft architecture

WebCraft is a browser client for Minecraft Java Edition 26.3 (protocol 777). It works only in multiplayer: the remote server decides world state and gameplay. The browser can't open TCP sockets, so a small local bridge carries the bytes between a WebSocket and the server's TCP port.

```
browser (apps/client) ──WebSocket──▶ bridge (packages/bridge) ──TCP──▶ Minecraft server
```

All protocol data, block tables and entity models live in the repository. Mojang's textures and data files do not: they are imported from the player's own copy of the game (see Game assets). Without them the client still runs, but every block and item shows the magenta-and-black missing texture.

## Packages

| Package | Role |
|---|---|
| `packages/protocol` | VarInt/VarLong, buffers, framing, zlib compression, network NBT, text, packet IDs (`ids.ts`), connection state machine (handshake → login → configuration → play, transfers, keep-alive, registry data, tags), chunk decoding, slot/component decoding, static registries (`data/registries.ts`: data component types, items). |
| `packages/engine` | Block registry and shape classification (`blocks/`), **block-state table** (`data/blockDefs.ts`), tag check (`data/tagCheck.ts`), chunk store, mesher (greedy, AO, culling), physics/collision, raycast, movement prediction, WebGL2 renderer with texture arrays, input, the missing texture plus pack-texture helpers. |
| `packages/session` | `ServerSession`: play-state logic. It applies chunks, block updates, prediction and sequence acks, inventory, health and death, respawn, dimension changes, chat and commands. |
| `packages/bridge` | TCP⇄WebSocket byte pipe with a token, a browser-origin check and an optional target allowlist (`bridge.config.json`). Each WebSocket gets its own TCP connection, so any number of players share one bridge. With `"lan": true` it listens on all interfaces and also accepts client pages served from this PC's network addresses and host name (`defaultOrigins`); the Vite server reads the same switch. The token is optional (empty: no check). On start, `lanCheck.ts` reports what would stop other PCs connecting: no network address, a Windows firewall profile with no allow rule (or a block rule) for this node.exe, or folders the bridge cannot write. It only reads settings and prints the fix. |
| `apps/client` | Vite app: connect screen, game loop, HUD, workers (`worker.ts`: chunk decode and meshing), texture loading. |

## Self-contained data

- **Block states**: `packages/engine/src/data/blockDefs.ts` lists every block in registration order with its properties. It is expanded to the global state palette by the documented rule: properties are sorted by name and form a cartesian product, with the last property varying fastest. Booleans are ordered `[true,false]`, integers ascending and enums in declaration order. Exports `BLOCK_STATES`, `BLOCK_DEFAULTS` and `BLOCK_IDS`.
- **Items and data components**: `packages/protocol/src/data/registries.ts`. Items come from `items.generated.ts` (generated from live server data during development).
- **`assets/data/`**: vanilla data (tags, recipes, loot tables, worldgen) imported from the game JAR. The client doesn't load it at runtime; it was used during development to name blocks and items and to check the tables.
- **Packet IDs**: `packages/protocol/src/ids.ts`.
- **Live verification**: the server's Update Tags lists block registry ids per tag. `checkBlockTags` compares well-known tags (wool, beds, candles…) with `BLOCK_IDS` and logs a match or an offset. This is how mistakes in the hand-written table show up against a real server. The session also checks a few item tags (`packages/session/src/itemCheck.ts`); when they disagree it switches off item names and placement prediction.
- **Placeholders**: if a block the server has can't be named, a `gapN` property keeps every later state id correct. None is in use now. Unknown property values are named `unknown_N` (note block instruments, potent sulfur).

## Game assets

`packages/bridge/src/assets.ts` copies two trees out of the player's Minecraft 26.3 client JAR into `assets/`, which is never published:

- `assets/minecraft/textures/**` goes to `assets/textures/` (plus a `_list.json` listing in every folder).
- `data/minecraft/**` goes to `assets/data/`; the client does not need it at runtime.

The import runs when assets are missing:
- **The bridge** imports on startup.
- **`start-webcraft.bat`** imports before starting anything, and asks for a path if no JAR is found.
- **Manually:** `npm run import-assets`, with `--jar <path>`, `--force` or `--check`.

The JAR path comes from, in order:
1. `--jar`;
2. `"minecraftJar"` in `bridge.config.json`;
3. the `WEBCRAFT_MINECRAFT_JAR` environment variable;
4. the launcher's default `versions/26.3/26.3.jar` (Windows, macOS, Linux).

**Block models.** The importer bundles the JAR's `blockstates/` and `models/block/` (1,288 + 2,883 files) into `assets/models/blocks.json`. `engine/src/blocks/jarModels.ts` resolves each block state:
- the blockstate's variants or multipart conditions give model references with x/y rotation and uvlock;
- each model's parent chain is followed, merging texture variables (including 26.x `{ sprite }` objects) and taking the nearest elements;
- `bakeModel` produces quads with element rotation (axis or x/y/z form), face UV and rotation, named cullfaces turned with the model, tintindex flags and shade-direction overrides.

Full cubes keep the merged-face path, including rotated ones (logs, furnaces) and weighted random variants (stone, dirt, sand, netherrack and others). Each variant's faces are stored as a texture plus one of 8 rotate/mirror transforms. Everything else is drawn from quads, for any shape.

**Per-position randomness**, matching 26.3's code (`engine/src/blocks/blockRandom.ts`, checked locally against the game's classes run in the interpreter):
- The seed is `Mth.getSeed(x, y, z)`; double plants, doors and beds use the lower half.
- A Java 48-bit LCG picks each weighted model list with `nextInt(totalWeight)`, in selector order.
- Random offsets (39 blocks: flowers, grass, bamboo, dripstone and others) are XZ, or XYZ for grass, fern, dry grass and small dripleaf. They use `Mth.getSeed(x, 0, z)`. The block list and maximum offsets are read from the JAR's `Blocks` and block classes at import.
- The mesh worker receives each section's world origin for this. The render table stores each distinct model piece once (multipart blocks share pieces): about 86k quads, 6.9 MB.

Collision, outline, solidity and render layer still come from the classification in `serverBlocks.ts`, so physics doesn't depend on the import. Blocks the game draws in code (chests, beds, signs, banners, shulker boxes, skulls; their JSON has no elements), plus the grass block and redstone wire, keep the hand-written shapes. So does every block when no assets are imported.

**Entity models.** Mob geometry isn't stored as data in the JAR; the game builds it in code (`LayerDefinitions.createRoots`). `packages/bridge/src/jvm/` holds the tools that read it:
- a class-file reader and a small bytecode interpreter;
- the interpreter runs that method from the JAR's own classes. Library classes are small stand-ins, and calls into anything else (codecs, rendering) return an inert value and are logged.

`packages/bridge/src/entityModels.ts` writes the resulting part trees to `assets/models/entity_layers.json` (361 layers for 26.3, in about 1 s). The format is model space, the same one as the hand-made models: parts with pivot, Z·Y·X rotation and scale, and cubes with origin, size, UV, mirror, per-axis grow, texture scale and visible faces.

The client fetches that file at `/models/` and registers a model (`engine/src/entity/layerModels.ts`) for every entity type that has no hand-made one. It maps the game's part names (`head`, `right_hind_leg`, ...) to animation roles and picks the texture from the imported entity textures.

The hand-made models stay in use: they carry extra rendering logic. They match the extracted cubes, apart from a few texture-mirror flags.

**Creative tabs.** The game fills its creative tabs in code too (`CreativeModeTabs`). `packages/bridge/src/creativeTabs.ts` reads them without running anything:
- each tab's key, row, column, title key, icon and flags come from the builder chain in `bootstrap`;
- the items come from a scan of each tab's display lambda: `Items.X` followed by `Output.accept`;
- coloured sets, copper families (weathering and waxed states) and generated stacks are expanded or written as markers: potions, enchanted books, ominous bottles, fireworks, goat horns, stews and paintings;
- item ids come from the `BlockItemIds` / `ItemIds` constant each `Items` field is registered with (a few field names differ from their ids, e.g. `CUT_STANDSTONE_SLAB`).

It writes `assets/models/creative_tabs.json` (14 tabs, about 1,900 stacks for 26.3, every id checked against the JAR's item list). `apps/client/src/creativeScreen.ts` draws the screen with the game's `creative_inventory` textures. As in the game, the screen is client-side: taking items from a tab only changes the cursor, and every inventory change is sent as Set Creative Mode Slot (`protocol/src/slot.ts` `writeUntrustedSlot`: components are length-prefixed, unlike in server-sent slots). The server applies these without echoing them, so the session updates its copy itself.

**Item icons.** The importer also writes `assets/models/items.json`: the item model definitions (`items/*.json`) and the item models (`models/item/**`). `apps/client/src/itemModels.ts` follows a definition to the models to draw for a stack (conditions and selects take the branch the inventory would) and draws them: flat `builtin/generated` models as their stacked, tinted layers; 3D models (with the block models from `blocks.json` as parents) through their `display.gui` transform, projected orthographically and painted back to front with an affine texture map per quad. Items the game draws in code ("special" models: chests, shulker boxes, banners, heads, the shield, the conduit, the decorated pot, copper golem statues) are built by `apps/client/src/specialItems.ts` from the extracted entity layers and entity textures, placed by the definition's `transformation` and drawn by the same painter. `icons.ts` caches each icon by the models and tints it uses.

The reader is a small built-in ZIP parser (stored and deflate entries). It skips names that would escape the folder, writes to a temporary folder and swaps it in when done, and leaves a `.imported.json` stamp with the source and file counts.

## Textures

`apps/client/vite.config.ts` serves `assets/textures/` at `/textures/`, along with a generated `/textures/manifest.json` that lists `block/*.png` and `item/*.png`. The build copies these files into `dist/textures/`. `apps/client/src/texturePack.ts` decodes each PNG, taking the first frame of an animated strip, into the renderer's 16×16 texture-array layers. `resolvePackBlockTexture` maps the client's texture names to file names (slabs and stairs use their base material), and applies grass and foliage tints to greyscale images. A texture that is missing or fails to decode shows the missing texture (magenta and black, as in the game).

**Local add-ons.** `apps/client/src/local/` and `packages/bridge/src/local/` are git-ignored folders for developer-only tools that are not published: packet capture, performance reports and stand-in textures. `apps/client/src/localAddons.ts` loads any module in the client folder (`import.meta.glob`), and the bridge loads `local/capture` only when `captureDir` is set. Without these folders the client and bridge work normally.

## Threading

The main thread runs the protocol, session, physics and rendering. A `WorkerPool` decodes `level_chunk_with_light` bodies and meshes padded 18³ sections. Meshes go into fixed-size geometry pages: 32,768 quads, about 2.6 MB each, with one vertex buffer and VAO per page and a shared index buffer. A section is drawn with one call, and a VAO is bound only when the page changes. This replaced one growing arena.

The arena was costly on ANGLE/D3D11 with an integrated AMD GPU, measured in the built-in browser. A vertex buffer that has gone idle behaves like static storage, so the next write re-copies the whole buffer. With a 160 MB arena, every frame that uploaded a mesh cost about 10 ms of extra GPU time. A page re-copies only itself. This is the same layout as Sodium's render regions and DivineVoxel's buffer pages. Pages are never grown or copied; empty ones are freed, with one spare kept.

The main thread still builds the padded block, light and biome-tint copies for each mesh job. These read section arrays directly. The tint blend skips one-biome windows and uses a separable 5×5 sum. Each job takes about 0.1 ms; equality with the old code is unit-tested.

Up to 4 workers exist. While the loading screen shows, all of them mesh. In game, only `max(cores / 3, cores - 6)` jobs run at once (Sodium's builder thread rule), so the main thread and the browser's GPU process keep a core. The mesh queue is sorted only when it grows or the player changes chunk.

The queue is pumped by finished jobs, not by frames: when a worker returns a mesh the next job is sent at once, and a short timer restarts the pump when nothing is in flight. Only the main-thread preparation of each job is limited, to a time budget per 16 ms window (24 ms while loading, 4 ms in game). Before this, at most two jobs started per frame, so a large area took about a minute to appear and an edited section (which jumps the queue) showed up long before its neighbours.

## Rendering and culling

- **Frustum:** sections outside the view are skipped.
- **Occlusion (cave culling):** in `render/occlusion.ts`.
  - Each mesh job also returns a 6×6 face-visibility mask from a flood fill of the section's non-opaque blocks. All-air sections are open; buried stone is closed.
  - A breadth-first walk from the camera's section crosses only faces that see each other, and never turns back toward the camera. Sections it does not reach are not drawn.
  - The walk re-runs when the camera changes section, or at most every 100 ms while sections change. It takes about 1 ms at render distance 10.
- **Entities:** drawn only if their box is in the frustum and in a reached section (`WorldRenderer.boxVisible`).
- **Entity models:** each part's cubes are built once in part space and cached per model. Every frame only one 3×4 matrix per part is composed and applied. `buildModelReference` keeps the old builder, and a test checks they match.
- **Batching:** the entity renderer uploads all vertices in one call per pass and skips repeated texture and uniform changes. Glowing particles are merged into one draw per texture.
- **Render scale:** a connect-screen setting renders fewer pixels on GPU-limited machines.

## Packet ordering

Packets are applied strictly in arrival order. Chunk decodes run asynchronously in workers, so `ServerSession.enqueue` holds later packets until earlier decodes have been applied.
