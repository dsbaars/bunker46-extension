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
  | 'silent-req'
  /** CLOSEs every REQ at once (e.g. `blocked:`). */
  | 'closed-req';

type ClientMsg = [string, ...unknown[]];

/** Relay-side latency, to model slow NIP-42 handshakes. */
type Delays = {
  /** Before the socket opens. */
  openMs?: number;
  /** Before the AUTH challenge + `CLOSED auth-required` answering a REQ. */
  closedMs?: number;
  /** Before the OK answering the client's AUTH. */
  authOkMs?: number;
};

/** Runs `fn` now, or after `ms` when given. */
function later(ms: number | undefined, fn: () => void): void {
  if (ms) setTimeout(fn, ms);
  else fn();
}

const RELAY_URL = 'wss://relay.test/';
const SILENT_RELAY_URL = 'wss://silent.test/';
const NIP46_KIND = 24133;

class FakeRelay {
  readonly sockets = new Set<FakeSocket>();
  /** Bunker replies that reached at least one subscription / none. */
  delivered = 0;
  dropped = 0;
  /** Client→relay frame types in arrival order, e.g. ['REQ', 'EVENT', 'AUTH', 'REQ']. */
  readonly inbound: string[] = [];
  readonly eventArrivals: number[] = [];
  /** Sent to every matching REQ before its EOSE. */
  readonly stored: Event[] = [];

