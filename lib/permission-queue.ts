import { methodKey } from '@/lib/permissions';
import type { PermissionDecision } from '@/lib/permissions';
import { isInsecureOrigin } from '@/lib/origin';
import { samePromptHandle, type PromptHandle } from '@/lib/prompt-surface';

/**
 * Groups concurrent permission requests and shows them one prompt at a time.
 *
 * Clients often fire a burst of identical requests right after login (e.g. one
 * NIP-42 auth signature per relay), which used to open one popup window per
 * request. Requests are grouped on their permission scope — the same key the
 * stored rule uses — so a group can never mix, say, kind 1 with kind 22242, and
 * a single decision is never broader than the "Allow Always" offered next to it.
 *
 * A group is frozen the moment its prompt opens: requests arriving afterwards
 * start a fresh group instead of joining the one on screen, so a decision can
 * only ever apply to what the user was actually shown. Stragglers behind an
 * "Allow Always" are absorbed silently anyway, because the next group is
 * re-checked against stored permissions before it opens.
 *
 * Only one group is on screen at a time.
 */

/** Decision as sent by the prompt window. */
export type PromptDecision = 'allow_always' | 'allow_once' | 'deny_once' | 'deny_always';

const PROMPT_DECISIONS = new Set<string>([
  'allow_always',
  'allow_once',
  'deny_once',
  'deny_always',
]);

export function isPromptDecision(value: unknown): value is PromptDecision {
  return typeof value === 'string' && PROMPT_DECISIONS.has(value);
}

export type QueuedRequest = {
  requestId: string;
  /** Raw signEvent payload for the prompt to display. Undefined for methods without reviewable content. */
  rawEvent?: unknown;
  /** NIP-04/NIP-44: the other party's pubkey, shown in the prompt. */
  peer?: string;
  /** The tab the request came from: it is dropped when that tab closes or loads a new page. */
  tabId?: number;
  /**
   * The document the request came from (Chrome). A same-document navigation (history API, a
   * fragment change) keeps it, so its requests stay; only a document that is gone drops them.
   */
  documentId?: string;
  resolve: (allowed: boolean) => void;
};

/**
 * A page may have this many requests waiting (not on screen) at once, in at most this many
 * groups; anything beyond is denied at once. Without a cap a page could queue one prompt per
 * kind, and keep them coming after it is gone. Each browsing context counts apart (private
 * windows, Firefox containers; see browsingContextFor): with one shared cap, a site could fill
 * it from one context and see its page in another get an instant refusal, which links the two
 * visits.
 */
export const MAX_PENDING_REQUESTS_PER_ORIGIN = 20;
export const MAX_PENDING_GROUPS_PER_ORIGIN = 5;

/**
 * Which "always" decisions a group may store and honour. In a private window nothing is
 * remembered in either direction: the stored rules are shared with normal windows. On plain
 * http (other than loopback) anyone on the network path can be the page, so an allow is
 * never remembered there; a deny still is.
 */
export type GroupPolicy = { rememberAllow: boolean; rememberDeny: boolean };

export const DEFAULT_POLICY: GroupPolicy = { rememberAllow: true, rememberDeny: true };

/**
 * The policy for a request from `origin`. The background uses it both to decide and to tell
 * which sites already hold an approval, so the two cannot drift apart. A stored allow never
 * covers a signEvent dated in the future, which once signed outranks later versions of a
 * replaceable kind; a stored deny still refuses it without a prompt.
 */
export function groupPolicyFor(
  origin: string,
  context: { incognito?: boolean; futureDated?: boolean } = {}
): GroupPolicy {
  const incognito = context.incognito === true;
  return {
    rememberAllow: !incognito && !isInsecureOrigin(origin) && context.futureDated !== true,
    rememberDeny: !incognito,
  };
}

export type PermissionGroup = {
  /** `${profileId}|${origin}|${methodKey(method, eventKind)}` — the stored permission scope. */
  key: string;
  /** Requesting web origin (scheme, host, port): the scope a stored rule applies to. */
  origin: string;
  method: string;
  eventKind?: number;
  /** Profile the requests were made under. A rule from this group is stored for it alone. */
  profileId?: string;
  /**
   * Identity (the profile's session signerPubkey) the requests were made under. A decision
   * is only stored while the profile still has this identity.
   */
  signerPubkey?: string;
  /** Made from a private (incognito) window. Such requests never share a group with others. */
  incognito?: boolean;
  /**
   * The browsing context the requests came from (see browsingContextFor). Requests from two
   * contexts never share a group, and each context has its own pending limit.
   */
  browsingContext: string;
  policy: GroupPolicy;
  requests: QueuedRequest[];
  /** Prompt (window, or tab where there is no windows API) showing this group, or null while queued. */
  prompt: PromptHandle | null;
  /**
   * Random id of the prompt shown for this group, the only thing in the prompt's URL. The
   * background finds the group by it, so a prompt left from an earlier group or an earlier
   * background never matches a newer group with the same scope, and the URL (kept in the
   * browser's history) names no site.
   */
  promptId?: string;
};

