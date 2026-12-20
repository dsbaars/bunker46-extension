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
   * Longest a new subscription can hold back publishes on its relay while waiting for the
   * relay's EOSE or CLOSED, counted from the subscribe call, so including the time to
   * connect (see ResilientPool.publish); after that it no longer counts as pending. Once a
   * CLOSED auth-required starts NIP-42 auth, the wait lasts until that handshake settles,
   * which nostr-tools bounds. A publish's own `maxWait` can cut either short.
   * Default: DEFAULT_SUBSCRIPTION_READY_TIMEOUT_MS
   */
  subscriptionReadyTimeout?: number;
}

/**
 * Default for ResilientPoolOptions.subscriptionReadyTimeout: the NIP-46 request budget.
 *
 * Normally a subscription is live after one round trip (EOSE) and nobody waits longer. The
 * bound is for relays that connect or answer late, or not at all: nostr-tools itself does
 * not bound the wait for a CLOSED, so without it a silent relay would hold back publishes
 * for good. Any shorter bound is arbitrary, and releasing the request early on a relay that
 * then CLOSEs auth-required loses the reply. So it matches the time the request has anyway:
 * nostr-tools' BunkerSigner gives every request 30 s (DEFAULT_TIMEOUT in nip46.js), and the
 * extension gives a connect 30 s (BUNKER_CONNECT_TIMEOUT_MS); a request published after that
 * has already failed. Each relay is timed on its own, so a slow relay never delays the
 * publish to another one.
 */
export const DEFAULT_SUBSCRIPTION_READY_TIMEOUT_MS = 30_000;

/** A subscription a publish may have to wait for; see ResilientPool.publish. */
type PendingSubscription = {
  /** Live, or never will be: release the publishes waiting for it. Idempotent. */
  settle: () => void;
  /** Replace the bound with `ms` from now (NIP-42 auth has begun). */
  restart: (ms: number) => void;
};

function safeNormalizeURL(url: string): string {
  try {
    return normalizeURL(url);
  } catch {
    return url;
  }
}

/**
 * A signal of its own for one relay's connect or subscription. nostr-tools assigns
 * `signal.onabort` there, so a signal shared by several relays keeps only the last handler:
 * aborting it reached one relay and left the others connecting or subscribed, and a wait that
 * should have ended (a nostrconnect pairing past its timeout) went on listening.
 */
