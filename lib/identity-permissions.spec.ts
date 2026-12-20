import { describe, it, expect, beforeEach } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import {
  clearPermissionsOnIdentityChange,
  migratePermissionsIdentities,
  permissionsIdentityOf,
  recordPermissionsIdentities,
  shouldClearPermissions,
  withoutSession,
  type IdentityPermissionsStore,
} from './identity-permissions';
import { checkPermission, getPermissions, setPermission, type DomainPolicies } from './permissions';
import { getProfiles, saveProfiles, type Profile, type Session } from './profiles';

beforeEach(() => {
  fakeBrowser.reset();
});

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const sessionOf = (signerPubkey: string): Session => ({
  signerPubkey,
  relays: ['wss://relay.example'],
});
const profile = (extra: Partial<Profile> = {}): Profile => ({
  id: 'P',
  name: 'Work',
  clientSecretHex: 'cc'.repeat(32),
  ...extra,
});
const RULES: DomainPolicies = {
  'example.com': { 'signEvent:1': { decision: 'allow', created_at: 1 } },
};

describe('permissionsIdentityOf', () => {
  it('is the session identity while connected, even over a stale record', () => {
    expect(
      permissionsIdentityOf(profile({ session: sessionOf(B), permissionsSignerPubkey: A }))
    ).toBe(B);
  });

  it('is the recorded identity without a session', () => {
    expect(permissionsIdentityOf(profile({ permissionsSignerPubkey: A }))).toBe(A);
  });

  it('is unknown without either', () => {
    expect(permissionsIdentityOf(profile())).toBeUndefined();
    expect(permissionsIdentityOf(undefined)).toBeUndefined();
  });
});

describe('shouldClearPermissions', () => {
  it('keeps the permissions for the same identity', () => {
    expect(
      shouldClearPermissions({ recordedSignerPubkey: A, nextSignerPubkey: A, permissions: RULES })
    ).toBe(false);
  });

  it('clears them for a different identity', () => {
    expect(
      shouldClearPermissions({ recordedSignerPubkey: A, nextSignerPubkey: B, permissions: RULES })
    ).toBe(true);
  });

  it('clears them when the identity is unknown (fails safe)', () => {
    expect(
      shouldClearPermissions({
        recordedSignerPubkey: undefined,
        nextSignerPubkey: B,
        permissions: RULES,
      })
    ).toBe(true);
  });

  it('has nothing to do without permissions, known or unknown identity', () => {
    for (const recordedSignerPubkey of [A, undefined]) {
      expect(
        shouldClearPermissions({ recordedSignerPubkey, nextSignerPubkey: B, permissions: {} })
      ).toBe(false);
    }
  });
});

describe('withoutSession', () => {
  it('drops the session and records its identity', () => {
    const result = withoutSession(profile({ session: sessionOf(B), permissionsSignerPubkey: A }));
    expect(result).toEqual(profile({ permissionsSignerPubkey: B }));
  });

  it('keeps an earlier record when there is no session to take it from', () => {
    expect(withoutSession(profile({ permissionsSignerPubkey: A }))).toEqual(
      profile({ permissionsSignerPubkey: A })
    );
  });
});

describe('recordPermissionsIdentities', () => {
  it('records missing and stale identities of connected profiles only, idempotently', () => {
    const input = {
      missing: profile({ id: 'missing', session: sessionOf(A) }),
      stale: profile({ id: 'stale', session: sessionOf(B), permissionsSignerPubkey: A }),
      current: profile({ id: 'current', session: sessionOf(A), permissionsSignerPubkey: A }),
      disconnected: profile({ id: 'disconnected', permissionsSignerPubkey: B }),
      unknown: profile({ id: 'unknown' }),
    };
    const first = recordPermissionsIdentities(input);
    expect(first.changed).toBe(true);
    expect(first.profiles.missing!.permissionsSignerPubkey).toBe(A);
    expect(first.profiles.stale!.permissionsSignerPubkey).toBe(B);
    expect(first.profiles.current).toBe(input.current);
    expect(first.profiles.disconnected).toBe(input.disconnected);
    expect(first.profiles.unknown!.permissionsSignerPubkey).toBeUndefined();

    const second = recordPermissionsIdentities(first.profiles);
    expect(second.changed).toBe(false);
    expect(second.profiles).toBe(first.profiles);
  });

  it('migratePermissionsIdentities writes through chrome.storage, then is a no-op', async () => {
    await saveProfiles({ P: profile({ session: sessionOf(A) }) });
    await migratePermissionsIdentities();
    expect((await getProfiles()).P!.permissionsSignerPubkey).toBe(A);
    const before = await getProfiles();
    await migratePermissionsIdentities();
    expect(await getProfiles()).toEqual(before);
  });
});

