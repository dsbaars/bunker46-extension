/**
 * ResilientPool - A resilient pool for nostr-tools that tolerates relay failures.
 *
 * When using SimplePool from nostr-tools with NIP-46 bunker connections,
 * if any relay fails to connect, the entire connection fails.
 *
 * ResilientPool extends AbstractSimplePool and uses Promise.allSettled
 * instead of Promise.all for relay connections. This allows connections
 * to proceed as long as at least one relay is responsive.
 */

import {
  AbstractSimplePool,
  type AbstractPoolConstructorOptions,
  type SubscribeManyParams,
  type SubCloser,
} from 'nostr-tools/abstract-pool';
import { verifyEvent } from 'nostr-tools/pure';
import { normalizeURL } from 'nostr-tools/utils';
import type { AbstractRelay, Subscription } from 'nostr-tools/abstract-relay';
import type { Filter, Event, EventTemplate, VerifiedEvent } from 'nostr-tools';

export interface ResilientPoolOptions extends Omit<
  AbstractPoolConstructorOptions,
  'verifyEvent' | 'websocketImplementation' | 'maxWaitForConnection'
> {
  /**
   * Minimum number of relays that must connect successfully for subscriptions/publishes.
   * Default: 1
   */
  minSuccessfulRelays?: number;

  /**
   * Maximum time to wait for relay connections in milliseconds.
   * Default: 10000
   */
  maxWaitForConnection?: number;

  /**
   * Called when partial success occurs (some relays connected, some failed).
   */
  onPartialSuccess?: (successfulRelays: string[], failedRelays: string[]) => void;

  /**
   * Longest a subscription that is not live yet holds back publishes on its relay (see
   * ResilientPool.publish); after that it no longer counts as pending. A publish's own
   * `maxWait` can shorten its wait, not lengthen it.
   * Default: DEFAULT_SUBSCRIPTION_READY_TIMEOUT_MS
   */
  subscriptionReadyTimeout?: number;
}

/**
 * Default for ResilientPoolOptions.subscriptionReadyTimeout.
 *
 * Normally a subscription is live after one round trip (EOSE) and nobody waits longer. The
 * budget is for the NIP-42 path, which is sequential — CLOSED auth-required → AUTH → OK →
 * REQ → EOSE — and on which nostr-tools allows 4.4 s for the AUTH OK alone, so a valid
 * handshake can take well over 5 s. 15 s covers that, yet leaves half of the 30 s that
 * nostr-tools' BunkerSigner gives a request (and the extension gives a connect) for the
 * remote signer, which may be waiting for its user to approve.
 */
export const DEFAULT_SUBSCRIPTION_READY_TIMEOUT_MS = 15_000;

function safeNormalizeURL(url: string): string {
  try {
    return normalizeURL(url);
  } catch {
    return url;
  }
}

/**
 * A resilient pool that tolerates relay failures.
 *
 * Unlike SimplePool which fails if any relay is unreachable,
 * ResilientPool continues as long as at least one relay (or minSuccessfulRelays) works.
 */
export class ResilientPool extends AbstractSimplePool {
  public minSuccessfulRelays: number;
  public onPartialSuccess?: (successfulRelays: string[], failedRelays: string[]) => void;
  public subscriptionReadyTimeout: number;

  /**
   * Subscriptions this pool has requested that are not live yet, per normalized relay URL.
   * Each entry settles on the relay's EOSE, on the EOSE of the re-subscription after NIP-42
   * auth, when the subscription closes or its relay fails, or after subscriptionReadyTimeout,
   * and then removes itself.
   */
  private readonly pendingSubscriptions = new Map<string, Set<Promise<void>>>();

  constructor(options?: ResilientPoolOptions) {
    super({
      verifyEvent,
      websocketImplementation: typeof WebSocket !== 'undefined' ? WebSocket : undefined,
      maxWaitForConnection: options?.maxWaitForConnection ?? 10000,
      ...options,
    } as AbstractPoolConstructorOptions);

    this.minSuccessfulRelays = options?.minSuccessfulRelays ?? 1;
    this.onPartialSuccess = options?.onPartialSuccess;
    this.subscriptionReadyTimeout =
      options?.subscriptionReadyTimeout ?? DEFAULT_SUBSCRIPTION_READY_TIMEOUT_MS;
  }

