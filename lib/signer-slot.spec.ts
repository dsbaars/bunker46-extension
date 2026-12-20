import { describe, it, expect, vi } from 'vitest';
import { SignerSlot, type SignerTicket } from '@/lib/signer-slot';

type Entry = { profileId: string; signerPubkey: string; name: string };

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** A slot wired the way the background uses it: only the active profile may install. */
function makeSlot(opts: { cooldownMs?: number } = {}) {
  const state = { active: 'A' as string | null, now: 1_000 };
  const disposed: string[] = [];
  const slot = new SignerSlot<Entry>({
    dispose: (e) => {
      disposed.push(e.name);
    },
    canInstall: (e) => e.profileId === state.active,
    cooldownMs: opts.cooldownMs ?? 10_000,
    now: () => state.now,
  });
  return { slot, state, disposed };
}

const entry = (profileId: string, name = profileId): Entry => ({
  profileId,
  signerPubkey: `pk-${profileId}`,
  name,
});

describe('SignerSlot', () => {
  it('A -> B -> A: the slower B attempt finishing last does not replace A', async () => {
    const { slot, state, disposed } = makeSlot();

    // Switch to B: invalidate, then reconnect B (slow).
    await slot.reset();
    state.active = 'B';
    const slowB = deferred<Entry | null>();
    const rB = slot.reconnect('B', () => slowB.promise);

    // Switch back to A before B finished.
    await slot.reset();
    state.active = 'A';
    const fastA = deferred<Entry | null>();
    const rA = slot.reconnect('A', () => fastA.promise);

    fastA.resolve(entry('A'));
    expect(await rA).toBe(true);
    slowB.resolve(entry('B'));
    expect(await rB).toBe(false);

    expect(slot.current?.name).toBe('A');
    expect(disposed).toEqual(['B']);
    expect(slot.boundTo('A', 'pk-A')).not.toBeNull();
  });

  it('A -> B -> A: B finishing first is replaced by nothing, and never installed', async () => {
    const { slot, state, disposed } = makeSlot();
    await slot.reset();
    state.active = 'B';
    const b = deferred<Entry | null>();
    const rB = slot.reconnect('B', () => b.promise);
    await slot.reset();
    state.active = 'A';
    const a = deferred<Entry | null>();
    const rA = slot.reconnect('A', () => a.promise);

    b.resolve(entry('B'));
    expect(await rB).toBe(false);
    expect(slot.current).toBeNull();
    a.resolve(entry('A'));
    expect(await rA).toBe(true);
    expect(slot.current?.name).toBe('A');
    expect(disposed).toEqual(['B']);
  });

  it('concurrent callers share one attempt', async () => {
    const { slot } = makeSlot();
    const d = deferred<Entry | null>();
    const attempt = vi.fn(() => d.promise);
    const calls = Array.from({ length: 20 }, () => slot.reconnect('A', attempt));
    expect(attempt).toHaveBeenCalledTimes(1);
    expect(slot.isReconnecting('A')).toBe(true);
    d.resolve(entry('A'));
    expect(await Promise.all(calls)).toEqual(Array(20).fill(true));
    expect(slot.isReconnecting('A')).toBe(false);
    // Connected: further calls do not attempt again.
    expect(await slot.reconnect('A', attempt)).toBe(true);
    expect(attempt).toHaveBeenCalledTimes(1);
  });

  it('concurrent callers of a failing attempt share the failure', async () => {
    const { slot } = makeSlot();
    const d = deferred<Entry | null>();
    const attempt = vi.fn(() => d.promise);
    const calls = Array.from({ length: 5 }, () => slot.reconnect('A', attempt));
    d.reject(new Error('timeout'));
    expect(await Promise.all(calls)).toEqual(Array(5).fill(false));
    expect(attempt).toHaveBeenCalledTimes(1);
    expect(slot.hasFailed('A')).toBe(true);
  });

  it('cooldown blocks callers that respect it, until it expires', async () => {
    const { slot, state } = makeSlot({ cooldownMs: 10_000 });
    const attempt = vi.fn(async () => null);
    expect(await slot.reconnect('A', attempt, { respectCooldown: true })).toBe(false);
    expect(attempt).toHaveBeenCalledTimes(1);

    state.now += 5_000;
    expect(await slot.reconnect('A', attempt, { respectCooldown: true })).toBe(false);
    expect(attempt).toHaveBeenCalledTimes(1);

    // Callers that do not respect it (e.g. an explicit user action) still try.
    expect(await slot.reconnect('A', attempt)).toBe(false);
    expect(attempt).toHaveBeenCalledTimes(2);

    state.now += 10_001;
    const ok = vi.fn(async () => entry('A'));
    expect(await slot.reconnect('A', ok, { respectCooldown: true })).toBe(true);
    expect(ok).toHaveBeenCalledTimes(1);
    expect(slot.hasFailed('A')).toBe(false);
  });

  it('clearFailure lifts the cooldown', async () => {
    const { slot } = makeSlot();
    await slot.reconnect('A', async () => null);
    slot.clearFailure();
    const attempt = vi.fn(async () => entry('A'));
    expect(await slot.reconnect('A', attempt, { respectCooldown: true })).toBe(true);
    expect(attempt).toHaveBeenCalledTimes(1);
  });

  it('disconnect during a flight: the result is closed, nothing is installed or failed', async () => {
    const { slot, disposed } = makeSlot();
    const d = deferred<Entry | null>();
    const r = slot.reconnect('A', () => d.promise);
    await slot.reset();
    expect(slot.isReconnecting('A')).toBe(false);
    d.resolve(entry('A', 'late-A'));
    expect(await r).toBe(false);
    expect(slot.current).toBeNull();
    expect(disposed).toEqual(['late-A']);
    expect(slot.hasFailed('A')).toBe(false);
  });

  it('a failure after a reset is not recorded against the new generation', async () => {
    const { slot } = makeSlot();
    const d = deferred<Entry | null>();
    const r = slot.reconnect('A', () => d.promise);
    await slot.reset();
    d.resolve(null);
    expect(await r).toBe(false);
    expect(slot.hasFailed('A')).toBe(false);
  });

  it('reset closes the installed signer', async () => {
    const { slot, disposed } = makeSlot();
    await slot.reconnect('A', async () => entry('A'));
    await slot.reset();
    expect(slot.current).toBeNull();
    expect(disposed).toEqual(['A']);
  });

  it('replace moves the generation on, closes the previous signer and stales older tickets', async () => {
    const { slot, state, disposed } = makeSlot();
    await slot.reconnect('A', async () => entry('A'));
    const before = slot.generation;
    const staleTicket: SignerTicket = slot.ticket();
    const connectTicket = slot.ticket();

    state.active = 'C';
    expect(await slot.replace(connectTicket, entry('C'))).toBe(true);
    expect(slot.generation).toBe(before + 1);
    expect(slot.current?.name).toBe('C');
    expect(disposed).toEqual(['A']);

    // A second connection started before the first finished is stale now.
    expect(await slot.replace(staleTicket, entry('C', 'C2'))).toBe(false);
    expect(slot.current?.name).toBe('C');
    expect(disposed).toEqual(['A', 'C2']);
  });

  it('an entry for a profile that is not active is closed, not installed', async () => {
    const { slot, state, disposed } = makeSlot();
    state.active = 'B';
    expect(await slot.install(slot.ticket(), entry('A'))).toBe(false);
    expect(slot.current).toBeNull();
    expect(disposed).toEqual(['A']);
  });

  it('a synchronous throw from the attempt does not leave a flight behind', async () => {
    const { slot } = makeSlot();
    const r = slot.reconnect('A', () => {
      throw new Error('boom');
    });
    expect(slot.isReconnecting('A')).toBe(false);
    expect(await r).toBe(false);
    expect(slot.hasFailed('A')).toBe(true);
  });

  it('with signerPubkey, a signer for another identity does not count and is replaced', async () => {
    const { slot, disposed } = makeSlot();
    await slot.reconnect('A', async () => ({ ...entry('A', 'A-old'), signerPubkey: 'pk-old' }));
    expect(slot.boundTo('A', 'pk-A')).toBeNull();

    const attempt = vi.fn(async () => entry('A', 'A-new'));
    const r = slot.reconnect('A', attempt, { signerPubkey: 'pk-A' });
    // A real attempt runs (the popup sees `reconnecting`), instead of a shortcut `true`.
    expect(slot.isReconnecting('A')).toBe(true);
    expect(await r).toBe(true);
    expect(attempt).toHaveBeenCalledTimes(1);
    expect(slot.boundTo('A', 'pk-A')?.name).toBe('A-new');
    expect(disposed).toEqual(['A-old']);

    // Now bound: no further attempt.
    expect(await slot.reconnect('A', attempt, { signerPubkey: 'pk-A' })).toBe(true);
    expect(attempt).toHaveBeenCalledTimes(1);
  });

  it('without signerPubkey, any signer for the profile still counts (unchanged)', async () => {
    const { slot } = makeSlot();
    await slot.reconnect('A', async () => ({ ...entry('A'), signerPubkey: 'pk-old' }));
    const attempt = vi.fn(async () => entry('A'));
    expect(await slot.reconnect('A', attempt)).toBe(true);
    expect(attempt).not.toHaveBeenCalled();
  });

  it('an unknown expected identity never counts as connected', async () => {
    const { slot } = makeSlot();
    await slot.reconnect('A', async () => entry('A'));
    const attempt = vi.fn(async () => null);
    expect(await slot.reconnect('A', attempt, { signerPubkey: undefined })).toBe(false);
    expect(attempt).toHaveBeenCalledTimes(1);
  });

  it('boundTo requires both the profile and the identity', async () => {
    const { slot } = makeSlot();
    await slot.reconnect('A', async () => entry('A'));
    expect(slot.boundTo('A', 'pk-A')?.name).toBe('A');
    expect(slot.boundTo('A', 'pk-other')).toBeNull();
    expect(slot.boundTo('B', 'pk-A')).toBeNull();
    expect(slot.boundTo(null, 'pk-A')).toBeNull();
  });

  it('a dispose that throws does not break the slot', async () => {
    const slot = new SignerSlot<Entry>({
      dispose: () => {
        throw new Error('already closed');
      },
    });
    await slot.reconnect('A', async () => entry('A'));
    await expect(slot.reset()).resolves.toBeUndefined();
    expect(slot.current).toBeNull();
  });
});
