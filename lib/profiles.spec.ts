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
  stripStoredBunkerSecrets,
  saveProfileIfCurrent,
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

describe('saveProfileIfCurrent', () => {
  const OLD: Session = { signerPubkey: 'old', relays: ['wss://old.example'] };
  const NEW: Session = { signerPubkey: 'new', relays: ['wss://new.example'] };
  const NEWER: Session = { signerPubkey: 'newer', relays: ['wss://newer.example'] };

  /**
   * In-memory store. `duringSave` runs while our write is in flight: `applyFirst`
   * lands our write before it (the order chrome.storage guarantees), otherwise after it.
   */
  function memoryStore(initial: ProfilesMap) {
    let data: ProfilesMap = structuredClone(initial);
    let duringSave: { run: () => Promise<void>; applyFirst: boolean } | null = null;
    const store: ProfileStore = {
      load: async () => structuredClone(data),
      save: async (profiles) => {
        const hook = duringSave;
        duringSave = null;
        if (hook?.applyFirst) data = structuredClone(profiles);
        if (hook) await hook.run();
        if (!hook?.applyFirst) data = structuredClone(profiles);
      },
    };
    return {
      store,
      get: () => data,
      during(run: () => Promise<void>, applyFirst: boolean) {
        duringSave = { run, applyFirst };
      },
    };
  }

  const profile = (session?: Session): Profile => ({
    id: 'A',
    name: 'Alice',
    clientSecretHex: 'aa'.repeat(32),
    ...(session ? { session } : {}),
  });
  const withSession = (session: Session) => (p: Profile | undefined) =>
    p ? { ...p, session } : null;

  /** What DISCONNECT / FULL_LOGOUT do: invalidate, then clear the session. */
  function disconnect(mem: ReturnType<typeof memoryStore>, state: { current: boolean }) {
    return async () => {
      state.current = false;
      const p = await mem.store.load();
      const { session: _s, ...rest } = p.A!;
      p.A = rest as Profile;
      await mem.store.save(p);
    };
  }

  it('writes when nothing superseded the attempt', async () => {
    const mem = memoryStore({ A: profile() });
    const saved = await saveProfileIfCurrent('A', withSession(NEW), () => true, mem.store);
    expect(saved?.profile.session).toEqual(NEW);
    expect(mem.get().A!.session).toEqual(NEW);
  });

  it('writes nothing when a disconnect landed before the check', async () => {
    const mem = memoryStore({ A: profile() });
    const saved = await saveProfileIfCurrent('A', withSession(NEW), () => false, mem.store);
    expect(saved).toBeNull();
    expect(mem.get().A!.session).toBeUndefined();
  });

  it('disconnect overlapping the write, landing after it: the session stays cleared', async () => {
    const mem = memoryStore({ A: profile() });
    const state = { current: true };
    mem.during(disconnect(mem, state), true);
    const saved = await saveProfileIfCurrent('A', withSession(NEW), () => state.current, mem.store);
    expect(saved).toBeNull();
    expect(mem.get().A!.session).toBeUndefined();
  });

  it('disconnect overlapping the write, landing before it: the write is taken back', async () => {
    const mem = memoryStore({ A: profile() });
    const state = { current: true };
    mem.during(disconnect(mem, state), false);
    const saved = await saveProfileIfCurrent('A', withSession(NEW), () => state.current, mem.store);
    expect(saved).toBeNull();
    expect(mem.get().A!.session).toBeUndefined();
  });

  it('a switch overlapping the write restores the previous session', async () => {
    const mem = memoryStore({ A: profile(OLD) });
    const state = { current: true };
    mem.during(async () => {
      state.current = false;
    }, true);
    const saved = await saveProfileIfCurrent('A', withSession(NEW), () => state.current, mem.store);
    expect(saved).toBeNull();
    expect(mem.get().A!.session).toEqual(OLD);
  });

  it('never clobbers a newer session written meanwhile', async () => {
    const mem = memoryStore({ A: profile(OLD) });
    const state = { current: true };
    mem.during(async () => {
      state.current = false;
      const p = await mem.store.load();
      p.A = { ...p.A!, session: NEWER };
      await mem.store.save(p);
    }, true);
    const saved = await saveProfileIfCurrent('A', withSession(NEW), () => state.current, mem.store);
    expect(saved).toBeNull();
    expect(mem.get().A!.session).toEqual(NEWER);
  });

  it('removes a profile it created when superseded, and leaves the others alone', async () => {
    const other: Profile = { id: 'B', clientSecretHex: 'bb'.repeat(32), session: OLD };
    const mem = memoryStore({ B: other });
    const state = { current: true };
    mem.during(async () => {
      state.current = false;
    }, true);
    const created: Profile = { id: 'A', clientSecretHex: 'aa'.repeat(32), session: NEW };
    const saved = await saveProfileIfCurrent(
      'A',
      () => created,
      () => state.current,
      mem.store
    );
    expect(saved).toBeNull();
    expect(mem.get()).toEqual({ B: other });
  });

  it('a late undo restores the previous session but keeps fields changed meanwhile', async () => {
    const mem = memoryStore({ A: profile(OLD) });
    const saved = await saveProfileIfCurrent('A', withSession(NEW), () => true, mem.store);
    expect(saved).not.toBeNull();
    const p = await mem.store.load();
    p.A = { ...p.A!, name: 'Renamed' };
    await mem.store.save(p);
    await saved!.undo();
    expect(mem.get().A).toMatchObject({ name: 'Renamed', session: OLD });
  });

  it('a late undo after a logout leaves the session cleared', async () => {
    const mem = memoryStore({ A: profile() });
    const state = { current: true };
    const saved = await saveProfileIfCurrent('A', withSession(NEW), () => state.current, mem.store);
    await disconnect(mem, state)();
    await saved!.undo();
    expect(mem.get().A!.session).toBeUndefined();
  });

  it('build returning null writes nothing', async () => {
    const mem = memoryStore({});
    const saved = await saveProfileIfCurrent('A', withSession(NEW), () => true, mem.store);
    expect(saved).toBeNull();
    expect(mem.get()).toEqual({});
  });

  it('uses chrome.storage by default', async () => {
    await saveProfiles({ A: profile() });
    const saved = await saveProfileIfCurrent('A', withSession(NEW), () => true);
    expect(saved?.profile.session).toEqual(NEW);
    expect((await getProfiles()).A!.session).toEqual(NEW);
  });
});
