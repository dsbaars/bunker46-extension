import { describe, it, expect, beforeEach } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import QRCode from 'qrcode';
import { createNostrConnectURI } from 'nostr-tools/nip46';
import { DEFAULT_NOSTRCONNECT_RELAYS, NIP46_APP_NAME } from '@/lib/constants';
import { isValidNostrConnectUri } from '@/lib/nostrconnect';
import {
  STORAGE_KEY_NOSTRCONNECT_RELAYS,
  customNostrConnectRelays,
  getNostrConnectRelays,
  isRetiredDefaultRelayList,
} from './nostrconnect-relays';

async function stored(): Promise<unknown> {
  const data = await chrome.storage.local.get(STORAGE_KEY_NOSTRCONNECT_RELAYS);
  return data[STORAGE_KEY_NOSTRCONNECT_RELAYS];
}

beforeEach(() => {
  fakeBrowser.reset();
});

describe('default nostrconnect relays', () => {
  it('no longer include the retired relay.nsec.app', () => {
    expect(DEFAULT_NOSTRCONNECT_RELAYS.some((r) => r.includes('relay.nsec.app'))).toBe(false);
    expect(DEFAULT_NOSTRCONNECT_RELAYS.length).toBeGreaterThan(1);
    for (const relay of DEFAULT_NOSTRCONNECT_RELAYS) expect(relay).toMatch(/^wss:\/\//);
  });
});

describe('isRetiredDefaultRelayList', () => {
  it('matches the old default, ignoring case, blanks and a trailing slash', () => {
    expect(isRetiredDefaultRelayList(['wss://relay.nsec.app'])).toBe(true);
    expect(isRetiredDefaultRelayList(['  WSS://Relay.Nsec.App/ ', ''])).toBe(true);
  });

  it('does not match custom lists, even ones that include the old relay', () => {
    expect(isRetiredDefaultRelayList(['wss://relay.nsec.app', 'wss://relay.example'])).toBe(false);
    expect(isRetiredDefaultRelayList(['wss://relay.example'])).toBe(false);
    expect(isRetiredDefaultRelayList([])).toBe(false);
    expect(isRetiredDefaultRelayList(undefined)).toBe(false);
    expect(isRetiredDefaultRelayList(['wss://relay.nsec.app', 42])).toBe(false);
  });
});

describe('customNostrConnectRelays', () => {
  it('returns the trimmed custom list', () => {
    expect(customNostrConnectRelays([' wss://a.example ', '', 'wss://b.example'])).toEqual([
      'wss://a.example',
      'wss://b.example',
    ]);
  });

  it('returns null when nothing usable was chosen', () => {
    expect(customNostrConnectRelays(undefined)).toBeNull();
    expect(customNostrConnectRelays([])).toBeNull();
    expect(customNostrConnectRelays(['  '])).toBeNull();
    expect(customNostrConnectRelays(['wss://relay.nsec.app'])).toBeNull();
  });
});

describe('getNostrConnectRelays', () => {
  it('uses the defaults when nothing is stored', async () => {
    expect(await getNostrConnectRelays()).toEqual({
      relays: DEFAULT_NOSTRCONNECT_RELAYS,
      custom: false,
    });
  });

  it('drops a stored copy of the retired default, and is idempotent', async () => {
    await chrome.storage.local.set({ [STORAGE_KEY_NOSTRCONNECT_RELAYS]: ['wss://relay.nsec.app'] });

    expect(await getNostrConnectRelays()).toEqual({
      relays: DEFAULT_NOSTRCONNECT_RELAYS,
      custom: false,
    });
    expect(await stored()).toBeUndefined();

    expect(await getNostrConnectRelays()).toEqual({
      relays: DEFAULT_NOSTRCONNECT_RELAYS,
      custom: false,
    });
    expect(await stored()).toBeUndefined();
  });

  it('keeps a custom list untouched, even one that includes relay.nsec.app', async () => {
    const custom = ['wss://relay.nsec.app', 'wss://relay.example'];
    await chrome.storage.local.set({ [STORAGE_KEY_NOSTRCONNECT_RELAYS]: custom });

    expect(await getNostrConnectRelays()).toEqual({ relays: custom, custom: true });
    expect(await stored()).toEqual(custom);
  });

  it('returns a copy, so callers cannot change the defaults', async () => {
    const { relays } = await getNostrConnectRelays();
    relays.push('wss://mutated.example');
    expect(DEFAULT_NOSTRCONNECT_RELAYS).not.toContain('wss://mutated.example');
  });
});

describe('nostrconnect URI with the default relays', () => {
  // Same shape as startNostrConnectConnection(): 64-hex client pubkey and one-time secret.
  const uri = createNostrConnectURI({
    clientPubkey: 'a'.repeat(64),
    relays: DEFAULT_NOSTRCONNECT_RELAYS,
    secret: 'b'.repeat(64),
    name: NIP46_APP_NAME,
  });

  it('names every default relay and passes our own validation', () => {
    const relays = new URL(uri).searchParams.getAll('relay');
    expect(relays).toEqual(DEFAULT_NOSTRCONNECT_RELAYS);
    expect(isValidNostrConnectUri(uri)).toBe(true);
  });

  it('still encodes as a QR code the popup can render', async () => {
    // The popup calls QRCode.toDataURL(uri, { width: 220, margin: 1, … }) with the library's
    // default error correction (M). Three relays need version 12 (65 modules, was 10 with one
    // relay); keep at least 3 CSS px per module so a phone camera reads it off the screen.
    const qr = QRCode.create(uri, { errorCorrectionLevel: 'M' });
    const pxPerModule = 220 / (qr.modules.size + 2 * 1);
    expect(pxPerModule).toBeGreaterThanOrEqual(3);
    await expect(QRCode.toDataURL(uri, { width: 220, margin: 1 })).resolves.toMatch(
      /^data:image\/png;base64,/
    );
  });
});
