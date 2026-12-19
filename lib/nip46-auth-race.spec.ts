/**
 * NIP-46 over relays that use NIP-42 (issue #8).
 *
 * BunkerSigner subscribes for replies and publishes its request in the same tick. A relay
 * that requires AUTH only for *reading* kind 24133 (e.g. wok with restricted_read_kinds)
 * CLOSEs that REQ with `auth-required:` but accepts the EVENT. If the remote signer answers
 * before the client has authenticated and re-subscribed, the reply — an ephemeral event the
 * relay does not store — reaches no subscription and the connect times out.
 *
 * The relay below is in memory: every frame is delivered as its own macrotask, in order,
 * like a socket would, and its bunker answers instantly (the worst case: a signer next to
 * the relay).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { finalizeEvent, generateSecretKey, getPublicKey, verifyEvent } from 'nostr-tools/pure';
import type { Event } from 'nostr-tools/pure';
import { matchFilters, type Filter } from 'nostr-tools/filter';
import { decrypt, encrypt, getConversationKey } from 'nostr-tools/nip44';
import { BunkerSigner } from 'nostr-tools/nip46';
import type { SubCloser } from 'nostr-tools/abstract-pool';
import { Nip42ResilientPool } from './nip42-pool';
import { ResilientPool } from './resilient-pool';

type Mode =
  /** No NIP-42. */
  | 'open'
  /** AUTH required to read kind 24133; writes accepted without AUTH. */
  | 'read-auth'
  /** AUTH challenge on connect; every REQ and EVENT refused until authenticated. */
  | 'eager-auth'
  /** Never answers a REQ (no EOSE, no CLOSED). */
  | 'silent-req';

type ClientMsg = [string, ...unknown[]];

const RELAY_URL = 'wss://relay.test/';
const NIP46_KIND = 24133;

class FakeRelay {
  readonly sockets = new Set<FakeSocket>();
  /** Bunker replies that reached at least one subscription / none. */
  delivered = 0;
  dropped = 0;
  /** Client→relay frame types in arrival order, e.g. ['REQ', 'EVENT', 'AUTH', 'REQ']. */
  readonly inbound: string[] = [];
  readonly eventArrivals: number[] = [];

  constructor(
    readonly mode: Mode,
    private readonly bunkerSk: Uint8Array = generateSecretKey()
  ) {}

  get bunkerPubkey(): string {
    return getPublicKey(this.bunkerSk);
  }

  openSubscriptionCount(): number {
    let n = 0;
    for (const s of this.sockets) n += s.subs.size;
    return n;
  }

  handle(socket: FakeSocket, msg: ClientMsg): void {
    const [type, ...rest] = msg;
    this.inbound.push(type);
    if (type === 'REQ') {
      const [subId, ...filters] = rest as [string, ...Filter[]];
      if (this.mode === 'silent-req') return;
      if (this.requiresAuthToRead(filters) && !socket.authedAs) {
        socket.sendChallenge();
        socket.deliver(['CLOSED', subId, 'auth-required: authenticate to read this kind']);
        return;
      }
      socket.subs.set(subId, filters);
      socket.deliver(['EOSE', subId]);
    } else if (type === 'CLOSE') {
      socket.subs.delete(rest[0] as string);
    } else if (type === 'AUTH') {
      const evt = rest[0] as Event;
      const ok =
        evt.kind === 22242 &&
        verifyEvent(evt) &&
        evt.tags.some((t) => t[0] === 'challenge' && t[1] === socket.challenge);
      if (ok) socket.authedAs = evt.pubkey;
      socket.deliver(['OK', evt.id, ok, ok ? '' : 'auth failed']);
    } else if (type === 'EVENT') {
      const evt = rest[0] as Event;
      this.eventArrivals.push(Date.now());
      if (this.mode === 'eager-auth' && !socket.authedAs) {
        socket.sendChallenge();
        socket.deliver(['OK', evt.id, false, 'auth-required: authenticate first']);
        return;
      }
      socket.deliver(['OK', evt.id, true, '']);
      this.broadcast(evt);
      if (evt.kind === NIP46_KIND) this.bunkerReply(evt);
    }
  }

  private requiresAuthToRead(filters: Filter[]): boolean {
    if (this.mode === 'eager-auth') return true;
    if (this.mode === 'read-auth') return filters.some((f) => f.kinds?.includes(NIP46_KIND));
    return false;
  }

  /** Ephemeral: delivered to the subscriptions open right now, never stored. */
  private broadcast(evt: Event): number {
    let n = 0;
    for (const socket of this.sockets)
      for (const [subId, filters] of socket.subs)
        if (matchFilters(filters, evt)) {
          socket.deliver(['EVENT', subId, evt]);
          n++;
        }
    return n;
  }

  private bunkerReply(request: Event): void {
    if (!request.tags.some((t) => t[0] === 'p' && t[1] === this.bunkerPubkey)) return;
    const key = getConversationKey(this.bunkerSk, request.pubkey);
    const { id, method } = JSON.parse(decrypt(request.content, key)) as {
      id: string;
      method: string;
    };
    const result =
      method === 'connect' ? 'ack' : method === 'get_public_key' ? this.bunkerPubkey : '';
    const reply = finalizeEvent(
      {
        kind: NIP46_KIND,
        created_at: Math.floor(Date.now() / 1000),
        tags: [['p', request.pubkey]],
        content: encrypt(JSON.stringify({ id, result }), key),
      },
      this.bunkerSk
    );
    if (this.broadcast(reply) > 0) this.delivered++;
    else this.dropped++;
  }
}

class FakeSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static relay: FakeRelay;

  readyState = FakeSocket.CONNECTING;
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: ((ev: { code: number; reason: string }) => void) | null = null;
  onerror: (() => void) | null = null;

  readonly subs = new Map<string, Filter[]>();
  authedAs: string | null = null;
  readonly challenge = Math.random().toString(36).slice(2);
  private challengeSent = false;
  private readonly relay: FakeRelay;

  constructor(readonly url: string) {
    this.relay = FakeSocket.relay;
    this.relay.sockets.add(this);
    setTimeout(() => {
      this.readyState = FakeSocket.OPEN;
      this.onopen?.();
      if (this.relay.mode === 'eager-auth') this.sendChallenge();
    }, 0);
  }

  send(data: string): void {
    setTimeout(() => this.relay.handle(this, JSON.parse(data) as ClientMsg), 0);
  }

  close(): void {
    this.readyState = FakeSocket.CLOSED;
    this.relay.sockets.delete(this);
  }

  sendChallenge(): void {
    if (this.challengeSent) return;
    this.challengeSent = true;
    this.deliver(['AUTH', this.challenge]);
  }

  deliver(msg: unknown[]): void {
    const data = JSON.stringify(msg);
    setTimeout(() => {
      if (this.readyState === FakeSocket.OPEN) this.onmessage?.({ data });
    }, 0);
  }
}

function useRelay(mode: Mode): FakeRelay {
  const relay = new FakeRelay(mode);
  FakeSocket.relay = relay;
  // ResilientPool reads the global WebSocket when it is constructed.
  vi.stubGlobal('WebSocket', FakeSocket);
  return relay;
}

/** CLOSE frames from tearing down the signer may or may not have arrived yet. */
function withoutClose(frames: string[]): string[] {
  return frames.filter((t) => t !== 'CLOSE');
}

function timeout(ms: number): Promise<never> {
  return new Promise((_, reject) => setTimeout(() => reject(new Error('timed out')), ms));
}

async function connectOver(mode: Mode): Promise<{ connected: boolean; relay: FakeRelay }> {
  const relay = useRelay(mode);
  const clientSk = generateSecretKey();
  const pool = new Nip42ResilientPool(clientSk, [RELAY_URL], { maxWaitForConnection: 2000 });
  const signer = BunkerSigner.fromBunker(
    clientSk,
    { pubkey: relay.bunkerPubkey, relays: [RELAY_URL], secret: 'one-time-secret' },
    { pool }
  );
  try {
    await Promise.race([signer.connect(), timeout(1500)]);
    return { connected: true, relay };
  } catch {
    return { connected: false, relay };
  } finally {
    await signer.close();
    pool.destroy();
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('NIP-46 connect over NIP-42 relays (issue #8)', () => {
  it('connects when the relay requires AUTH only to read kind 24133', async () => {
    const { connected, relay } = await connectOver('read-auth');
    expect(relay.dropped).toBe(0);
    expect(connected).toBe(true);
    // Subscribed (and re-subscribed after AUTH) before the request went out, exactly once.
    expect(withoutClose(relay.inbound)).toEqual(['REQ', 'AUTH', 'REQ', 'EVENT']);
  });

  it('still connects over an eager-auth relay', async () => {
    const { connected, relay } = await connectOver('eager-auth');
    expect(connected).toBe(true);
    expect(relay.dropped).toBe(0);
  });

  it('still connects over a relay without NIP-42', async () => {
    const { connected, relay } = await connectOver('open');
    expect(connected).toBe(true);
    expect(withoutClose(relay.inbound)).toEqual(['REQ', 'EVENT']);
  });
});

describe('ResilientPool waiting for its subscriptions before publishing', () => {
  function signed(): Event {
    return finalizeEvent(
      { kind: 1, created_at: Math.floor(Date.now() / 1000), tags: [], content: 'x' },
      generateSecretKey()
    );
  }

  function pendingCount(pool: ResilientPool): number {
    return (pool as unknown as { pendingSubscriptions: Map<string, Set<unknown>> })
      .pendingSubscriptions.size;
  }

  it('publishes after the cap when a subscription never becomes live', async () => {
    const relay = useRelay('silent-req');
    const pool = new ResilientPool({ subscriptionReadyTimeout: 100 });
    const sub = pool.subscribe([RELAY_URL], { kinds: [1] }, { onevent: () => {} });
    const start = Date.now();
    await Promise.all(pool.publish([RELAY_URL], signed()));
    const waited = relay.eventArrivals[0]! - start;
    expect(waited).toBeGreaterThanOrEqual(90);
    expect(waited).toBeLessThan(1000);
    await sub.close();
    pool.destroy();
  });

  it('does not wait when nothing is pending, and forgets subscriptions once live', async () => {
    useRelay('open');
    const pool = new ResilientPool();
    await Promise.all(pool.publish([RELAY_URL], signed()));

    const live = new Promise<void>((resolve) => {
      pool.subscribe([RELAY_URL], { kinds: [1] }, { onevent: () => {}, oneose: resolve });
    });
    expect(pendingCount(pool)).toBe(1);
    await live;
    expect(pendingCount(pool)).toBe(0);
    pool.destroy();
  });

  it('closes the re-subscription made after AUTH when the caller closes', async () => {
    const relay = useRelay('read-auth');
    const pool = new Nip42ResilientPool(generateSecretKey(), [RELAY_URL]);
    let sub!: SubCloser;
    await new Promise<void>((resolve) => {
      sub = pool.subscribe(
        [RELAY_URL],
        { kinds: [NIP46_KIND] },
        { onevent: () => {}, oneose: resolve }
      );
    });
    expect(relay.inbound.filter((t) => t === 'REQ')).toHaveLength(2);
    expect(relay.openSubscriptionCount()).toBe(1);
    await sub.close();
    await new Promise((r) => setTimeout(r, 20));
    expect(relay.openSubscriptionCount()).toBe(0);
    pool.destroy();
  });
});
