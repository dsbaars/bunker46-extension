import { describe, it, expect } from 'vitest';
import {
  originFromUrl,
  originFromSender,
  isInsecureOrigin,
  isOriginKey,
  legacyHostToOrigin,
  migrateHostKeyedMap,
  migrateHostList,
} from './origin';

describe('originFromSender', () => {
  it('takes the origin from the URL when the browser agrees or says nothing', () => {
    expect(originFromSender({ url: 'https://client.example/app' })).toBe('https://client.example');
    expect(
      originFromSender({ url: 'https://client.example/app', origin: 'https://client.example' })
    ).toBe('https://client.example');
  });

  it('refuses a document whose real origin is opaque or different (CSP sandbox)', () => {
    expect(originFromSender({ url: 'https://client.example/upload', origin: 'null' })).toBeNull();
    expect(
      originFromSender({ url: 'https://client.example/', origin: 'https://other.example' })
    ).toBeNull();
  });

  it('refuses what originFromUrl refuses', () => {
    expect(originFromSender({})).toBeNull();
    expect(originFromSender({ url: 'file:///etc/hosts', origin: 'null' })).toBeNull();
  });
});

describe('originFromUrl', () => {
  it('keeps scheme, host and non-default port, and drops everything else', () => {
    expect(originFromUrl('https://example.com/a/b?c=d#e')).toBe('https://example.com');
    expect(originFromUrl('https://user:pw@example.com/')).toBe('https://example.com');
    expect(originFromUrl('http://127.0.0.1:3000/x')).toBe('http://127.0.0.1:3000');
    expect(originFromUrl('http://localhost:8080')).toBe('http://localhost:8080');
    expect(originFromUrl('https://example.com:443/')).toBe('https://example.com');
    expect(originFromUrl('http://example.com:80/')).toBe('http://example.com');
    expect(originFromUrl('https://EXAMPLE.com')).toBe('https://example.com');
    expect(originFromUrl('https://[::1]:8443/')).toBe('https://[::1]:8443');
  });

  it('distinguishes origins that share a hostname', () => {
    const a = originFromUrl('http://127.0.0.1:3000/');
    const b = originFromUrl('http://127.0.0.1:8080/');
    const c = originFromUrl('https://127.0.0.1:3000/');
    expect(new Set([a, b, c]).size).toBe(3);
  });

  it('refuses opaque origins, other schemes and junk', () => {
    for (const url of [
      'file:///etc/passwd',
      'data:text/html,<p>x</p>',
      'about:blank',
      'blob:https://example.com/uuid',
      'chrome-extension://abcdef/popup.html',
      'moz-extension://abcdef/popup.html',
      'ftp://example.com/',
      'javascript:alert(1)',
      'not a url',
      '',
      undefined,
      null,
      42,
    ]) {
      expect(originFromUrl(url), String(url)).toBe(null);
    }
  });
});

describe('isOriginKey', () => {
  it('accepts only canonical http(s) origins', () => {
    expect(isOriginKey('https://example.com')).toBe(true);
    expect(isOriginKey('http://localhost:5173')).toBe(true);
    for (const key of [
      'example.com',
      'null',
      'https://example.com/',
      'https://Example.com',
      'https://example.com:443',
      '__proto__',
      'constructor',
    ]) {
      expect(isOriginKey(key), key).toBe(false);
    }
  });
});

describe('legacyHostToOrigin', () => {
  it('maps a bare hostname to https on the default port only', () => {
    expect(legacyHostToOrigin('example.com')).toBe('https://example.com');
    expect(legacyHostToOrigin('Example.COM')).toBe('https://example.com');
    expect(legacyHostToOrigin('localhost')).toBe('https://localhost');
    expect(legacyHostToOrigin('127.0.0.1')).toBe('https://127.0.0.1');
    expect(legacyHostToOrigin('[::1]')).toBe('https://[::1]');
  });

  it('refuses anything that carries more than a hostname', () => {
    for (const key of [
      'example.com:8080',
      'example.com/path',
      'user@example.com',
      'https://example.com',
      'exa mple.com',
      '__proto__',
      '',
      '::1',
    ]) {
      expect(legacyHostToOrigin(key), key).toBe(null);
    }
  });
});

describe('migrateHostKeyedMap', () => {
  it('reports no change for a map that is already keyed on origins', () => {
    const map = { 'https://a.com': { getPublicKey: { decision: 'allow' } } };
    const result = migrateHostKeyedMap(map);
    expect(result.changed).toBe(false);
    expect(result.map).toEqual(map);
  });
});

describe('migrateHostList', () => {
  it('returns the same list untouched when nothing needs migrating', () => {
    const list = ['https://b.com', 'https://a.com'];
    expect(migrateHostList(list)).toEqual({ list, changed: false });
  });

  it('collapses duplicates', () => {
    expect(migrateHostList(['https://a.com', 'https://a.com'])).toEqual({
      list: ['https://a.com'],
      changed: true,
    });
  });
});

describe('isInsecureOrigin', () => {
  it('flags plain http on other hosts', () => {
    expect(isInsecureOrigin('http://example.com')).toBe(true);
    expect(isInsecureOrigin('http://192.168.1.10:8080')).toBe(true);
    expect(isInsecureOrigin('http://localhost.example.com')).toBe(true);
  });

  it('treats https and loopback as secure', () => {
    for (const origin of [
      'https://example.com',
      'http://localhost:5173',
      'http://app.localhost',
      'http://127.0.0.1:3000',
      'http://127.1.2.3',
      'http://[::1]:8080',
    ]) {
      expect(isInsecureOrigin(origin)).toBe(false);
    }
  });
});
