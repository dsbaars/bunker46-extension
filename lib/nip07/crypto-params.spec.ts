import { describe, expect, it } from 'vitest';
import { checkCryptoParams } from './crypto-params';

const peer = 'ab'.repeat(32);
const client = 'cd'.repeat(32);

describe('checkCryptoParams', () => {
  it('accepts a hex pubkey and a string, and lower-cases the pubkey', () => {
    expect(checkCryptoParams([peer.toUpperCase(), 'hi'], [client])).toEqual({
      ok: true,
      peer,
      text: 'hi',
    });
    expect(checkCryptoParams([peer, ''], [])).toMatchObject({ ok: true });
  });

  it('refuses the extension’s own NIP-46 client key as the peer, in any case', () => {
    for (const p of [client, client.toUpperCase()]) {
      expect(checkCryptoParams([p, 'ciphertext'], ['ff'.repeat(32), client])).toEqual({
        ok: false,
        error: "Refused: that pubkey is this extension's own NIP-46 key",
      });
    }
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
      expect(checkCryptoParams(params as unknown[] | undefined, [client])).toMatchObject({
        ok: false,
        error: 'Invalid params: NIP-04/NIP-44 methods take a hex pubkey and a string',
      });
    }
  });
});
