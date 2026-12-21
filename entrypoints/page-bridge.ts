/**
 * NIP-07 compliant window.nostr provider.
 *
 * The background decides per document whether the page gets window.nostr (SHOULD_INJECT_NOSTR).
 * No extension file is web-accessible, so a page that does not get window.nostr cannot load or
 * probe one, and a page that does get it never sees a URL unique to this install.
 * - Chrome: the background injects public/nostr-provider.js into this document's main world
 *   (scripting.executeScript) before it answers. The provider sends nip07-request events,
 *   which this script bridges to the background.
 * - Firefox: window.nostr is defined from this script with exportFunction/cloneInto
 *   (lib/nip07/firefox-provider.ts), so no moz-extension:// URL reaches the page.
 *
 * It has no access to chrome.storage: on Chrome the background restricts storage.local to
 * trusted contexts (lib/storage-access.ts). Ask the background for anything stored.
 * @see https://nips.nostr.com/7
 */

import { PendingKeepalive } from '@/lib/keepalive';
import { isValidNostrConnectUri } from '@/lib/nostrconnect';
import { installFirefoxProvider, type FirefoxExportApi } from '@/lib/nip07/firefox-provider';

declare const exportFunction: FirefoxExportApi['exportFunction'];
declare const cloneInto: FirefoxExportApi['cloneInto'];

const EVENT_REQUEST = 'nip07-request';
const EVENT_RESPONSE = 'nip07-response';
/** Tells the page a request is still being worked on; nostr-provider.js re-arms its timeout. */
const EVENT_PENDING = 'nip07-pending';
/** Requests the page may send before the background has answered; more are dropped. */
const MAX_EARLY_REQUESTS = 50;

const METHOD_TO_TYPE: Record<string, string> = {
  getPublicKey: 'NIP07_GET_PUBLIC_KEY',
  signEvent: 'NIP07_SIGN_EVENT',
  getRelays: 'NIP07_GET_RELAYS',
  nip04_encrypt: 'NIP04_ENCRYPT',
  nip04_decrypt: 'NIP04_DECRYPT',
  nip44_encrypt: 'NIP44_ENCRYPT',
  nip44_decrypt: 'NIP44_DECRYPT',
};

type Nip07RequestDetail = { id: string; method: string; params?: unknown[] };

/**
 * False once the extension was reloaded, updated or removed and this script is left behind in
 * the page; it then stops talking to the extension.
 */
function isValid(): boolean {
  try {
    return chrome.runtime?.id != null;
  } catch {
    return false;
  }
}

