/**
 * Which relay URLs the extension connects to when they come from outside: a pasted bunker URI,
 * a NIP-05 document, or the nostrconnect relay setting.
 *
 * Only wss:// to any host, or ws:// to this machine (loopback, for a local relay or bunker).
 * Plain ws:// elsewhere would carry NIP-42 AUTH signatures and the pubkeys in subscriptions in
 * cleartext, and lets a pasted URI point the extension at hosts on the user's network. URLs
 * with credentials are refused, and at most MAX_RELAYS are used.
 */
export const MAX_RELAYS = 10;

function isLoopbackHost(host: string): boolean {
  return (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === '[::1]' ||
    /^127(?:\.\d{1,3}){3}$/.test(host)
  );
}

export function isAllowedRelayUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return false;
  }
  if (parsed.username || parsed.password || !parsed.hostname) return false;
  if (parsed.protocol === 'wss:') return true;
  return parsed.protocol === 'ws:' && isLoopbackHost(parsed.hostname);
}

/** The allowed URLs among `urls`, trimmed, without duplicates, at most MAX_RELAYS. */
export function allowedRelayUrls(urls: readonly unknown[]): string[] {
  const out: string[] = [];
  for (const url of urls) {
    if (!isAllowedRelayUrl(url)) continue;
    const trimmed = url.trim();
    if (!out.includes(trimmed)) out.push(trimmed);
    if (out.length >= MAX_RELAYS) break;
  }
  return out;
}
