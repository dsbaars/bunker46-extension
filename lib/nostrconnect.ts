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
  // off as coming from this extension, in any spelling that reads as its name.
  const name = parsed.searchParams.get('name') ?? '';
  return !nameSkeleton(name).includes('bunker46');
}

/** Letters from other scripts that look like the Latin letters and digits of "Bunker46". */
const LOOKALIKES: Record<string, string> = {
  В: 'b',
  Β: 'b',
  Ь: 'b',
  ь: 'b',
  Ƅ: 'b',
  ƅ: 'b',
  υ: 'u',
  ս: 'u',
  ʋ: 'u',
  ᴜ: 'u',
  ո: 'n',
  η: 'n',
  п: 'n',
  Ν: 'n',
  ɴ: 'n',
  к: 'k',
  К: 'k',
  κ: 'k',
  Κ: 'k',
  ĸ: 'k',
  е: 'e',
  Е: 'e',
  Ε: 'e',
  ε: 'e',
  ҽ: 'e',
  ɛ: 'e',
  г: 'r',
  ʀ: 'r',
  ᴦ: 'r',
  б: '6',
  Ꮾ: '6',
  Ꮞ: '4',
};

/**
 * `name` reduced to lower-case Latin letters and digits, for matching a protected name in any
 * spelling: compatibility forms folded (fullwidth, ligatures), accents and invisible characters
 * removed, look-alike letters mapped, decimal digits of every script read as 0-9, and everything
 * else (spaces, dashes, dots, zero-width joiners) dropped.
 */
export function nameSkeleton(name: string): string {
  let out = '';
  for (const ch of name.normalize('NFKD').replace(/\p{M}/gu, '')) {
    if (Object.hasOwn(LOOKALIKES, ch)) {
      out += LOOKALIKES[ch];
      continue;
    }
    if (/\p{Nd}/u.test(ch)) {
      out += String(decimalDigitValue(ch));
      continue;
    }
    const lower = ch.toLowerCase();
    if (/^[a-z0-9]$/.test(lower)) out += lower;
  }
  return out;
}

/** Unicode decimal digits come in runs of ten, from zero up. */
function decimalDigitValue(ch: string): number {
  const cp = ch.codePointAt(0)!;
  let first = cp;
  while (/\p{Nd}/u.test(String.fromCodePoint(first - 1))) first--;
  return (cp - first) % 10;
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