// An unlisted script, registered as the content script in wxt.config.ts, rather than a WXT
// content script. WXT wraps those in a context that sends a DOM event named after the
// extension id into every page and keeps listening for it; a page could use that event to
// detect the extension, privacy mode or not. Its only use, finding an older copy of this
// script in the same page, does not arise: browsers do not run two copies of a manifest
// content script in one document.
export default defineUnlistedScript({
  async main() {
    // A document served with `CSP: sandbox` has an opaque origin behind an http(s) URL. It
    // must not act as that URL's origin, so it gets nothing (the background checks too).
    if (self.origin !== location.origin) return;

    const useFirefoxProvider =
      import.meta.env.FIREFOX &&
      typeof exportFunction === 'function' &&
      typeof cloneInto === 'function';

    // On Chrome the background injects the provider before it answers, so the provider's
    // first requests can arrive before the answer does. Hold them until then; if the page
    // turns out not to get window.nostr, they are dropped without a reply.
    // The events are held, not their details: reading the detail of an event the page made
    // copies it into this world, which runs the page's getters, and so would tell any page
    // that the extension is there before the background has decided it may know.
    const early: Event[] = [];
    let bridge: ((detail: Nip07RequestDetail) => void) | null = null;
    let decided = false;
    const forward = (e: Event) => {
      const detail = (e as CustomEvent<Nip07RequestDetail>).detail;
      if (bridge && detail?.id && detail.method) bridge(detail);
    };
    const onRequest = (e: Event) => {
      if (bridge) forward(e);
      else if (!decided && early.length < MAX_EARLY_REQUESTS) early.push(e);
    };
    if (!useFirefoxProvider) document.addEventListener(EVENT_REQUEST, onRequest);

    // The background decides from this frame's own URL and origin (sender.url,
    // sender.origin), so nothing about the page's location is sent.
    let res: { inject?: boolean; nostrconnect?: boolean } | undefined;
    try {
      res = await chrome.runtime.sendMessage({ type: 'SHOULD_INJECT_NOSTR' });
    } catch {
      res = undefined;
    }
    decided = true;

    // Only where the handoff is on and the page may see the extension; anything else keeps
    // its normal link behaviour.
    if (res?.nostrconnect === true) {
      document.addEventListener(
        'click',
        (e: MouseEvent) => {
          // Real user gestures only: a page can dispatch a synthetic click on a hidden
          // anchor and would otherwise get a nostrconnect handoff with no interaction.
          if (!e.isTrusted) return;
          const href = (e.target as Element)?.closest?.('a')?.href;
          if (!isValidNostrConnectUri(href)) return;
          e.preventDefault();
          e.stopPropagation();
          void Promise.resolve(
            chrome.runtime.sendMessage({ type: 'OPEN_NOSTRCONNECT_URI', uri: href })
          ).catch(() => {});
        },
        true
      );
    }

    if (res?.inject !== true) {
      early.length = 0;
      document.removeEventListener(EVENT_REQUEST, onRequest);
      return;
    }

    // The background asks whether this document still exists before it drops its requests on
    // a navigation in the tab: a same-document navigation keeps them (Chrome).
    if (!import.meta.env.FIREFOX) {
      chrome.runtime.onMessage.addListener(
        (msg: unknown, _sender: unknown, sendResponse: (reply: unknown) => void) => {
          if ((msg as { type?: unknown } | null)?.type !== 'NIP07_DOCUMENT_PING') return;
          sendResponse({ alive: true });
        }
      );
    }

    // A request may wait on the permission prompt or a slow remote signer for longer than
    // the ~30 s after which the browser stops an idle background, which would lose it.
    // While any request is pending, ping the background and (Chrome) tell the page it is alive.
    const keepalive = new PendingKeepalive({
      ping: () => {
        if (!isValid()) return;
        try {
          void Promise.resolve(chrome.runtime.sendMessage({ type: 'NIP07_KEEPALIVE' })).catch(
            () => {}
          );
        } catch {
          /* extension context gone */
        }
      },
      onTick: (ids) => {
        if (useFirefoxProvider) return;
        for (const id of ids) window.postMessage({ type: EVENT_PENDING, payload: { id } }, '*');
      },
    });

    let nextCallId = 0;
    /**
     * One NIP-07 call to the background: the result, or an Error with the reason. `id` is
     * the page's request id where there is one, so the pending heartbeat names it.
     */
    async function call(
      method: string,
      params: unknown[],
      id = `call-${++nextCallId}`
    ): Promise<unknown> {
      const type = Object.hasOwn(METHOD_TO_TYPE, method) ? METHOD_TO_TYPE[method] : undefined;
      if (!type) throw new Error('Unknown NIP-07 method');
      keepalive.begin(id);
      try {
        const reply = await chrome.runtime.sendMessage({ type, params });
        if (reply?.error) throw new Error(reply.error);
        return reply?.result;
      } finally {
        keepalive.end(id);
      }
    }

    if (useFirefoxProvider) {
      installFirefoxProvider(window as never, call, { exportFunction, cloneInto });
      return;
    }

    bridge = ({ id, method, params }) => {
      const sendResponse = (payload: { id: string; error?: string; result?: unknown }) => {
        if (isValid()) window.postMessage({ type: EVENT_RESPONSE, payload }, '*');
      };
      call(method, params ?? [], id).then(
        (result) => sendResponse({ id, result }),
        (err: unknown) =>
          sendResponse({ id, error: err instanceof Error ? err.message : 'Unknown error' })
      );
    };
    for (const e of early.splice(0)) forward(e);
  },
});
