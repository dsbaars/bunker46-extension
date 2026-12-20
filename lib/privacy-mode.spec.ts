import { describe, it, expect, beforeEach } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import {
  getPrivacyMode,
  setPrivacyMode,
  getNostrWhitelist,
  addToNostrWhitelist,
  removeFromNostrWhitelist,
  clearNostrWhitelist,
  deleteProfileWhitelist,
  shouldExposeNostrForOrigin,
} from './privacy-mode';

beforeEach(() => {
  fakeBrowser.reset();
});

describe('privacy-mode', () => {
  it('defaults to privacy mode disabled', async () => {
    expect(await getPrivacyMode()).toBe(false);
  });

  it('setPrivacyMode / getPrivacyMode roundtrip', async () => {
    await setPrivacyMode(true);
    expect(await getPrivacyMode()).toBe(true);
    await setPrivacyMode(false);
    expect(await getPrivacyMode()).toBe(false);
  });
});

describe('whitelist', () => {
  it('starts empty', async () => {
    expect(await getNostrWhitelist()).toEqual([]);
  });

  it('addToNostrWhitelist adds and sorts origins', async () => {
    await addToNostrWhitelist('https://zebra.com');
    await addToNostrWhitelist('https://alpha.com');
    expect(await getNostrWhitelist()).toEqual(['https://alpha.com', 'https://zebra.com']);
  });

  it('addToNostrWhitelist deduplicates', async () => {
    await addToNostrWhitelist('https://x.com');
    await addToNostrWhitelist('https://x.com');
    expect(await getNostrWhitelist()).toEqual(['https://x.com']);
  });

  it('addToNostrWhitelist keeps origins that differ in scheme or port apart', async () => {
    await addToNostrWhitelist('https://x.com');
    await addToNostrWhitelist('http://x.com');
    await addToNostrWhitelist('https://x.com:8443');
    expect(await getNostrWhitelist()).toEqual([
      'http://x.com',
      'https://x.com',
      'https://x.com:8443',
    ]);
  });

  it('addToNostrWhitelist rejects anything that is not a canonical http(s) origin', async () => {
    for (const value of [
      '',
      '   ',
      'example.com',
      'null',
      'file:///tmp/x.html',
      'https://example.com/',
      'https://Example.COM',
      '  https://example.com  ',
      '<script>alert(1)</script>',
      '" onmouseover="alert(1)"',
      'https://' + 'a'.repeat(300) + '.com',
      '__proto__',
    ]) {
      await addToNostrWhitelist(value);
    }
    expect(await getNostrWhitelist()).toEqual([]);
  });

  it('removeFromNostrWhitelist removes existing entry', async () => {
    await addToNostrWhitelist('https://a.com');
    await addToNostrWhitelist('https://b.com');
    await removeFromNostrWhitelist('https://a.com');
    expect(await getNostrWhitelist()).toEqual(['https://b.com']);
  });

  it('removeFromNostrWhitelist is a no-op for missing entry', async () => {
    await addToNostrWhitelist('https://a.com');
    await removeFromNostrWhitelist('https://missing.com');
    await removeFromNostrWhitelist('http://a.com');
    expect(await getNostrWhitelist()).toEqual(['https://a.com']);
  });

  it('clearNostrWhitelist empties the list', async () => {
    await addToNostrWhitelist('https://a.com');
    await addToNostrWhitelist('https://b.com');
    await clearNostrWhitelist();
    expect(await getNostrWhitelist()).toEqual([]);
  });

  it('per-profile whitelist is isolated', async () => {
    await addToNostrWhitelist('https://shared.com');
    await addToNostrWhitelist('https://profile-only.com', 'profile-1');
    expect(await getNostrWhitelist()).toEqual(['https://shared.com']);
    expect(await getNostrWhitelist('profile-1')).toEqual(['https://profile-only.com']);
  });

  it('deleteProfileWhitelist removes profile-specific data', async () => {
    await addToNostrWhitelist('https://x.com', 'p1');
    await deleteProfileWhitelist('p1');
    expect(await getNostrWhitelist('p1')).toEqual([]);
  });
});

describe('whitelist migration from hostnames (#14)', () => {
  it('re-keys hostnames on https at the default port, deduplicated and sorted', async () => {
    await fakeBrowser.storage.local.set({
      privacyModeWhitelist_p1: ['zebra.com', 'Alpha.com', 'https://alpha.com', 'localhost'],
    });
    expect(await getNostrWhitelist('p1')).toEqual([
      'https://alpha.com',
      'https://localhost',
      'https://zebra.com',
    ]);
  });

  it('writes back once and is idempotent', async () => {
    await fakeBrowser.storage.local.set({ privacyModeWhitelist_p1: ['x.com', 'bad host'] });
    const first = await getNostrWhitelist('p1');
    expect(first).toEqual(['https://x.com']);
    const stored = await fakeBrowser.storage.local.get('privacyModeWhitelist_p1');
    expect(stored['privacyModeWhitelist_p1']).toEqual(first);
    expect(await getNostrWhitelist('p1')).toEqual(first);
  });

  it('migrates the legacy unscoped key too', async () => {
    await fakeBrowser.storage.local.set({ privacyModeWhitelist: ['x.com'] });
    expect(await getNostrWhitelist()).toEqual(['https://x.com']);
  });
});

describe('shouldExposeNostrForOrigin', () => {
  it('exposes on every http(s) origin when privacy mode is off', async () => {
    expect(await shouldExposeNostrForOrigin('https://anything.com')).toBe(true);
    expect(await shouldExposeNostrForOrigin('http://localhost:5173')).toBe(true);
  });

  it('never exposes on opaque or non-http(s) origins', async () => {
    expect(await shouldExposeNostrForOrigin('null')).toBe(false);
    expect(await shouldExposeNostrForOrigin('file:///tmp/x.html')).toBe(false);
    expect(await shouldExposeNostrForOrigin('anything.com')).toBe(false);
  });

  it('blocks non-whitelisted origins when privacy mode is on', async () => {
    await setPrivacyMode(true);
    expect(await shouldExposeNostrForOrigin('https://blocked.com')).toBe(false);
  });

  it('allows whitelisted origins when privacy mode is on', async () => {
    await setPrivacyMode(true);
    await addToNostrWhitelist('https://allowed.com');
    expect(await shouldExposeNostrForOrigin('https://allowed.com')).toBe(true);
  });

  it('does not extend a whitelisted origin to another scheme or port', async () => {
    await setPrivacyMode(true);
    await addToNostrWhitelist('https://allowed.com');
    expect(await shouldExposeNostrForOrigin('http://allowed.com')).toBe(false);
    expect(await shouldExposeNostrForOrigin('https://allowed.com:8443')).toBe(false);
  });
});
