import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { PermissionQueue, groupKeyFor, type PermissionGroup } from '@/lib/permission-queue';
import type { PermissionDecision } from '@/lib/permissions';
import type { PromptHandle } from '@/lib/prompt-surface';

/**
 * PermissionQueue.cancelProfile(): a profile that disconnects, logs out or is connected to
 * another identity must not keep prompts that decide for its previous state (#13).
 */

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

function makeQueue(
  opts: {
    openPrompt?: (group: PermissionGroup) => Promise<PromptHandle>;
    checkPermission?: () => Promise<PermissionDecision | null>;
  } = {}
) {
  const opened: PermissionGroup[] = [];
  const closed: number[] = [];
  const closedHandles: PromptHandle[] = [];
  let nextWindowId = 1;
  let nextRequestId = 1;
  const queue = new PermissionQueue({
    checkPermission: opts.checkPermission ?? (async () => null),
    openPrompt:
      opts.openPrompt ??
      (async (group) => {
        opened.push(group);
        return { kind: 'window' as const, id: nextWindowId++ };
      }),
    closePrompt: (prompt) => {
      closed.push(prompt.id);
      closedHandles.push(prompt);
    },
    createRequestId: () => `req-${nextRequestId++}`,
    collectMs: 200,
  });
  return { queue, opened, closed, closedHandles };
}

const settle = (ms = 200) => vi.advanceTimersByTimeAsync(ms);

describe('PermissionQueue.cancelProfile', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('records the identity a group was requested under', async () => {
    const { queue, opened } = makeQueue();
    void queue.request({
      origin: 'https://a.com',
      method: 'getPublicKey',
      profileId: 'P',
      signerPubkey: 'pk-a',
    });
    await settle();
    expect(opened[0]!.signerPubkey).toBe('pk-a');
  });

  it('denies the group on screen and closes its prompt window', async () => {
    const { queue, opened, closed } = makeQueue();
    const result = queue.request({
      origin: 'https://a.com',
      method: 'getPublicKey',
      profileId: 'P',
    });
    await settle();
    const key = opened[0]!.key;

    const cancelled = queue.cancelProfile('P');
    expect(cancelled.map((g) => g.key)).toEqual([key]);
    await expect(result).resolves.toBe(false);
    expect(closed).toEqual([1]);
    expect(queue.getGroup(key)).toBeUndefined();
    // A decision from the (now closing) prompt changes nothing.
    expect(queue.resolve(key, 'allow_always', ['req-1'])).toBeNull();
  });

  it("denies the profile's queued groups and leaves other profiles alone", async () => {
    const { queue, opened, closed } = makeQueue();
    const onScreen = queue.request({
      origin: 'https://a.com',
      method: 'getPublicKey',
      profileId: 'P',
    });
    const other = queue.request({
      origin: 'https://b.com',
      method: 'getPublicKey',
      profileId: 'Q',
    });
    const queued = queue.request({
      origin: 'https://c.com',
      method: 'getPublicKey',
      profileId: 'P',
    });
    await settle();
    expect(opened.map((g) => g.origin)).toEqual(['https://a.com']);

    expect(queue.cancelProfile('P')).toHaveLength(2);
    await expect(onScreen).resolves.toBe(false);
    await expect(queued).resolves.toBe(false);
    await settle(0);

    // The other profile's group is next on screen and still decides normally.
    expect(opened.map((g) => g.origin)).toEqual(['https://a.com', 'https://b.com']);
    expect(closed).toEqual([1]);
    queue.resolve(groupKeyFor('https://b.com', 'getPublicKey', undefined, 'Q'), 'allow_once', [
      'req-2',
    ]);
    await expect(other).resolves.toBe(true);
  });

  it('closes a prompt that was still opening and never shows the cancelled group', async () => {
    const opening = deferred<PromptHandle>();
    let calls = 0;
    const { queue, closed } = makeQueue({
      openPrompt: async () =>
        ++calls === 1 ? opening.promise : { kind: 'window' as const, id: 9 },
    });
    const first = queue.request({
      origin: 'https://a.com',
      method: 'getPublicKey',
      profileId: 'P',
    });
    await settle();

    queue.cancelProfile('P');
    await expect(first).resolves.toBe(false);
    opening.resolve({ kind: 'window', id: 7 });
    await settle(0);

    expect(closed).toEqual([7]);
    const key = groupKeyFor('https://a.com', 'getPublicKey', undefined, 'P');
    expect(queue.getGroup(key)).toBeUndefined();

    // The queue keeps working afterwards.
    const next = queue.request({ origin: 'https://a.com', method: 'getPublicKey', profileId: 'P' });
    await settle();
    expect(queue.getGroup(key)).toBeDefined();
    queue.resolve(key, 'allow_once', ['req-2']);
    await expect(next).resolves.toBe(true);
  });

  it('does not open a prompt for a group cancelled during its stored-rule check', async () => {
    const check = deferred<PermissionDecision | null>();
    const { queue, opened } = makeQueue({ checkPermission: () => check.promise });
    const result = queue.request({
      origin: 'https://a.com',
      method: 'getPublicKey',
      profileId: 'P',
    });
    await settle();

    queue.cancelProfile('P');
    check.resolve(null);
    await settle(0);

    await expect(result).resolves.toBe(false);
    expect(opened).toHaveLength(0);
  });

  it('is a no-op for a profile without prompts', async () => {
    const { queue, opened, closed } = makeQueue();
    const result = queue.request({
      origin: 'https://a.com',
      method: 'getPublicKey',
      profileId: 'Q',
    });
    await settle();
    expect(queue.cancelProfile('P')).toEqual([]);
    expect(closed).toEqual([]);
    queue.resolve(opened[0]!.key, 'allow_once', ['req-1']);
    await expect(result).resolves.toBe(true);
  });

  it('takes down a cancelled prompt tab as well (Firefox for Android)', async () => {
    const { queue, closedHandles } = makeQueue({
      openPrompt: async () => ({ kind: 'tab', id: 5 }),
    });
    const pending = queue.request({
      origin: 'https://a.com',
      method: 'getPublicKey',
      profileId: 'P',
    });
    await settle();

    queue.cancelProfile('P');
    await expect(pending).resolves.toBe(false);
    expect(closedHandles).toEqual([{ kind: 'tab', id: 5 }]);
  });
});
