/**
 * The confirmation shown before a nostrconnect: link from a web page is handed to the user's
 * Bunker46 instance.
 *
 * The bunker can only show what the URI says, a name, website and permissions the page chose.
 * It cannot know which site the link came from. The extension does (sender.url), so it shows
 * that first, next to what the link claims, and hands the URI over only after the user agrees.
 */
import { methodKey } from './permissions';

/** A confirmation not answered within this time is dropped. */
export const HANDOFF_TTL_MS = 10 * 60_000;

export const HANDOFF_STORAGE_PREFIX = 'handoff_';

/** A handoff waiting for the user, kept in storage.session (extension pages only). */
export type PendingHandoff = {
  id: string;
  uri: string;
  /** The page's origin, as the browser reported it. */
  origin: string;
  /** The link was clicked in a private window. */
  incognito?: boolean;
  /** The tab the link was clicked in. */
  tabId?: number;
  /** The window the link was clicked in: the import opens there (see openHandoffImport). */
  windowId?: number;
  /** The confirmation's own window or tab, once open. */
  surface?: { kind: 'window' | 'tab'; id: number };
  expiresAt: number;
};

/** NIP-46 method names, mapped to the NIP-07 methods whose labels the extension already has. */
const NIP46_TO_NIP07: Record<string, string> = {
  get_public_key: 'getPublicKey',
  sign_event: 'signEvent',
  nip04_encrypt: 'nip04_encrypt',
  nip04_decrypt: 'nip04_decrypt',
  nip44_encrypt: 'nip44_encrypt',
  nip44_decrypt: 'nip44_decrypt',
};

/** One requested permission: a known method (with its kind), or the raw text. */
export type RequestedPerm = { method: string; kind?: number } | { raw: string };

export function describePerm(perm: string): RequestedPerm {
  const [name = '', param] = perm.split(':', 2);
  const method = Object.hasOwn(NIP46_TO_NIP07, name) ? NIP46_TO_NIP07[name] : undefined;
  if (!method) return { raw: perm };
  if (method === 'signEvent' && param !== undefined) {
    return /^\d{1,5}$/.test(param) && Number(param) <= 65535
      ? { method: methodKey('signEvent', Number(param)), kind: Number(param) }
      : { raw: perm };
  }
  return param === undefined ? { method } : { raw: perm };
}

/**
 * Whether the website the link names is the site that showed it. A page may name any app; when
 * the names differ, the prompt says so.
 */
export function claimedUrlMatchesOrigin(claimedUrl: string | undefined, origin: string): boolean {
  if (!claimedUrl) return true;
  try {
    const claimed = new URL(claimedUrl).hostname;
    const actual = new URL(origin).hostname;
    // The same host, or a subdomain of the site's own host. Not a parent of the site's host:
    // that would let evil.github.io claim github.io, or evil.co.uk claim co.uk, with no warning,
    // and without a public suffix list a registrable domain cannot be told from a public suffix.
    return claimed === actual || claimed.endsWith(`.${actual}`);
  } catch {
    return false;
  }
}
