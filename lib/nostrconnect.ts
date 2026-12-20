/**
 * Validation for `nostrconnect:` URIs handed to us by a web page.
 *
 * A page can put any string on an anchor and have the content script forward it, so the
 * URI is untrusted input: it decides which connection request the user's bunker app is
 * asked to approve. Accept only what NIP-46 actually defines — a client pubkey and at
 * least one relay.
 */

export const NOSTRCONNECT_PREFIX = 'nostrconnect://';

const HEX64 = /^[0-9a-f]{64}$/i;

/** True for `nostrconnect://<64-hex client pubkey>?relay=ws(s)://…`. */
export function isValidNostrConnectUri(uri: unknown): uri is string {
  if (typeof uri !== 'string' || !uri.startsWith(NOSTRCONNECT_PREFIX)) return false;

  let parsed: URL;
  try {
    parsed = new URL(uri);
  } catch {
    return false;
  }

  // Non-special scheme: the client pubkey lands in `hostname` and keeps its case.
  if (!HEX64.test(parsed.hostname)) return false;
  // A path segment would mean the authority is not the whole pubkey.
  if (parsed.pathname && parsed.pathname !== '/') return false;

  // Every relay must be a relay, and there must be one.
  const relays = parsed.searchParams.getAll('relay');
  if (!relays.length || !relays.every((r) => r.startsWith('wss://') || r.startsWith('ws://'))) {
    return false;
  }
  // The bunker app shows this name on its approval screen; a page must not pass its request
  // off as coming from this extension.
  const name = parsed.searchParams.get('name') ?? '';
  return !/bunker\s*46/i.test(name);
}

/** What a valid nostrconnect URI asks for, for the handoff confirmation to show. */
export type NostrConnectRequest = {
  clientPubkey: string;
  relays: string[];
  /** As the page wrote them: claims, not facts. */
  name?: string;
  url?: string;
  /** NIP-46 `perms`: comma-separated `method[:param]`. */
  perms: string[];
};

export function describeNostrConnectUri(uri: unknown): NostrConnectRequest | null {
  if (!isValidNostrConnectUri(uri)) return null;
  const parsed = new URL(uri);
  const param = (key: string) => parsed.searchParams.get(key)?.trim() || undefined;
  return {
    clientPubkey: parsed.hostname.toLowerCase(),
    relays: parsed.searchParams.getAll('relay'),
    name: param('name'),
    url: param('url'),
    perms: (param('perms') ?? '')
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean)
      .slice(0, 50),
  };
}
