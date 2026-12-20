/**
 * Public keys of NIP-46 client keys the extension no longer uses: replaced on Disconnect and
 * Log out, or deleted with their profile.
 *
 * Only the pubkeys are kept, never the secrets. NIP-46 traffic recorded while such a key was in
 * use can still be decrypted with nip44.decrypt(thatPubkey, c) by a bunker whose remote-signer
 * key is the user's, so NIP-04/NIP-44 requests naming one are refused like those naming a
 * current client key (lib/nip07/crypto-params.ts).
 */

export const STORAGE_KEY_RETIRED_CLIENT_PUBKEYS = 'retiredClientPubkeys';

/** The most recent ones are kept; a key retired this long ago saw no traffic for a while. */
export const MAX_RETIRED_CLIENT_PUBKEYS = 50;

const HEX64 = /^[0-9a-f]{64}$/;

/** `list` with `pubkeys` added at the end, without duplicates, at most the newest MAX. */
export function withRetired(list: readonly string[], pubkeys: readonly string[]): string[] {
  const added = pubkeys.map((p) => p.toLowerCase()).filter((p) => HEX64.test(p));
  const next = [...list.filter((p) => !added.includes(p)), ...new Set(added)];
  return next.slice(-MAX_RETIRED_CLIENT_PUBKEYS);
}

export type RetiredKeyStore = {
  load: () => Promise<string[]>;
  save: (list: string[]) => Promise<void>;
};

const chromeStore: RetiredKeyStore = {
  async load() {
    const raw = await chrome.storage.local.get(STORAGE_KEY_RETIRED_CLIENT_PUBKEYS);
    const list = raw[STORAGE_KEY_RETIRED_CLIENT_PUBKEYS];
    return Array.isArray(list) ? list.filter((p): p is string => typeof p === 'string') : [];
  },
  async save(list) {
    await chrome.storage.local.set({ [STORAGE_KEY_RETIRED_CLIENT_PUBKEYS]: list });
  },
};

/** Reads and appends one at a time, so two retirements cannot drop each other's key. */
export function createRetiredClientKeys(store: RetiredKeyStore = chromeStore) {
  let queue: Promise<unknown> = Promise.resolve();
  return {
    load: (): Promise<string[]> => store.load(),
    retire(pubkeys: readonly string[]): Promise<void> {
      const run = queue.then(async () => {
        if (!pubkeys.length) return;
        const current = await store.load();
        const next = withRetired(current, pubkeys);
        if (next.join() !== current.join()) await store.save(next);
      });
      queue = run.catch(() => {});
      return run;
    },
  };
}
