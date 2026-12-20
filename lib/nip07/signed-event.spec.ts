import { describe, expect, it } from 'vitest';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools';
import { checkSignedEvent } from './signed-event';

const sk = generateSecretKey();
const pubkey = getPublicKey(sk);
const template = { kind: 1, created_at: 1700000000, content: 'hi', tags: [['t', 'x']] };

describe('checkSignedEvent', () => {
  it('passes a valid signature by the identity over exactly the template', () => {
    const signed = finalizeEvent({ ...template, tags: [['t', 'x']] }, sk);
    expect(checkSignedEvent(signed, template, pubkey)).toEqual({
      ...template,
      pubkey,
      id: signed.id,
      sig: signed.sig,
    });
  });

  it('drops anything beyond the NIP-01 fields', () => {
    const signed = { ...finalizeEvent({ ...template }, sk), extra: 'x' };
    expect(checkSignedEvent(signed, template, pubkey)).not.toHaveProperty('extra');
  });

  it('refuses an event signed by another key', () => {
    const other = finalizeEvent({ ...template }, generateSecretKey());
    expect(checkSignedEvent(other, template, pubkey)).toBeNull();
    expect(checkSignedEvent({ ...other, pubkey }, template, pubkey)).toBeNull();
  });

  it('refuses an event that differs from the template', () => {
    for (const changed of [
      { ...template, content: 'changed' },
      { ...template, kind: 7 },
      { ...template, created_at: 1 },
      { ...template, tags: [['t', 'y']] },
      {
        ...template,
        tags: [
          ['t', 'x'],
          ['client', 'x'],
        ],
      },
    ]) {
      expect(checkSignedEvent(finalizeEvent(changed, sk), template, pubkey)).toBeNull();
    }
  });

  it('refuses a tampered signature and non-events', () => {
    const signed = finalizeEvent({ ...template }, sk);
    expect(checkSignedEvent({ ...signed, sig: '00'.repeat(64) }, template, pubkey)).toBeNull();
    expect(checkSignedEvent(null, template, pubkey)).toBeNull();
    expect(checkSignedEvent('event', template, pubkey)).toBeNull();
  });
});