export type PermissionQueueDeps = {
  /** Stored decision for this scope, or null when the user has to be asked. */
  checkPermission: (
    origin: string,
    method: string,
    eventKind?: number,
    profileId?: string
  ) => Promise<PermissionDecision | null>;
  /** Open the prompt for a group and resolve with its handle. */
  openPrompt: (group: PermissionGroup) => Promise<PromptHandle>;
  /** Take down a prompt (window or tab) the queue no longer wants on screen (see cancelProfile). */
  closePrompt?: (prompt: PromptHandle) => void | Promise<void>;
  /**
   * Called when the queue has drained: nothing on screen and nothing left to ask. A prompt
   * shown as a tab returns focus to the page here, not after every single decision, so a
   * burst of prompts does not flip back and forth between page and prompt.
   */
  onIdle?: () => void;
  /**
   * Whether a group that needs the user may open its prompt now. A group that may not stays
   * queued, and is looked at again on attentionChanged(). The background lets a prompt open
   * only for a request from the tab the user is looking at: a page in a background tab could
   * otherwise pull focus to a prompt, and take it away again by navigating, whenever it likes.
   */
  mayPrompt?: (group: PermissionGroup) => boolean | Promise<boolean>;
  createRequestId?: () => string;
  createPromptId?: () => string;
  /** Window in which requests are collected before the prompt opens (ms). */
  collectMs?: number;
};

/** Requests arriving within this window end up in the same prompt. */
export const PERMISSION_COLLECT_MS = 200;

export function groupKeyFor(
  origin: string,
  method: string,
  eventKind?: number,
  profileId?: string,
  incognito = false,
  /** Requests that must not share a prompt with ordinary ones, e.g. 'future' (dated ahead). */
  variant?: string,
  /** A browsing context other than the default or private one, e.g. a Firefox container. */
  browsingContext?: string
): string {
  let key = `${profileId ?? ''}|${origin}|${methodKey(method, eventKind)}`;
  if (incognito) key += '|incognito';
  if (variant) key += `|${variant}`;
  if (browsingContext && browsingContext !== 'default' && browsingContext !== 'private') {
    key += `|in:${browsingContext}`;
  }
  return key;
}

/**
 * The browsing context a request is kept apart in: 'private' for a private (incognito) window,
 * the cookie store of a Firefox container tab ('firefox-container-N'), else 'default'. Sites can
 * use any state shared between contexts, such as a common pending limit, to link a user's visits
 * across them; containers exist to keep those visits apart.
 */
export function browsingContextFor(
  tab: { incognito?: boolean; cookieStoreId?: unknown } | undefined
): string {
  if (tab?.incognito === true) return 'private';
  const store = tab?.cookieStoreId;
  return typeof store === 'string' && store.startsWith('firefox-container-') ? store : 'default';
}

function defaultRequestId(): string {
  return Math.random().toString(36).slice(2) + Date.now();
}

export class PermissionQueue {
  private readonly deps: PermissionQueueDeps;
  private readonly collectMs: number;
  private readonly createRequestId: () => string;
  private readonly createPromptId: () => string;
  /** Insertion-ordered, so groups are prompted first-in-first-out. */
  private readonly groups = new Map<string, PermissionGroup>();
  /** The frozen group currently on screen. Never accepts new requests. */
  private active: PermissionGroup | null = null;
  private collectTimer: ReturnType<typeof setTimeout> | null = null;
  private pumping = false;
  /** attentionChanged() arrived while a pump ran: look at the held groups again after it. */
  private pumpAgain = false;

  constructor(deps: PermissionQueueDeps) {
    this.deps = deps;
    this.collectMs = deps.collectMs ?? PERMISSION_COLLECT_MS;
    this.createRequestId = deps.createRequestId ?? defaultRequestId;
    this.createPromptId = deps.createPromptId ?? (() => crypto.randomUUID());
  }

