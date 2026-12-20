import { describe, it, expect, beforeEach } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import {
  getProfiles,
  saveProfiles,
  getActiveProfileId,
  setActiveProfileId,
  profilesToSummaries,
  migrateToProfiles,
  generateNewClientSecret,
  getClientSecretBytes,
  stripBunkerUriSecret,
  parseStoredBunkerPointer,
  stripStoredBunkerSecrets,
  createProfilesLock,
  updateProfiles,
  withProfilesLock,
} from './profiles';
import type { Profile, ProfilesMap, ProfileStore, Session } from './profiles';

beforeEach(() => {
  fakeBrowser.reset();
});

describe('profiles', () => {
  it('getProfiles returns empty object initially', async () => {
    const profiles = await getProfiles();
    expect(profiles).toEqual({});
  });

  it('saveProfiles and getProfiles roundtrip', async () => {
    const { hex } = generateNewClientSecret();
    const profile: Profile = {
      id: 'test-id',
      name: 'Test',
      clientSecretHex: hex,
      session: { signerPubkey: 'abc', relays: ['wss://x.com'] },
    };
    await saveProfiles({ 'test-id': profile });
    const loaded = await getProfiles();
    const saved = loaded['test-id'];
    expect(saved).toBeDefined();
    expect(saved!.id).toBe('test-id');
    expect(saved!.name).toBe('Test');
    expect(saved!.clientSecretHex).toBe(hex);
    expect(saved!.session?.signerPubkey).toBe('abc');
  });

  it('getActiveProfileId returns null initially', async () => {
    expect(await getActiveProfileId()).toBeNull();
  });

  it('setActiveProfileId and getActiveProfileId roundtrip', async () => {
    await setActiveProfileId('profile-1');
    expect(await getActiveProfileId()).toBe('profile-1');
    await setActiveProfileId(null);
    expect(await getActiveProfileId()).toBeNull();
  });

  it('profilesToSummaries maps profiles without exposing clientSecretHex', () => {
    const profiles: Record<string, Profile> = {
      a: {
        id: 'a',
        name: 'Alice',
        clientSecretHex: 'secret',
        session: { signerPubkey: 'pk1', relays: [] },
      },
      b: {
        id: 'b',
        clientSecretHex: 'other',
        session: undefined,
      },
    };
    const summaries = profilesToSummaries(profiles);
    expect(summaries).toHaveLength(2);
    const alice = summaries.find((s) => s.id === 'a');
    const bob = summaries.find((s) => s.id === 'b');
    expect(alice).toMatchObject({ id: 'a', name: 'Alice', signerPubkey: 'pk1', connected: true });
    expect(alice).not.toHaveProperty('clientSecretHex');
    expect(bob).toMatchObject({ id: 'b', connected: false });
    expect(bob?.signerPubkey).toBeUndefined();
  });

  it('generateNewClientSecret returns hex and bytes', () => {
    const a = generateNewClientSecret();
    const b = generateNewClientSecret();
    expect(a.hex).toMatch(/^[0-9a-f]+$/);
    expect(a.bytes).toBeInstanceOf(Uint8Array);
    expect(a.bytes.length).toBe(32);
    expect(b.hex).not.toBe(a.hex);
  });

  it('getClientSecretBytes decodes profile clientSecretHex', () => {
    const { hex, bytes } = generateNewClientSecret();
    const profile: Profile = { id: 'x', clientSecretHex: hex };
    const decoded = getClientSecretBytes(profile);
    expect(decoded).toEqual(bytes);
  });

  describe('migrateToProfiles', () => {
    it('fresh install: initializes empty profiles', async () => {
      await migrateToProfiles();
      const profiles = await getProfiles();
      expect(profiles).toEqual({});
    });

    it('existing install: migrates legacy session to one profile', async () => {
      const legacySession: Session = {
        signerPubkey: 'legacy-pubkey',
        relays: ['wss://relay'],
      };
      const legacySecret = 'aabbcc';
      await fakeBrowser.storage.local.set({
        nip46_session: legacySession,
        nip46_client_secret_hex: legacySecret,
        domain_policies: { 'example.com': {} },
        privacyModeWhitelist: ['x.com'],
      });

      await migrateToProfiles();

      const profiles = await getProfiles();
      const ids = Object.keys(profiles);
      expect(ids).toHaveLength(1);
      const profile = profiles[ids[0]!]!;
      expect(profile.clientSecretHex).toBe(legacySecret);
      expect(profile.session).toEqual(legacySession);
      expect(await getActiveProfileId()).toBe(ids[0]);

      const stored = await fakeBrowser.storage.local.get(null);
      expect(stored).toHaveProperty(`domain_policies_${ids[0]}`);
      expect(stored).toHaveProperty(`privacyModeWhitelist_${ids[0]}`);
      expect(stored).not.toHaveProperty('nip46_session');
      expect(stored).not.toHaveProperty('nip46_client_secret_hex');
      expect(stored).not.toHaveProperty('domain_policies');
      expect(stored).not.toHaveProperty('privacyModeWhitelist');
    });

    it('idempotent: does not run when profiles already exist', async () => {
      const { hex } = generateNewClientSecret();
      await saveProfiles({ existing: { id: 'existing', clientSecretHex: hex } as Profile });
      await setActiveProfileId('existing');
      await fakeBrowser.storage.local.set({
        nip46_session: { signerPubkey: 'x', relays: [] },
        nip46_client_secret_hex: 'old',
      });

      await migrateToProfiles();

      const profiles = await getProfiles();
      expect(profiles).toHaveProperty('existing');
      expect(profiles).not.toHaveProperty('x'); // no new profile from legacy
      const stored = await fakeBrowser.storage.local.get('nip46_session');
      expect(stored.nip46_session).toBeDefined(); // legacy left intact (migration skipped)
    });
  });

  describe('parseStoredBunkerPointer', () => {
    const pk = 'ab'.repeat(32);
    it('reads pubkey and relays from a bunker:// URI', () => {
      expect(
        parseStoredBunkerPointer(
          `bunker://${pk}?relay=wss%3A%2F%2Fr1.example&relay=wss%3A%2F%2Fr2.example`
        )
      ).toEqual({ pubkey: pk, relays: ['wss://r1.example', 'wss://r2.example'] });
      expect(
        parseStoredBunkerPointer(`bunker://${pk.toUpperCase()}?relay=wss://r.example`)
      ).toEqual({ pubkey: pk, relays: ['wss://r.example'] });
    });

    it('never treats a NIP-05 address or other input as a pointer', () => {
      for (const uri of [
        undefined,
        '',
        'alice@provider.example',
        'provider.example',
        `bunker://${pk}`,
        `bunker://${pk.slice(2)}?relay=wss://r.example`,
        `nostrconnect://${pk}?relay=wss://r.example`,
      ]) {
        expect(parseStoredBunkerPointer(uri)).toBeNull();
      }
    });
  });

  describe('stripBunkerUriSecret', () => {
    const PUBKEY = 'a'.repeat(64);

    it('removes the secret and keeps the rest', () => {
      const out = stripBunkerUriSecret(
        `bunker://${PUBKEY}?relay=wss%3A%2F%2Fr.example&secret=topsecret`
      );
      expect(out).not.toContain('topsecret');
      expect(out).not.toContain('secret');
      expect(out).toContain(PUBKEY);
      expect(out).toContain('relay=wss');
    });

    it('keeps every relay', () => {
      const out = stripBunkerUriSecret(
        `bunker://${PUBKEY}?relay=wss%3A%2F%2Fa&relay=wss%3A%2F%2Fb&secret=x`
      );
      expect(new URL(out).searchParams.getAll('relay')).toEqual(['wss://a', 'wss://b']);
    });

    it('preserves the remote signer pubkey verbatim', () => {
      const mixedCase = 'A'.repeat(32) + 'b'.repeat(32);
      const out = stripBunkerUriSecret(`bunker://${mixedCase}?relay=wss%3A%2F%2Fr&secret=x`);
      expect(new URL(out).hostname).toBe(mixedCase);
    });

    it('is a no-op when there is no secret', () => {
      const uri = `bunker://${PUBKEY}?relay=wss%3A%2F%2Fr.example`;
      expect(stripBunkerUriSecret(uri)).toBe(uri);
    });

    it('returns unparseable input unchanged', () => {
      expect(stripBunkerUriSecret('not a uri')).toBe('not a uri');
    });
  });

  describe('stripStoredBunkerSecrets', () => {
    const PUBKEY = 'b'.repeat(64);

    it('cleans up secrets stored by earlier versions', async () => {
      const { hex } = generateNewClientSecret();
      const session: Session = {
        signerPubkey: 'user-pubkey',
        relays: ['wss://r.example'],
        bunkerUri: `bunker://${PUBKEY}?relay=wss%3A%2F%2Fr.example&secret=leftover`,
      };
      await saveProfiles({ p1: { id: 'p1', clientSecretHex: hex, session } });

      await stripStoredBunkerSecrets();

      const uri = (await getProfiles()).p1!.session!.bunkerUri!;
      expect(uri).not.toContain('leftover');
      // The remote signer pubkey must survive — reconnect cannot reconstruct it.
      expect(uri).toContain(PUBKEY);
    });

    it('leaves profiles without a session or secret alone', async () => {
      const { hex } = generateNewClientSecret();
      const clean = `bunker://${PUBKEY}?relay=wss%3A%2F%2Fr.example`;
      await saveProfiles({
        p1: { id: 'p1', clientSecretHex: hex },
        p2: {
          id: 'p2',
          clientSecretHex: hex,
          session: { signerPubkey: 'x', relays: ['wss://r.example'], bunkerUri: clean },
        },
      });

      await stripStoredBunkerSecrets();

      const profiles = await getProfiles();
      expect(profiles.p1!.session).toBeUndefined();
      expect(profiles.p2!.session!.bunkerUri).toBe(clean);
    });
  });
});

