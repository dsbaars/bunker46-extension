import type { SubscribeManyParams, SubCloser } from 'nostr-tools/abstract-pool';
import { finalizeEvent } from 'nostr-tools/pure';
import { normalizeURL } from 'nostr-tools/utils';
import type { Event, EventTemplate, Filter, VerifiedEvent } from 'nostr-tools';
import { ResilientPool, type ResilientPoolOptions } from '@/lib/resilient-pool';

export type Nip42ResilientPoolOptions = Omit<ResilientPoolOptions, 'automaticallyAuth'>;

/** AUTH signatures one relay can get from a pool within AUTH_BUDGET_WINDOW_MS. */
export const AUTH_BUDGET_PER_RELAY = 5;
export const AUTH_BUDGET_WINDOW_MS = 60_000;

/** NIP-42: the kind of the event a client signs to authenticate. */
const NIP42_AUTH_KIND = 22242;

/** normalizeURL throws on malformed input; '' never matches a normalized relay URL. */
function safeNormalize(url: string): string {
  try {
    return normalizeURL(url);
  } catch {
    return '';
  }
}

function normalizedRelaySet(urls: string[]): Set<string> {
  const set = new Set<string>();
  for (const url of urls) {
    const normalized = safeNormalize(url);
    if (normalized) set.add(normalized);
  }
  return set;
}

/**
 * Supplies signing for nostr-tools' built-in NIP-42 flow, restricted to the relays
 * the caller names.
 *
 * A kind-22242 AUTH event hands the relay a non-repudiable link between the profile's
 * client pubkey and the user's IP, and nostr-tools signs on receipt of *any* unsolicited
 * AUTH frame. An unscoped pool therefore authenticates to every relay it touches,
 * including third parties queried only for public data. Only relays passed as
 * `authorizedRelays` — the ones the user's own session already uses — get a signer.
 */
export class Nip42ResilientPool extends ResilientPool {
  private readonly signAuth: (evt: EventTemplate) => Promise<VerifiedEvent>;
  private readonly authorized: Set<string>;

  constructor(
    nip46ClientSecret: Uint8Array,
    authorizedRelays: string[],
    options?: Nip42ResilientPoolOptions
  ) {
    const authorized = normalizedRelaySet(authorizedRelays);
    // A relay that rejects AUTH can send a fresh challenge and get a fresh client-key
    // signature every time. Each authorized relay gets a few per minute, no more. Counted
    // where the signature is made: nostr-tools keeps the signer it got for a connection and
    // calls it for every AUTH challenge that relay sends, and on the reactive auth-required
    // path once per subscription or publish.
    const signedAt = new Map<string, number[]>();
    const withinBudget = (relay: string): boolean => {
      const now = Date.now();
      const recent = (signedAt.get(relay) ?? []).filter((t) => now - t < AUTH_BUDGET_WINDOW_MS);
      if (recent.length >= AUTH_BUDGET_PER_RELAY) return false;
      recent.push(now);
      signedAt.set(relay, recent);
      return true;
    };
    // nostr-tools builds the AUTH template itself, with the relay's own URL in its relay tag.
    // NIP-42 lets a client decline AUTH; a declined challenge just leaves the relay unauthed.
    const signAuth = (evt: EventTemplate): Promise<VerifiedEvent> => {
      const relay = safeNormalize(evt.tags.find((t) => t[0] === 'relay')?.[1] ?? '');
      if (evt.kind !== NIP42_AUTH_KIND || !authorized.has(relay)) {
        return Promise.reject(new Error('NIP-42 AUTH declined: relay not authorized'));
      }
      if (!withinBudget(relay)) {
        return Promise.reject(new Error('NIP-42 AUTH declined: too many challenges from relay'));
      }
      return Promise.resolve(finalizeEvent(evt, nip46ClientSecret));
    };

    super({
      ...options,
      automaticallyAuth: (relayUrl: string) =>
        authorized.has(safeNormalize(relayUrl)) ? signAuth : null,
    });
    this.signAuth = signAuth;
    this.authorized = authorized;
  }

  /**
   * Signer for the reactive `auth-required:` path of a single call, or undefined when
   * the call touches a relay we may not authenticate to. `params.onauth` carries no
   * relay URL, so it can only be offered when every relay in the call is authorized.
   */
  private onauthFor(
    relays: string[]
  ): ((evt: EventTemplate) => Promise<VerifiedEvent>) | undefined {
    if (!relays.length) return undefined;
    return relays.every((r) => this.authorized.has(safeNormalize(r))) ? this.signAuth : undefined;
  }

  override subscribe(relays: string[], filter: Filter, params?: SubscribeManyParams): SubCloser {
    return super.subscribe(relays, filter, {
      ...params,
      onauth: params?.onauth ?? this.onauthFor(relays),
    });
  }

  override publish(
    relays: string[],
    event: Event,
    params?: {
      onauth?: (evt: EventTemplate) => Promise<VerifiedEvent>;
      maxWait?: number;
      abort?: AbortSignal;
    }
  ): Promise<string>[] {
    return super.publish(relays, event, {
      ...params,
      onauth: params?.onauth ?? this.onauthFor(relays),
    });
  }

  override async publishResilient(
    relays: string[],
    event: Event,
    params?: {
      onauth?: (evt: EventTemplate) => Promise<VerifiedEvent>;
      maxWait?: number;
      abort?: AbortSignal;
    }
  ): Promise<{ successful: string[]; failed: Array<{ url: string; error: string }> }> {
    return super.publishResilient(relays, event, {
      ...params,
      onauth: params?.onauth ?? this.onauthFor(relays),
    });
  }
}
