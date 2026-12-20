import { npubEncode } from 'nostr-tools/nip19';

/** Longest profile name kept, in characters. */
export const MAX_PROFILE_NAME_LENGTH = 64;

// Control characters, and the invisible and direction-changing ones (zero-width, bidi marks,
// embeddings, overrides and isolates, the BOM) a name could use to pass for another.
const HIDDEN =
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;

/**
 * A profile name as the extension stores and shows it: without control, invisible or bidi
 * characters, whitespace collapsed, at most MAX_PROFILE_NAME_LENGTH characters. Undefined when
 * nothing is left. Names come from the kind-0 event of whatever identity a bunker claims, so
 * they are shown next to a short npub, which a name cannot imitate (shortNpub).
 */
export function cleanProfileName(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const cleaned = raw.replace(HIDDEN, '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return undefined;
  const chars = [...cleaned];
  return chars.length > MAX_PROFILE_NAME_LENGTH
    ? chars.slice(0, MAX_PROFILE_NAME_LENGTH).join('').trimEnd()
    : cleaned;
}

/** "npub1abcd…wxyz": enough to tell identities apart. */
export function shortNpub(pubkey: string): string {
  try {
    const npub = npubEncode(pubkey);
    return `${npub.slice(0, 10)}…${npub.slice(-6)}`;
  } catch {
    return pubkey.slice(0, 12);
  }
}
