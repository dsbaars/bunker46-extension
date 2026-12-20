import { describe, expect, it } from 'vitest';
import {
  MAX_RETIRED_CLIENT_PUBKEYS,
  createRetiredClientKeys,
  withRetired,
} from './retired-client-keys';

const key = (n: number) => n.toString(16).padStart(64, '0');

describe('withRetired', () => {
  it('appends new keys, lower-cased, without duplicates', () => {
    expect(withRetired([key(1)], [key(2).toUpperCase(), key(2), key(1)])).toEqual([key(2), key(1)]);
  });

  it('ignores anything that is not a hex pubkey', () => {
    expect(withRetired([], ['nope', '', key(3)])).toEqual([key(3)]);
  });

  it('keeps only the newest MAX_RETIRED_CLIENT_PUBKEYS', () => {
    const list = Array.from({ length: MAX_RETIRED_CLIENT_PUBKEYS }, (_, i) => key(i + 1));
    const next = withRetired(list, [key(999)]);
    expect(next).toHaveLength(MAX_RETIRED_CLIENT_PUBKEYS);
    expect(next.at(-1)).toBe(key(999));
    expect(next).not.toContain(key(1));
  });
});

describe('createRetiredClientKeys', () => {
  it('serializes retirements, so concurrent calls keep both keys', async () => {
    let stored: string[] = [];
    const store = {
      load: async () => {
        await new Promise((r) => setTimeout(r, 5));
        return stored;
      },
      save: async (list: string[]) => {
        await new Promise((r) => setTimeout(r, 5));
        stored = list;
      },
    };
    const retired = createRetiredClientKeys(store);
    await Promise.all([retired.retire([key(1)]), retired.retire([key(2)])]);
    expect(await retired.load()).toEqual([key(1), key(2)]);
  });

  it('keeps working after a failed write', async () => {
    let fail = true;
    let stored: string[] = [];
    const retired = createRetiredClientKeys({
      load: async () => stored,
      save: async (list) => {
        if (fail) {
          fail = false;
          throw new Error('quota');
        }
        stored = list;
      },
    });
    await expect(retired.retire([key(1)])).rejects.toThrow('quota');
    await retired.retire([key(2)]);
    expect(stored).toEqual([key(2)]);
  });
});
