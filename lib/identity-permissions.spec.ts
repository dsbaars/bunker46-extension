import { describe, it, expect, beforeEach, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import {
  mayStorePromptDecision,
  migratePermissionsIdentities,
  permissionsIdentityOf,
  recordPermissionsIdentities,
  shouldClearPermissions,
  storePromptDecisionIfSameIdentity,
  updateProfilesForConnect,
  withoutSession,
} from './identity-permissions';
import { checkPermission, getPermissions, setPermission, type DomainPolicies } from './permissions';
import {
  getProfiles,
  saveProfiles,
  updateProfiles,
  type Profile,
  type ProfilesMap,
  type Session,
} from './profiles';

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

describe('updateProfilesForConnect', () => {
  const ORIGIN = 'https://example.com';
  const allow = () => setPermission(ORIGIN, 'getPublicKey', 'allow', undefined, 'P');
  /** What a connect's mutator does: write the session while the attempt is current. */
  const connect =
    (signerPubkey: string, isCurrent: () => boolean = () => true) =>
    (profiles: ProfilesMap) => {
      const existing = profiles.P;
      if (!existing || !isCurrent()) return null;
      return (profiles.P = { ...existing, session: sessionOf(signerPubkey) });
    };

  it('reconnecting the same identity keeps the permissions', async () => {
    await saveProfiles({ P: profile({ permissionsSignerPubkey: A }) });
    await allow();
    const write = await updateProfilesForConnect('P', connect(A));
    expect(write?.permissionsCleared).toBe(false);
    expect(await checkPermission(ORIGIN, 'getPublicKey', undefined, 'P')).toBe('allow');
    expect((await getProfiles()).P!.session?.signerPubkey).toBe(A);
  });

  it('another identity clears them in the same storage write as the session', async () => {
    await saveProfiles({ P: profile({ permissionsSignerPubkey: A }) });
    await allow();
    const set = vi.spyOn(chrome.storage.local, 'set');
    const write = await updateProfilesForConnect('P', connect(B));
    expect(write?.permissionsCleared).toBe(true);
    expect(write?.result.session?.signerPubkey).toBe(B);
    expect(set).toHaveBeenCalledTimes(1);
    expect(Object.keys(set.mock.calls[0]![0] as object).sort()).toEqual([
      'domain_policies_P',
      'profiles',
    ]);
    expect(await getPermissions('P')).toEqual({});
    expect((await getProfiles()).P!.session?.signerPubkey).toBe(B);
    set.mockRestore();
  });

  it('an unknown identity with permissions clears them (fails safe)', async () => {
    await saveProfiles({ P: profile() });
    await allow();
    expect((await updateProfilesForConnect('P', connect(A)))?.permissionsCleared).toBe(true);
    expect(await getPermissions('P')).toEqual({});
  });

  it('an unknown identity without permissions writes only the session', async () => {
    await saveProfiles({ P: profile() });
    const set = vi.spyOn(chrome.storage.local, 'set');
    expect((await updateProfilesForConnect('P', connect(A)))?.permissionsCleared).toBe(false);
    expect(Object.keys(set.mock.calls[0]![0] as object)).toEqual(['profiles']);
    set.mockRestore();
  });

  it('a new profile has nothing to clear', async () => {
    const write = await updateProfilesForConnect('P', (profiles) => {
      return (profiles.P = profile({ session: sessionOf(B) }));
    });
    expect(write?.permissionsCleared).toBe(false);
  });

  it('a superseded attempt writes and clears nothing', async () => {
    await saveProfiles({ P: profile({ permissionsSignerPubkey: A }) });
    await allow();
    expect(
      await updateProfilesForConnect(
        'P',
        connect(B, () => false)
      )
    ).toBeNull();
    expect(await checkPermission(ORIGIN, 'getPublicKey', undefined, 'P')).toBe('allow');
    expect((await getProfiles()).P!.session).toBeUndefined();
  });

  it('a disconnect queued before the connect makes it superseded: nothing cleared', async () => {
    await saveProfiles({ P: profile({ session: sessionOf(A) }) });
    await allow();
    const attempt = { current: true };
    const disconnect = updateProfiles((profiles) => {
      attempt.current = false; // DISCONNECT moves the generation on, then clears the session
      return (profiles.P = withoutSession(profiles.P!));
    });
    const write = updateProfilesForConnect(
      'P',
      connect(B, () => attempt.current)
    );
    await disconnect;
    expect(await write).toBeNull();
    expect(await checkPermission(ORIGIN, 'getPublicKey', undefined, 'P')).toBe('allow');
    expect((await getProfiles()).P).toEqual(profile({ permissionsSignerPubkey: A }));
  });

  it('a disconnect queued behind the connect runs after it and records the new identity', async () => {
    await saveProfiles({ P: profile({ permissionsSignerPubkey: A }) });
    await allow();
    const write = updateProfilesForConnect('P', connect(B));
    const disconnect = updateProfiles((profiles) => (profiles.P = withoutSession(profiles.P!)));
    expect((await write)?.permissionsCleared).toBe(true);
    await disconnect;
    expect((await getProfiles()).P).toEqual(profile({ permissionsSignerPubkey: B }));
    expect(await getPermissions('P')).toEqual({});
  });

  it("does not touch another profile's permissions", async () => {
    await saveProfiles({ P: profile({ permissionsSignerPubkey: A }) });
    await setPermission(ORIGIN, 'getPublicKey', 'allow', undefined, 'Q');
    await updateProfilesForConnect('P', connect(B));
    expect(await checkPermission(ORIGIN, 'getPublicKey', undefined, 'Q')).toBe('allow');
  });
});

describe('mayStorePromptDecision', () => {
  it('allows storing while the profile still has the identity the prompt was opened under', () => {
    expect(mayStorePromptDecision(A, profile({ session: sessionOf(A) }))).toBe(true);
    // Disconnected since, but still that identity's permissions.
    expect(mayStorePromptDecision(A, profile({ permissionsSignerPubkey: A }))).toBe(true);
  });

  it('refuses after the profile was connected to another identity', () => {
    expect(mayStorePromptDecision(A, profile({ session: sessionOf(B) }))).toBe(false);
    expect(mayStorePromptDecision(A, profile({ permissionsSignerPubkey: B }))).toBe(false);
  });

  it('refuses for a removed profile, an unknown identity, or a prompt without one', () => {
    expect(mayStorePromptDecision(A, undefined)).toBe(false);
    expect(mayStorePromptDecision(A, profile())).toBe(false);
    expect(mayStorePromptDecision(undefined, profile({ session: sessionOf(A) }))).toBe(false);
  });
});

describe('storePromptDecisionIfSameIdentity', () => {
  const ORIGIN = 'https://example.com';
  const allowAlways = () => setPermission(ORIGIN, 'getPublicKey', 'allow', undefined, 'P');

  it('stores the rule while the identity is unchanged', async () => {
    await saveProfiles({ P: profile({ session: sessionOf(A) }) });
    expect(await storePromptDecisionIfSameIdentity('P', A, allowAlways)).toBe(true);
    expect(await checkPermission(ORIGIN, 'getPublicKey', undefined, 'P')).toBe('allow');
  });

  it('stores nothing once the profile was connected to another identity', async () => {
    await saveProfiles({ P: profile({ session: sessionOf(B) }) });
    const write = vi.fn(allowAlways);
    expect(await storePromptDecisionIfSameIdentity('P', A, write)).toBe(false);
    expect(write).not.toHaveBeenCalled();
    expect(await getPermissions('P')).toEqual({});
  });

  it('stores nothing for a profile that is gone', async () => {
    const write = vi.fn(allowAlways);
    expect(await storePromptDecisionIfSameIdentity('P', A, write)).toBe(false);
    expect(write).not.toHaveBeenCalled();
  });

  it('a stale "Allow always" after Disconnect and a connect to B stores nothing', async () => {
    // The prompt opened while P signed as A; then the user disconnected and connected B.
    await saveProfiles({ P: profile({ session: sessionOf(A) }) });
    await updateProfiles((profiles) => (profiles.P = withoutSession(profiles.P!)));
    await updateProfilesForConnect('P', (profiles) => {
      return (profiles.P = { ...profiles.P!, session: sessionOf(B) });
    });
    expect(await storePromptDecisionIfSameIdentity('P', A, allowAlways)).toBe(false);
    expect(await getPermissions('P')).toEqual({});
  });

  it('is ordered against a connect to another identity by the profiles lock', async () => {
    await saveProfiles({ P: profile({ session: sessionOf(A) }) });
    // The decision is queued first: it is stored, and the connect then clears it.
    const decision = storePromptDecisionIfSameIdentity('P', A, allowAlways);
    const connect = updateProfilesForConnect('P', (profiles) => {
      return (profiles.P = { ...profiles.P!, session: sessionOf(B) });
    });
    expect(await decision).toBe(true);
    expect((await connect)?.permissionsCleared).toBe(true);
    expect(await getPermissions('P')).toEqual({});
  });
});
