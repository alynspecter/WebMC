import { BlockRegistry } from "./registry";

/**
 * Small hand-written block set used by unit tests (mesher, physics, mesh manager). The client
 * itself builds its registry from the server's block-state table (serverBlocks.ts).
 */
export function registerDefaultBlocks(reg: BlockRegistry): BlockRegistry {
  reg.register({ name: "stone", hardness: 1.5 });
  reg.register({ name: "grass_block", hardness: 0.6, textures: { top: "grass_block_top", side: "grass_block_side", bottom: "dirt" } });
  reg.register({ name: "dirt", hardness: 0.5 });
  reg.register({ name: "cobblestone", hardness: 2 });
  reg.register({ name: "oak_planks", hardness: 2 });
  reg.register({ name: "oak_log", hardness: 2, textures: { top: "oak_log_top", bottom: "oak_log_top", side: "oak_log" } });
  reg.register({ name: "oak_leaves", hardness: 0.2, layer: "cutout", opaque: false });
  reg.register({ name: "sand", hardness: 0.5 });
  reg.register({ name: "gravel", hardness: 0.6 });
  reg.register({ name: "glass", hardness: 0.3, layer: "cutout", opaque: false });
  reg.register({ name: "bedrock", hardness: -1 });
  reg.register({ name: "bricks", hardness: 2 });
  reg.register({ name: "water", shape: "liquid", layer: "translucent", solid: false, hardness: -1, replaceable: true });
  reg.register({ name: "short_grass", shape: "cross", layer: "cutout", hardness: 0, replaceable: true });
  reg.register({ name: "poppy", shape: "cross", layer: "cutout", hardness: 0 });
  reg.register({ name: "dandelion", shape: "cross", layer: "cutout", hardness: 0 });
  return reg;
}