  /** Registers a pending subscription on `url`; the returned function marks it live (idempotent). */
  private trackPendingSubscription(url: string): () => void {
    let resolve!: () => void;
    const live = new Promise<void>((r) => {
      resolve = r;
    });
    let set = this.pendingSubscriptions.get(url);
    if (!set) {
      set = new Set();
      this.pendingSubscriptions.set(url, set);
    }
    set.add(live);

    let settled = false;
    const settle = () => {
      if (settled) return;
      settled = true;
      clearTimeout(giveUp);
      const current = this.pendingSubscriptions.get(url);
      current?.delete(live);
      if (current && current.size === 0) this.pendingSubscriptions.delete(url);
      resolve();
    };
    // A subscription that never settles must not hold back later publishes for good.
    const giveUp = setTimeout(settle, this.subscriptionReadyTimeout);
    (giveUp as { unref?: () => void }).unref?.();
    return settle;
  }

  /**
   * Resolves once every subscription pending on `url` *at call time* has settled, or after
   * the cap (the publish's maxWait, at most subscriptionReadyTimeout). Never rejects. Call it
   * synchronously, before any await, so that it covers exactly the subscriptions opened
   * before the publish.
   */
  private waitForPendingSubscriptions(url: string, maxWait?: number): Promise<void> {
    const pending = this.pendingSubscriptions.get(url);
    if (!pending?.size) return Promise.resolve();

    const cap =
      maxWait && maxWait > 0
        ? Math.min(this.subscriptionReadyTimeout, maxWait)
        : this.subscriptionReadyTimeout;
    let timer: ReturnType<typeof setTimeout> | undefined;
    return Promise.race([
      Promise.all([...pending]).then(() => undefined),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, cap);
      }),
    ]).finally(() => clearTimeout(timer));
  }

  /**
   * Override subscribeMap to use Promise.allSettled instead of Promise.all.
   * This allows the subscription to proceed even if some relays fail to connect.
   */
  override subscribeMap(
    requests: { url: string; filter: Filter }[],
    params: SubscribeManyParams
  ): SubCloser {
    const grouped = new Map<string, Filter[]>();
    for (const req of requests) {
      const { url, filter } = req;
      if (!grouped.has(url)) grouped.set(url, []);
      grouped.get(url)!.push(filter);
    }
    const groupedRequests = Array.from(grouped.entries()).map(([url, filters]) => ({
      url,
      filters,
    }));

    if (this.trackRelays) {
      params.receivedEvent = (relay: AbstractRelay, id: string) => {
        let set = this.seenOn.get(id);
        if (!set) {
          set = new Set();
          this.seenOn.set(id, set);
        }
        set.add(relay);
      };
    }

    const _knownIds = new Set<string>();
    const subs: Subscription[] = [];
    const successfulRelays: string[] = [];
    const failedRelays: string[] = [];

    // Track which relays actually connected successfully
    const connectedIndexes: Set<number> = new Set();

    // batch all EOSEs into a single - only for CONNECTED relays
    const eosesReceived: boolean[] = [];
    let handleEose = (i: number) => {
      if (!connectedIndexes.has(i)) return; // ignore EOSEs from relays that didn't connect
      if (eosesReceived[i]) return;
      eosesReceived[i] = true;
      // Only trigger oneose when ALL successfully connected relays have sent EOSE
      if (
        eosesReceived.filter((_, idx) => connectedIndexes.has(idx) && eosesReceived[idx]).length ===
        connectedIndexes.size
      ) {
        params.oneose?.();
        handleEose = () => {};
      }
    };

    // batch all closes into a single - only for CONNECTED relays
    const closesReceived: string[] = [];
    let handleClose = (i: number, reason: string) => {
      if (!connectedIndexes.has(i)) return; // ignore closes from relays that didn't connect
      if (closesReceived[i]) return;
      handleEose(i);
      closesReceived[i] = reason;
      // Only trigger onclose when ALL successfully connected relays have closed
      if (
        closesReceived.filter((_, idx) => connectedIndexes.has(idx) && closesReceived[idx])
          .length === connectedIndexes.size
      ) {
        params.onclose?.(
          closesReceived
            .map((closeReason, idx) => ({
              url: normalizeURL(groupedRequests[idx]!.url),
              reason: closeReason,
            }))
            .filter((_, idx) => connectedIndexes.has(idx))
        );
        handleClose = () => {};
      }
    };

    const localAlreadyHaveEventHandler = (id: string) => {
      if (params.alreadyHaveEvent?.(id)) {
        return true;
      }
      const have = _knownIds.has(id);
      _knownIds.add(id);
      return have;
    };

    // Registered synchronously: nostr-tools' BunkerSigner publishes its first request in
    // the same tick it subscribes, and that publish must see these as pending.
    const markLive = groupedRequests.map(({ url }) =>
      this.trackPendingSubscription(safeNormalizeURL(url))
    );
    // Set once a relay CLOSED the first subscription with auth-required and we authenticate:
    // that subscription is dead, the re-subscription counts.
    const awaitingAuth: boolean[] = [];
    let closedByCaller = false;
    // Callers' EOSE timeouts, kept here instead of in nostr-tools (see below).
    const callerEoseTimers: (ReturnType<typeof setTimeout> | undefined)[] = [];

    // Use allSettled to connect to relays
    const allOpened = Promise.allSettled(
      groupedRequests.map(async ({ url, filters }, i) => {
        if (this.allowConnectingToRelay?.(url, ['read', filters]) === false) {
          markLive[i]!();
          failedRelays.push(url);
          throw new Error('connection skipped by allowConnectingToRelay');
        }

        let relay: AbstractRelay;
        try {
          relay = await this.ensureRelay(url, {
            connectionTimeout:
              this.maxWaitForConnection < (params.maxWait || 0)
                ? Math.max(params.maxWait! * 0.8, params.maxWait! - 1000)
                : this.maxWaitForConnection,
            abort: params.abort,
          });
        } catch (err) {
          markLive[i]!();
          this.onRelayConnectionFailure?.(url);
          failedRelays.push(url);
          throw err;
        }

        this.onRelayConnectionSuccess?.(url);
        successfulRelays.push(url);
        connectedIndexes.add(i);

        // nostr-tools stops waiting for EOSE after a subscription's `eoseTimeout` and then
        // calls the very same oneose as a relay EOSE, so a timed-out subscription would look
        // live. Its timer is therefore set past the readiness budget — within the budget,
        // oneose can only mean the relay sent EOSE — and the timeout callers rely on (maxWait,
        // else the relay's baseEoseTimeout, as before) is kept here, where it only reaches
        // handleEose and never marks the subscription live.
        const callerEoseTimeout = params.maxWait || relay.baseEoseTimeout;
        const internalEoseTimeout =
          Math.max(callerEoseTimeout, this.subscriptionReadyTimeout) + 1000;
        const armCallerEoseTimer = () => {
          clearTimeout(callerEoseTimers[i]);
          callerEoseTimers[i] = setTimeout(() => handleEose(i), callerEoseTimeout);
        };
        /** The subscription is live, or will never be: stop timing it and release publishes. */
        const settle = () => {
          clearTimeout(callerEoseTimers[i]);
          markLive[i]!();
        };

        const subscription = relay.subscribe(filters, {
          ...params,
          oneose: () => {
            // After CLOSED auth-required this subscription is dead; the re-subscription counts.
            if (awaitingAuth[i]) return;
            settle();
            handleEose(i);
          },
          onclose: (reason: string) => {
            if (reason.startsWith('auth-required: ') && params.onauth && !closedByCaller) {
              // Keep publishes waiting through AUTH and the re-subscription's EOSE.
              awaitingAuth[i] = true;
              clearTimeout(callerEoseTimers[i]);
              relay
                .auth(params.onauth)
                .then(() => {
                  if (closedByCaller) {
                    settle();
                    return;
                  }
                  const resubscription = relay.subscribe(filters, {
                    ...params,
                    oneose: () => {
                      settle();
                      handleEose(i);
                    },
                    onclose: (reason: string) => {
                      settle();
                      handleClose(i, reason);
                    },
                    alreadyHaveEvent: localAlreadyHaveEventHandler,
                    eoseTimeout: internalEoseTimeout,
                    abort: params.abort,
                  });
                  armCallerEoseTimer();
                  // Closed together with the rest when the caller closes.
                  subs.push(resubscription);
                })
                .catch((err: Error) => {
                  settle();
                  handleClose(i, `auth was required and attempted, but failed with: ${err}`);
                });
            } else {
              settle();
              handleClose(i, reason);
            }
          },
          alreadyHaveEvent: localAlreadyHaveEventHandler,
          eoseTimeout: internalEoseTimeout,
          abort: params.abort,
        });
        armCallerEoseTimer();

        subs.push(subscription);
        return { relay, subscription, url };
      })
    )
      .then((results) => {
        // Check if we have enough successful connections
        const successCount = results.filter((r) => r.status === 'fulfilled').length;
        const totalRelays = groupedRequests.length;

        if (successCount > 0 && successCount < totalRelays) {
          // Partial success
          this.onPartialSuccess?.(successfulRelays, failedRelays);
        }

        if (successCount < this.minSuccessfulRelays) {
          const errorMsg = `Not enough relays connected: ${successCount}/${this.minSuccessfulRelays} required`;
          // Close any successful subscriptions
          subs.forEach((sub) => sub.close(errorMsg));
          // Trigger onclose with error
          params.onclose?.(
            failedRelays.map((url) => ({ url: normalizeURL(url), reason: 'connection failed' }))
          );
          // Don't throw - just signal failure through callbacks
          // The subscription will be empty but won't cause unhandled rejections
        }

        return results;
      })
      .catch(() => {
        // Swallow errors - they're already handled through callbacks
      });

    return {
      async close(reason?: string) {
        closedByCaller = true;
        try {
          await allOpened;
        } catch {
          // Connection already failed, nothing to close
        }
        subs.forEach((sub) => {
          sub.close(reason);
        });
      },
    };
  }

  /**
   * Override publish to tolerate partial failures.
   * Returns promises that resolve if at least minSuccessfulRelays succeed.
   *
   * Before sending, a publish waits (capped) until the subscriptions this pool already
   * opened on that relay are live. A request/response protocol such as NIP-46 subscribes
   * for the reply and publishes the request right away; on a relay that accepts the EVENT
   * but CLOSEs the REQ with `auth-required:` (NIP-42 auth for reads only), the reply would
   * otherwise arrive while no subscription exists — and ephemeral kind 24133 events are
   * not stored, so it would be lost for good.
   */
  override publish(
    relays: string[],
    event: Event,
    params?: {
      onauth?: (evt: EventTemplate) => Promise<VerifiedEvent>;
      maxWait?: number;
      abort?: AbortSignal;
    }
  ): Promise<string>[] {
    const normalizedUrls = [...new Set(relays.map(normalizeURL))];
    const publishPromises = normalizedUrls.map(async (url) => {
      if (this.allowConnectingToRelay?.(url, ['write', event]) === false) {
        throw new Error('connection skipped by allowConnectingToRelay');
      }

      // Taken before the first await, so it covers only subscriptions opened before this
      // publish; runs in parallel with the connection.
      const subscriptionsLive = this.waitForPendingSubscriptions(url, params?.maxWait);

      let relay: AbstractRelay;
      try {
        relay = await this.ensureRelay(url, {
          connectionTimeout:
            this.maxWaitForConnection < (params?.maxWait || 0)
              ? Math.max(params!.maxWait! * 0.8, params!.maxWait! - 1000)
              : this.maxWaitForConnection,
          abort: params?.abort,
        });
      } catch (err) {
        this.onRelayConnectionFailure?.(url);
        throw new Error(`connection failure: ${String(err)}`, { cause: err });
      }

      await subscriptionsLive;

      return (relay as unknown as { publish: (event: Event) => Promise<string> })
        .publish(event)
        .catch(async (err: Error) => {
          if (err.message?.startsWith('auth-required: ') && params?.onauth) {
            await relay.auth(params.onauth);
            return (relay as unknown as { publish: (event: Event) => Promise<string> }).publish(
              event
            );
          }
          throw err;
        })
        .then((reason: string) => {
          if (this.trackRelays) {
            let set = this.seenOn.get(event.id);
            if (!set) {
              set = new Set();
              this.seenOn.set(event.id, set);
            }
            set.add(relay);
          }
          return reason;
        });
    });

    return publishPromises;
  }

  /**
   * Publish to relays and wait for at least minSuccessfulRelays to accept.
   * Returns successful relay URLs if enough succeeded, throws if not enough.
   */
  async publishResilient(
    relays: string[],
    event: Event,
    params?: {
      onauth?: (evt: EventTemplate) => Promise<VerifiedEvent>;
      maxWait?: number;
      abort?: AbortSignal;
    }
  ): Promise<{ successful: string[]; failed: Array<{ url: string; error: string }> }> {
    const normalizedUrls = [...new Set(relays.map(normalizeURL))];
    const results = await Promise.allSettled(this.publish(relays, event, params));

    const successful: string[] = [];
    const failed: Array<{ url: string; error: string }> = [];

    results.forEach((result, i) => {
      // publish() maps over these same normalizedUrls, so the indexes line up
      const url = normalizedUrls[i]!;
      if (result.status === 'fulfilled') {
        successful.push(url);
      } else {
        failed.push({ url, error: result.reason?.message || String(result.reason) });
      }
    });

    if (successful.length > 0 && failed.length > 0) {
      this.onPartialSuccess?.(
        successful,
        failed.map((f) => f.url)
      );
    }

    if (successful.length < this.minSuccessfulRelays) {
      throw new Error(
        `Not enough relays accepted the event: ${successful.length}/${this.minSuccessfulRelays} required`
      );
    }

    return { successful, failed };
  }
}

export default ResilientPool;
