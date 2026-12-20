import { describe, expect, it } from 'vitest';
import { kindDetails, kindInfo, MAX_DETAIL_ROWS } from './kinds';

describe('kindInfo', () => {
  it('links every kind to its registry entry', () => {
    expect(kindInfo(1).registryUrl).toBe(
      'https://nostr-protocol.github.io/registry-of-kinds/#kind-1'
    );
    expect(kindInfo(39999).registryUrl).toBe(
      'https://nostr-protocol.github.io/registry-of-kinds/#kind-39999'
    );
  });

  it('names kinds nostr-tools knows, in plain words', () => {
    expect(kindInfo(22242).name).toBe('Client Auth');
    expect(kindInfo(27235).name).toBe('HTTP Auth');
    expect(kindInfo(5).name).toBe('Event Deletion');
    expect(kindInfo(39999).name).toBeUndefined();
  });

  it('gives the checked NIP or spec', () => {
    expect(kindInfo(22242).spec).toEqual({ label: 'NIP-42', url: 'https://nips.nostr.com/42' });
    expect(kindInfo(7).spec).toEqual({ label: 'NIP-25', url: 'https://nips.nostr.com/25' });
    expect(kindInfo(24242).spec?.label).toBe('Blossom');
    expect(kindInfo(39999).spec).toBeUndefined();
  });

  it('warns for login kinds and for kinds that act on every app', () => {
    for (const kind of [22242, 27235, 24242]) expect(kindInfo(kind).warning).toBe('credential');
    for (const kind of [0, 3, 5, 62, 10002, 10019, 10050, 10063, 10096, 17375]) {
      expect(kindInfo(kind).warning).toBe('everywhere');
    }
    for (const kind of [1, 7, 30023, 39999]) expect(kindInfo(kind).warning).toBeUndefined();
  });

  it('does not look kinds up on the prototype chain', () => {
    expect(kindInfo(Number('constructor')).spec).toBeUndefined();
  });
});

describe('kindDetails', () => {
  const ev = (tags: string[][], content = '') => ({ kind: 0, content, tags, created_at: 1 });

  it('shows where a login is valid', () => {
    expect(
      kindDetails(
        22242,
        ev([
          ['relay', 'wss://r.example'],
          ['challenge', 'x'],
        ])
      ).rows
    ).toEqual([{ name: 'relay', value: 'wss://r.example' }]);
    expect(
      kindDetails(
        24242,
        ev([
          ['t', 'delete'],
          ['expiration', '2097446400'],
          ['x', 'ab'],
        ])
      ).rows
    ).toEqual([
      { name: 't', value: 'delete' },
      { name: 'expiration', value: '2036-06-19T00:00:00.000Z' },
    ]);
  });

  it('shows what a change for every app changes', () => {
    expect(
      kindDetails(
        3,
        ev([
          ['p', 'a'],
          ['p', 'b'],
          ['t', 'x'],
        ])
      ).rows
    ).toEqual([{ name: 'p', value: '×2' }]);
    expect(
      kindDetails(0, ev([], JSON.stringify({ name: 'n', lud16: 'me@wallet.example', nip05: '' })))
        .rows
    ).toEqual([{ name: 'lud16', value: 'me@wallet.example' }]);
  });

  it('caps the rows and counts the rest', () => {
    const tags = Array.from({ length: MAX_DETAIL_ROWS + 3 }, (_, i) => ['e', `id${i}`]);
    const { rows, more } = kindDetails(5, ev(tags));
    expect(rows).toHaveLength(MAX_DETAIL_ROWS);
    expect(more).toBe(3);
  });

  it('shows nothing for other kinds or malformed events', () => {
    expect(kindDetails(1, ev([['relay', 'x']]))).toEqual({ rows: [], more: 0 });
    expect(kindDetails(22242, null)).toEqual({ rows: [], more: 0 });
    expect(kindDetails(0, ev([], 'not json'))).toEqual({ rows: [], more: 0 });
  });
});
