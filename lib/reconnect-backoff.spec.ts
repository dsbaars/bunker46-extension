import { describe, expect, it } from 'vitest';
import { AUTO_RECONNECT_DELAYS_MS, autoReconnectDelay } from '@/lib/reconnect-backoff';
import { DEFAULT_RECONNECT_COOLDOWN_MS } from '@/lib/signer-slot';

describe('autoReconnectDelay', () => {
  it('starts at the background cooldown, so it never retries sooner than a page could', () => {
    expect(autoReconnectDelay(0)).toBe(DEFAULT_RECONNECT_COOLDOWN_MS);
  });

  it('doubles per failed attempt', () => {
    expect([1, 2, 3].map(autoReconnectDelay)).toEqual([30_000, 60_000, 120_000]);
  });

  it('caps at five minutes and stays there', () => {
    const cap = AUTO_RECONNECT_DELAYS_MS[AUTO_RECONNECT_DELAYS_MS.length - 1];
    expect(cap).toBe(300_000);
    expect(autoReconnectDelay(4)).toBe(cap);
    expect(autoReconnectDelay(50)).toBe(cap);
  });

  it('treats invalid attempt numbers as the first attempt', () => {
    expect(autoReconnectDelay(-1)).toBe(15_000);
    expect(autoReconnectDelay(Number.NaN)).toBe(15_000);
    expect(autoReconnectDelay(1.5)).toBe(15_000);
  });
});
