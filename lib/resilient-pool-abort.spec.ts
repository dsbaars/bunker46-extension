/**
 * Ending a wait over several relays with one abort signal: a nostrconnect pairing, against
 * nostr-tools' real BunkerSigner and in-memory relays.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import type { Event } from 'nostr-tools/pure';
import { matchFilters, type Filter } from 'nostr-tools/filter';
import { encrypt, getConversationKey } from 'nostr-tools/nip44';
import { BunkerSigner, createNostrConnectURI } from 'nostr-tools/nip46';
import { Nip42ResilientPool } from './nip42-pool';

type ClientMsg = [string, ...unknown[]];

class MemRelay {
  readonly sockets = new Set<MemSocket>();
  openSubs(): number {
    let n = 0;
    for (const s of this.sockets) n += s.subs.size;
    return n;
  }
  handle(socket: MemSocket, msg: ClientMsg): void {
    const [type, ...rest] = msg;
    if (type === 'REQ') {
      const [subId, ...filters] = rest as [string, ...Filter[]];
      socket.subs.set(subId, filters);
      socket.deliver(['EOSE', subId]);
    } else if (type === 'CLOSE') {
      socket.subs.delete(rest[0] as string);
    } else if (type === 'EVENT') {
      const evt = rest[0] as Event;
      socket.deliver(['OK', evt.id, true, '']);
      this.broadcast(evt);
    }
  }
  broadcast(evt: Event): number {
    let n = 0;
    for (const socket of this.sockets)
      for (const [subId, filters] of socket.subs)
        if (matchFilters(filters, evt)) {
          socket.deliver(['EVENT', subId, evt]);
          n++;
        }
    return n;
  }
}

class MemSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static readonly relays = new Map<string, MemRelay>();
  readyState = MemSocket.CONNECTING;
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: ((ev: { code: number; reason: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  readonly subs = new Map<string, Filter[]>();
  private readonly relay: MemRelay;
  constructor(readonly url: string) {
    const relay = MemSocket.relays.get(url);
    if (!relay) throw new Error(`no relay at ${url}`);
    this.relay = relay;
    relay.sockets.add(this);
    setTimeout(() => {
      this.readyState = MemSocket.OPEN;
      this.onopen?.();
    }, 0);
  }
  send(data: string): void {
    setTimeout(() => this.relay.handle(this, JSON.parse(data) as ClientMsg), 0);
  }
  close(): void {
    this.readyState = MemSocket.CLOSED;
    this.relay.sockets.delete(this);
  }
  deliver(msg: unknown[]): void {
    const data = JSON.stringify(msg);
    setTimeout(() => {
      if (this.readyState === MemSocket.OPEN) this.onmessage?.({ data });
    }, 0);
  }
}

const URLS = ['wss://r1.test/', 'wss://r2.test/', 'wss://r3.test/'];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function setup() {
  const relays = URLS.map((u) => {
    const r = new MemRelay();
    MemSocket.relays.set(u, r);
    MemSocket.relays.set(u.replace(/\/$/, ''), r);
    return r;
  });
  vi.stubGlobal('WebSocket', MemSocket);
  const clientSk = generateSecretKey();
  const clientPubkey = getPublicKey(clientSk);
  const secret = 'one-time-secret-abc';
  const uri = createNostrConnectURI({ clientPubkey, relays: URLS, secret, name: 'Bunker46' });
  const pool = new Nip42ResilientPool(clientSk, URLS, { maxWaitForConnection: 10_000 });
  return { relays, clientSk, clientPubkey, secret, uri, pool };
}

/** Someone who learned the URI answers with its secret, on relay `i`. */
function answerWithSecret(relay: MemRelay, clientPubkey: string, secret: string): number {
  const attackerSk = generateSecretKey();
  const key = getConversationKey(attackerSk, clientPubkey);
  const evt = finalizeEvent(
    {
      kind: 24133,
      created_at: Math.floor(Date.now() / 1000),
      tags: [['p', clientPubkey]],
      content: encrypt(JSON.stringify({ id: 'x', result: secret }), key),
    },
    attackerSk
  );
  return relay.broadcast(evt);
}

afterEach(() => {
  MemSocket.relays.clear();
  vi.unstubAllGlobals();
});

describe('aborting a wait over several relays', () => {
  it('closes the subscription on every relay, and nothing answers after that', async () => {
    const { relays, clientSk, clientPubkey, secret, uri, pool } = setup();
    const pairing = new AbortController();
    let settled: 'resolved' | 'rejected' | null = null;
    const done = BunkerSigner.fromURI(clientSk, uri, { pool }, pairing.signal).then(
      () => (settled = 'resolved'),
      () => (settled = 'rejected')
    );
    await wait(30);
    expect(relays.map((r) => r.openSubs())).toEqual([1, 1, 1]);

    pairing.abort();
    await wait(30);
    expect(relays.map((r) => r.openSubs())).toEqual([0, 0, 0]);
    await done;
    expect(settled).toBe('rejected');

    // Whoever learned the URI answers too late: no relay still listens.
    expect(relays.map((r) => answerWithSecret(r, clientPubkey, secret))).toEqual([0, 0, 0]);
    pool.destroy();
  });
});
