import { describe, expect, it } from 'vitest';
import { relayPoliciesFromEvent } from './nip65';

describe('relayPoliciesFromEvent', () => {
  it('returns the NIP-07 getRelays shape with read/write markers', () => {
    expect(
      relayPoliciesFromEvent({
        tags: [
          ['r', 'wss://both.example'],
          ['r', 'wss://read.example', 'read'],
          ['r', 'wss://write.example', 'WRITE'],
          ['r', 'wss://read.example', 'write'],
        ],
      })
    ).toEqual({
      'wss://both.example': { read: true, write: true },
      'wss://read.example': { read: true, write: true },
      'wss://write.example': { read: false, write: true },
    });
  });

  it('keeps only ws(s) URLs without credentials, and ignores other tags', () => {
    expect(
      relayPoliciesFromEvent({
        tags: [
          ['r', 'https://not-a-relay.example'],
          ['r', 'javascript:alert(1)'],
          ['r', 'wss://user:pw@relay.example'],
          ['r', 'not a url'],
          ['p', 'wss://relay.example'],
          ['r', 'wss://ok.example'],
        ],
      })
    ).toEqual({ 'wss://ok.example': { read: true, write: true } });
  });

  it('is empty without a list, and caps a huge one', () => {
    expect(relayPoliciesFromEvent(null)).toEqual({});
    const tags = Array.from({ length: 100 }, (_, i) => ['r', `wss://r${i}.example`]);
    expect(Object.keys(relayPoliciesFromEvent({ tags }))).toHaveLength(30);
  });
});
