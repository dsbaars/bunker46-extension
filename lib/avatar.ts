/**
 * Profile pictures, fetched once by the background and kept as data: URLs.
 *
 * Loading a kind-0 `picture` URL in the popup sent a request to its host every time the popup
 * opened: the user's IP and user agent, on a URL unique to them, and over cleartext for http.
 * Extension pages now load images only from the extension and data: URLs (see the
 * content_security_policy in wxt.config.ts). The picture is fetched when the metadata is
 * refreshed, from https only, small and of a raster image type.
 */
export const MAX_AVATAR_BYTES = 256 * 1024;
const AVATAR_TIMEOUT_MS = 5_000;
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif']);

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

/** The picture at `url` as a data: URL, or null when it cannot or must not be used. */
export async function fetchAvatarDataUrl(
  url: unknown,
  fetchImpl: typeof fetch = fetch
): Promise<string | null> {
  if (typeof url !== 'string') return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
  try {
    const res = await fetchImpl(parsed.toString(), {
      credentials: 'omit',
      redirect: 'follow',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(AVATAR_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    // Redirects are followed (image hosts often send you on to a CDN), but the last hop must be
    // https as well: an http hop could hand back bytes anyone on the network chose.
    if (new URL(res.url || parsed.toString()).protocol !== 'https:') return null;
    const type = (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
    if (!IMAGE_TYPES.has(type)) return null;
    if (Number(res.headers.get('content-length') ?? 0) > MAX_AVATAR_BYTES) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (!bytes.length || bytes.length > MAX_AVATAR_BYTES) return null;
    return `data:${type};base64,${toBase64(bytes)}`;
  } catch {
    return null;
  }
}
