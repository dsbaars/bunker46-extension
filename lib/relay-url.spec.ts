import { describe, expect, it } from 'vitest';
import { allowedRelayUrls, isAllowedRelayUrl, MAX_RELAYS } from './relay-url';

describe('isAllowedRelayUrl', () => {
  it('accepts wss anywhere and ws on this machine', () => {
    for (const url of [
      'wss://relay.example.com',
      'wss://relay.example.com:7777/path',
      'ws://localhost:7777',
      'ws://127.0.0.1:4869',
      'ws://[::1]:8080',
    ]) {
      expect(isAllowedRelayUrl(url)).toBe(true);
    }
  });

  it('refuses cleartext to other hosts, other schemes and credentials', () => {
    for (const url of [
      'ws://relay.example.com',
      'ws://192.168.1.1:8080',
      'https://relay.example.com',
      'javascript:alert(1)',
      'wss://user:pass@relay.example.com',
      'not a url',
      42,
    ]) {
      expect(isAllowedRelayUrl(url)).toBe(false);
    }
  });
});

describe('allowedRelayUrls', () => {
  it('keeps allowed URLs once, in order, capped', () => {
    expect(
      allowedRelayUrls([
        ' wss://a.example ',
        'ws://b.example',
        'wss://a.example',
        'wss://c.example',
      ])
    ).toEqual(['wss://a.example', 'wss://c.example']);
    const many = Array.from({ length: 20 }, (_, i) => `wss://r${i}.example`);
    expect(allowedRelayUrls(many)).toHaveLength(MAX_RELAYS);
  });
});

describe('allowedRelayUrls and what the pool dials', () => {
  it('refuses URLs the pool would not dial as checked', () => {
    expect(
      allowedRelayUrls([
        'wss:relay.example.com',
        'ws:127.0.0.1:7777',
        'ws:\\\\127.0.0.1:7777',
        'wss://ok.example',
        'ws://127.0.0.1:7777/path',
      ])
    ).toEqual(['wss://ok.example', 'ws://127.0.0.1:7777/path']);
  });
});
