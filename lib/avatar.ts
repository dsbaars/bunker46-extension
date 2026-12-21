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
    // No redirects. Followed, every hop is requested before the last one can be checked: an
    // https URL could send the extension on to plain http, on the user's network as well, and an
    // https -> http -> https chain let whoever answered the http hop pick the picture. A picture
    // behind a redirect is not shown.
    const res = await fetchImpl(parsed.toString(), {
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(AVATAR_TIMEOUT_MS),
    });
    if (!res.ok) return null;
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
