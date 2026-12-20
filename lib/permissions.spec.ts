import { describe, it, expect, beforeEach } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import {
  cryptoScope,
  getPermissions,
  checkPermission,
  setPermission,
  removePermission,
  removeDomainPermissions,
} from './permissions';

const ORIGIN = 'https://example.com';

beforeEach(() => {
  fakeBrowser.reset();
});

describe('permissions', () => {
  it('getPermissions returns empty object initially', async () => {
    const policies = await getPermissions();
    expect(policies).toEqual({});
  });

  it('setPermission and checkPermission', async () => {
    await setPermission(ORIGIN, 'getPublicKey', 'allow');
    expect(await checkPermission(ORIGIN, 'getPublicKey')).toBe('allow');
    expect(await checkPermission(ORIGIN, 'signEvent')).toBe(null);
    expect(await checkPermission('https://other.com', 'getPublicKey')).toBe(null);
  });

  it('setPermission deny', async () => {
    await setPermission(ORIGIN, 'signEvent', 'deny');
    expect(await checkPermission(ORIGIN, 'signEvent')).toBe('deny');
  });

  it('removePermission removes one method', async () => {
    await setPermission(ORIGIN, 'getPublicKey', 'allow');
    await setPermission(ORIGIN, 'signEvent', 'allow', 1);
    await removePermission(ORIGIN, 'getPublicKey');
    expect(await checkPermission(ORIGIN, 'getPublicKey')).toBe(null);
    expect(await checkPermission(ORIGIN, 'signEvent', 1)).toBe('allow');
  });

  it('removePermission removes origin when last method removed', async () => {
    await setPermission(ORIGIN, 'getPublicKey', 'allow');
    await removePermission(ORIGIN, 'getPublicKey');
    const policies = await getPermissions();
    expect(policies).not.toHaveProperty(ORIGIN);
  });

  it('removeDomainPermissions removes all methods for origin', async () => {
    await setPermission(ORIGIN, 'getPublicKey', 'allow');
    await setPermission(ORIGIN, 'signEvent', 'deny');
    await removeDomainPermissions(ORIGIN);
    expect(await checkPermission(ORIGIN, 'getPublicKey')).toBe(null);
    expect(await checkPermission(ORIGIN, 'signEvent')).toBe(null);
    const policies = await getPermissions();
    expect(policies).not.toHaveProperty(ORIGIN);
  });

  it('rejects reserved keys and invalid method (security)', async () => {
    await setPermission('__proto__', 'signEvent', 'allow');
    expect(await checkPermission('__proto__', 'signEvent')).toBe(null);

    await setPermission(ORIGIN, 'invalidMethod', 'allow');
    expect(await checkPermission(ORIGIN, 'invalidMethod')).toBe(null);

    await setPermission(ORIGIN, 'getPublicKey', 'allow');
    await removePermission('__proto__', 'signEvent');
    await removeDomainPermissions('constructor');
    const policies = await getPermissions();
    expect(policies).toHaveProperty([ORIGIN]);
    expect(Object.keys(policies)).toEqual([ORIGIN]);
  });

  it('signEvent: a bare (every kind) allow is neither stored nor honoured', async () => {
    await setPermission(ORIGIN, 'signEvent', 'allow');
    expect(await checkPermission(ORIGIN, 'signEvent', 1)).toBe(null);
    expect(await getPermissions()).toEqual({});

    // Written by an early version: dropped on read, so every kind is prompted again.
    await chrome.storage.local.set({
      domain_policies: { [ORIGIN]: { signEvent: { decision: 'allow', created_at: 1 } } },
    });
    expect(await checkPermission(ORIGIN, 'signEvent', 1)).toBe(null);
    expect((await chrome.storage.local.get('domain_policies')).domain_policies).toEqual({});
  });

  it('signEvent: a bare deny still covers every kind, and a per-kind rule wins', async () => {
    await setPermission(ORIGIN, 'signEvent', 'deny');
    expect(await checkPermission(ORIGIN, 'signEvent', 1)).toBe('deny');
    await setPermission(ORIGIN, 'signEvent', 'allow', 7);
    expect(await checkPermission(ORIGIN, 'signEvent', 7)).toBe('allow');
    expect(await checkPermission(ORIGIN, 'signEvent', 1)).toBe('deny');
  });

  it('signEvent: kinds outside 0..65535 are never stored or matched', async () => {
    await setPermission(ORIGIN, 'signEvent', 'allow', 65536);
    await setPermission(ORIGIN, 'signEvent', 'allow', 1e21);
    expect(await getPermissions()).toEqual({});
    expect(await checkPermission(ORIGIN, 'signEvent', 65536)).toBe(null);
  });

  it('signEvent per-kind: revoke by composite key', async () => {
    await setPermission(ORIGIN, 'signEvent', 'allow', 1);
    expect(await checkPermission(ORIGIN, 'signEvent', 1)).toBe('allow');
    await removePermission(ORIGIN, 'signEvent:1');
    expect(await checkPermission(ORIGIN, 'signEvent', 1)).toBe(null);
  });

  it('profile-scoped: different profileIds use separate storage keys', async () => {
    await setPermission(ORIGIN, 'getPublicKey', 'allow', undefined, 'profile-a');
    await setPermission(ORIGIN, 'getPublicKey', 'deny', undefined, 'profile-b');
    expect(await checkPermission(ORIGIN, 'getPublicKey', undefined, 'profile-a')).toBe('allow');
    expect(await checkPermission(ORIGIN, 'getPublicKey', undefined, 'profile-b')).toBe('deny');
    expect(await checkPermission(ORIGIN, 'getPublicKey')).toBe(null); // legacy key unchanged
  });
});

