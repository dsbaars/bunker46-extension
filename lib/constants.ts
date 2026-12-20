/**
 * Default relays for a Nostr Connect URI (connecting via QR/URI). Three independent operators,
 * all run for NIP-46 and none requiring NIP-42 auth, so connecting needs no AUTH event (which
 * links the client key to the user's IP) for relays the user did not pick. After connecting,
 * the signer can move the session to its own relays (NIP-46 `switch_relays`).
 */
export const DEFAULT_NOSTRCONNECT_RELAYS = [
  'wss://relay.nip46.com',
  'wss://nrs.primal.net',
  'wss://bucket.coracle.social',
];

/** Public profile directory relay (kind 0 metadata lookups). */
export const PURPLE_PAGES_RELAY = 'wss://purplepag.es';

/** Fallback relays for kind 0 when session / purplepag miss or are slow. */
export const KIND0_FALLBACK_RELAYS = ['wss://relay.primal.net', 'wss://relay.damus.io'] as const;

export const NIP46_APP_NAME = 'Bunker46 Extension';
