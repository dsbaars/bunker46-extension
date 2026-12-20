/**
 * The event a page asks window.nostr.signEvent to sign, reduced to what NIP-01 lets the
 * signer fill in around: kind, created_at, content and tags.
 *
 * The page's own object is never passed on. Extra keys (pubkey, id, sig, or a lookalike
 * "content" key with a zero-width character) would otherwise be shown in the prompt and
 * forwarded to the bunker. One normalized object is what the permission check, the prompt and
 * the signer all see.
 */
import type { NIP07SignEventInput } from './types';

/** NIP-01: kinds are integers between 0 and 65535. */
export const MAX_KIND = 65535;

/**
 * The latest created_at accepted: the end of the range a JavaScript Date can hold (in seconds),
 * the year 275760. Beyond it the prompt cannot show the date at all.
 */
export const MAX_CREATED_AT = 8_640_000_000_000;

export const INVALID_EVENT_ERROR =
  'Invalid event: must have kind (integer 0-65535), content (string), tags (array of string arrays) and created_at (non-negative integer, Unix seconds)';

export function isValidCreatedAt(createdAt: unknown): createdAt is number {
  return (
    Number.isSafeInteger(createdAt) &&
    (createdAt as number) >= 0 &&
    (createdAt as number) <= MAX_CREATED_AT
  );
}

export function isValidKind(kind: unknown): kind is number {
  return Number.isSafeInteger(kind) && (kind as number) >= 0 && (kind as number) <= MAX_KIND;
}

/** The normalized template for `input`, or null when it is not a valid NIP-07 event. */
export function toEventTemplate(input: unknown): NIP07SignEventInput | null {
  if (!input || typeof input !== 'object') return null;
  const e = input as Record<string, unknown>;
  if (!isValidKind(e.kind)) return null;
  if (!isValidCreatedAt(e.created_at)) return null;
  if (typeof e.content !== 'string') return null;
  if (!Array.isArray(e.tags)) return null;
  const tags: string[][] = [];
  for (const tag of e.tags) {
    if (!Array.isArray(tag) || !tag.every((v) => typeof v === 'string')) return null;
    tags.push([...tag]);
  }
  return { kind: e.kind, created_at: e.created_at as number, content: e.content, tags };
}

/**
 * How far ahead of this machine's clock an event may be dated before it counts as dated in the
 * future. Clocks drift a little; ten minutes is far beyond that.
 */
export const FUTURE_SKEW_SECONDS = 600;

/**
 * True when `createdAt` lies further in the future than FUTURE_SKEW_SECONDS. Such an event, once
 * signed, takes the place of every later version of a replaceable kind (a profile, a follow
 * list, a relay list) until that date, and a deletion reaches events published until then.
 */
export function isFutureDated(
  createdAt: number,
  nowSeconds = Math.floor(Date.now() / 1000)
): boolean {
  return createdAt > nowSeconds + FUTURE_SKEW_SECONDS;
}
