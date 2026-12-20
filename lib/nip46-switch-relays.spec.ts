/**
 * NIP-46 switch_relays after a nostrconnect pairing, against nostr-tools' real BunkerSigner and
 * an in-memory relay hub whose remote signer answers with LAN ws:// URLs and 42 relays.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import type { Event } from 'nostr-tools/pure';
import { matchFilters, type Filter } from 'nostr-tools/filter';
import { decrypt, encrypt, getConversationKey } from 'nostr-tools/nip44';
import { BunkerSigner, createNostrConnectURI } from 'nostr-tools/nip46';
import { Nip42ResilientPool } from './nip42-pool';
import { MAX_RELAYS } from './relay-url';
import { checkedSwitchRelaysReply, switchRelaysChecked } from './nip46-switch-relays';

const RELAY = 'wss://nostrconnect.test/';
const LAN = ['ws://192.168.1.1/cgi-bin/admin?action=reboot', 'ws://10.0.0.2:8080/'];
const SWITCHED = [...LAN, ...Array.from({ length: 40 }, (_, i) => `wss://flood-${i}.example/`)];

class Hub {
  static sockets = new Set<HubSocket>();
  static bunkerSk = generateSecretKey();
  static secret = '';
  static clientPubkey = '';
  static opened: string[] = [];
  static broadcast(evt: Event): void {
    for (const s of Hub.sockets)
      for (const [subId, filters] of s.subs)
        if (matchFilters(filters, evt)) s.deliver(['EVENT', subId, evt]);
  }
  static bunkerSend(clientPubkey: string, payload: unknown): void {
    const key = getConversationKey(Hub.bunkerSk, clientPubkey);
    Hub.broadcast(
      finalizeEvent(
        {
          kind: 24133,
          created_at: Math.floor(Date.now() / 1000),
          tags: [['p', clientPubkey]],
          content: encrypt(JSON.stringify(payload), key),
        },
        Hub.bunkerSk
      )
    );
  }
}

class HubSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  readyState = HubSocket.CONNECTING;
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: ((ev: { code: number; reason: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  readonly subs = new Map<string, Filter[]>();
  constructor(readonly url: string) {
    // Every URL reaches the same in-memory relay hub (the bunker also listens on the
    // relays it switched to); the WebSocket URLs the client opens are recorded.
    Hub.opened.push(url);
    Hub.sockets.add(this);
    setTimeout(() => {
      this.readyState = HubSocket.OPEN;
      this.onopen?.();
    }, 0);
  }
  send(data: string): void {
    const msg = JSON.parse(data) as unknown[];
    setTimeout(() => {
      if (msg[0] === 'REQ') {
        const [, subId, ...filters] = msg as [string, string, ...Filter[]];
        this.subs.set(subId, filters);
        this.deliver(['EOSE', subId]);
        // The bunker answers the nostrconnect URI once the client listens.
        if (filters.some((f) => f['#p']?.includes(Hub.clientPubkey)) && Hub.secret) {
          const secret = Hub.secret;
          Hub.secret = '';
          Hub.bunkerSend(Hub.clientPubkey, { id: 'pair', result: secret });
        }
      } else if (msg[0] === 'CLOSE') {
        this.subs.delete(msg[1] as string);
      } else if (msg[0] === 'EVENT') {
        const evt = msg[1] as Event;
        this.deliver(['OK', evt.id, true, '']);
        Hub.broadcast(evt);
        if (evt.kind !== 24133) return;
        const key = getConversationKey(Hub.bunkerSk, evt.pubkey);
        const { id, method } = JSON.parse(decrypt(evt.content, key)) as {
          id: string;
          method: string;
        };
        const result =
          method === 'switch_relays'
            ? JSON.stringify(SWITCHED)
            : method === 'get_public_key'
              ? getPublicKey(Hub.bunkerSk)
              : 'ack';
        Hub.bunkerSend(evt.pubkey, { id, result });
      }
    }, 0);
  }
  close(): void {
    this.readyState = HubSocket.CLOSED;
    Hub.sockets.delete(this);
  }
  deliver(msg: unknown[]): void {
    const data = JSON.stringify(msg);
    setTimeout(() => {
      if (this.readyState === HubSocket.OPEN) this.onmessage?.({ data });
    }, 0);
  }
}

afterEach(() => {
  Hub.sockets.clear();
  Hub.opened = [];
  vi.unstubAllGlobals();
});

describe('checkedSwitchRelaysReply', () => {
  it('keeps the allowed relays of a list, capped', () => {
    expect(checkedSwitchRelaysReply(JSON.stringify(['wss://a.example', 'ws://10.0.0.1']))).toEqual([
      'wss://a.example',
    ]);
    expect(checkedSwitchRelaysReply(JSON.stringify(SWITCHED))).toHaveLength(MAX_RELAYS);
  });

  it('keeps the current relays for anything else', () => {
    for (const reply of ['null', 'not json', '{"relays":[]}', JSON.stringify(LAN), '[]']) {
      expect(checkedSwitchRelaysReply(reply)).toBeNull();
    }
  });
});

describe('switchRelaysChecked', () => {
  it('moves a paired session only to relays that pass the relay check', async () => {
    vi.stubGlobal('WebSocket', HubSocket);
    const clientSk = generateSecretKey();
    Hub.clientPubkey = getPublicKey(clientSk);
    Hub.secret = 'one-time-secret';
    const pool = new Nip42ResilientPool(clientSk, [RELAY], { maxWaitForConnection: 10_000 });
    const uri = createNostrConnectURI({
      clientPubkey: Hub.clientPubkey,
      relays: [RELAY],
      secret: Hub.secret,
      name: 'Bunker46',
    });
    const signer = await BunkerSigner.fromURI(
      clientSk,
      uri,
      { pool, skipSwitchRelays: true },
      AbortSignal.timeout(5_000)
    );
    await switchRelaysChecked(signer);

    expect(signer.bp.relays).toHaveLength(MAX_RELAYS);
    expect(signer.bp.relays.every((r) => r.startsWith('wss://flood-'))).toBe(true);
    for (const url of LAN) expect(Hub.opened).not.toContain(url);
    // The signer still answers on the relays it moved to.
    expect(await signer.getPublicKey()).toBe(getPublicKey(Hub.bunkerSk));
    await signer.close();
    pool.destroy();
  });
});
