import { describe, expect, it } from 'vitest';
import { claimedUrlMatchesOrigin, describePerm } from './handoff';
import { describeNostrConnectUri } from './nostrconnect';

const PK = 'a'.repeat(64);

describe('describeNostrConnectUri', () => {
  it('unpacks what the link asks for', () => {
    const uri = `nostrconnect://${PK}?relay=wss%3A%2F%2Fr1.example&relay=wss%3A%2F%2Fr2.example&secret=s&name=Some%20App&url=https%3A%2F%2Fapp.example&perms=sign_event%3A1%2Cnip44_encrypt`;
    expect(describeNostrConnectUri(uri)).toEqual({
      clientPubkey: PK,
      relays: ['wss://r1.example', 'wss://r2.example'],
      name: 'Some App',
      url: 'https://app.example',
      perms: ['sign_event:1', 'nip44_encrypt'],
    });
  });

  it('refuses what isValidNostrConnectUri refuses', () => {
    expect(describeNostrConnectUri('https://example.com')).toBeNull();
    expect(describeNostrConnectUri(`nostrconnect://${PK}`)).toBeNull();
  });
});

describe('describePerm', () => {
  it('maps NIP-46 methods to the extension’s method keys', () => {
    expect(describePerm('sign_event:1')).toEqual({ method: 'signEvent:1', kind: 1 });
    expect(describePerm('sign_event')).toEqual({ method: 'signEvent' });
    expect(describePerm('nip44_decrypt')).toEqual({ method: 'nip44_decrypt' });
    expect(describePerm('get_public_key')).toEqual({ method: 'getPublicKey' });
  });

  it('keeps anything else as raw text', () => {
    expect(describePerm('sign_event:99999')).toEqual({ raw: 'sign_event:99999' });
    expect(describePerm('switch_relays')).toEqual({ raw: 'switch_relays' });
    expect(describePerm('constructor')).toEqual({ raw: 'constructor' });
  });
});

describe('claimedUrlMatchesOrigin', () => {
  it('matches the same site, including subdomains', () => {
    expect(claimedUrlMatchesOrigin('https://primal.net', 'https://primal.net')).toBe(true);
    expect(claimedUrlMatchesOrigin('https://app.primal.net/x', 'https://primal.net')).toBe(true);
    expect(claimedUrlMatchesOrigin(undefined, 'https://evil.example')).toBe(true);
  });

  it('flags a site naming another one', () => {
    expect(claimedUrlMatchesOrigin('https://primal.net', 'https://evil.example')).toBe(false);
    expect(claimedUrlMatchesOrigin('not a url', 'https://evil.example')).toBe(false);
    expect(claimedUrlMatchesOrigin('https://example.co.uk', 'https://evil.co.uk')).toBe(false);
    // A parent of the site's host could be a public suffix: no match without a warning.
    for (const [claimed, site] of [
      ['https://github.io', 'https://evil.github.io'],
      ['https://co.uk', 'https://evil.co.uk'],
      ['https://com', 'https://evil.com'],
      ['https://primal.net', 'https://app.primal.net'],
    ] as const) {
      expect(claimedUrlMatchesOrigin(claimed, site)).toBe(false);
    }
  });
});
