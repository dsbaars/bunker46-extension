/**
 * Which relays a `nostrconnect://` URI names: the user's own list from Settings, or the
 * defaults.
 */

import { DEFAULT_NOSTRCONNECT_RELAYS } from '@/lib/constants';

export const STORAGE_KEY_NOSTRCONNECT_RELAYS = 'nostrConnectRelays';

/**
 * The only default of earlier versions. relay.nsec.app no longer answers (#9). Settings
 * prefilled it, so a stored list that is exactly this is the old default saved unchanged,
 * not a choice: it is dropped, and the current defaults apply.
 */
const RETIRED_DEFAULT_NOSTRCONNECT_RELAYS = ['wss://relay.nsec.app'];

function comparableRelay(url: string): string {
  return url.trim().toLowerCase().replace(/\/+$/, '');
}

/** True when `stored` is exactly the retired default (ignoring case, blanks, trailing '/'). */
export function isRetiredDefaultRelayList(stored: unknown): boolean {
  if (!Array.isArray(stored) || !stored.every((r) => typeof r === 'string')) return false;
  const relays = (stored as string[]).map(comparableRelay).filter((r) => r.length > 0);
  return (
    relays.length === RETIRED_DEFAULT_NOSTRCONNECT_RELAYS.length &&
    relays.every((r, i) => r === RETIRED_DEFAULT_NOSTRCONNECT_RELAYS[i])
  );
}

/** The user's own relays from storage, or null when they chose none (the defaults apply). */
export function customNostrConnectRelays(stored: unknown): string[] | null {
  if (!Array.isArray(stored) || isRetiredDefaultRelayList(stored)) return null;
  const relays = stored
    .filter((r): r is string => typeof r === 'string')
    .map((r) => r.trim())
    .filter((r) => r.length > 0);
  return relays.length > 0 ? relays : null;
}

/**
 * Relays for a new nostrconnect URI. A stored copy of the retired default is removed on the
 * way (idempotent), so it cannot pin the dead relay and later default changes apply.
 */
export async function getNostrConnectRelays(): Promise<{ relays: string[]; custom: boolean }> {
  const data = await chrome.storage.local.get(STORAGE_KEY_NOSTRCONNECT_RELAYS);
  const stored: unknown = data[STORAGE_KEY_NOSTRCONNECT_RELAYS];
  if (isRetiredDefaultRelayList(stored)) {
    await chrome.storage.local.remove(STORAGE_KEY_NOSTRCONNECT_RELAYS);
  }
  const custom = customNostrConnectRelays(stored);
  return custom
    ? { relays: custom, custom: true }
    : { relays: [...DEFAULT_NOSTRCONNECT_RELAYS], custom: false };
}
