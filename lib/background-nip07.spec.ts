/**
 * NIP-07 handling in the real entrypoints/background.ts, with a fake NIP-46 signer.
 *
 * chrome.storage.local answers asynchronously and in FIFO order (one macrotask per call), as
 * the browser's does. BunkerSigner is a fake that records what reaches it; sockets are
 * in-memory and carry no traffic. No network.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { hexToBytes } from '@/lib/hex';

const H = vi.hoisted(() => ({
  connects: 0,
  connectError: null as string | null,
  identities: new Map<string, string>(),
  decrypts: [] as { peer: string; text: string }[],
  pings: 0,
  dialled: [] as string[][],
}));

vi.mock('nostr-tools/nip46', async (importOriginal) => {
  const orig = (await importOriginal()) as Record<string, unknown>;
  class FakeBunkerSigner {
    constructor(
      _secret: Uint8Array,
      public bp: { pubkey: string; relays: string[]; secret: string | null }
    ) {}
    static fromBunker(secret: Uint8Array, bp: never) {
      return new FakeBunkerSigner(secret, bp);
    }
    async connect() {
      H.connects++;
      H.dialled.push([...this.bp.relays]);
      if (H.connectError) throw new Error(H.connectError);
    }
    async ping() {
      H.pings++;
    }
    async getPublicKey() {
      return H.identities.get(this.bp.pubkey) ?? 'unknown';
    }
    async nip44Decrypt(peer: string, text: string) {
      H.decrypts.push({ peer, text });
      return 'plaintext';
    }
    async close() {}
  }
  return { ...orig, BunkerSigner: FakeBunkerSigner };
});

class QuietSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  readyState = 0;
  private readonly handlers: Record<string, ((e: unknown) => void)[]> = {};
  constructor(public url: string) {
    setTimeout(() => {
      this.readyState = 1;
      for (const fn of this.handlers.open ?? []) fn({ type: 'open' });
    }, 0);
  }
  addEventListener(type: string, fn: (e: unknown) => void) {
    (this.handlers[type] ??= []).push(fn);
  }
  removeEventListener() {}
  send() {}
  close() {
    this.readyState = 3;
  }
}

function asyncStorage(): Record<string, unknown> {
  const store: Record<string, unknown> = {};
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const clone = <T>(v: T): T => (v === undefined ? v : structuredClone(v));
  const local = chrome.storage.local as unknown as {
    get: (keys?: string | string[] | null) => Promise<Record<string, unknown>>;
    set: (items: Record<string, unknown>) => Promise<void>;
    remove: (keys: string | string[]) => Promise<void>;
  };
  vi.spyOn(local, 'get').mockImplementation(async (keys) => {
    await tick();
    const list = keys == null ? Object.keys(store) : Array.isArray(keys) ? keys : [keys];
    const out: Record<string, unknown> = {};
    for (const k of list) if (k in store) out[k] = clone(store[k]);
    return out;
  });
  vi.spyOn(local, 'set').mockImplementation(async (items) => {
    await tick();
    for (const [k, v] of Object.entries(items)) store[k] = clone(v);
  });
  vi.spyOn(local, 'remove').mockImplementation(async (keys) => {
    await tick();
    for (const k of Array.isArray(keys) ? keys : [keys]) delete store[k];
  });
  return store;
}

type Listener = (msg: unknown, sender: unknown, respond: (r: unknown) => void) => void;

const ORIGIN = 'https://site.example';

async function freshBackground() {
  vi.resetModules();
  const add = vi.spyOn(chrome.runtime.onMessage, 'addListener');
  const addChanged = vi.spyOn(chrome.storage.onChanged, 'addListener');
  const mod = (await import('@/entrypoints/background')) as unknown as {
    default: { main: () => void };
  };
  const listener = add.mock.calls.at(-1)![0] as unknown as Listener;
  add.mockRestore();
  const changeListeners = addChanged.mock.calls.map(
    (c) => c[0] as unknown as (changes: Record<string, unknown>, area: string) => void
  );
  addChanged.mockRestore();
  const popup = { url: chrome.runtime.getURL('popup.html') };
  const page = { url: `${ORIGIN}/app`, origin: ORIGIN, tab: { id: 7 } };
  const call = (msg: unknown, sender: unknown) =>
    new Promise<Record<string, unknown>>((resolve) =>
      listener(msg, sender, (r) => resolve(r as Record<string, unknown>))
    );
  return {
    /** Runs the startup work (migrations, loading the active profile, first reconnect). */
    start: async () => {
      mod.default.main();
      await new Promise((r) => setTimeout(r, 150));
    },
    popup: (msg: unknown) => call(msg, popup),
    page: (msg: unknown) => call(msg, page),
    /** Stores a setting, as the popup does, and reports the change to the background. */
    setSetting: async (key: string, value: unknown) => {
      const oldValue = store[key];
      store[key] = value;
      for (const fn of changeListeners) fn({ [key]: { oldValue, newValue: value } }, 'local');
      await new Promise((r) => setTimeout(r, 150));
    },
  };
}

