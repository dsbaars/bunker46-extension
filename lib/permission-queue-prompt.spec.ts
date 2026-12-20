import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { PermissionQueue, groupKeyFor, type PermissionGroup } from '@/lib/permission-queue';
import type { PermissionDecision } from '@/lib/permissions';
import type { PromptHandle } from '@/lib/prompt-surface';

/**
 * The queue with prompts shown as tabs (Firefox for Android has no windows API) and the
 * onIdle hook that returns focus to the page. Grouping itself is covered in
 * permission-queue.spec.ts.
 */
function makeQueue(kind: PromptHandle['kind'] = 'tab') {
  const opened: PermissionGroup[] = [];
  const stored = new Map<string, PermissionDecision>();
  const onIdle = vi.fn();
  let nextId = 7;
  let nextRequestId = 1;

  const queue = new PermissionQueue({
    checkPermission: async (origin, method, eventKind, profileId) =>
      stored.get(groupKeyFor(origin, method, eventKind, profileId)) ?? null,
    openPrompt: async (group) => {
      opened.push(group);
      return { kind, id: nextId++ };
    },
    onIdle,
    createRequestId: () => `req-${nextRequestId++}`,
    collectMs: 200,
  });
  return { queue, opened, stored, onIdle };
}

const settle = (ms = 200) => vi.advanceTimersByTimeAsync(ms);
const ids = (group: PermissionGroup) => group.requests.map((r) => r.requestId);

describe('permission queue with tab prompts', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('records the tab handle of the prompt showing a group', async () => {
    const { queue, opened } = makeQueue('tab');
    void queue.request({ origin: 'https://a.com', method: 'getPublicKey' });
    await settle();
    expect(opened[0]!.prompt).toEqual({ kind: 'tab', id: 7 });
  });

  it('denies the whole group when the prompt tab is closed', async () => {
    const { queue, opened } = makeQueue('tab');
    const pending = [1, 2].map(() =>
      queue.request({ origin: 'https://a.com', method: 'getPublicKey' })
    );
    await settle();

    expect(queue.handlePromptClosed({ kind: 'tab', id: opened[0]!.prompt!.id })?.key).toBe(
      '|https://a.com|getPublicKey'
    );
    await expect(Promise.all(pending)).resolves.toEqual([false, false]);
  });

  it('does not confuse a window with a tab that has the same id', async () => {
    const { queue } = makeQueue('tab');
    const pending = queue.request({ origin: 'https://a.com', method: 'getPublicKey' });
    await settle();

    // Window and tab ids are separate namespaces.
    expect(queue.handlePromptClosed({ kind: 'window', id: 7 })).toBeNull();
    expect(queue.getGroup('|https://a.com|getPublicKey')).toBeDefined();
    queue.resolve('|https://a.com|getPublicKey', 'allow_once', [
      ...ids(queue.getGroup('|https://a.com|getPublicKey')!),
    ]);
    await expect(pending).resolves.toBe(true);
  });

  it('ignores the close of a prompt tab that was already decided', async () => {
    const { queue, opened } = makeQueue('tab');
    const first = queue.request({ origin: 'https://a.com', method: 'getPublicKey' });
    void queue.request({ origin: 'https://b.com', method: 'getPublicKey' });
    await settle();

    const shown = opened[0]!;
    queue.resolve(shown.key, 'allow_once', ids(shown));
    await settle(0);
    // The background closes the decided tab; that close must not deny the next group.
    expect(queue.handlePromptClosed(shown.prompt!)).toBeNull();
    expect(queue.getGroup('|https://b.com|getPublicKey')).toBeDefined();
    await expect(first).resolves.toBe(true);
  });
});

describe('permission queue onIdle', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('fires once the last prompt is decided, not while another one is still to come', async () => {
    const { queue, opened, onIdle } = makeQueue();
    void queue.request({ origin: 'https://a.com', method: 'getPublicKey' });
    void queue.request({ origin: 'https://b.com', method: 'getPublicKey' });
    await settle();
    expect(onIdle).not.toHaveBeenCalled();

    queue.resolve(opened[0]!.key, 'deny_once');
    await settle(0);
    expect(opened).toHaveLength(2);
    expect(onIdle).not.toHaveBeenCalled();

    queue.resolve(opened[1]!.key, 'deny_once');
    await settle(0);
    expect(onIdle).toHaveBeenCalledTimes(1);
  });

  it('fires before the decided prompt is closed, so focus returns without a flicker', async () => {
    const { queue, opened, onIdle } = makeQueue();
    void queue.request({ origin: 'https://a.com', method: 'getPublicKey' });
    await settle();

    // Synchronous within resolve(): the background closes the tab right after.
    queue.resolve(opened[0]!.key, 'allow_once', ids(opened[0]!));
    expect(onIdle).toHaveBeenCalledTimes(1);
  });

  it('fires when the prompt is closed without a decision', async () => {
    const { queue, opened, onIdle } = makeQueue();
    void queue.request({ origin: 'https://a.com', method: 'getPublicKey' });
    await settle();

    queue.handlePromptClosed(opened[0]!.prompt!);
    expect(onIdle).toHaveBeenCalledTimes(1);
  });

  it('fires when stored rules settle the queue without any prompt', async () => {
    const { queue, opened, stored, onIdle } = makeQueue();
    stored.set('|https://a.com|getPublicKey', 'allow');
    const pending = queue.request({ origin: 'https://a.com', method: 'getPublicKey' });
    await settle();
    await expect(pending).resolves.toBe(true);
    expect(opened).toHaveLength(0);
    expect(onIdle).toHaveBeenCalledTimes(1);
  });

  it('does not fire while new requests are still being collected', async () => {
    const { queue, opened, onIdle } = makeQueue();
    void queue.request({ origin: 'https://a.com', method: 'getPublicKey' });
    await settle();

    void queue.request({ origin: 'https://b.com', method: 'getPublicKey' });
    queue.resolve(opened[0]!.key, 'deny_once');
    await settle(0);
    expect(onIdle).not.toHaveBeenCalled();
  });
});