  /** Queue a request; resolves once the user (or a stored rule) decides on its group. */
  request(input: {
    origin: string;
    method: string;
    eventKind?: number;
    rawEvent?: unknown;
    peer?: string;
    profileId?: string;
    signerPubkey?: string;
    incognito?: boolean;
    /** See browsingContextFor; defaults to 'private' or 'default' by `incognito`. */
    browsingContext?: string;
    policy?: GroupPolicy;
    tabId?: number;
    documentId?: string;
    variant?: string;
  }): Promise<boolean> {
    const incognito = input.incognito === true;
    const browsingContext = input.browsingContext ?? (incognito ? 'private' : 'default');
    const key = groupKeyFor(
      input.origin,
      input.method,
      input.eventKind,
      input.profileId,
      input.incognito,
      input.variant,
      browsingContext
    );
    // Only pending groups are joinable — never `this.active`, which the user is
    // looking at right now.
    let group = this.groups.get(key);
    const pending = [...this.groups.values()].filter(
      (g) => g.origin === input.origin && g.browsingContext === browsingContext
    );
    const pendingRequests = pending.reduce((n, g) => n + g.requests.length, 0);
    if (
      pendingRequests >= MAX_PENDING_REQUESTS_PER_ORIGIN ||
      (!group && pending.length >= MAX_PENDING_GROUPS_PER_ORIGIN)
    ) {
      return Promise.resolve(false);
    }
    if (!group) {
      group = {
        key,
        origin: input.origin,
        method: input.method,
        eventKind: input.eventKind,
        profileId: input.profileId,
        signerPubkey: input.signerPubkey,
        incognito: input.incognito,
        browsingContext,
        policy: input.policy ?? DEFAULT_POLICY,
        requests: [],
        prompt: null,
      };
      this.groups.set(key, group);
    }

    const requestId = this.createRequestId();
    const target = group;
    const promise = new Promise<boolean>((resolve) => {
      target.requests.push({
        requestId,
        rawEvent: input.rawEvent,
        peer: input.peer,
        tabId: input.tabId,
        documentId: input.documentId,
        resolve,
      });
    });

    this.schedulePump();
    return promise;
  }

  /** The group on screen, by its key. Pending groups are not visible to the prompt. */
  getGroup(key: string): PermissionGroup | undefined {
    return this.active?.key === key ? this.active : undefined;
  }

  /** The group the prompt with `promptId` shows, while that prompt is the one on screen. */
  getPromptGroup(promptId: string): PermissionGroup | undefined {
    return this.active?.promptId !== undefined && this.active.promptId === promptId
      ? this.active
      : undefined;
  }

  /** resolve(), for the prompt with `promptId` only. Null once that prompt is not on screen. */
  resolvePrompt(
    promptId: string,
    decision: PromptDecision,
    approvedRequestIds: readonly string[] = []
  ): PermissionGroup | null {
    const group = this.getPromptGroup(promptId);
    return group ? this.resolve(group.key, decision, approvedRequestIds) : null;
  }

  /**
   * Apply a prompt decision to the group on screen. `approvedRequestIds` are the requests
   * the prompt actually displayed and the user did not skip; anything else is denied, so an
   * incomplete or stale prompt fails closed. Returns the group, or null if it is already gone.
   */
  resolve(
    key: string,
    decision: PromptDecision,
    approvedRequestIds: readonly string[] = []
  ): PermissionGroup | null {
    const group = this.active;
    if (!group || group.key !== key) return null;

    const allowed = decision === 'allow_always' || decision === 'allow_once';
    this.finish(group, allowed, new Set(approvedRequestIds));
    void this.pump();
    return group;
  }

  /** Closing the prompt (window or tab) denies the whole group, as closing a single prompt always did. */
  handlePromptClosed(handle: PromptHandle): PermissionGroup | null {
    const group = this.active;
    if (!group || !samePromptHandle(group.prompt, handle)) return null;
    this.finish(group, false);
    void this.pump();
    return group;
  }

  /**
   * Deny every group of `profileId`, the one on screen and the queued ones, and close the
   * prompt (window or tab). Used when the profile disconnects, logs out or is connected to another
   * identity: a decision shown for the previous state must not be taken any more. Returns
   * the cancelled groups.
   */
  cancelProfile(profileId: string): PermissionGroup[] {
    const cancelled = [...this.groups.values()].filter((g) => g.profileId === profileId);
    const active = this.active?.profileId === profileId ? this.active : null;
    for (const group of cancelled) this.finish(group, false);
    if (active) {
      this.finish(active, false);
      if (active.prompt !== null) void this.closePromptQuietly(active.prompt);
      cancelled.push(active);
      void this.pump();
    }
    return cancelled;
  }

  /**
   * Deny every request from `tabId`: the tab closed or loaded a new page, so nobody waits for
   * the answer. Groups left empty are dropped, and the prompt on screen is taken down when all
   * of its requests came from that tab.
   */
  cancelTab(tabId: number): void {
    this.cancelWhere((r) => r.tabId === tabId);
  }

