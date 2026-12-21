/**
 * Unencrypted connections (http://, ws://) to the user's own network: a Bunker46 instance or a
 * relay on a home server without TLS. Off by default; the user turns them on in Settings.
 *
 * Off, only this computer (loopback) is reached without TLS. Two reasons: a bunker:// URI from
 * someone else must not make the extension open connections to devices on the user's network
 * (a router's admin page, for instance), and anyone on a shared network can read and change
 * unencrypted traffic, such as the one-time secret a nostrconnect handoff carries or NIP-42
 * AUTH signatures. On a network the user trusts, they may accept that.
 */
export const STORAGE_KEY_ALLOW_LOCAL_CLEARTEXT = 'allowLocalNetworkCleartext';

let allowLocal = false;

export function localNetworkCleartextAllowed(): boolean {
  return allowLocal;
}

export function setLocalNetworkCleartextAllowed(allowed: boolean): void {
  allowLocal = allowed;
}

/** Reads the setting into this context (background, popup). */
export async function loadLocalNetworkSetting(): Promise<boolean> {
  const raw = await chrome.storage.local.get(STORAGE_KEY_ALLOW_LOCAL_CLEARTEXT);
  allowLocal = raw[STORAGE_KEY_ALLOW_LOCAL_CLEARTEXT] === true;
  return allowLocal;
}

/**
 * A DNS name may be written absolute, with a dot at the end ("bunker.local."), which the URL
 * parser keeps. It names the same host.
 */
function withoutTrailingDot(host: string): string {
  return host.endsWith('.') ? host.slice(0, -1) : host;
}

/** `host` as URL.hostname gives it: lower case, IPv6 in brackets. */
export function isLoopbackHost(name: string): boolean {
  const host = withoutTrailingDot(name);
  return (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === '[::1]' ||
    /^127(?:\.\d{1,3}){3}$/.test(host)
  );
}

/**
 * A host on the user's own network: a private or link-local IPv4 address (10/8, 172.16/12,
 * 192.168/16, 169.254/16), a unique-local or link-local IPv6 address (fc00::/7, fe80::/10), a
 * name under .local, .lan, .home.arpa or .internal, or a name without a dot (local DNS).
 */
export function isLocalNetworkHost(name: string): boolean {
  const host = withoutTrailingDot(name);
  const v4 = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(host);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return (
      a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254)
    );
  }
  if (host.startsWith('[')) return /^\[(f[cd][0-9a-f]{2}|fe[89ab][0-9a-f]):/.test(host);
  if (/\.(local|lan|home\.arpa|internal)$/.test(host)) return true;
  return host.length > 0 && !host.includes('.') && !host.includes(':');
}

/** Whether an unencrypted connection to `host` is allowed: loopback, or the local network if on. */
export function mayUseCleartext(host: string): boolean {
  return isLoopbackHost(host) || (allowLocal && isLocalNetworkHost(host));
}