function ownSignal(signal: AbortSignal | undefined): AbortSignal | undefined {
  return signal ? AbortSignal.any([signal]) : undefined;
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

  /** Registers a pending subscription on `url`, bounded by subscriptionReadyTimeout. */
  private trackPendingSubscription(url: string): PendingSubscription {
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
    let giveUp: ReturnType<typeof setTimeout> | undefined;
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
    const arm = (ms: number) => {
      clearTimeout(giveUp);
      giveUp = setTimeout(settle, ms);
      (giveUp as { unref?: () => void }).unref?.();
    };
    arm(this.subscriptionReadyTimeout);
    return {
      settle,
      restart: (ms) => {
        if (!settled) arm(ms);
      },
    };
  }

  /**
   * Resolves once every subscription pending on `url` *at call time* has settled — each one
   * bounds itself, see trackPendingSubscription — or after the publish's own maxWait. Never
   * rejects. Call it synchronously, before any await, so that it covers exactly the
   * subscriptions opened before the publish.
   */
  private waitForPendingSubscriptions(url: string, maxWait?: number): Promise<void> {
    const pending = this.pendingSubscriptions.get(url);
    if (!pending?.size) return Promise.resolve();

    const allSettled = Promise.all([...pending]).then(() => undefined);
    if (!maxWait || maxWait <= 0) return allSettled;
    let timer: ReturnType<typeof setTimeout> | undefined;
    return Promise.race([
      allSettled,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, maxWait);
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

    // EOSE and CLOSED are counted over every relay of the request, as upstream does. A relay
    // that fails to connect, or is skipped, counts as closed (and so as done for EOSE). Counting
    // only the relays connected so far let the first relay to connect decide for all: its
    // EOSE ended pool.get() before a slower relay with the newest event had answered, and its
    // CLOSED ended a NIP-46 subscription that other relays would have served.
    const eosesReceived: boolean[] = [];
    let handleEose = (i: number) => {
      if (eosesReceived[i]) return;
      eosesReceived[i] = true;
      if (eosesReceived.filter(Boolean).length === groupedRequests.length) {
        params.oneose?.();
        handleEose = () => {};
      }
    };

    let closeReported = false;
    const closesReceived: string[] = [];
    let handleClose = (i: number, reason: string) => {
      if (closesReceived[i]) return;
      handleEose(i);
      closesReceived[i] = reason;
      if (closesReceived.filter(Boolean).length === groupedRequests.length) {
        closeReported = true;
        params.onclose?.(
          closesReceived.map((closeReason, idx) => ({
            url: normalizeURL(groupedRequests[idx]!.url),
            reason: closeReason,
          }))
        );
        handleClose = () => {};
      }
    };

    // An id is only "known" once its event passed verification (nostr-tools calls onevent
    // after verifyEvent): a relay must not be able to suppress the genuine event another relay
    // delivers by sending a forged one with the same id first.
    const localAlreadyHaveEventHandler = (id: string) =>
      params.alreadyHaveEvent?.(id) === true || _knownIds.has(id);
    const localOneventHandler = params.onevent
      ? (event: Event) => {
          _knownIds.add(event.id);
          params.onevent!(event);
        }
      : undefined;

    // Registered synchronously: nostr-tools' BunkerSigner publishes its first request in
    // the same tick it subscribes, and that publish must see these as pending.
    const pending = groupedRequests.map(({ url }) =>
      this.trackPendingSubscription(safeNormalizeURL(url))
    );
    // Set once a relay CLOSED the first subscription with auth-required and we authenticate:
    // that subscription is dead, the re-subscription counts.
    const awaitingAuth: boolean[] = [];
    let closedByCaller = false;

    // Use allSettled to connect to relays
    const allOpened = Promise.allSettled(
      groupedRequests.map(async ({ url, filters }, i) => {
        if (this.allowConnectingToRelay?.(url, ['read', filters]) === false) {
          pending[i]!.settle();
          failedRelays.push(url);
          handleClose(i, 'connection skipped by allowConnectingToRelay');
          throw new Error('connection skipped by allowConnectingToRelay');
        }

        let relay: AbstractRelay;
        try {
          relay = await this.ensureRelay(url, {
            connectionTimeout:
              this.maxWaitForConnection < (params.maxWait || 0)
                ? Math.max(params.maxWait! * 0.8, params.maxWait! - 1000)
                : this.maxWaitForConnection,
            abort: ownSignal(params.abort),
          });
        } catch (err) {
          pending[i]!.settle();
          this.onRelayConnectionFailure?.(url);
          failedRelays.push(url);
          handleClose(i, (err as Error)?.message || String(err));
          throw err;
        }

        this.onRelayConnectionSuccess?.(url);
        successfulRelays.push(url);

        // A publish waits for this subscription in two phases (see ResilientPool.publish).
        //
        // 1. Until the relay answers the REQ with EOSE or CLOSED, bounded by the budget in
        //    trackPendingSubscription. nostr-tools stops waiting for EOSE after `eoseTimeout`
        //    and then calls the very same oneose as a relay EOSE, so a timed-out subscription
        //    would look live, and a late CLOSED auth-required could still follow. Its timer is
        //    therefore set past the budget — within it, oneose can only mean the relay sent
        //    EOSE — and the timeout callers rely on (maxWait, else the relay's
        //    baseEoseTimeout, as before) is kept here, where it only reaches handleEose.
        // 2. After a CLOSED auth-required, until the handshake settles: AUTH fails (nostr-tools
        //    gives the OK publishTimeout), or the re-subscription gets EOSE or closes. The
        //    re-subscription keeps nostr-tools' own EOSE timer, as before, so this phase ends
        //    by itself. The bound is replaced by a backstop equal to those two timeouts plus a
        //    second, so it never cuts a handshake nostr-tools would complete.
        const callerEoseTimeout = params.maxWait || relay.baseEoseTimeout;
        const internalEoseTimeout =
          Math.max(callerEoseTimeout, this.subscriptionReadyTimeout) + 1000;
        const authPhaseBound = relay.publishTimeout + callerEoseTimeout + 1000;
        // Phase 1's timeout as callers see it (started in the same tick as the REQ).
        const callerEoseTimer = setTimeout(() => handleEose(i), callerEoseTimeout);
        /** The subscription is live, or never will be: stop timing it, release publishes. */
        const settle = () => {
          clearTimeout(callerEoseTimer);
          pending[i]!.settle();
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
              // Phase 2: keep publishes waiting through AUTH and the re-subscription's EOSE.
              awaitingAuth[i] = true;
              clearTimeout(callerEoseTimer);
              pending[i]!.restart(authPhaseBound);
              relay
                .auth(params.onauth)
                .then(() => {
                  if (closedByCaller) {
                    settle();
                    return;
                  }
                  const resubscription = relay.subscribe(filters, {
                    ...params,
                    // Live on EOSE or on nostr-tools' EOSE timeout: either ends the handshake.
                    oneose: () => {
                      settle();
                      handleEose(i);
                    },
                    onclose: (reason: string) => {
                      settle();
                      handleClose(i, reason);
                    },
                    onevent: localOneventHandler,
                    alreadyHaveEvent: localAlreadyHaveEventHandler,
                    eoseTimeout: params.maxWait,
                    abort: ownSignal(params.abort),
                  });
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
          onevent: localOneventHandler,
          alreadyHaveEvent: localAlreadyHaveEventHandler,
          eoseTimeout: internalEoseTimeout,
          abort: ownSignal(params.abort),
        });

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
          // Report the close once, unless every relay already did.
          if (!closeReported) {
            closeReported = true;
            handleClose = () => {};
            params.onclose?.(
              failedRelays.map((url) => ({ url: normalizeURL(url), reason: 'connection failed' }))
            );
          }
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
   * Before sending, a publish waits until the subscriptions this pool already opened on
   * that relay are live. A request/response protocol such as NIP-46 subscribes for the reply
   * and publishes the request right away; on a relay that accepts the EVENT but CLOSEs the
   * REQ with `auth-required:` (NIP-42 auth for reads only), the reply would otherwise arrive
   * while no subscription exists — and ephemeral kind 24133 events are not stored, so it
   * would be lost for good.
   *
   * The wait ends at the relay's EOSE, which is one round trip for a relay that answers
   * normally. Otherwise it lasts at most subscriptionReadyTimeout for the relay's EOSE or
   * CLOSED, and, after a CLOSED auth-required, until the NIP-42 handshake settles (see
   * subscribeMap). `params.maxWait` cuts it short.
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
          abort: ownSignal(params?.abort),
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