describe('profiles lock', () => {
  const OLD: Session = { signerPubkey: 'old', relays: ['wss://old.example'] };
  const NEW: Session = { signerPubkey: 'new', relays: ['wss://new.example'] };

  const tick = () => new Promise<void>((r) => setTimeout(r, 1));

  /**
   * In-memory store with real async reads and writes, so unlocked operations do
   * interleave. `onSaveStart` runs once when the next write starts: an event arriving
   * while that write is in flight.
   */
  function memoryStore(initial: ProfilesMap) {
    let data: ProfilesMap = structuredClone(initial);
    let onSaveStart: (() => void) | null = null;
    const log: string[] = [];
    const store: ProfileStore = {
      load: async () => {
        await tick();
        return structuredClone(data);
      },
      save: async (profiles) => {
        const hook = onSaveStart;
        onSaveStart = null;
        hook?.();
        await tick();
        data = structuredClone(profiles);
        log.push(Object.keys(profiles).sort().join(','));
      },
    };
    return {
      store,
      log,
      get: () => data,
      whenNextSaveStarts(fn: () => void) {
        onSaveStart = fn;
      },
    };
  }

  const profileA = (session?: Session): Profile => ({
    id: 'A',
    name: 'Alice',
    clientSecretHex: 'aa'.repeat(32),
    ...(session ? { session } : {}),
  });

  /**
   * The background's flows, reduced to their profiles writes. `current` is the signer
   * generation check: DISCONNECT and FULL_LOGOUT move the generation on synchronously,
   * then clear the active profile's session.
   */
  function flows(lock: ReturnType<typeof createProfilesLock>) {
    const state = { current: true };
    return {
      state,
      connectWrite: () =>
        lock.update((profiles) => {
          const existing = profiles.A;
          if (!existing || !state.current) return null;
          return (profiles.A = { ...existing, session: NEW });
        }),
      clearSession: () => {
        state.current = false;
        return lock.update((profiles) => {
          const existing = profiles.A;
          if (!existing) return null;
          const { session: _session, ...rest } = existing;
          return (profiles.A = rest as Profile);
        });
      },
    };
  }

  describe.each(['Disconnect', 'Logout'])('%s overlapping a connect write', () => {
    it('landing first: the connect writes nothing, the old session stays cleared', async () => {
      const mem = memoryStore({ A: profileA(OLD) });
      const f = flows(createProfilesLock(mem.store));
      const [, written] = await Promise.all([f.clearSession(), f.connectWrite()]);
      expect(written).toBeNull();
      expect(mem.get().A!.session).toBeUndefined();
    });

    it('arriving while the connect write is in flight: it runs after it and clears it', async () => {
      const mem = memoryStore({ A: profileA(OLD) });
      const f = flows(createProfilesLock(mem.store));
      let cleared: Promise<unknown> = Promise.resolve();
      mem.whenNextSaveStarts(() => {
        cleared = f.clearSession();
      });
      const written = await f.connectWrite();
      await cleared;
      expect(written?.session).toEqual(NEW);
      // The caller sees it was superseded after its write…
      expect(f.state.current).toBe(false);
      // …and the clear, queued behind the write, removed it: no old session restored.
      expect(mem.get().A!.session).toBeUndefined();
    });
  });

  it('nostrconnect createNew overlapping a Logout keeps both changes', async () => {
    const mem = memoryStore({ A: profileA(OLD) });
    const lock = createProfilesLock(mem.store);
    const f = flows(lock);
    const created: Profile = { id: 'C', clientSecretHex: 'cc'.repeat(32), session: NEW };
    let logout: Promise<unknown> = Promise.resolve();
    mem.whenNextSaveStarts(() => {
      logout = f.clearSession();
    });
    await lock.update((profiles) => (profiles.C = created));
    await logout;
    expect(mem.get().A!.session).toBeUndefined();
    expect(mem.get().C).toEqual(created);
  });

  it('control: the same createNew + Logout without the lock resurrects the session', async () => {
    const mem = memoryStore({ A: profileA(OLD) });
    // Unlocked read-modify-writes, as the background did before.
    const createNew = (async () => {
      const profiles = await mem.store.load();
      profiles.C = { id: 'C', clientSecretHex: 'cc'.repeat(32), session: NEW };
      await tick();
      await mem.store.save(profiles);
    })();
    const logout = (async () => {
      const profiles = await mem.store.load();
      const { session: _session, ...rest } = profiles.A!;
      profiles.A = rest as Profile;
      await mem.store.save(profiles);
    })();
    await Promise.all([createNew, logout]);
    expect(mem.get().A!.session).toEqual(OLD);
  });

  it('concurrent mutators never lose each other’s changes', async () => {
    const mem = memoryStore({});
    const lock = createProfilesLock(mem.store);
    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        lock.update((profiles) => (profiles[`p${i}`] = { id: `p${i}`, clientSecretHex: 'x' }))
      )
    );
    expect(Object.keys(mem.get())).toHaveLength(20);
  });

  it('a mutator that returns null writes nothing', async () => {
    const mem = memoryStore({ A: profileA() });
    const lock = createProfilesLock(mem.store);
    expect(await lock.update(() => null)).toBeNull();
    expect(mem.log).toEqual([]);
  });

  it('a failing mutator does not block the ones after it', async () => {
    const mem = memoryStore({});
    const lock = createProfilesLock(mem.store);
    const failed = lock.update(() => {
      throw new Error('boom');
    });
    const next = lock.update((profiles) => (profiles.B = { id: 'B', clientSecretHex: 'b' }));
    await expect(failed).rejects.toThrow('boom');
    expect((await next)?.id).toBe('B');
    expect(Object.keys(mem.get())).toEqual(['B']);
  });

  it('a withLock section and update() never interleave', async () => {
    const mem = memoryStore({ A: profileA(OLD) });
    const lock = createProfilesLock(mem.store);
    const section = lock.withLock(async () => {
      const profiles = await mem.store.load();
      await tick();
      profiles.M = { id: 'M', clientSecretHex: 'm' };
      await mem.store.save(profiles);
    });
    const rename = lock.update((profiles) => (profiles.A = { ...profiles.A!, name: 'Renamed' }));
    await Promise.all([section, rename]);
    expect(mem.get().M).toBeDefined();
    expect(mem.get().A!.name).toBe('Renamed');
  });

  it('the chrome-backed updateProfiles and withProfilesLock share one lock', async () => {
    await saveProfiles({ A: profileA() });
    const section = withProfilesLock(async () => {
      const profiles = await getProfiles();
      await tick();
      await saveProfiles({ ...profiles, M: { id: 'M', clientSecretHex: 'm' } });
    });
    const write = updateProfiles((profiles) => (profiles.A = { ...profiles.A!, session: NEW }));
    await Promise.all([section, write]);
    const stored = await getProfiles();
    expect(stored.M).toBeDefined();
    expect(stored.A!.session).toEqual(NEW);
  });
});
