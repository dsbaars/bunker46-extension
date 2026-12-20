/**
 * Web origins as the scope of NIP-07 approvals and of the privacy-mode whitelist.
 *
 * An approval is a statement about one origin: scheme, host and port. Keyed on the bare
 * hostname it also covered every other port on that host and the plain-http variant of an
 * https site, so a local dev server or a downgraded connection inherited it.
 */

/** Keys that must never become object properties (prototype pollution). */
const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** "https://" + a 253-character hostname + ":65535", with some headroom. */
const MAX_ORIGIN_LENGTH = 300;

/**
 * The http(s) origin of `url`, or null for anything that is not one: opaque origins
 * (file:, data:, sandboxed frames all serialize as "null" and would otherwise share one
 * key), other schemes, and unparsable input.
 */
export function originFromUrl(url: unknown): string | null {
  if (typeof url !== 'string' || !url) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  const origin = parsed.origin;
  if (!origin || origin === 'null' || origin.length > MAX_ORIGIN_LENGTH) return null;
  return origin;
}

/**
 * The origin a message sender acts as, or null when it must not act as any.
 *
 * The URL alone is not enough. A document served with `Content-Security-Policy: sandbox` has
 * an http(s) URL but an opaque origin, so it must not get that URL origin's approvals,
 * whitelist entry or prompt label. The browser reports the real origin as `sender.origin`
 * (Chrome; Firefox may omit it), and a mismatch is refused.
 */
export function originFromSender(sender: { url?: string; origin?: string }): string | null {
  const origin = originFromUrl(sender.url);
  if (!origin) return null;
  if (sender.origin !== undefined && sender.origin !== origin) return null;
  return origin;
}

/**
 * Plain http on anything but the local machine: whoever is on the network path can be the
 * page. Loopback (localhost, 127.0.0.0/8, [::1]) is a secure context, as browsers treat it.
 */
export function isInsecureOrigin(origin: string): boolean {
  if (!origin.startsWith('http://')) return false;
  let host: string;
  try {
    host = new URL(origin).hostname;
  } catch {
    return true;
  }
  const loopback =
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === '[::1]' ||
    /^127(?:\.\d{1,3}){3}$/.test(host);
  return !loopback;
}

/** True when `key` is exactly a canonical http(s) origin, as originFromUrl() returns it. */
export function isOriginKey(key: unknown): key is string {
  if (typeof key !== 'string' || RESERVED_KEYS.has(key)) return false;
  return originFromUrl(key) === key;
}

/**
 * The origin a hostname-keyed entry from an earlier version may stand for: https on the
 * default port, and nothing else. http and other ports are left to be approved again,
 * which fails safe. Null when `host` is not a bare hostname.
 */
export function legacyHostToOrigin(host: unknown): string | null {
  if (typeof host !== 'string') return null;
  const h = host.trim().toLowerCase();
  if (!h || RESERVED_KEYS.has(h)) return null;
  // A hostname has no scheme, path, query, credentials or port.
  if (/[\s/\\?#@<>"'%]/.test(h)) return null;
  // ':' only occurs inside an IPv6 literal, which URL.hostname keeps in brackets.
  if (h.includes(':') && !(h.startsWith('[') && h.endsWith(']'))) return null;
  return originFromUrl(`https://${h}`);
}

/**
 * Re-key a hostname-keyed map (permissions) on origins. Entries already keyed on an origin
 * are kept and win, per inner key, over a legacy entry that maps to the same origin.
 * `changed` is false only when nothing had to be rewritten.
 */
export function migrateHostKeyedMap<T extends Record<string, unknown>>(
  map: Record<string, T>
): { map: Record<string, T>; changed: boolean } {
  const out: Record<string, T> = {};
  let changed = false;
  for (const [key, value] of Object.entries(map)) {
    if (isOriginKey(key)) out[key] = value;
  }
  for (const [key, value] of Object.entries(map)) {
    if (isOriginKey(key)) continue;
    changed = true;
    const origin = legacyHostToOrigin(key);
    if (!origin || !value || typeof value !== 'object' || Array.isArray(value)) continue;
    out[origin] = { ...value, ...(out[origin] ?? {}) };
  }
  return { map: out, changed };
}

/** Re-key a hostname list (privacy-mode whitelist) on origins: deduplicated and sorted. */
export function migrateHostList(list: unknown[]): { list: string[]; changed: boolean } {
  const origins = new Set<string>();
  let changed = false;
  for (const entry of list) {
    if (isOriginKey(entry)) {
      if (origins.has(entry)) changed = true;
      origins.add(entry);
      continue;
    }
    changed = true;
    const origin = legacyHostToOrigin(entry);
    if (origin) origins.add(origin);
  }
  return { list: changed ? [...origins].sort() : (list as string[]), changed };
}
