/**
 * Which relays a `nostrconnect://` URI names: the user's own list from Settings, or the
 * defaults.
 */

import { DEFAULT_NOSTRCONNECT_RELAYS } from '@/lib/constants';

export const STORAGE_KEY_NOSTRCONNECT_RELAYS = 'nostrConnectRelays';
/** The "Specify nostrconnect relays" switch in Settings. */
export const STORAGE_KEY_SPECIFY_NOSTRCONNECT_RELAYS = 'specifyNostrConnectRelays';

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
 * The saved list, or null. A stored copy of the retired default is removed on the way
 * (idempotent), so it cannot pin the dead relay and later default changes apply.
 */
async function savedNostrConnectRelays(stored: unknown): Promise<string[] | null> {
  if (isRetiredDefaultRelayList(stored)) {
    await chrome.storage.local.remove(STORAGE_KEY_NOSTRCONNECT_RELAYS);
  }
  return customNostrConnectRelays(stored);
}

/**
 * Relays for a new nostrconnect URI. The saved list applies only while the "Specify
 * nostrconnect relays" switch is on; otherwise the defaults do.
 */
export async function getNostrConnectRelays(): Promise<{ relays: string[]; custom: boolean }> {
  const data = await chrome.storage.local.get([
    STORAGE_KEY_NOSTRCONNECT_RELAYS,
    STORAGE_KEY_SPECIFY_NOSTRCONNECT_RELAYS,
  ]);
  const saved = await savedNostrConnectRelays(data[STORAGE_KEY_NOSTRCONNECT_RELAYS]);
  const custom = data[STORAGE_KEY_SPECIFY_NOSTRCONNECT_RELAYS] === true ? saved : null;
  return custom
    ? { relays: custom, custom: true }
    : { relays: [...DEFAULT_NOSTRCONNECT_RELAYS], custom: false };
}

/**
 * The list the Settings editor shows: the saved one, or the defaults. It ignores the switch:
 * the list stays stored while the switch is off, so turning it back on shows the user's
 * relays again.
 */
export async function getEditableNostrConnectRelays(): Promise<string[]> {
  const data = await chrome.storage.local.get(STORAGE_KEY_NOSTRCONNECT_RELAYS);
  const saved = await savedNostrConnectRelays(data[STORAGE_KEY_NOSTRCONNECT_RELAYS]);
  return saved ?? [...DEFAULT_NOSTRCONNECT_RELAYS];
}
