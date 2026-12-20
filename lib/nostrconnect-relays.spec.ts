import { describe, it, expect, beforeEach } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import QRCode from 'qrcode';
import { createNostrConnectURI } from 'nostr-tools/nip46';
import { DEFAULT_NOSTRCONNECT_RELAYS, NIP46_APP_NAME } from '@/lib/constants';
import { isValidNostrConnectUri } from '@/lib/nostrconnect';
import {
  STORAGE_KEY_NOSTRCONNECT_RELAYS,
  STORAGE_KEY_SPECIFY_NOSTRCONNECT_RELAYS,
  customNostrConnectRelays,
  getEditableNostrConnectRelays,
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

const CUSTOM = ['wss://relay.example', 'wss://other.example'];
const DEFAULTS = { relays: DEFAULT_NOSTRCONNECT_RELAYS, custom: false };

async function save(opts: { relays?: unknown; specify?: boolean }): Promise<void> {
  if (opts.relays !== undefined)
    await chrome.storage.local.set({ [STORAGE_KEY_NOSTRCONNECT_RELAYS]: opts.relays });
  if (opts.specify !== undefined)
    await chrome.storage.local.set({ [STORAGE_KEY_SPECIFY_NOSTRCONNECT_RELAYS]: opts.specify });
}

describe('getNostrConnectRelays', () => {
  it('uses the defaults when nothing is stored', async () => {
    expect(await getNostrConnectRelays()).toEqual(DEFAULTS);
  });

  it('uses the defaults while the switch is off, and keeps the saved list', async () => {
    await save({ relays: CUSTOM, specify: false });
    expect(await getNostrConnectRelays()).toEqual(DEFAULTS);
    expect(await stored()).toEqual(CUSTOM);
  });

  it('uses the saved list while the switch is on', async () => {
    await save({ relays: CUSTOM, specify: true });
    expect(await getNostrConnectRelays()).toEqual({ relays: CUSTOM, custom: true });
  });

  it('restores the saved list when the switch is turned back on', async () => {
    await save({ relays: CUSTOM, specify: false });
    expect(await getNostrConnectRelays()).toEqual(DEFAULTS);
    await save({ specify: true });
    expect(await getNostrConnectRelays()).toEqual({ relays: CUSTOM, custom: true });
  });

  it('uses the defaults when the switch is on but the saved list is empty', async () => {
    await save({ relays: [], specify: true });
    expect(await getNostrConnectRelays()).toEqual(DEFAULTS);
    await save({ relays: ['  ', ''] });
    expect(await getNostrConnectRelays()).toEqual(DEFAULTS);
  });

  it('drops a stored copy of the retired default, and is idempotent', async () => {
    await save({ relays: ['wss://relay.nsec.app'], specify: true });

    expect(await getNostrConnectRelays()).toEqual(DEFAULTS);
    expect(await stored()).toBeUndefined();

    expect(await getNostrConnectRelays()).toEqual(DEFAULTS);
    expect(await stored()).toBeUndefined();
  });

  it('drops the retired default with the switch off as well', async () => {
    await save({ relays: ['wss://relay.nsec.app'], specify: false });
    expect(await getNostrConnectRelays()).toEqual(DEFAULTS);
    expect(await stored()).toBeUndefined();
  });

  it('keeps a custom list untouched, even one that includes relay.nsec.app', async () => {
    const custom = ['wss://relay.nsec.app', 'wss://relay.example'];
    await save({ relays: custom, specify: true });

    expect(await getNostrConnectRelays()).toEqual({ relays: custom, custom: true });
    expect(await stored()).toEqual(custom);
  });

  it('returns a copy, so callers cannot change the defaults', async () => {
    const { relays } = await getNostrConnectRelays();
    relays.push('wss://mutated.example');
    expect(DEFAULT_NOSTRCONNECT_RELAYS).not.toContain('wss://mutated.example');
  });
});

describe('switch migration for installs that saved relays before the switch existed', () => {
  async function specifyKey(): Promise<unknown> {
    const data = await chrome.storage.local.get(STORAGE_KEY_SPECIFY_NOSTRCONNECT_RELAYS);
    return data[STORAGE_KEY_SPECIFY_NOSTRCONNECT_RELAYS];
  }

  it('turns a missing switch on when a custom list is stored, and uses the list', async () => {
    await save({ relays: CUSTOM });
    expect(await getNostrConnectRelays()).toEqual({ relays: CUSTOM, custom: true });
    expect(await specifyKey()).toBe(true);
    expect(await stored()).toEqual(CUSTOM);
  });

  it('drops the retired default and leaves a missing switch missing', async () => {
    await save({ relays: ['wss://relay.nsec.app'] });
    expect(await getNostrConnectRelays()).toEqual(DEFAULTS);
    expect(await stored()).toBeUndefined();
    expect(await specifyKey()).toBeUndefined();
  });

  it('leaves a missing switch missing when the list is empty or absent', async () => {
    await save({ relays: ['  ', ''] });
    expect(await getNostrConnectRelays()).toEqual(DEFAULTS);
    expect(await specifyKey()).toBeUndefined();

    fakeBrowser.reset();
    expect(await getNostrConnectRelays()).toEqual(DEFAULTS);
    expect(await specifyKey()).toBeUndefined();
  });

  it('never touches an explicit false', async () => {
    await save({ relays: CUSTOM, specify: false });
    expect(await getNostrConnectRelays()).toEqual(DEFAULTS);
    expect(await specifyKey()).toBe(false);
    expect(await stored()).toEqual(CUSTOM);
  });

  it('changes nothing on a second run', async () => {
    for (const setup of [
      { relays: CUSTOM },
      { relays: ['wss://relay.nsec.app'] },
      { relays: CUSTOM, specify: false },
      { relays: CUSTOM, specify: true },
    ]) {
      fakeBrowser.reset();
      await save(setup);
      const first = await getNostrConnectRelays();
      const afterFirst = await chrome.storage.local.get(null);

      expect(await getNostrConnectRelays()).toEqual(first);
      expect(await chrome.storage.local.get(null)).toEqual(afterFirst);
    }
  });
});

describe('getEditableNostrConnectRelays', () => {
  it('shows the saved list whatever the switch says, with the switch', async () => {
    await save({ relays: CUSTOM, specify: false });
    expect(await getEditableNostrConnectRelays()).toEqual({ relays: CUSTOM, specify: false });
    await save({ specify: true });
    expect(await getEditableNostrConnectRelays()).toEqual({ relays: CUSTOM, specify: true });
  });

  it('returns the switch after the migration, so the editor shows it on', async () => {
    await save({ relays: CUSTOM });
    expect(await getEditableNostrConnectRelays()).toEqual({ relays: CUSTOM, specify: true });
  });

  it('shows the defaults when nothing usable is saved, dropping the retired default', async () => {
    expect(await getEditableNostrConnectRelays()).toEqual({
      relays: DEFAULT_NOSTRCONNECT_RELAYS,
      specify: false,
    });
    await save({ relays: ['wss://relay.nsec.app'] });
    expect(await getEditableNostrConnectRelays()).toEqual({
      relays: DEFAULT_NOSTRCONNECT_RELAYS,
      specify: false,
    });
    expect(await stored()).toBeUndefined();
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
    // The shape passes the validator for page-supplied URIs...
    const asOtherApp = new URL(uri);
    asOtherApp.searchParams.set('name', 'Some App');
    expect(isValidNostrConnectUri(asOtherApp.toString())).toBe(true);
    // ...but a page handing over a URI in this extension's name is refused.
    expect(isValidNostrConnectUri(uri)).toBe(false);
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
