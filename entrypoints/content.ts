/**
 * NIP-07 compliant window.nostr provider.
 * Injects the provider script (public/nostr-provider.js) into the page via script.src
 * so it runs in the main world and is not blocked by CSP. This content script (isolated
 * world) bridges nip07-request events to the background via chrome.runtime.
 *
 * It has no access to chrome.storage: on Chrome the background restricts storage.local to
 * trusted contexts (lib/storage-access.ts). Ask the background for anything stored.
 * @see https://nips.nostr.com/7
 */

import { PendingKeepalive } from '@/lib/keepalive';

const EVENT_REQUEST = 'nip07-request';
const _EVENT_RESPONSE = 'nip07-response';
/** Tells the page a request is still being worked on; nostr-provider.js re-arms its timeout. */
const EVENT_PENDING = 'nip07-pending';

const METHOD_TO_TYPE: Record<string, string> = {
  getPublicKey: 'NIP07_GET_PUBLIC_KEY',
  signEvent: 'NIP07_SIGN_EVENT',
  getRelays: 'NIP07_GET_RELAYS',
  nip04_encrypt: 'NIP04_ENCRYPT',
  nip04_decrypt: 'NIP04_DECRYPT',
  nip44_encrypt: 'NIP44_ENCRYPT',
  nip44_decrypt: 'NIP44_DECRYPT',
};

const PROVIDER_SCRIPT_URL = 'nostr-provider.js';
const NOSTRCONNECT_PREFIX = 'nostrconnect:';

export default defineContentScript({
  matches: ['<all_urls>'],
  runAt: 'document_start',
  async main(ctx) {
    // The background decides from this frame's own URL (sender.url), so nothing about the
    // page's location is sent. Only http(s) origins get window.nostr.
    let injectNostr: boolean;
    try {
      const res = await chrome.runtime.sendMessage({ type: 'SHOULD_INJECT_NOSTR' });
      injectNostr = res?.inject === true;
    } catch {
      injectNostr = false;
    }

    document.addEventListener(
      'click',
      (e: MouseEvent) => {
        // Real user gestures only: a page can dispatch a synthetic click on a hidden
        // anchor and would otherwise get a nostrconnect handoff with no interaction.
        if (!e.isTrusted) return;
        const anchor = (e.target as Element)?.closest?.('a');
        if (!anchor?.href) return;
        try {
          if (anchor.href.startsWith(NOSTRCONNECT_PREFIX)) {
            e.preventDefault();
            e.stopPropagation();
            chrome.runtime.sendMessage({ type: 'OPEN_NOSTRCONNECT_URI', uri: anchor.href });
          }
        } catch {
          /* ignore */
        }
      },
      true
    );

    if (injectNostr) {
      // A request may wait on the permission prompt or a slow remote signer for longer than
      // the ~30 s after which the browser stops an idle background, which would lose it.
      // While any request is pending, ping the background and tell the page it is alive.
      const keepalive = new PendingKeepalive({
        ping: () => {
          if (!ctx.isValid) return;
          try {
            void Promise.resolve(chrome.runtime.sendMessage({ type: 'NIP07_KEEPALIVE' })).catch(
              () => {}
            );
          } catch {
            /* extension context gone */
          }
        },
        onTick: (ids) => {
          for (const id of ids) window.postMessage({ type: EVENT_PENDING, payload: { id } }, '*');
        },
      });

      document.addEventListener(EVENT_REQUEST, async (e: Event) => {
        const ev = e as CustomEvent<{ id: string; method: string; params?: unknown[] }>;
        const { id, method, params } = ev.detail ?? {};
        if (!id || !method) return;
        const type = METHOD_TO_TYPE[method];
        function sendResponse(payload: { id: string; error?: string; result?: unknown }) {
          window.postMessage({ type: 'nip07-response', payload }, '*');
        }
        if (!type) {
          sendResponse({ id, error: 'Unknown NIP-07 method' });
          return;
        }
        keepalive.begin(id);
        try {
          const res = await chrome.runtime.sendMessage({
            type,
            params: params ?? [],
          });
          if (!ctx.isValid) return;
          if (res?.error) {
            sendResponse({ id, error: res.error });
          } else {
            sendResponse({ id, result: res?.result });
          }
        } catch (err) {
          if (!ctx.isValid) return;
          sendResponse({
            id,
            error: err instanceof Error ? err.message : 'Unknown error',
          });
        } finally {
          keepalive.end(id);
        }
      });

      const script = document.createElement('script');
      script.src = chrome.runtime.getURL(PROVIDER_SCRIPT_URL);
      script.onload = () => script.remove();
      (document.documentElement || document.head).appendChild(script);
    }
  },
});