  /** Deny the requests of one document of `tabId`, which is gone. */
  cancelDocument(tabId: number, documentId: string): void {
    this.cancelWhere((r) => r.tabId === tabId && r.documentId === documentId);
  }

  /** Deny the requests of `tabId` that carry no document id, on a load in that tab. */
  cancelTabWithoutDocument(tabId: number): void {
    this.cancelWhere((r) => r.tabId === tabId && r.documentId === undefined);
  }

  /** The documents of `tabId` with requests waiting or on screen. */
  documentsInTab(tabId: number): string[] {
    const ids = new Set<string>();
    for (const group of [...this.groups.values(), ...(this.active ? [this.active] : [])]) {
      for (const r of group.requests) {
        if (r.tabId === tabId && r.documentId !== undefined) ids.add(r.documentId);
      }
    }
    return [...ids];
  }

  private cancelWhere(match: (r: QueuedRequest) => boolean): void {
    const drop = (group: PermissionGroup): boolean => {
      const gone = group.requests.filter(match);
      if (!gone.length) return false;
      for (const r of gone) r.resolve(false);
      group.requests = group.requests.filter((r) => !match(r));
      return group.requests.length === 0;
    };
    for (const group of [...this.groups.values()]) {
      if (drop(group)) this.groups.delete(group.key);
    }
    const active = this.active;
    if (active && drop(active)) {
      this.active = null;
      if (active.prompt !== null) void this.closePromptQuietly(active.prompt);
      void this.pump();
    }
  }

  private async closePromptQuietly(prompt: PromptHandle): Promise<void> {
    try {
      await this.deps.closePrompt?.(prompt);
    } catch {
      /* already closed */
    }
  }

  /** True while `group` is still queued, i.e. nothing finished (e.g. cancelled) it. */
  private isQueued(group: PermissionGroup): boolean {
    return this.groups.get(group.key) === group;
  }

  private finish(group: PermissionGroup, allowed: boolean, approved?: Set<string>): void {
    // A newer pending group may already own this key; only drop our own entry.
    if (this.groups.get(group.key) === group) this.groups.delete(group.key);
    if (this.active === group) this.active = null;
    for (const request of group.requests) {
      request.resolve(allowed && (approved === undefined || approved.has(request.requestId)));
    }
  }

  private schedulePump(): void {
    if (this.active !== null || this.collectTimer !== null || this.pumping) return;
    this.collectTimer = setTimeout(() => {
      this.collectTimer = null;
      void this.pump();
    }, this.collectMs);
  }

  /** The user moved to another tab or window: groups held back by mayPrompt may open now. */
  attentionChanged(): void {
    if (this.pumping) this.pumpAgain = true;
    else void this.pump();
  }

  private async pump(): Promise<void> {
    if (this.pumping || this.active !== null) return;
    this.pumping = true;
    this.pumpAgain = false;
    // Groups mayPrompt held back in this pass; they stay queued, in order.
    const held = new Set<PermissionGroup>();
    try {
      for (;;) {
        const group = [...this.groups.values()].find((g) => !held.has(g));
        if (!group) break;

        // A rule saved in an earlier prompt may already cover this group.
        const stored = await this.deps.checkPermission(
          group.origin,
          group.method,
          group.eventKind,
          group.profileId
        );
        // Cancelled while the check ran: its requests are already denied.
        if (!this.isQueued(group)) continue;
        if (
          (stored === 'allow' && group.policy.rememberAllow) ||
          (stored === 'deny' && group.policy.rememberDeny)
        ) {
          this.finish(group, stored === 'allow');
          continue;
        }

        if (this.deps.mayPrompt) {
          let may = true;
          try {
            may = await this.deps.mayPrompt(group);
          } catch {
            may = true;
          }
          if (!this.isQueued(group)) continue;
          if (!may) {
            held.add(group);
            continue;
          }
        }

        let prompt: PromptHandle;
        group.promptId = this.createPromptId();
        try {
          prompt = await this.deps.openPrompt(group);
        } catch {
          this.finish(group, false);
          continue;
        }
        // Cancelled while its prompt was opening: take it down again.
        if (!this.isQueued(group)) {
          void this.closePromptQuietly(prompt);
          continue;
        }

        // Freeze: the group leaves the pending map, so later requests for the same
        // scope collect into a fresh group instead of this one.
        this.groups.delete(group.key);
        group.prompt = prompt;
        this.active = group;
        break;
      }
    } finally {
      this.pumping = false;
    }
    if (this.active === null && this.pumpAgain) {
      void this.pump();
      return;
    }
    if (this.active === null && this.groups.size === 0) this.deps.onIdle?.();
  }
}