describe('permissions are scoped to the full origin (#14)', () => {
  it('a rule for one port does not apply to another port on the same host', async () => {
    await setPermission('http://127.0.0.1:3000', 'getPublicKey', 'allow');
    expect(await checkPermission('http://127.0.0.1:3000', 'getPublicKey')).toBe('allow');
    expect(await checkPermission('http://127.0.0.1:8080', 'getPublicKey')).toBe(null);
    expect(await checkPermission('http://127.0.0.1', 'getPublicKey')).toBe(null);
  });

  it('a rule for https does not apply to http on the same host, and vice versa', async () => {
    await setPermission('https://example.com', 'signEvent', 'allow', 1);
    expect(await checkPermission('http://example.com', 'signEvent', 1)).toBe(null);

    await setPermission('http://other.test', 'getPublicKey', 'allow');
    expect(await checkPermission('https://other.test', 'getPublicKey')).toBe(null);
  });

  it('refuses keys that are not a canonical http(s) origin', async () => {
    const notOrigins = [
      'example.com', // bare hostname (pre-#14 key)
      'null', // opaque origin: file:, data:, sandboxed frames
      'file:///etc/passwd',
      'chrome-extension://abcdef',
      'https://example.com/', // URL, not an origin
      'https://example.com/path',
      'https://EXAMPLE.com', // not canonical
      'https://example.com:443', // default port is not part of the origin
      'https://user@example.com',
      '',
    ];
    for (const key of notOrigins) {
      await setPermission(key, 'getPublicKey', 'allow');
      expect(await checkPermission(key, 'getPublicKey')).toBe(null);
    }
    expect(await getPermissions()).toEqual({});
  });
});

