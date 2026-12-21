import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  MAX_PENDING_GROUPS_PER_ORIGIN,
  browsingContextFor,
  MAX_PENDING_REQUESTS_PER_ORIGIN,
  PermissionQueue,
  groupKeyFor,
  groupPolicyFor,
  isPromptDecision,
  type PermissionGroup,
} from '@/lib/permission-queue';
import type { PermissionDecision } from '@/lib/permissions';
import type { PromptHandle } from '@/lib/prompt-surface';

type Harness = {
  queue: PermissionQueue;
  opened: PermissionGroup[];
  stored: Map<string, PermissionDecision>;
  openPrompt: ReturnType<typeof vi.fn>;
};

function makeQueue(
  overrides: { openPrompt?: (group: PermissionGroup) => Promise<PromptHandle> } = {}
) {
  const opened: PermissionGroup[] = [];
  const stored = new Map<string, PermissionDecision>();
  let nextWindowId = 1;
  let nextRequestId = 1;

  const openPrompt = vi.fn(async (group: PermissionGroup) => {
    if (overrides.openPrompt) return overrides.openPrompt(group);
    opened.push(group);
    return { kind: 'window' as const, id: nextWindowId++ };
  });

  const queue = new PermissionQueue({
    checkPermission: async (origin, method, eventKind, profileId) =>
      stored.get(groupKeyFor(origin, method, eventKind, profileId)) ?? null,
    openPrompt,
    createRequestId: () => `req-${nextRequestId++}`,
    collectMs: 200,
  });

  return { queue, opened, stored, openPrompt } satisfies Harness;
}

/** Every request in the group, as the prompt would report it after showing them all. */
function allIds(group: PermissionGroup): string[] {
  return group.requests.map((r) => r.requestId);
}

/** Let the collect window elapse and every queued microtask settle. */
async function settle(ms = 200): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
}

