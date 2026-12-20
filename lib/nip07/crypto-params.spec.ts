import { describe, expect, it } from 'vitest';
import { checkCryptoParams, isOwnTransportKey } from './crypto-params';

const peer = 'ab'.repeat(32);
const client = 'cd'.repeat(32);

describe('checkCryptoParams', () => {
  it('accepts a hex pubkey and a string, and lower-cases the pubkey', () => {
    expect(checkCryptoParams([peer.toUpperCase(), 'hi'])).toEqual({
      ok: true,
      peer,
      text: 'hi',
    });
    expect(checkCryptoParams([peer, ''])).toMatchObject({ ok: true });
  });

  it('accepts a client key too: that refusal comes after the permission decision', () => {
    expect(checkCryptoParams([client, 'ciphertext'])).toEqual({
      ok: true,
      peer: client,
      text: 'ciphertext',
    });
  });

  it('refuses anything that is not (64-hex pubkey, string)', () => {
    for (const params of [
      undefined,
      [],
      [peer],
      [peer, 1],
      ['npub1' + 'x'.repeat(58), 'hi'],
      [peer.slice(1), 'hi'],
      [`${peer}00`, 'hi'],
      [{ toString: () => peer }, 'hi'],
    ]) {
      expect(checkCryptoParams(params as unknown[] | undefined)).toMatchObject({
        ok: false,
        error: 'Invalid params: NIP-04/NIP-44 methods take a hex pubkey and a string',
      });
    }
  });
});

describe('isOwnTransportKey', () => {
  it('matches a current or retired client key, in any case', () => {
    const own = ['ff'.repeat(32), client.toUpperCase()];
    expect(isOwnTransportKey(client, own)).toBe(true);
    expect(isOwnTransportKey(peer, own)).toBe(false);
    expect(isOwnTransportKey(peer, [])).toBe(false);
  });
});