describe('migration of hostname-keyed rules (#14)', () => {
  const legacy = {
    'example.com': {
      getPublicKey: { decision: 'allow', created_at: 1 },
      'signEvent:1': { decision: 'allow', created_at: 2 },
      'signEvent:4': { decision: 'deny', created_at: 3 },
    },
    localhost: { nip44_decrypt: { decision: 'allow', created_at: 4 } },
    '[::1]': { getPublicKey: { decision: 'deny', created_at: 5 } },
  };

  it('re-keys each hostname on https at the default port, keeping per-kind rules', async () => {
    await fakeBrowser.storage.local.set({ domain_policies_p1: legacy });

    const policies = await getPermissions('p1');
    expect(Object.keys(policies).sort()).toEqual([
      'https://[::1]',
      'https://example.com',
      'https://localhost',
    ]);
    expect(policies['https://example.com']).toEqual(legacy['example.com']);

    expect(await checkPermission('https://example.com', 'signEvent', 1, 'p1')).toBe('allow');
    expect(await checkPermission('https://example.com', 'signEvent', 4, 'p1')).toBe('deny');
    // http and other ports were never what the user approved: they are asked again.
    expect(await checkPermission('http://example.com', 'getPublicKey', undefined, 'p1')).toBe(null);
    expect(await checkPermission('http://localhost:5173', 'nip44_decrypt', undefined, 'p1')).toBe(
      null
    );
  });

  it('writes the migrated rules back, and running it again changes nothing', async () => {
    await fakeBrowser.storage.local.set({ domain_policies_p1: legacy });
    const first = await getPermissions('p1');
    const stored = await fakeBrowser.storage.local.get('domain_policies_p1');
    expect(stored['domain_policies_p1']).toEqual(first);

    const second = await getPermissions('p1');
    expect(second).toEqual(first);
  });

  it('migrates the legacy unscoped key too', async () => {
    await fakeBrowser.storage.local.set({ domain_policies: legacy });
    expect(await checkPermission('https://example.com', 'getPublicKey')).toBe('allow');
  });

  it('keeps an origin-keyed rule over a legacy rule for the same origin', async () => {
    await fakeBrowser.storage.local.set({
      domain_policies_p1: {
        'https://example.com': { getPublicKey: { decision: 'deny', created_at: 10 } },
        'example.com': {
          getPublicKey: { decision: 'allow', created_at: 1 },
          'signEvent:1': { decision: 'allow', created_at: 2 },
        },
      },
    });
    const policies = await getPermissions('p1');
    expect(policies).toEqual({
      'https://example.com': {
        getPublicKey: { decision: 'deny', created_at: 10 },
        'signEvent:1': { decision: 'allow', created_at: 2 },
      },
    });
  });

  it('drops keys that are neither an origin nor a hostname', async () => {
    await fakeBrowser.storage.local.set({
      domain_policies_p1: {
        'evil.com/path': { getPublicKey: { decision: 'allow', created_at: 1 } },
        'evil.com:8080': { getPublicKey: { decision: 'allow', created_at: 1 } },
        'user@evil.com': { getPublicKey: { decision: 'allow', created_at: 1 } },
        '': { getPublicKey: { decision: 'allow', created_at: 1 } },
      },
    });
    expect(await getPermissions('p1')).toEqual({});
  });
});

describe("decrypting the user's own data", () => {
  const ORIGIN_SELF = 'https://dm.example';
  const me = 'ab'.repeat(32);

  it('is its own scope, apart from messages with others', async () => {
    expect(cryptoScope('nip44_decrypt', me, me)).toBe('nip44_decrypt:self');
    expect(cryptoScope('nip44_decrypt', 'cd'.repeat(32), me)).toBe('nip44_decrypt');
    expect(cryptoScope('nip44_encrypt', me, me)).toBe('nip44_encrypt');

    await setPermission(ORIGIN_SELF, 'nip44_decrypt', 'allow');
    expect(await checkPermission(ORIGIN_SELF, 'nip44_decrypt')).toBe('allow');
    expect(await checkPermission(ORIGIN_SELF, 'nip44_decrypt:self')).toBe(null);

    await setPermission(ORIGIN_SELF, 'nip44_decrypt:self', 'deny');
    expect(await checkPermission(ORIGIN_SELF, 'nip44_decrypt:self')).toBe('deny');
    expect(await checkPermission(ORIGIN_SELF, 'nip44_decrypt')).toBe('allow');
  });

  it('accepts only the defined self scopes', async () => {
    await setPermission(ORIGIN_SELF, 'nip44_encrypt:self', 'allow');
    await setPermission(ORIGIN_SELF, 'getPublicKey:self', 'allow');
    expect(await getPermissions()).toEqual({});
  });
});
