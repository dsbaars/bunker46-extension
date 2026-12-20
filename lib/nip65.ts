/**
 * NIP-65 relay lists, in the shape NIP-07's getRelays() returns: { [url]: { read, write } }.
 * @see https://nips.nostr.com/65
 */

export type RelayPolicies = Record<string, { read: boolean; write: boolean }>;

/** More than any real relay list has; a larger one is cut off here. */
const MAX_RELAYS = 30;

/** Read the `r` tags of a kind-10002 event. Only ws:// and wss:// URLs that parse are kept. */
export function relayPoliciesFromEvent(
  event: { tags?: unknown } | null | undefined
): RelayPolicies {
  const out: RelayPolicies = {};
  const tags = Array.isArray(event?.tags) ? event.tags : [];
  for (const tag of tags) {
    if (Object.keys(out).length >= MAX_RELAYS) break;
    if (!Array.isArray(tag) || tag[0] !== 'r' || typeof tag[1] !== 'string') continue;
    // As written in the event, once it is known to be a plain ws(s) URL.
    const url = tag[1].trim();
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'wss:' && parsed.protocol !== 'ws:') continue;
      if (parsed.username || parsed.password) continue;
    } catch {
      continue;
    }
    const marker = typeof tag[2] === 'string' ? tag[2].toLowerCase() : undefined;
    const read = marker === undefined || marker === 'read';
    const write = marker === undefined || marker === 'write';
    const existing = Object.hasOwn(out, url) ? out[url] : undefined;
    out[url] = {
      read: (existing?.read ?? false) || read,
      write: (existing?.write ?? false) || write,
    };
  }
  return out;
}