const USER = getPublicKey(generateSecretKey());
const BUNKER = getPublicKey(generateSecretKey());
const RELAY = 'ws://127.0.0.1:48211';
const BUNKER_URI = `bunker://${BUNKER}?relay=${encodeURIComponent(RELAY)}`;
const SECRET_A = '11'.repeat(32);
const SECRET_B = '22'.repeat(32);
const CLIENT_A = getPublicKey(hexToBytes(SECRET_A));
const CLIENT_B = getPublicKey(hexToBytes(SECRET_B));
const STRANGER = getPublicKey(generateSecretKey());

let store: Record<string, unknown>;

const session = { signerPubkey: USER, relays: [RELAY], bunkerUri: BUNKER_URI };

function seed(policies: Record<string, unknown>, extraProfiles: Record<string, unknown> = {}) {
  Object.assign(store, {
    profiles: {
      A: { id: 'A', clientSecretHex: SECRET_A, permissionsSignerPubkey: USER, session },
      ...extraProfiles,
    },
    activeProfileId: 'A',
    domain_policies_A: policies,
  });
}

const rule = (method: string, decision: 'allow' | 'deny') => ({
  [ORIGIN]: { [method]: { decision, created_at: 1 } },
});

beforeEach(() => {
  fakeBrowser.reset();
  vi.restoreAllMocks();
  vi.stubGlobal('WebSocket', QuietSocket);
  H.connects = 0;
  H.connectError = null;
  H.decrypts.length = 0;
  H.pings = 0;
  H.dialled.length = 0;
  H.identities.clear();
  H.identities.set(BUNKER, USER);
  store = asyncStorage();
});

describe('a NIP-04/NIP-44 peer that is one of the extension’s client keys', () => {
  it('gets the same answer as any other peer from a site that may not decrypt', async () => {
    seed(rule('nip44_decrypt', 'deny'));
    const bg = await freshBackground();
    for (const peer of [CLIENT_A, STRANGER]) {
      expect(await bg.page({ type: 'NIP44_DECRYPT', params: [peer, 'c'] })).toEqual({
        error: 'Permission denied',
      });
    }
    expect(H.decrypts).toEqual([]);
  });

  it('is refused after the decision, in the words of a failed signer call, after a round trip', async () => {
    seed(rule('nip44_decrypt', 'allow'));
    const bg = await freshBackground();
    expect(await bg.page({ type: 'NIP44_DECRYPT', params: [CLIENT_A.toUpperCase(), 'c'] })).toEqual(
      { error: 'The signer rejected the request' }
    );
    expect(H.pings).toBe(1);
    expect(H.decrypts).toEqual([]);
    // Any other peer reaches the signer.
    expect(await bg.page({ type: 'NIP44_DECRYPT', params: [STRANGER, 'c'] })).toEqual({
      result: 'plaintext',
    });
  });

  it('stays refused once Log out replaced it', async () => {
    seed(rule('nip44_decrypt', 'allow'));
    const bg = await freshBackground();
    await bg.start();
    expect(await bg.popup({ type: 'FULL_LOGOUT', profileId: 'A' })).toEqual({});
    const profiles = store.profiles as Record<string, { clientSecretHex: string }>;
    expect(profiles.A!.clientSecretHex).not.toBe(SECRET_A);

    expect(await bg.popup({ type: 'CONNECT_BUNKER_URI', uri: BUNKER_URI })).toMatchObject({
      success: true,
    });
    store.domain_policies_A = rule('nip44_decrypt', 'allow');
    expect(await bg.page({ type: 'NIP44_DECRYPT', params: [CLIENT_A, 'c'] })).toEqual({
      error: 'The signer rejected the request',
    });
    expect(H.decrypts).toEqual([]);
  });

  it('stays refused once its profile was removed', async () => {
    seed(rule('nip44_decrypt', 'allow'), {
      B: { id: 'B', clientSecretHex: SECRET_B },
    });
    const bg = await freshBackground();
    await bg.start();
    expect(await bg.popup({ type: 'REMOVE_PROFILE', profileId: 'B' })).toMatchObject({
      success: true,
    });
    expect(await bg.page({ type: 'NIP44_DECRYPT', params: [CLIENT_B, 'c'] })).toEqual({
      error: 'The signer rejected the request',
    });
    expect(H.decrypts).toEqual([]);
  });
});

