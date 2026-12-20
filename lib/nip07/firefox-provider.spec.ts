import { describe, expect, it, vi } from 'vitest';
import {
  checkEvent,
  copyFromPage,
  installFirefoxProvider,
  type ContentScriptWindow,
  type FirefoxExportApi,
} from './firefox-provider';

type Nostr = {
  getPublicKey: () => Promise<unknown>;
  signEvent: (event: unknown) => Promise<unknown>;
  getRelays: () => Promise<unknown>;
  nip04: { encrypt: (a: unknown, b: unknown) => Promise<unknown> };
  nip44: { decrypt: (a: unknown, b: unknown) => Promise<unknown> };
};

/** A stand-in page compartment: its own Promise and Error, so the test can tell them apart. */
function setup(call = vi.fn().mockResolvedValue('ok')) {
  class PageError extends Error {}
  class PagePromise<T> extends Promise<T> {}
  const win = {
    wrappedJSObject: { Promise: PagePromise, Error: PageError },
  } as unknown as ContentScriptWindow;
  const api: FirefoxExportApi = {
    exportFunction: vi.fn((fn) => fn),
    cloneInto: vi.fn((value) => value),
  };
  installFirefoxProvider(win, call, api);
  const nostr = win.wrappedJSObject.nostr as Nostr;
  return { nostr, call, api, PageError, PagePromise, win };
}

const event = { kind: 1, content: 'hi', tags: [['t', 'x']], created_at: 1 };

describe('installFirefoxProvider', () => {
  it('exports window.nostr into the page with the NIP-07 methods', () => {
    const { nostr, api, win } = setup();
    expect(api.cloneInto).toHaveBeenCalledWith(expect.any(Object), win, { cloneFunctions: true });
    expect(typeof nostr.getPublicKey).toBe('function');
    expect(typeof nostr.signEvent).toBe('function');
    expect(typeof nostr.getRelays).toBe('function');
    expect(typeof nostr.nip04.encrypt).toBe('function');
    expect(typeof nostr.nip44.decrypt).toBe('function');
  });

  it('returns page promises and forwards each call with copied params', async () => {
    const { nostr, call, PagePromise } = setup();
    const p = nostr.nip04.encrypt('ab'.repeat(32), 'hello');
    expect(p).toBeInstanceOf(PagePromise);
    await expect(p).resolves.toBe('ok');
    expect(call).toHaveBeenCalledWith('nip04_encrypt', ['ab'.repeat(32), 'hello']);
  });

  it('clones object results into the page', async () => {
    const signed = { ...event, id: 'i', sig: 's', pubkey: 'p' };
    const { nostr, api, win } = setup(vi.fn().mockResolvedValue(signed));
    await expect(nostr.signEvent(event)).resolves.toEqual(signed);
    expect(api.cloneInto).toHaveBeenCalledWith(signed, win);
  });

  it('sends a JSON copy of the event, not the page object', async () => {
    const { nostr, call } = setup();
    const pageEvent = { ...event, extra: () => 1 };
    await nostr.signEvent(pageEvent);
    const sent = call.mock.calls[0]![1][0];
    expect(sent).toEqual(event);
    expect(sent).not.toBe(pageEvent);
  });

  it('rejects an invalid event with a page Error and does not call the background', async () => {
    const { nostr, call, PageError } = setup();
    await expect(nostr.signEvent(null)).rejects.toBeInstanceOf(PageError);
    await expect(nostr.signEvent({ ...event, kind: '1' })).rejects.toThrow(
      'Event must have kind (integer 0-65535)'
    );
    expect(call).not.toHaveBeenCalled();
  });

  it('turns a background error into a page Error with the same message', async () => {
    const { nostr, PageError } = setup(vi.fn().mockRejectedValue(new Error('Permission denied')));
    const err = await nostr.getPublicKey().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PageError);
    expect((err as Error).message).toBe('Permission denied');
  });
});

describe('checkEvent', () => {
  it('matches the checks of nostr-provider.js', () => {
    expect(checkEvent(event)).toBeNull();
    expect(checkEvent(undefined)).toBe('Event must be an object');
    expect(checkEvent({ ...event, content: 1 })).toBe('Event must have content (string)');
    expect(checkEvent({ ...event, tags: {} })).toBe(
      'Event must have tags (array of string arrays)'
    );
    expect(checkEvent({ ...event, created_at: '1' })).toBe(
      'Event must have created_at (non-negative integer, Unix seconds)'
    );
    expect(checkEvent({ ...event, kind: 65536 })).toBe('Event must have kind (integer 0-65535)');
    expect(checkEvent({ ...event, tags: [['t', 1]] })).toBe(
      'Event must have tags (array of string arrays)'
    );
  });
});

describe('copyFromPage', () => {
  it('keeps JSON data and drops the rest', () => {
    expect(copyFromPage('x')).toBe('x');
    expect(copyFromPage(undefined)).toBeUndefined();
    expect(copyFromPage({ a: [1, 'b'], f: () => 1 })).toEqual({ a: [1, 'b'] });
  });
});
