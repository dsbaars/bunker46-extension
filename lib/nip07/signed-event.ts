/**
 * Checks what the remote signer hands back before it reaches the page.
 *
 * The page asked for its template to be signed by the user's identity. A signer that returns
 * a different event, one signed by another key, or one with an invalid signature would
 * otherwise be passed on as if it were what the user approved.
 */
import { verifyEvent } from 'nostr-tools';
import type { NIP07SignEventInput, NIP07SignedEvent } from './types';

export const SIGNED_EVENT_MISMATCH_ERROR =
  'The signer returned an event that does not match the request';

function sameTags(a: unknown, b: string[][]): boolean {
  return (
    Array.isArray(a) &&
    a.length === b.length &&
    a.every(
      (tag, i) =>
        Array.isArray(tag) && tag.length === b[i]!.length && tag.every((v, j) => v === b[i]![j])
    )
  );
}

/**
 * The event to return to the page: `signed`, reduced to the NIP-01 fields, if it is a valid
 * signature by `pubkey` over exactly `template`. Null otherwise.
 */
export function checkSignedEvent(
  signed: unknown,
  template: NIP07SignEventInput,
  pubkey: string
): NIP07SignedEvent | null {
  if (!signed || typeof signed !== 'object') return null;
  const e = signed as Record<string, unknown>;
  if (
    e.pubkey !== pubkey ||
    e.kind !== template.kind ||
    e.created_at !== template.created_at ||
    e.content !== template.content ||
    !sameTags(e.tags, template.tags) ||
    typeof e.id !== 'string' ||
    typeof e.sig !== 'string'
  ) {
    return null;
  }
  const event: NIP07SignedEvent = {
    ...template,
    tags: template.tags.map((t) => [...t]),
    pubkey,
    id: e.id,
    sig: e.sig,
  };
  return verifyEvent({ ...event }) ? event : null;
}
