/**
 * Packet IDs for Java Edition 26.3, protocol 777.
 *
 * Source: minecraft.wiki "Java Edition protocol/Packets" (documents 26.3 / 777, edit of
 * 2026-11-23). This table is the project's self-contained definition; it is not regenerated from
 * game files. Verify changes against a live server (tools/sniff-proxy.ts, tools/probe.ts).
 */
export const PROTOCOL_VERSION = 777;
export const GAME_VERSION = "26.3";

export const PACKET_IDS = {
  handshake: {
    serverbound: { intention: 0x00 },
    clientbound: {},
  },
  status: {
    clientbound: { status_response: 0x00, pong_response: 0x01 },
    serverbound: { status_request: 0x00, ping_request: 0x01 },
  },
  login: {
    clientbound: { login_disconnect: 0x00, hello: 0x01, login_finished: 0x02, login_compression: 0x03, custom_query: 0x04, cookie_request: 0x05 },
    serverbound: { hello: 0x00, key: 0x01, custom_query_answer: 0x02, login_acknowledged: 0x03, cookie_response: 0x04 },
  },
  configuration: {
    clientbound: {
      cookie_request: 0x00,
      custom_payload: 0x01,
      disconnect: 0x02,
      finish_configuration: 0x03,
      keep_alive: 0x04,
      ping: 0x05,
      reset_chat: 0x06,
      registry_data: 0x07,
      resource_pack_pop: 0x08,
      resource_pack_push: 0x09,
      post_effects: 0x0a,
      store_cookie: 0x0b,
      transfer: 0x0c,
      update_enabled_features: 0x0d,
      update_tags: 0x0e,
      select_known_packs: 0x0f,
      custom_report_details: 0x10,
      server_links: 0x11,
      clear_dialog: 0x12,
      show_dialog: 0x13,
      code_of_conduct: 0x14,
    },
    serverbound: {
      client_information: 0x00,
      cookie_response: 0x01,
      custom_payload: 0x02,
      finish_configuration: 0x03,
      keep_alive: 0x04,
      pong: 0x05,
      resource_pack: 0x06,
      select_known_packs: 0x07,
      custom_click_action: 0x08,
      accept_code_of_conduct: 0x09,
    },
  },
  play: {
    clientbound: {
      bundle_delimiter: 0x00,
      add_entity: 0x01,
      // Live captures: VarInt entity id + u8 animation. Animation 1 arrives for attacking iron golems and
      // for the player's own server-side swings: inferred to be the main-hand swing in 26.3 (0 in 1.21).
      animate: 0x02,
      block_changed_ack: 0x04,
      block_destruction: 0x05,
      // Inferred (the early ids match 1.21.5: block_update 0x08): Block Entity Data.
      block_entity_data: 0x06,
      // Live captures: position, u8 action, u8 parameter, VarInt block (shulker box open count 1/0).
      block_event: 0x07,
      block_update: 0x08,
      chunk_batch_finished: 0x0b,
      chunk_batch_start: 0x0c,
      container_close: 0x11,
      // Captured from the real client (2026-11-28): Open Screen when a chest opened.
      open_screen: 0x3c,
      container_set_content: 0x12,
      // Live captures: VarInt window id, i16 property, i16 value (furnace fuel and progress).
      container_set_data: 0x13,
      container_set_slot: 0x14,
      cookie_request: 0x15,
      custom_payload: 0x18,
      disconnect: 0x20,
      disguised_chat: 0x21,
      entity_position_sync: 0x23,
      // Entity movement ids below: inferred from neighbouring ids, confirmed live 2026-11-28 by
      // exact-length parsing of every received packet (tools/live/entitycheck.ts).
      move_entity_pos: 0x36,
      move_entity_pos_rot: 0x37,
      move_entity_rot: 0x39,
      remove_entities: 0x4e,
      rotate_head: 0x55,
      set_entity_motion: 0x67,
      // Live captures (2026-11-29): 8 bytes, i32 leashed entity + i32 holder (leash knots, players).
      set_entity_link: 0x66,
      // Live captures (levitation from a shulker bullet): VarInt entity, VarInt effect, VarInt
      // amplifier, VarInt duration, u8 flags; and Remove Mob Effect: VarInt entity, VarInt effect.
      update_mob_effect: 0x87,
      remove_mob_effect: 0x4f,
      // Live: VarInt entity + f32 yaw (the direction of the hit) for the hurt tilt.
      hurt_animation: 0x2b,
      // Live: VarInt entity, then attributes (VarInt id, f64 base, modifiers); movement speed is 26.
      update_attributes: 0x86,
      set_equipment: 0x68,
      // Live: Damage Event (VarInt entity id first) arrives when an entity is hurt.
      damage_event: 0x19,
      forget_level_chunk: 0x26,
      game_event: 0x27,
      keep_alive: 0x2d,
      level_chunk_with_light: 0x2e,
      light_update: 0x31,
      login: 0x32,
      ping: 0x3e,
      player_abilities: 0x41,
      player_chat: 0x42,
      player_info_update: 0x47,
      player_position: 0x49,
      resource_pack_pop: 0x51,
      resource_pack_push: 0x52,
      respawn: 0x54,
      section_blocks_update: 0x56,
      set_chunk_cache_center: 0x60,
      set_chunk_cache_radius: 0x61,
      set_cursor_item: 0x62,
      set_default_spawn_position: 0x63,
      set_entity_data: 0x65,
      set_experience: 0x69,
      set_health: 0x6a,
      set_held_slot: 0x6b,
      set_player_inventory: 0x6e,
      set_time: 0x73,
      start_configuration: 0x78,
      store_cookie: 0x7a,
      system_chat: 0x7c,
      transfer: 0x84,
      update_tags: 0x89,
      server_links: 0x8c,
      clear_dialog: 0x8e,
      show_dialog: 0x8f,
      // Real-client capture (2026-11-29, trading with a villager): Merchant Offers, sent after Open Screen.
      merchant_offers: 0x35,
      // Same capture: VarInt collected entity, VarInt collector, VarInt count (XP orbs, items).
      take_item_entity: 0x7f,
      // Same capture: VarInt entity + 3 bytes (always 00 01 06) each time another player swung
      // (hitting air, hitting a mob). Replaces Animate for player swings; layout beyond the id unknown.
      entity_swing: 0x7b,
    },
    serverbound: {
      accept_teleportation: 0x00,
      attack: 0x01,
      chat_command: 0x07,
      chat: 0x09,
      chat_session_update: 0x0a,
      chunk_batch_received: 0x0b,
      client_command: 0x0c,
      client_tick_end: 0x0d,
      client_information: 0x0e,
      // Captured from the real client (2026-11-28).
      container_click: 0x12,
      container_close: 0x13,
      configuration_acknowledged: 0x10,
      cookie_response: 0x15,
      custom_payload: 0x16,
      keep_alive: 0x1c,
      move_player_pos: 0x1e,
      move_player_pos_rot: 0x1f,
      move_player_rot: 0x20,
      move_player_status_only: 0x21,
      player_abilities: 0x28,
      player_action: 0x29,
      player_command: 0x2a,
      player_input: 0x2b,
      player_loaded: 0x2c,
      pong: 0x2d,
      punch: 0x2e,
      resource_pack: 0x32,
      set_carried_item: 0x36,
      use_item_on: 0x42,
      use_item: 0x43,
      // Real-client capture (2026-11-29): Interact = VarInt entity, VarInt hand, LpVec3 hit location
      // (relative to the entity), bool sneaking. Attacks use their own packet (attack 0x01).
      interact: 0x1a,
      // VarInt offer index, sent when a trade is picked in the merchant screen.
      select_trade: 0x34,
      pick_item_from_block: 0x24,
      pick_item_from_entity: 0x25,
      set_creative_mode_slot: 0x39,
      command_suggestion: 0x0f,
    },
  },
} as const;

export type ConnectionState = keyof typeof PACKET_IDS;
export type Direction = "clientbound" | "serverbound";

type IdTable = Record<string, number>;

/** Reverse lookup: state → direction → id → name. */
export const PACKET_NAMES: Record<ConnectionState, Record<Direction, Map<number, string>>> = Object.fromEntries(
  Object.entries(PACKET_IDS).map(([state, dirs]) => [
    state,
    {
      clientbound: new Map(Object.entries(dirs.clientbound as IdTable).map(([n, id]) => [id, n])),
      serverbound: new Map(Object.entries(dirs.serverbound as IdTable).map(([n, id]) => [id, n])),
    },
  ]),
) as never;

export function packetId(state: ConnectionState, dir: Direction, name: string): number {
  const id = (PACKET_IDS[state][dir] as IdTable)[name];
  if (id === undefined) throw new Error(`No ${dir} packet "${name}" in state ${state}`);
  return id;
}
