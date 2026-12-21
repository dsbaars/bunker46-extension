import { afterEach, describe, expect, it } from 'vitest';
import {
  isLocalNetworkHost,
  isLoopbackHost,
  mayUseCleartext,
  setLocalNetworkCleartextAllowed,
} from './local-network';

const host = (url: string) => new URL(url).hostname;

describe('isLocalNetworkHost', () => {
  it('knows private and link-local addresses, local names and names without a dot', () => {
    for (const url of [
      'ws://10.0.0.2',
      'ws://172.16.0.1',
      'ws://172.31.255.255',
      'ws://192.168.1.10:4869',
      'ws://169.254.1.1',
      'ws://[fd12:3456::1]',
      'ws://[fe80::1]',
      'ws://bunker.local',
      'ws://nas.lan',
      'ws://relay.home.arpa',
      'ws://box.internal',
      'ws://nas:7777',
      // Absolute names, with the dot at the end the URL parser keeps.
      'ws://bunker.local.',
      'ws://nas.lan.',
      'ws://relay.home.arpa.',
      'ws://box.internal.',
    ]) {
      expect(isLocalNetworkHost(host(url)), url).toBe(true);
    }
  });

  it('refuses public addresses and names', () => {
    for (const url of [
      'ws://8.8.8.8',
      'ws://172.32.0.1',
      'ws://192.169.0.1',
      'ws://relay.example.com',
      'ws://[2001:db8::1]',
      'ws://local.example.com',
    ]) {
      expect(isLocalNetworkHost(host(url)), url).toBe(false);
    }
  });
});

describe('mayUseCleartext', () => {
  afterEach(() => setLocalNetworkCleartextAllowed(false));

  it('allows only this computer until the user allows the local network', () => {
    expect(isLoopbackHost(host('ws://127.0.0.1'))).toBe(true);
    expect(isLoopbackHost(host('ws://localhost.:7777'))).toBe(true);
    expect(mayUseCleartext(host('ws://localhost:7777'))).toBe(true);
    expect(mayUseCleartext(host('ws://192.168.1.10'))).toBe(false);
    setLocalNetworkCleartextAllowed(true);
    expect(mayUseCleartext(host('ws://192.168.1.10'))).toBe(true);
    expect(mayUseCleartext(host('ws://relay.example.com'))).toBe(false);
  });
});
