import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateSecretKey } from 'nostr-tools/pure';
import { AUTH_BUDGET_PER_RELAY, AUTH_BUDGET_WINDOW_MS, Nip42ResilientPool } from './nip42-pool';

describe('Nip42ResilientPool AUTH signing', () => {
  afterEach(() => vi.useRealTimers());

  it('signs only for authorized relays', () => {
    const pool = new Nip42ResilientPool(generateSecretKey(), ['wss://mine.example']);
    expect(pool.automaticallyAuth?.('wss://mine.example/')).toBeTypeOf('function');
    expect(pool.automaticallyAuth?.('wss://third-party.example')).toBeNull();
  });

  it('gives one relay a few signatures per minute, no more', () => {
    vi.useFakeTimers();
    const pool = new Nip42ResilientPool(generateSecretKey(), ['wss://mine.example']);
    for (let i = 0; i < AUTH_BUDGET_PER_RELAY; i++) {
      expect(pool.automaticallyAuth?.('wss://mine.example')).toBeTypeOf('function');
    }
    expect(pool.automaticallyAuth?.('wss://mine.example')).toBeNull();
    vi.advanceTimersByTime(AUTH_BUDGET_WINDOW_MS);
    expect(pool.automaticallyAuth?.('wss://mine.example')).toBeTypeOf('function');
  });
});