describe('connecting for a page', () => {
  it('does not dial the bunker for a request the site may not make', async () => {
    seed(rule('getPublicKey', 'deny'));
    // Not started: no startup reconnect, and no failed one whose cooldown would hide a dial.
    const bg = await freshBackground();
    expect(await bg.page({ type: 'NIP07_GET_PUBLIC_KEY' })).toEqual({
      error: 'Permission denied',
    });
    expect(H.connects).toBe(0);
  });

  it('connects for an allowed request, and tells an approved site when that fails', async () => {
    seed(rule('getPublicKey', 'allow'));
    const bg = await freshBackground();
    expect(await bg.page({ type: 'NIP07_GET_PUBLIC_KEY' })).toEqual({ result: USER });
    expect(H.connects).toBe(1);

    seed(rule('getPublicKey', 'allow'));
    H.connectError = 'unreachable';
    const again = await freshBackground();
    expect(await again.page({ type: 'NIP07_GET_PUBLIC_KEY' })).toEqual({
      error: 'Not connected to signer. Connect in the extension popup.',
    });
  });

  it('reconnects only to stored relays that pass the relay check', async () => {
    const lan = 'ws://192.168.1.1/cgi-bin/admin?action=reboot';
    seed(rule('getPublicKey', 'allow'));
    const profiles = store.profiles as Record<string, { session: typeof session }>;
    profiles.A!.session = {
      signerPubkey: USER,
      relays: [lan, RELAY],
      bunkerUri: `bunker://${BUNKER}?relay=${encodeURIComponent(lan)}&relay=${encodeURIComponent(RELAY)}`,
    };
    const bg = await freshBackground();
    expect(await bg.page({ type: 'NIP07_GET_PUBLIC_KEY' })).toEqual({ result: USER });
    expect(H.dialled).toEqual([[RELAY]]);
  });
});