describe('permission queue', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('groups requests on the permission scope', () => {
    expect(groupKeyFor('https://a.com', 'signEvent', 22242)).toBe('|https://a.com|signEvent:22242');
    expect(groupKeyFor('https://a.com', 'signEvent', 1)).not.toBe(
      groupKeyFor('https://a.com', 'signEvent', 22242)
    );
    expect(groupKeyFor('https://a.com', 'nip44_decrypt')).toBe('|https://a.com|nip44_decrypt');
    expect(groupKeyFor('https://a.com', 'nip44_decrypt')).not.toBe(
      groupKeyFor('https://b.com', 'nip44_decrypt')
    );
  });

  it('keeps profiles in separate groups', () => {
    expect(groupKeyFor('https://a.com', 'signEvent', 1, 'p1')).toBe('p1|https://a.com|signEvent:1');
    expect(groupKeyFor('https://a.com', 'signEvent', 1, 'p1')).not.toBe(
      groupKeyFor('https://a.com', 'signEvent', 1, 'p2')
    );
  });

  it('opens one prompt for a burst of identical requests', async () => {
    const { queue, opened } = makeQueue();

    const pending = [1, 2, 3, 4, 5].map((i) =>
      queue.request({
        origin: 'https://armada.buzz',
        method: 'signEvent',
        eventKind: 22242,
        rawEvent: { i },
      })
    );
    await settle();

    expect(opened).toHaveLength(1);
    expect(opened[0]!.requests).toHaveLength(5);

    queue.resolve(opened[0]!.key, 'allow_once', allIds(opened[0]!));
    await expect(Promise.all(pending)).resolves.toEqual([true, true, true, true, true]);
  });

  it('keeps different event kinds in separate prompts', async () => {
    const { queue, opened } = makeQueue();

    const auth = queue.request({ origin: 'https://a.com', method: 'signEvent', eventKind: 22242 });
    const note = queue.request({ origin: 'https://a.com', method: 'signEvent', eventKind: 1 });
    await settle();

    expect(opened).toHaveLength(1);
    expect(opened[0]!.eventKind).toBe(22242);

    queue.resolve(opened[0]!.key, 'allow_once', allIds(opened[0]!));
    await settle(0);

    expect(opened).toHaveLength(2);
    expect(opened[1]!.eventKind).toBe(1);

    queue.resolve(opened[1]!.key, 'deny_once');
    await expect(auth).resolves.toBe(true);
    await expect(note).resolves.toBe(false);
  });

  it('keeps requests from different profiles in separate prompts', async () => {
    const { queue, opened } = makeQueue();

    const a = queue.request({ origin: 'https://a.com', method: 'getPublicKey', profileId: 'p1' });
    const b = queue.request({ origin: 'https://a.com', method: 'getPublicKey', profileId: 'p2' });
    await settle();

    expect(opened).toHaveLength(1);
    expect(opened[0]!.profileId).toBe('p1');

    queue.resolve(opened[0]!.key, 'allow_once', allIds(opened[0]!));
    await settle(0);

    expect(opened).toHaveLength(2);
    expect(opened[1]!.profileId).toBe('p2');

    queue.resolve(opened[1]!.key, 'deny_once');
    await expect(a).resolves.toBe(true);
    await expect(b).resolves.toBe(false);
  });

  it('keeps origins that differ only in scheme or port in separate prompts', async () => {
    const { queue, opened } = makeQueue();

    const origins = ['https://a.com', 'http://a.com', 'https://a.com:8443'];
    const pending = origins.map((origin) => queue.request({ origin, method: 'getPublicKey' }));
    await settle();

    expect(opened).toHaveLength(1);
    expect(opened[0]!.origin).toBe('https://a.com');
    queue.resolve(opened[0]!.key, 'allow_once', allIds(opened[0]!));
    await settle(0);
    expect(opened).toHaveLength(2);
    expect(opened[1]!.origin).toBe('http://a.com');
    queue.resolve(opened[1]!.key, 'deny_once');
    await settle(0);
    expect(opened).toHaveLength(3);
    expect(opened[2]!.origin).toBe('https://a.com:8443');
    queue.resolve(opened[2]!.key, 'deny_once');

    await expect(Promise.all(pending)).resolves.toEqual([true, false, false]);
  });

  it('shows one prompt at a time and re-checks stored rules before the next one', async () => {
    const { queue, opened, stored } = makeQueue();

    const signing = queue.request({
      origin: 'https://a.com',
      method: 'signEvent',
      eventKind: 22242,
    });
    const decrypting = queue.request({ origin: 'https://a.com', method: 'nip44_decrypt' });
    await settle();

    expect(opened).toHaveLength(1);

    // User picked "Allow Always" on the first group; a rule now covers the second.
    stored.set('|https://a.com|nip44_decrypt', 'allow');
    queue.resolve(opened[0]!.key, 'allow_always', allIds(opened[0]!));
    await settle(0);

    expect(opened).toHaveLength(1);
    await expect(signing).resolves.toBe(true);
    await expect(decrypting).resolves.toBe(true);
  });

  it('never lets a request join the prompt that is already open', async () => {
    const { queue, opened } = makeQueue();

    const first = queue.request({ origin: 'https://a.com', method: 'nip44_decrypt' });
    await settle();
    expect(opened).toHaveLength(1);
    expect(opened[0]!.requests).toHaveLength(1);

    // Arrives while the user is looking at the prompt: must not be covered by it.
    const late = queue.request({ origin: 'https://a.com', method: 'nip44_decrypt' });
    await settle();

    expect(opened[0]!.requests).toHaveLength(1);

    queue.resolve(opened[0]!.key, 'allow_once', allIds(opened[0]!));
    await settle();

    await expect(first).resolves.toBe(true);

    // The straggler gets its own prompt rather than riding along on the first decision.
    expect(opened).toHaveLength(2);
    queue.resolve(opened[1]!.key, 'deny_once');
    await expect(late).resolves.toBe(false);
  });

  it('absorbs stragglers silently once a rule is stored', async () => {
    const { queue, opened, stored } = makeQueue();

    const first = queue.request({ origin: 'https://a.com', method: 'nip44_decrypt' });
    await settle();
    expect(opened).toHaveLength(1);

    const late = queue.request({ origin: 'https://a.com', method: 'nip44_decrypt' });

    stored.set('|https://a.com|nip44_decrypt', 'allow');
    queue.resolve(opened[0]!.key, 'allow_always', allIds(opened[0]!));
    await settle();

    await expect(Promise.all([first, late])).resolves.toEqual([true, true]);
    expect(opened).toHaveLength(1);
  });

  it('denies requests missing from the approved list', async () => {
    const { queue, opened } = makeQueue();

    const pending = [1, 2, 3].map((i) =>
      queue.request({ origin: 'https://a.com', method: 'signEvent', eventKind: 1, rawEvent: { i } })
    );
    await settle();

    const group = opened[0]!;
    const approved = allIds(group).filter((id) => id !== group.requests[1]!.requestId);
    queue.resolve(group.key, 'allow_once', approved);

    await expect(Promise.all(pending)).resolves.toEqual([true, false, true]);
  });

  it('denies the whole group when the prompt reports nothing approved', async () => {
    const { queue, opened } = makeQueue();

    const pending = [1, 2].map(() =>
      queue.request({ origin: 'https://a.com', method: 'getPublicKey' })
    );
    await settle();

    queue.resolve(opened[0]!.key, 'allow_once');
    await expect(Promise.all(pending)).resolves.toEqual([false, false]);
  });

  it('ignores approved ids that are not in the group', async () => {
    const { queue, opened } = makeQueue();

    const pending = queue.request({ origin: 'https://a.com', method: 'getPublicKey' });
    await settle();

    queue.resolve(opened[0]!.key, 'allow_once', ['not-a-real-id']);
    await expect(pending).resolves.toBe(false);
  });

  it('denies the whole group when the prompt window is closed', async () => {
    const { queue, opened } = makeQueue();

    const pending = [1, 2].map(() =>
      queue.request({ origin: 'https://a.com', method: 'getPublicKey' })
    );
    await settle();

    const closed = queue.handlePromptClosed(opened[0]!.prompt!);
    expect(closed?.key).toBe('|https://a.com|getPublicKey');
    await expect(Promise.all(pending)).resolves.toEqual([false, false]);
  });

  it('never prompts for a scope that already has a stored rule', async () => {
    const { queue, opened, stored } = makeQueue();
    stored.set('|https://a.com|signEvent:1', 'deny');

    const denied = queue.request({ origin: 'https://a.com', method: 'signEvent', eventKind: 1 });
    await settle();

    expect(opened).toHaveLength(0);
    await expect(denied).resolves.toBe(false);
  });

  it('denies the group when the prompt window cannot be opened', async () => {
    const { queue } = makeQueue({
      openPrompt: () => Promise.reject(new Error('no window')),
    });

    const pending = queue.request({ origin: 'https://a.com', method: 'getPublicKey' });
    await settle();

    await expect(pending).resolves.toBe(false);
  });

  it('ignores a decision for a group that is already gone', async () => {
    const { queue, opened } = makeQueue();

    const pending = queue.request({ origin: 'https://a.com', method: 'getPublicKey' });
    await settle();

    const group = opened[0]!;
    expect(queue.resolve(group.key, 'allow_once', allIds(group))).not.toBeNull();
    expect(queue.resolve(group.key, 'allow_once', allIds(group))).toBeNull();
    await expect(pending).resolves.toBe(true);
  });

  it('only exposes the group that is on screen', async () => {
    const { queue, opened } = makeQueue();

    const pending = queue.request({ origin: 'https://a.com', method: 'getPublicKey' });
    await settle();

    const group = opened[0]!;
    expect(queue.getGroup(group.key)).toBe(group);

    queue.resolve(group.key, 'allow_once', allIds(group));
    expect(queue.getGroup(group.key)).toBeUndefined();
    await expect(pending).resolves.toBe(true);
  });

  it('drains queued groups after each decision', async () => {
    const { queue, opened } = makeQueue();

    const origins = ['https://a.com', 'https://b.com', 'https://c.com'];
    const pending = origins.map((origin) => queue.request({ origin, method: 'getPublicKey' }));
    await settle();

    for (let i = 0; i < origins.length; i++) {
      expect(opened).toHaveLength(i + 1);
      expect(opened[i]!.origin).toBe(origins[i]);
      queue.resolve(opened[i]!.key, 'allow_once', allIds(opened[i]!));
      await settle(0);
    }

    await expect(Promise.all(pending)).resolves.toEqual([true, true, true]);
  });

  it('validates prompt decisions', () => {
    expect(isPromptDecision('allow_always')).toBe(true);
    expect(isPromptDecision('deny_once')).toBe(true);
    expect(isPromptDecision('allow')).toBe(false);
    expect(isPromptDecision(undefined)).toBe(false);
  });

  it('does not use a remembered allow when the group may not remember one', async () => {
    const { queue, opened, stored } = makeQueue();
    stored.set(groupKeyFor('http://example.com', 'getPublicKey'), 'allow');
    const pending = queue.request({
      origin: 'http://example.com',
      method: 'getPublicKey',
      policy: { rememberAllow: false, rememberDeny: true },
    });
    await settle();
    // Asked again instead of answered from the stored rule.
    expect(opened).toHaveLength(1);
    expect(opened[0]!.policy.rememberAllow).toBe(false);
    queue.resolve(opened[0]!.key, 'allow_once', allIds(opened[0]!));
    await expect(pending).resolves.toBe(true);
  });

  it('keeps private-window requests in their own group', async () => {
    const { queue, opened } = makeQueue();
    void queue.request({ origin: 'https://example.com', method: 'getPublicKey' });
    void queue.request({
      origin: 'https://example.com',
      method: 'getPublicKey',
      incognito: true,
      policy: { rememberAllow: false, rememberDeny: false },
    });
    await settle();
    expect(opened).toHaveLength(1);
    expect(opened[0]!.incognito).toBeUndefined();
    queue.resolve(opened[0]!.key, 'allow_once', allIds(opened[0]!));
    await settle();
    expect(opened).toHaveLength(2);
    expect(opened[1]!.key).toBe(`${groupKeyFor('https://example.com', 'getPublicKey')}|incognito`);
  });

  it('records the peer of NIP-04/NIP-44 requests for the prompt', async () => {
    const { queue, opened } = makeQueue();
    void queue.request({ origin: 'https://example.com', method: 'nip44_decrypt', peer: 'ab' });
    await settle();
    expect(opened[0]!.requests[0]!.peer).toBe('ab');
  });

  it('drops the requests of a tab that closed or loaded a new page', async () => {
    const { queue, opened } = makeQueue();
    const fromTab1 = queue.request({
      origin: 'https://a.example',
      method: 'getPublicKey',
      tabId: 1,
    });
    const fromTab2 = queue.request({
      origin: 'https://a.example',
      method: 'getPublicKey',
      tabId: 2,
    });
    const queuedFromTab1 = queue.request({
      origin: 'https://b.example',
      method: 'getPublicKey',
      tabId: 1,
    });
    await settle();
    expect(opened).toHaveLength(1);

    queue.cancelTab(1);
    await expect(fromTab1).resolves.toBe(false);
    await expect(queuedFromTab1).resolves.toBe(false);
    // The prompt on screen keeps the request whose page is still there.
    expect(opened[0]!.requests.map((r) => r.tabId)).toEqual([2]);
    queue.resolve(opened[0]!.key, 'allow_once', allIds(opened[0]!));
    await expect(fromTab2).resolves.toBe(true);
    await settle();
    // b.example's group was emptied and never prompts.
    expect(opened).toHaveLength(1);
  });

  it('takes the prompt down when all of its requests came from a closed tab', async () => {
    const closePrompt = vi.fn();
    const queue = new PermissionQueue({
      checkPermission: async () => null,
      openPrompt: async () => ({ kind: 'window' as const, id: 7 }),
      closePrompt,
      collectMs: 200,
    });
    const pending = queue.request({
      origin: 'https://a.example',
      method: 'getPublicKey',
      tabId: 3,
    });
    await settle();
    queue.cancelTab(3);
    await expect(pending).resolves.toBe(false);
    expect(closePrompt).toHaveBeenCalledWith({ kind: 'window', id: 7 });
  });

  it('drops only the requests of a document that is gone', async () => {
    const { queue, opened } = makeQueue();
    const oldPage = queue.request({
      origin: 'https://a.example',
      method: 'getPublicKey',
      tabId: 1,
      documentId: 'doc-old',
    });
    const samePage = queue.request({
      origin: 'https://a.example',
      method: 'getPublicKey',
      tabId: 1,
      documentId: 'doc-new',
    });
    const noDocument = queue.request({
      origin: 'https://a.example',
      method: 'getPublicKey',
      tabId: 1,
    });
    await settle();
    expect(queue.documentsInTab(1).sort()).toEqual(['doc-new', 'doc-old']);
    expect(queue.documentsInTab(2)).toEqual([]);

    queue.cancelTabWithoutDocument(1);
    await expect(noDocument).resolves.toBe(false);
    queue.cancelDocument(1, 'doc-old');
    await expect(oldPage).resolves.toBe(false);
    expect(queue.documentsInTab(1)).toEqual(['doc-new']);
    expect(opened[0]!.requests.map((r) => r.documentId)).toEqual(['doc-new']);
    queue.resolve(opened[0]!.key, 'allow_once', allIds(opened[0]!));
    await expect(samePage).resolves.toBe(true);
  });

  it('caps what one origin can have waiting', async () => {
    const { queue } = makeQueue();
    // One group on screen, then fill the waiting groups for this origin.
    void queue.request({ origin: 'https://a.example', method: 'getPublicKey' });
    await settle();
    const kinds = Array.from({ length: MAX_PENDING_GROUPS_PER_ORIGIN }, (_, i) => i + 1);
    for (const kind of kinds) {
      void queue.request({ origin: 'https://a.example', method: 'signEvent', eventKind: kind });
    }
    await expect(
      queue.request({ origin: 'https://a.example', method: 'signEvent', eventKind: 999 })
    ).resolves.toBe(false);
    // Another origin is not affected.
    const other = queue.request({ origin: 'https://b.example', method: 'getPublicKey' });
    expect(await Promise.race([other, Promise.resolve('waiting')])).toBe('waiting');

    for (let i = 0; i < MAX_PENDING_REQUESTS_PER_ORIGIN; i++) {
      void queue.request({ origin: 'https://c.example', method: 'getPublicKey' });
    }
    await expect(
      queue.request({ origin: 'https://c.example', method: 'getPublicKey' })
    ).resolves.toBe(false);
  });

  it('gives each prompt its own id, and only that prompt decides its group', async () => {
    const { queue, opened } = makeQueue();
    const first = queue.request({ origin: 'https://a.example', method: 'getPublicKey' });
    await settle();
    const id1 = opened[0]!.promptId!;
    expect(id1).toMatch(/^[0-9a-f-]{36}$/);
    expect(queue.getPromptGroup(id1)).toBe(opened[0]);
    expect(queue.getPromptGroup('not-a-prompt')).toBeUndefined();

    queue.resolvePrompt(id1, 'deny_once');
    await expect(first).resolves.toBe(false);

    // The same scope again: a new group with the same key, under a new prompt id.
    const second = queue.request({ origin: 'https://a.example', method: 'getPublicKey' });
    await settle();
    expect(opened[1]!.key).toBe(opened[0]!.key);
    expect(opened[1]!.promptId).not.toBe(id1);
    // The first prompt, if it is still on screen, can neither see nor decide it.
    expect(queue.getPromptGroup(id1)).toBeUndefined();
    expect(queue.resolvePrompt(id1, 'allow_once', allIds(opened[1]!))).toBeNull();
    expect(await Promise.race([second, Promise.resolve('waiting')])).toBe('waiting');
  });

  it('counts the cap apart for private and normal windows', async () => {
    const { queue } = makeQueue();
    void queue.request({ origin: 'https://a.example', method: 'getPublicKey' });
    await settle();
    // A private-window page fills its own cap...
    for (let i = 0; i < MAX_PENDING_REQUESTS_PER_ORIGIN; i++) {
      void queue.request({ origin: 'https://a.example', method: 'getPublicKey', incognito: true });
    }
    await expect(
      queue.request({ origin: 'https://a.example', method: 'getPublicKey', incognito: true })
    ).resolves.toBe(false);
    // ...and the same site in a normal window still waits for the user, as it would have
    // without the private-window page: the two visits cannot be linked through the cap.
    const normal = queue.request({
      origin: 'https://a.example',
      method: 'signEvent',
      eventKind: 1,
    });
    expect(await Promise.race([normal, Promise.resolve('waiting')])).toBe('waiting');
  });

  it('counts the cap apart per Firefox container, and never groups two containers', async () => {
    const { queue, opened } = makeQueue();
    const c1 = 'firefox-container-1';
    void queue.request({ origin: 'https://a.example', method: 'getPublicKey' });
    await settle();
    for (let i = 0; i < MAX_PENDING_REQUESTS_PER_ORIGIN; i++) {
      void queue.request({
        origin: 'https://a.example',
        method: 'getPublicKey',
        browsingContext: c1,
      });
    }
    await expect(
      queue.request({ origin: 'https://a.example', method: 'getPublicKey', browsingContext: c1 })
    ).resolves.toBe(false);
    // The same site in another container, and in the default one, still waits for the user.
    for (const browsingContext of ['firefox-container-2', 'default']) {
      const other = queue.request({
        origin: 'https://a.example',
        method: 'signEvent',
        eventKind: 1,
        browsingContext,
      });
      expect(await Promise.race([other, Promise.resolve('waiting')])).toBe('waiting');
    }
    // One decision answers one container only.
    queue.resolve(opened[0]!.key, 'deny_once', allIds(opened[0]!));
    await settle();
    expect(opened[1]!.browsingContext).toBe(c1);
    expect(opened[1]!.key).toBe(
      groupKeyFor('https://a.example', 'getPublicKey', undefined, undefined, false, undefined, c1)
    );
  });

  it('holds back a prompt mayPrompt refuses, and opens it once attention moves', async () => {
    const opened: PermissionGroup[] = [];
    let attendedTab = 2;
    const queue = new PermissionQueue({
      checkPermission: async () => null,
      openPrompt: async (group) => {
        opened.push(group);
        return { kind: 'window' as const, id: opened.length };
      },
      mayPrompt: (group) => group.requests.some((r) => r.tabId === attendedTab),
      collectMs: 200,
    });
    // A page in a background tab asks first, the tab the user looks at second.
    const background = queue.request({
      origin: 'https://bg.example',
      method: 'getPublicKey',
      tabId: 1,
    });
    const looked = queue.request({
      origin: 'https://fg.example',
      method: 'getPublicKey',
      tabId: 2,
    });
    await settle();
    expect(opened.map((g) => g.origin)).toEqual(['https://fg.example']);
    queue.resolve(opened[0]!.key, 'allow_once', allIds(opened[0]!));
    await expect(looked).resolves.toBe(true);
    await settle();
    // Still held: nothing opens while the user has not gone to tab 1.
    expect(opened).toHaveLength(1);

    attendedTab = 1;
    queue.attentionChanged();
    await settle();
    expect(opened.map((g) => g.origin)).toEqual(['https://fg.example', 'https://bg.example']);
    queue.resolve(opened[1]!.key, 'deny_once', allIds(opened[1]!));
    await expect(background).resolves.toBe(false);
  });

  it('a held group is still covered by a rule stored meanwhile, without a prompt', async () => {
    const opened: PermissionGroup[] = [];
    let rule: PermissionDecision | null = null;
    const queue = new PermissionQueue({
      checkPermission: async () => rule,
      openPrompt: async (group) => {
        opened.push(group);
        return { kind: 'window' as const, id: 1 };
      },
      mayPrompt: () => false,
      collectMs: 200,
    });
    const held = queue.request({ origin: 'https://a.example', method: 'getPublicKey', tabId: 1 });
    await settle();
    rule = 'allow';
    queue.attentionChanged();
    await expect(held).resolves.toBe(true);
    expect(opened).toEqual([]);
  });

  it('tells the browsing context of a tab', () => {
    expect(browsingContextFor(undefined)).toBe('default');
    expect(browsingContextFor({ incognito: false })).toBe('default');
    expect(browsingContextFor({ cookieStoreId: 'firefox-default' })).toBe('default');
    expect(browsingContextFor({ incognito: true, cookieStoreId: 'firefox-private' })).toBe(
      'private'
    );
    expect(browsingContextFor({ cookieStoreId: 'firefox-container-7' })).toBe(
      'firefox-container-7'
    );
  });

  it('remembers nothing for private windows, and no allow on plain http or for future dates', () => {
    expect(groupPolicyFor('https://a.example')).toEqual({
      rememberAllow: true,
      rememberDeny: true,
    });
    expect(groupPolicyFor('https://a.example', { incognito: true })).toEqual({
      rememberAllow: false,
      rememberDeny: false,
    });
    expect(groupPolicyFor('http://a.example')).toEqual({
      rememberAllow: false,
      rememberDeny: true,
    });
    expect(groupPolicyFor('http://localhost:5173').rememberAllow).toBe(true);
    expect(groupPolicyFor('https://a.example', { futureDated: true })).toEqual({
      rememberAllow: false,
      rememberDeny: true,
    });
  });

  it('keeps future-dated requests out of ordinary groups', () => {
    expect(groupKeyFor('https://a.example', 'signEvent', 0, 'P', false, 'future')).toBe(
      'P|https://a.example|signEvent:0|future'
    );
    expect(groupKeyFor('https://a.example', 'signEvent', 0, 'P', true, 'future')).toBe(
      'P|https://a.example|signEvent:0|incognito|future'
    );
  });
});