describe('clearPermissionsOnIdentityChange', () => {
  function memoryStore(p: Profile | undefined, permissions: DomainPolicies) {
    const state = { profile: p, permissions: structuredClone(permissions), clears: 0 };
    let duringLoad: (() => void) | null = null;
    const store: IdentityPermissionsStore = {
      load: async () => {
        duringLoad?.();
        return { profile: state.profile, permissions: structuredClone(state.permissions) };
      },
      clear: async () => {
        state.clears++;
        state.permissions = {};
      },
    };
    return {
      store,
      state,
      during(run: () => void) {
        duringLoad = run;
      },
    };
  }

  it('reconnecting the same identity keeps the permissions', async () => {
    const mem = memoryStore(profile({ permissionsSignerPubkey: A }), RULES);
    expect(await clearPermissionsOnIdentityChange('P', A, () => true, mem.store)).toBe(false);
    expect(mem.state.permissions).toEqual(RULES);
  });

  it('a different identity clears them', async () => {
    const mem = memoryStore(profile({ permissionsSignerPubkey: A }), RULES);
    expect(await clearPermissionsOnIdentityChange('P', B, () => true, mem.store)).toBe(true);
    expect(mem.state.permissions).toEqual({});
  });

  it('an unknown identity with permissions clears them', async () => {
    const mem = memoryStore(profile(), RULES);
    expect(await clearPermissionsOnIdentityChange('P', A, () => true, mem.store)).toBe(true);
    expect(mem.state.clears).toBe(1);
  });

  it('an unknown identity without permissions does nothing', async () => {
    const mem = memoryStore(profile(), {});
    expect(await clearPermissionsOnIdentityChange('P', A, () => true, mem.store)).toBe(false);
    expect(mem.state.clears).toBe(0);
  });

  it('a profile that does not exist has nothing to clear', async () => {
    const mem = memoryStore(undefined, RULES);
    expect(await clearPermissionsOnIdentityChange('P', B, () => true, mem.store)).toBe(false);
    expect(mem.state.clears).toBe(0);
  });

  it('a superseded attempt clears nothing', async () => {
    const mem = memoryStore(profile({ permissionsSignerPubkey: A }), RULES);
    expect(await clearPermissionsOnIdentityChange('P', B, () => false, mem.store)).toBe(false);
    expect(mem.state.permissions).toEqual(RULES);
  });

  it('an attempt superseded while it reads clears nothing', async () => {
    const mem = memoryStore(profile({ permissionsSignerPubkey: A }), RULES);
    const attempt = { current: true };
    mem.during(() => {
      attempt.current = false; // e.g. the user switched profiles or disconnected meanwhile
    });
    expect(await clearPermissionsOnIdentityChange('P', B, () => attempt.current, mem.store)).toBe(
      false
    );
    expect(mem.state.permissions).toEqual(RULES);
  });

  it('uses chrome.storage by default', async () => {
    await saveProfiles({ P: profile({ permissionsSignerPubkey: A }) });
    await setPermission('example.com', 'getPublicKey', 'allow', undefined, 'P');
    await setPermission('other.com', 'getPublicKey', 'allow', undefined, 'Q');

    expect(await clearPermissionsOnIdentityChange('P', A, () => true)).toBe(false);
    expect(await checkPermission('example.com', 'getPublicKey', undefined, 'P')).toBe('allow');

    expect(await clearPermissionsOnIdentityChange('P', B, () => true)).toBe(true);
    expect(await getPermissions('P')).toEqual({});
    // Another profile's permissions are untouched.
    expect(await checkPermission('other.com', 'getPublicKey', undefined, 'Q')).toBe('allow');
  });
});