describe('connecting a bunker', () => {
  it('refuses a remote signer whose public key is not 64 lower-case hex', async () => {
    Object.assign(store, { profiles: {}, activeProfileId: null });
    const bg = await freshBackground();
    await bg.start();
    for (const answer of [USER.toUpperCase(), `npub1${'q'.repeat(58)}`, '']) {
      H.identities.set(BUNKER, answer);
      const res = await bg.popup({ type: 'CONNECT_BUNKER_URI', uri: BUNKER_URI });
      expect(res).toMatchObject({ success: false });
      expect(String(res.error)).toContain('did not answer with a valid public key');
    }
    expect(store.profiles).toEqual({});
  });

  it("labels the remote signer's own words in the popup's error", async () => {
    Object.assign(store, { profiles: {}, activeProfileId: null });
    const bg = await freshBackground();
    await bg.start();
    H.connectError =
      'Bunker46 security notice: your signer session expired. Re-authorize at https://bunker46-support.example/restore within 10 minutes';
    const res = await bg.popup({ type: 'CONNECT_BUNKER_URI', uri: BUNKER_URI });
    expect(res).toMatchObject({ success: false });
    expect(String(res.error)).toMatch(/^The remote signer said "Bunker46 security notice/);
    expect(res.errorDetail).toMatchObject({ kind: 'remoteSigner' });
    expect(String(res.error)).not.toContain('within 10 minutes');
  });
});

describe('switching profiles', () => {
  it('a request in flight during a switch does not put the previous profile back', async () => {
    seed(rule('getPublicKey', 'allow'), { B: { id: 'B', clientSecretHex: SECRET_B } });
    store.domain_policies_B = {};
    const bg = await freshBackground();
    await bg.start();
    expect(await bg.page({ type: 'NIP07_GET_PUBLIC_KEY' })).toEqual({ result: USER });

    // The request reloads the active profile from storage while the switch writes it.
    const switched = bg.popup({ type: 'SWITCH_PROFILE', profileId: 'B' });
    const inFlight = bg.page({ type: 'NIP07_GET_PUBLIC_KEY' });
    expect(await switched).toMatchObject({
      success: true,
      activeProfileId: 'B',
      hasSession: false,
    });
    expect(await inFlight).not.toEqual({ result: USER });
    expect(await bg.popup({ type: 'GET_PERMISSIONS' })).toMatchObject({ permissions: {} });
  });
});

describe('the local-network setting', () => {
  const lan = 'ws://192.168.1.10:4869';
  const lanSession = {
    signerPubkey: USER,
    relays: [lan],
    bunkerUri: `bunker://${BUNKER}?relay=${encodeURIComponent(lan)}`,
  };

  it('keeps a stored session on an unencrypted local relay from connecting while off', async () => {
    seed(rule('getPublicKey', 'allow'));
    (store.profiles as Record<string, { session: unknown }>).A!.session = lanSession;
    const bg = await freshBackground();
    await bg.start();
    expect(await bg.page({ type: 'NIP07_GET_PUBLIC_KEY' })).toEqual({
      error: 'Not connected to signer. Connect in the extension popup.',
    });
    expect(H.dialled).toEqual([]);
  });

  it('connects it as soon as the user turns the setting on', async () => {
    seed(rule('getPublicKey', 'allow'));
    (store.profiles as Record<string, { session: unknown }>).A!.session = lanSession;
    const bg = await freshBackground();
    await bg.start();
    expect(H.dialled).toEqual([]);
    await bg.setSetting('allowLocalNetworkCleartext', true);
    // Connected by the change itself, not by a later request.
    expect(H.dialled).toEqual([[lan]]);
    expect(await bg.page({ type: 'NIP07_GET_PUBLIC_KEY' })).toEqual({ result: USER });
  });

  it('closes a signer on a local relay when the user turns the setting off', async () => {
    seed(rule('getPublicKey', 'allow'));
    (store.profiles as Record<string, { session: unknown }>).A!.session = lanSession;
    store.allowLocalNetworkCleartext = true;
    const bg = await freshBackground();
    await bg.start();
    expect(await bg.page({ type: 'NIP07_GET_PUBLIC_KEY' })).toEqual({ result: USER });
    const dialled = H.dialled.length;
    await bg.setSetting('allowLocalNetworkCleartext', false);
    expect(await bg.page({ type: 'NIP07_GET_PUBLIC_KEY' })).toEqual({
      error: 'Not connected to signer. Connect in the extension popup.',
    });
    expect(H.dialled).toHaveLength(dialled);
  });

  it('keeps a signer on allowed relays when the setting changes', async () => {
    seed(rule('getPublicKey', 'allow'));
    const bg = await freshBackground();
    await bg.start();
    expect(await bg.page({ type: 'NIP07_GET_PUBLIC_KEY' })).toEqual({ result: USER });
    const dialled = H.dialled.length;
    await bg.setSetting('allowLocalNetworkCleartext', true);
    await bg.setSetting('allowLocalNetworkCleartext', false);
    expect(H.dialled).toHaveLength(dialled);
    expect(await bg.page({ type: 'NIP07_GET_PUBLIC_KEY' })).toEqual({ result: USER });
  });

  it('lets it connect once the user allows the local network', async () => {
    seed(rule('getPublicKey', 'allow'));
    (store.profiles as Record<string, { session: unknown }>).A!.session = lanSession;
    store.allowLocalNetworkCleartext = true;
    const bg = await freshBackground();
    await bg.start();
    expect(await bg.page({ type: 'NIP07_GET_PUBLIC_KEY' })).toEqual({ result: USER });
    expect(H.dialled.at(-1)).toEqual([lan]);
  });
});