  constructor(
    readonly mode: Mode,
    readonly delays: Delays = {},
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
      if (this.mode === 'closed-req') {
        socket.deliver(['CLOSED', subId, 'blocked: not for you']);
        return;
      }
      if (this.requiresAuthToRead(filters) && !socket.authedAs) {
        later(this.delays.closedMs, () => {
          socket.sendChallenge();
          socket.deliver(['CLOSED', subId, 'auth-required: authenticate to read this kind']);
        });
        return;
      }
      socket.subs.set(subId, filters);
      for (const evt of this.stored) {
        if (matchFilters(filters, evt)) socket.deliver(['EVENT', subId, evt]);
      }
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
      later(this.delays.authOkMs, () =>
        socket.deliver(['OK', evt.id, ok, ok ? '' : 'auth failed'])
      );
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
  /** By normalized URL. */
  static readonly relays = new Map<string, FakeRelay>();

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
    const relay = FakeSocket.relays.get(url);
    if (!relay) throw new Error(`no fake relay at ${url}`);
    this.relay = relay;
    this.relay.sockets.add(this);
    setTimeout(() => {
      this.readyState = FakeSocket.OPEN;
      this.onopen?.();
      if (this.relay.mode === 'eager-auth') this.sendChallenge();
    }, this.relay.delays.openMs ?? 0);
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

function useRelay(
  mode: Mode,
  delays?: Delays,
  url = RELAY_URL,
  bunkerSk: Uint8Array = generateSecretKey()
): FakeRelay {
  const relay = new FakeRelay(mode, delays, bunkerSk);
  FakeSocket.relays.set(url, relay);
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

/**
 * With `fakeTimers`, the caller has called vi.useFakeTimers(); time is advanced here until the
 * connect settles, so multi-second relay delays cost no real time.
 */
async function connectOver(
  mode: Mode,
  opts: { delays?: Delays; limitMs?: number; fakeTimers?: boolean } = {}
): Promise<{ connected: boolean; relay: FakeRelay; elapsedMs: number }> {
  const limitMs = opts.limitMs ?? 1500;
  const relay = useRelay(mode, opts.delays);
  const clientSk = generateSecretKey();
  // Same connection timeout as the extension.
  const pool = new Nip42ResilientPool(clientSk, [RELAY_URL], { maxWaitForConnection: 10_000 });
  const signer = BunkerSigner.fromBunker(
    clientSk,
    { pubkey: relay.bunkerPubkey, relays: [RELAY_URL], secret: 'one-time-secret' },
    { pool }
  );
  const start = Date.now();
  const attempt = Promise.race([signer.connect(), timeout(limitMs)]).then(
    () => true,
    () => false
  );
  try {
    if (opts.fakeTimers) {
      let done = false;
      void attempt.then(() => (done = true));
      for (let t = 0; !done && t <= limitMs; t += 50) await vi.advanceTimersByTimeAsync(50);
    }
    const connected = await attempt;
    return { connected, relay, elapsedMs: Date.now() - start };
  } finally {
    await signer.close();
    pool.destroy();
  }
}

afterEach(() => {
  FakeSocket.relays.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('NIP-46 connect over NIP-42 relays (issue #8)', () => {
  it('connects when the relay requires AUTH only to read kind 24133', async () => {
    const { connected, relay, elapsedMs } = await connectOver('read-auth');
    expect(relay.dropped).toBe(0);
    expect(connected).toBe(true);
    // Subscribed (and re-subscribed after AUTH) before the request went out, exactly once.
    expect(withoutClose(relay.inbound)).toEqual(['REQ', 'AUTH', 'REQ', 'EVENT']);
    // Released by the EOSE itself, not by a timeout.
    expect(elapsedMs).toBeLessThan(1000);
  });

  it("waits past nostr-tools' 4.4 s EOSE timeout for a late CLOSED auth-required", async () => {
    // nostr-tools fires a subscription's EOSE callback on its own after 4.4 s; that must not
    // count as "live", or the request goes out before the relay rejects the REQ.
    vi.useFakeTimers();
    const { connected, relay } = await connectOver('read-auth', {
      delays: { closedMs: 4600 },
      fakeTimers: true,
      limitMs: 25_000,
    });
    expect(relay.dropped).toBe(0);
    expect(connected).toBe(true);
    expect(withoutClose(relay.inbound)).toEqual(['REQ', 'AUTH', 'REQ', 'EVENT']);
  });

  it('waits for a slow sequential NIP-42 handshake that takes longer than 5 s', async () => {
    vi.useFakeTimers();
    const { connected, relay, elapsedMs } = await connectOver('read-auth', {
      delays: { closedMs: 800, authOkMs: 4300 },
      fakeTimers: true,
      limitMs: 25_000,
    });
    expect(relay.dropped).toBe(0);
    expect(connected).toBe(true);
    expect(elapsedMs).toBeGreaterThan(5000);
    expect(withoutClose(relay.inbound)).toEqual(['REQ', 'AUTH', 'REQ', 'EVENT']);
  });

  // nostr-tools does not bound the wait for a CLOSED, so it can come late in the first
  // phase; the handshake it starts must not be cut off by that phase's bound (30 s, the request budget).
  for (const closedMs of [11_000, 14_500]) {
    it(`waits out the NIP-42 handshake after a CLOSED at ${closedMs / 1000} s`, async () => {
      vi.useFakeTimers();
      const { connected, relay, elapsedMs } = await connectOver('read-auth', {
        delays: { closedMs, authOkMs: 4300 },
        fakeTimers: true,
        limitMs: 25_000,
      });
      expect(relay.dropped).toBe(0);
      expect(connected).toBe(true);
      expect(elapsedMs).toBeGreaterThan(closedMs + 4300);
      expect(withoutClose(relay.inbound)).toEqual(['REQ', 'AUTH', 'REQ', 'EVENT']);
    });
  }

  // The first phase is bounded by the request budget (30 s from subscribe, connecting
  // included), not by anything shorter.
  for (const [label, delays, readyAfterMs] of [
    ['a CLOSED at 15.5 s', { closedMs: 15_500 }, 15_500],
    [
      'a socket that opens at 9.8 s and sends CLOSED 6 s later',
      { openMs: 9800, closedMs: 6000 },
      15_800,
    ],
  ] as const) {
    it(`waits through ${label}`, async () => {
      vi.useFakeTimers();
      const { connected, relay, elapsedMs } = await connectOver('read-auth', {
        delays,
        fakeTimers: true,
        limitMs: 28_000,
      });
      expect(relay.dropped).toBe(0);
      expect(connected).toBe(true);
      expect(elapsedMs).toBeGreaterThanOrEqual(readyAfterMs);
      expect(withoutClose(relay.inbound)).toEqual(['REQ', 'AUTH', 'REQ', 'EVENT']);
    });
  }

  it('does not let a silent relay delay the request on a healthy one', async () => {
    vi.useFakeTimers();
    const bunkerSk = generateSecretKey();
    const healthy = useRelay('read-auth', {}, RELAY_URL, bunkerSk);
    const silent = useRelay('silent-req', {}, SILENT_RELAY_URL, bunkerSk);
    const clientSk = generateSecretKey();
    const relays = [SILENT_RELAY_URL, RELAY_URL];
    const pool = new Nip42ResilientPool(clientSk, relays, { maxWaitForConnection: 10_000 });
    const signer = BunkerSigner.fromBunker(
      clientSk,
      { pubkey: healthy.bunkerPubkey, relays, secret: 'one-time-secret' },
      { pool }
    );
    const start = Date.now();
    let connectedAt = 0;
    void signer.connect().then(
      () => (connectedAt = Date.now() - start),
      () => {}
    );
    while (!connectedAt && Date.now() - start < 5000) await vi.advanceTimersByTimeAsync(10);
    expect(connectedAt).toBeGreaterThan(0);
    expect(connectedAt).toBeLessThan(100);
    expect(healthy.dropped).toBe(0);
    // Still held back on the silent relay, which has not answered the REQ.
    expect(silent.eventArrivals).toHaveLength(0);
    await signer.close();
    pool.destroy();
  });

  it('still connects over an eager-auth relay', async () => {
    const { connected, relay } = await connectOver('eager-auth');
    expect(connected).toBe(true);
    expect(relay.dropped).toBe(0);
  });

  it('still connects over a relay without NIP-42, without waiting for a timeout', async () => {
    const { connected, relay, elapsedMs } = await connectOver('open');
    expect(connected).toBe(true);
    expect(withoutClose(relay.inbound)).toEqual(['REQ', 'EVENT']);
    expect(elapsedMs).toBeLessThan(1000);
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

  it('releases a publish to a silent relay at the default bound of 30 s', async () => {
    vi.useFakeTimers();
    const relay = useRelay('silent-req');
    const pool = new ResilientPool();
    const sub = pool.subscribe([RELAY_URL], { kinds: [1] }, { onevent: () => {} });
    const start = Date.now();
    void Promise.allSettled(pool.publish([RELAY_URL], signed()));
    while (!relay.eventArrivals.length && Date.now() - start < 40_000) {
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(relay.eventArrivals[0]! - start).toBeGreaterThanOrEqual(30_000);
    expect(relay.eventArrivals[0]! - start).toBeLessThan(30_500);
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

  it("does not count nostr-tools' EOSE timeout as live, but still tells the caller", async () => {
    vi.useFakeTimers();
    useRelay('silent-req');
    const pool = new ResilientPool();
    let callerEose = false;
    const sub = pool.subscribe(
      [RELAY_URL],
      { kinds: [1] },
      { onevent: () => {}, oneose: () => (callerEose = true) }
    );
    await vi.advanceTimersByTimeAsync(4500);
    expect(callerEose).toBe(true);
    expect(pendingCount(pool)).toBe(1);
    // Released by the readiness bound (30 s from subscribe) instead.
    await vi.advanceTimersByTimeAsync(25_000);
    expect(pendingCount(pool)).toBe(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(pendingCount(pool)).toBe(0);
    await sub.close();
    pool.destroy();
  });

  it('keeps the EOSE timeout callers see (pool.get on a relay that never sends EOSE)', async () => {
    // The extension's kind-0 (no maxWait → 4.4 s) and NIP-65 (maxWait 8 s) lookups rely on it.
    vi.useFakeTimers();
    useRelay('silent-req');
    const pool = new ResilientPool();
    const resolvesAfter = async (maxWait?: number): Promise<number> => {
      const start = Date.now();
      let at = 0;
      void pool
        .get([RELAY_URL], { kinds: [0] }, maxWait ? { maxWait } : undefined)
        .then(() => (at = Date.now() - start));
      while (!at && Date.now() - start < 20_000) await vi.advanceTimersByTimeAsync(100);
      return at;
    };
    const byDefault = await resolvesAfter();
    expect(byDefault).toBeGreaterThanOrEqual(4400);
    expect(byDefault).toBeLessThan(4600);
    const withMaxWait = await resolvesAfter(8000);
    expect(withMaxWait).toBeGreaterThanOrEqual(8000);
    expect(withMaxWait).toBeLessThan(8200);
    pool.destroy();
  });

  it("lets a publish's maxWait cut the NIP-42 wait short", async () => {
    vi.useFakeTimers();
    const relay = useRelay('read-auth', { closedMs: 800, authOkMs: 4300 });
    const pool = new Nip42ResilientPool(generateSecretKey(), [RELAY_URL]);
    const sub = pool.subscribe([RELAY_URL], { kinds: [NIP46_KIND] }, { onevent: () => {} });
    const start = Date.now();
    let publishedAt = 0;
    void Promise.allSettled(pool.publish([RELAY_URL], signed(), { maxWait: 2000 })).then(
      () => (publishedAt = Date.now() - start)
    );
    while (!publishedAt && Date.now() - start < 20_000) await vi.advanceTimersByTimeAsync(50);
    // Sent at the maxWait, while AUTH (OK due at ~5.1 s) was still under way.
    expect(relay.eventArrivals[0]! - start).toBeGreaterThanOrEqual(2000);
    expect(relay.eventArrivals[0]! - start).toBeLessThan(2500);
    await vi.advanceTimersByTimeAsync(10_000);
    await sub.close();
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

describe('ResilientPool across several relays', () => {
  const A = 'wss://a.test/';
  const B = 'wss://b.test/';

  it('does not let a forged event hide the genuine one with the same id', async () => {
    const sk = generateSecretKey();
    const genuine = finalizeEvent({ kind: 1, created_at: 1, tags: [], content: 'genuine' }, sk);
    // Same id, other content: its signature cannot verify.
    const forged = { ...genuine, content: 'forged' };
    useRelay('open', {}, A).stored.push(forged);
    useRelay('open', { openMs: 50 }, B).stored.push(genuine);
    const pool = new ResilientPool();
    const received: string[] = [];
    await new Promise<void>((resolve) => {
      pool.subscribe(
        [A, B],
        { kinds: [1] },
        {
          onevent: (e) => received.push(e.content),
          oneose: () => resolve(),
        }
      );
    });
    expect(received).toEqual(['genuine']);
    pool.destroy();
  });

  it('keeps a NIP-46 subscription when the first relay to connect closes it', async () => {
    const bunkerSk = generateSecretKey();
    useRelay('closed-req', {}, A, bunkerSk);
    useRelay('open', { openMs: 300 }, B, bunkerSk);
    const clientSk = generateSecretKey();
    const pool = new Nip42ResilientPool(clientSk, [A, B], { maxWaitForConnection: 10_000 });
    const signer = BunkerSigner.fromBunker(
      clientSk,
      { pubkey: getPublicKey(bunkerSk), relays: [A, B], secret: null },
      { pool }
    );
    const connected = await Promise.race([signer.connect(), timeout(3000)]).then(
      () => true,
      () => false
    );
    expect(connected).toBe(true);
    await signer.close();
    pool.destroy();
  });

  it('lets pool.get() wait for a slower relay that has the newest event', async () => {
    const sk = generateSecretKey();
    const newest = finalizeEvent({ kind: 0, created_at: 200, tags: [], content: 'new' }, sk);
    useRelay('open', {}, A);
    useRelay('open', { openMs: 300 }, B).stored.push(newest);
    const pool = new ResilientPool();
    const got = await pool.get(
      [A, B],
      { kinds: [0], authors: [getPublicKey(sk)] },
      { maxWait: 3000 }
    );
    expect(got?.content).toBe('new');
    pool.destroy();
  });

  it('reports the subscription closed once every relay closed or failed', async () => {
    useRelay('closed-req', {}, A);
    useRelay('closed-req', { openMs: 200 }, B);
    const pool = new ResilientPool();
    const closes: { url: string; reason: string }[][] = [];
    await new Promise<void>((resolve) => {
      pool.subscribe(
        [A, B],
        { kinds: [1] },
        {
          onclose: (reasons) => {
            closes.push(reasons as unknown as { url: string; reason: string }[]);
            resolve();
          },
        }
      );
    });
    expect(closes).toHaveLength(1);
    expect(closes[0]!.map((c) => c.url).sort()).toEqual(['wss://a.test/', 'wss://b.test/']);
    pool.destroy();
  });
});
