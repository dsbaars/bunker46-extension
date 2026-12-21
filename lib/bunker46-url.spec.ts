import { afterEach, describe, expect, it } from 'vitest';
import { setLocalNetworkCleartextAllowed } from './local-network';
import { normalizeBunker46BaseUrl } from './bunker46-url';

describe('normalizeBunker46BaseUrl', () => {
  it('accepts https, and http on this machine, without query, hash or trailing slash', () => {
    expect(normalizeBunker46BaseUrl(' https://bunker.example.com/app/?x=1#y ')).toBe(
      'https://bunker.example.com/app'
    );
    expect(normalizeBunker46BaseUrl('http://localhost:5173/')).toBe('http://localhost:5173');
    expect(normalizeBunker46BaseUrl('http://127.0.0.1:8080')).toBe('http://127.0.0.1:8080');
  });

  it('refuses anything else, including no value at all', () => {
    for (const value of [
      undefined,
      '',
      'http://bunker.example.com',
      'javascript:alert(1)',
      'data:text/html,x',
      'https://user:pw@bunker.example.com',
      'bunker.example.com',
    ]) {
      expect(normalizeBunker46BaseUrl(value)).toBeNull();
    }
  });
});

describe('normalizeBunker46BaseUrl on the local network', () => {
  afterEach(() => setLocalNetworkCleartextAllowed(false));

  it('accepts http to the local network only once the user allows it', () => {
    expect(normalizeBunker46BaseUrl('http://192.168.1.20:3000')).toBeNull();
    setLocalNetworkCleartextAllowed(true);
    expect(normalizeBunker46BaseUrl('http://192.168.1.20:3000/')).toBe('http://192.168.1.20:3000');
    expect(normalizeBunker46BaseUrl('http://bunker46.local')).toBe('http://bunker46.local');
    expect(normalizeBunker46BaseUrl('http://bunker.example.com')).toBeNull();
  });
});
