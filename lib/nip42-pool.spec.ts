import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateSecretKey, getPublicKey, verifyEvent } from 'nostr-tools/pure';
import type { EventTemplate } from 'nostr-tools';
import { AUTH_BUDGET_PER_RELAY, AUTH_BUDGET_WINDOW_MS, Nip42ResilientPool } from './nip42-pool';

/** The template nostr-tools' relay builds for a challenge (makeAuthEvent). */
const authTemplate = (relay: string, challenge = 'c'): EventTemplate => ({
  kind: 22242,
  created_at: Math.floor(Date.now() / 1000),
  tags: [
    ['relay', relay],
    ['challenge', challenge],
  ],
  content: '',
});

describe('Nip42ResilientPool AUTH signing', () => {
  afterEach(() => vi.useRealTimers());

  it('offers a signer only to authorized relays', () => {
    const pool = new Nip42ResilientPool(generateSecretKey(), ['wss://mine.example']);
    expect(pool.automaticallyAuth?.('wss://mine.example/')).toBeTypeOf('function');
    expect(pool.automaticallyAuth?.('wss://third-party.example')).toBeNull();
  });

  it('signs a challenge from an authorized relay with the client key', async () => {
    const secret = generateSecretKey();
    const pool = new Nip42ResilientPool(secret, ['wss://mine.example']);
    const sign = pool.automaticallyAuth!('wss://mine.example')!;
    const evt = await sign(authTemplate('wss://mine.example/'));
    expect(verifyEvent(evt)).toBe(true);
    expect(evt.pubkey).toBe(getPublicKey(secret));
  });

  it('counts signatures, not connections: one relay gets a few per minute, no more', async () => {
    vi.useFakeTimers();
    const pool = new Nip42ResilientPool(generateSecretKey(), ['wss://mine.example']);
    // nostr-tools asks for the signer once per connection and calls it for every challenge.
    const sign = pool.automaticallyAuth!('wss://mine.example')!;
    for (let i = 0; i < AUTH_BUDGET_PER_RELAY; i++) {
      await expect(sign(authTemplate('wss://mine.example/', `c${i}`))).resolves.toBeTruthy();
    }
    await expect(sign(authTemplate('wss://mine.example/', 'one more'))).rejects.toThrow(/declined/);
    // Asking for the signer again does not reset the count.
    expect(pool.automaticallyAuth?.('wss://mine.example')).toBeTypeOf('function');
    await expect(
      pool.automaticallyAuth!('wss://mine.example')!(authTemplate('wss://mine.example/'))
    ).rejects.toThrow(/declined/);
    vi.advanceTimersByTime(AUTH_BUDGET_WINDOW_MS);
    await expect(sign(authTemplate('wss://mine.example/'))).resolves.toBeTruthy();
  });

  it('keeps a separate count per relay', async () => {
    const pool = new Nip42ResilientPool(generateSecretKey(), [
      'wss://a.example',
      'wss://b.example',
    ]);
    const sign = pool.automaticallyAuth!('wss://a.example')!;
    for (let i = 0; i < AUTH_BUDGET_PER_RELAY; i++) await sign(authTemplate('wss://a.example/'));
    await expect(sign(authTemplate('wss://a.example/'))).rejects.toThrow(/declined/);
    await expect(sign(authTemplate('wss://b.example/'))).resolves.toBeTruthy();
  });

  it('declines a template for another relay or of another kind', async () => {
    const pool = new Nip42ResilientPool(generateSecretKey(), ['wss://mine.example']);
    const sign = pool.automaticallyAuth!('wss://mine.example')!;
    await expect(sign(authTemplate('wss://third-party.example/'))).rejects.toThrow(/declined/);
    await expect(sign({ ...authTemplate('wss://mine.example/'), kind: 1 })).rejects.toThrow(
      /declined/
    );
  });
});
