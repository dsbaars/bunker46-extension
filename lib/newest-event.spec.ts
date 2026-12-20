import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Event, Filter } from 'nostr-tools';
import type { SubscribeManyParams } from 'nostr-tools/abstract-pool';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { matchFilters } from 'nostr-tools/filter';
import { Nip42ResilientPool } from './nip42-pool';
import { newestEventWithin } from './newest-event';

const event = (created_at: number, id: string): Event =>
  ({ id, created_at, kind: 10002, pubkey: 'p', tags: [], content: '', sig: 's' }) as Event;

/** A pool whose subscription the test drives by hand. */
function fakePool() {
  const state = { params: null as SubscribeManyParams | null, closed: false };
  return {
    state,
    pool: {
      subscribe(_relays: string[], _filter: Filter, params: SubscribeManyParams) {
        state.params = params;
        return { close: () => void (state.closed = true) };
      },
    },
  };
}

describe('newestEventWithin', () => {
  afterEach(() => vi.useRealTimers());

  it('keeps the newest event, and the lower id on a tie', async () => {
    const { pool, state } = fakePool();
    const result = newestEventWithin(pool, ['wss://a'], {}, 8_000);
    state.params!.onevent!(event(10, 'b'));
    state.params!.onevent!(event(12, 'z'));
    state.params!.onevent!(event(12, 'c'));
    state.params!.onevent!(event(11, 'a'));
    state.params!.oneose!();
    expect(await result).toEqual(event(12, 'c'));
    expect(state.closed).toBe(true);
  });

  it('answers at the deadline with what arrived, when a relay never finishes', async () => {
    vi.useFakeTimers();
    const { pool, state } = fakePool();
    const result = newestEventWithin(pool, ['wss://fast', 'wss://silent'], {}, 8_000);
    state.params!.onevent!(event(5, 'x'));
    vi.advanceTimersByTime(8_000);
    expect(await result).toEqual(event(5, 'x'));
    expect(state.closed).toBe(true);
  });

  it('answers null when nothing arrived', async () => {
    const { pool, state } = fakePool();
    const result = newestEventWithin(pool, ['wss://a'], {}, 8_000);
    state.params!.onclose!([{ url: 'wss://a', reason: 'closed' }]);
    expect(await result).toBeNull();
  });
});

// The kind-0 and NIP-65 lookups' setup: real pool, in-memory relays, fake time.
type Mode = 'open' | 'silent-req';

class FakeRelay {
  readonly stored: Event[] = [];
  constructor(
    readonly mode: Mode,
    readonly openMs: number
  ) {}
  handle(socket: FakeSocket, msg: unknown[]): void {
    const [type, ...rest] = msg as [string, ...unknown[]];
    if (type !== 'REQ') return;
    const [subId, ...filters] = rest as [string, ...Filter[]];
    if (this.mode === 'silent-req') return;
    for (const evt of this.stored) {
      if (matchFilters(filters, evt)) socket.deliver(['EVENT', subId, evt]);
    }
    socket.deliver(['EOSE', subId]);
  }
}

class FakeSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static readonly relays = new Map<string, FakeRelay>();
  readyState = FakeSocket.CONNECTING;
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: ((ev: { code: number; reason: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  private readonly relay: FakeRelay;
  constructor(readonly url: string) {
    const relay = FakeSocket.relays.get(url);
    if (!relay) throw new Error(`no fake relay at ${url}`);
    this.relay = relay;
    setTimeout(() => {
      if (this.readyState !== FakeSocket.CONNECTING) return;
      this.readyState = FakeSocket.OPEN;
      this.onopen?.();
    }, relay.openMs);
  }
  send(data: string): void {
    setTimeout(() => this.relay.handle(this, JSON.parse(data) as unknown[]), 0);
  }
  close(): void {
    this.readyState = FakeSocket.CLOSED;
  }
  deliver(msg: unknown[]): void {
    const data = JSON.stringify(msg);
    setTimeout(() => {
      if (this.readyState === FakeSocket.OPEN) this.onmessage?.({ data });
    }, 0);
  }
}

function useRelay(url: string, mode: Mode, openMs: number): FakeRelay {
  const relay = new FakeRelay(mode, openMs);
  FakeSocket.relays.set(url, relay);
  vi.stubGlobal('WebSocket', FakeSocket);
  return relay;
}

/** Advance fake time until `p` settles (or `limitMs`); returns 'ok:<content>' or the error. */
async function settle(p: Promise<Event | null>, limitMs: number): Promise<string> {
  let out: string | null = null;
  void p.then(
    (e) => (out = `ok:${e?.content ?? 'null'}`),
    (e: Error) => (out = `err:${e.message}`)
  );
  for (let t = 0; out === null && t <= limitMs; t += 50) await vi.advanceTimersByTimeAsync(50);
  return out ?? 'pending';
}

const HONEST = 'wss://honest.test/';
const LATE = 'wss://late.test/';

describe('newestEventWithin with a relay that connects late and never answers', () => {
  afterEach(() => {
    FakeSocket.relays.clear();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const sk = generateSecretKey();
  const author = getPublicKey(sk);
  const kind0 = finalizeEvent({ kind: 0, created_at: 100, tags: [], content: 'profile' }, sk);

  for (const openMs of [2_500, 3_900, 6_500]) {
    it(`still answers with the other relay's event (handshake at ${openMs} ms)`, async () => {
      vi.useFakeTimers();
      useRelay(HONEST, 'open', 0).stored.push(kind0);
      useRelay(LATE, 'silent-req', openMs);
      const pool = new Nip42ResilientPool(generateSecretKey(), [], {
        maxWaitForConnection: 4_000,
      });
      const r = await settle(
        newestEventWithin(pool, [HONEST, LATE], { kinds: [0], authors: [author] }, 8_000),
        9_000
      );
      pool.destroy();
      expect(r).toBe('ok:profile');
    });
  }
});
