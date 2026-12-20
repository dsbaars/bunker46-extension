/**
 * window.nostr on Firefox, defined from the content script.
 *
 * A provider script loaded by URL (a web-accessible resource) shows its
 * moz-extension://<uuid>/ URL to the page. The URL appears in Error stacks whenever page code
 * runs below a provider frame, for example in a rejected promise or in a getter on the event.
 * The UUID is random per install and the same on every site, so any site can use it to
 * recognise the user.
 *
 * Here the functions stay in the content script and are exported into the page with
 * exportFunction/cloneInto. Promises and errors are made with the page's own constructors.
 * Firefox leaves the content script's frames out of the stacks the page can read. Arguments
 * arrive as Xray wrappers, which expose plain data properties but no getters, so no page
 * code runs while the arguments are copied.
 * @see https://nips.nostr.com/7
 */

import { isValidKind } from './event-template';

/** Firefox's content-script helpers for sharing functions and objects with the page. */
export type FirefoxExportApi = {
  exportFunction: <F extends (...args: never[]) => unknown>(fn: F, target: object) => F;
  cloneInto: <T>(value: T, target: object, options?: { cloneFunctions?: boolean }) => T;
};

/** Sends one NIP-07 call to the background. Resolves with the result or rejects with an Error. */
export type Nip07Call = (method: string, params: unknown[]) => Promise<unknown>;

/** The content script's `window`, with the page's own objects behind `wrappedJSObject`. */
export type ContentScriptWindow = {
  wrappedJSObject: { Promise: PromiseConstructor; Error: ErrorConstructor; nostr?: unknown };
};

/** The same checks, with the same messages, as public/nostr-provider.js. */
export function checkEvent(event: unknown): string | null {
  if (!event || typeof event !== 'object') return 'Event must be an object';
  const e = event as Record<string, unknown>;
  if (!isValidKind(e.kind)) return 'Event must have kind (integer 0-65535)';
  if (typeof e.content !== 'string') return 'Event must have content (string)';
  if (
    !Array.isArray(e.tags) ||
    !e.tags.every((t) => Array.isArray(t) && t.every((v) => typeof v === 'string'))
  )
    return 'Event must have tags (array of string arrays)';
  if (!Number.isSafeInteger(e.created_at) || (e.created_at as number) < 0)
    return 'Event must have created_at (non-negative integer)';
  return null;
}

/**
 * A plain content-script copy of a value from the page: JSON data only. This is what the
 * message to the background would carry anyway.
 */
export function copyFromPage(value: unknown): unknown {
  const json = JSON.stringify(value);
  return json === undefined ? undefined : JSON.parse(json);
}

/** Define `window.nostr` in the page behind `win`, answering every call through `call`. */
export function installFirefoxProvider(
  win: ContentScriptWindow,
  call: Nip07Call,
  api: FirefoxExportApi
): void {
  const page = win.wrappedJSObject;

  const toPage = (value: unknown): unknown =>
    value !== null && typeof value === 'object' ? api.cloneInto(value, win) : value;

  const pagePromise = (work: () => Promise<unknown>): Promise<unknown> =>
    new page.Promise(
      api.exportFunction((resolve: (value: unknown) => void, reject: (reason: unknown) => void) => {
        work().then(
          (result) => resolve(toPage(result)),
          (err: unknown) => reject(new page.Error(err instanceof Error ? err.message : String(err)))
        );
      }, win)
    );

  const send = (method: string, params: unknown[]) =>
    pagePromise(async () => {
      let copied: unknown[];
      try {
        copied = params.map(copyFromPage);
      } catch {
        throw new Error('Invalid arguments');
      }
      return call(method, copied);
    });

  const nostr = {
    getPublicKey: () => send('getPublicKey', []),
    signEvent: (event: unknown) =>
      pagePromise(async () => {
        let copy: unknown;
        try {
          copy = copyFromPage(event);
        } catch {
          throw new Error('Event must be an object');
        }
        const err = checkEvent(copy);
        if (err) throw new Error(err);
        return call('signEvent', [copy]);
      }),
    getRelays: () => send('getRelays', []),
    nip04: {
      encrypt: (pubkey: unknown, plaintext: unknown) => send('nip04_encrypt', [pubkey, plaintext]),
      decrypt: (pubkey: unknown, ciphertext: unknown) =>
        send('nip04_decrypt', [pubkey, ciphertext]),
    },
    nip44: {
      encrypt: (pubkey: unknown, plaintext: unknown) => send('nip44_encrypt', [pubkey, plaintext]),
      decrypt: (pubkey: unknown, ciphertext: unknown) =>
        send('nip44_decrypt', [pubkey, ciphertext]),
    },
  };

  page.nostr = api.cloneInto(nostr, win, { cloneFunctions: true });
}
