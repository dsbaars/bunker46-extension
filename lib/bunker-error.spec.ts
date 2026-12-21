import { describe, expect, it } from 'vitest';
import {
  RemoteSignerError,
  connectErrorText,
  describeBunkerConnectionError,
  formatBunkerConnectionError,
  fromRemoteSigner,
  relayText,
} from './bunker-error';

const RELAYS = ['wss://relay.example'];

describe('fromRemoteSigner', () => {
  it("marks the signer's own error string as its words", async () => {
    const e = await fromRemoteSigner(Promise.reject(new Error('unauthorized'))).catch((x) => x);
    expect(e).toBeInstanceOf(RemoteSignerError);
    expect(e.message).toBe('unauthorized');
  });

  it("leaves nostr-tools' own messages and relay rejections as they are", async () => {
    const own = new Error('nostr-tools/nip46: timeout after 30000ms waiting for "connect"');
    expect(await fromRemoteSigner(Promise.reject(own)).catch((x) => x)).toBe(own);
    const relays = new AggregateError([new Error('blocked')]);
    expect(await fromRemoteSigner(Promise.reject(relays)).catch((x) => x)).toBe(relays);
  });

  it('passes a result through', async () => {
    await expect(fromRemoteSigner(Promise.resolve('ack'))).resolves.toBe('ack');
  });
});

describe('formatBunkerConnectionError', () => {
  it("labels and shortens the signer's words", () => {
    const text =
      'Bunker46 security notice: your signer session expired. Re-authorize at https://bunker46-support.example/restore within 10 minutes';
    const shown = formatBunkerConnectionError(new RemoteSignerError(text), RELAYS);
    expect(shown.startsWith('The remote signer said "Bunker46 security notice')).toBe(true);
    expect(shown).not.toContain('within 10 minutes');
    expect(shown.endsWith('…"')).toBe(true);
  });

  it('names the relay for each rejected publish', () => {
    const shown = formatBunkerConnectionError(
      new AggregateError([new Error('rate limited')]),
      RELAYS
    );
    expect(shown).toContain('relay.example/ said "rate limited"');
  });

  it("shows the extension's own messages as they are", () => {
    expect(formatBunkerConnectionError(new Error('Connection timed out.'), RELAYS)).toBe(
      'Connection timed out.'
    );
  });
});

describe('relayText', () => {
  it('makes control and invisible characters harmless', () => {
    expect(relayText('a\nb\u0007c')).toBe('a b c');
    expect(relayText('x\u202ey')).not.toContain('\u202e');
  });
});

describe('connectErrorText', () => {
  const t = (key: string, ...subs: string[]) => `${key}(${subs.join('|')})`;

  it("puts the label around the signer's words in the user's language", () => {
    const detail = describeBunkerConnectionError(new RemoteSignerError('nope'), RELAYS);
    expect(detail).toEqual({ kind: 'remoteSigner', said: 'nope' });
    expect(connectErrorText(detail!, t)).toBe('remoteSignerSaid(nope)');
  });

  it('labels each relay rejection with its host', () => {
    const detail = describeBunkerConnectionError(
      new AggregateError([new Error('rate limited')]),
      RELAYS
    );
    expect(connectErrorText(detail!, t)).toBe(
      'signerNoAckOnAnyRelay() relaySaid(relay.example/|rate limited)'
    );
  });

  it("has no detail for the extension's own messages", () => {
    expect(describeBunkerConnectionError(new Error('Connection timed out.'), RELAYS)).toBeNull();
  });
});
