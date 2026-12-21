/**
 * NIP-07 window.nostr provider for Chrome — runs in the page's main world.
 * The background injects it with scripting.executeScript into documents that may have
 * window.nostr; it is not web-accessible. Firefox does not use this file: there the content
 * script defines window.nostr itself (lib/nip07/firefox-provider.ts).
 * Sends requests via custom event (nip07-request) and receives responses via postMessage,
 * both bridged by the content script.
 * @see https://nips.nostr.com/7
 */
(function () {
  var EVENT_REQ = 'nip07-request';
  var RESPONSE_TYPE = 'nip07-response';
  /** Sent by the extension while it is still working on a request (e.g. the user has not decided yet). */
  var PENDING_TYPE = 'nip07-pending';
  /** Without any sign of life for this long while the page is visible, the request fails. */
  var TIMEOUT_MS = 60000;

  // Only time the page is visible counts towards the timeout. While the page is hidden behind
  // the permission prompt (a tab on Firefox for Android), its timers may be suspended: no
  // sign of life arrives, and an overdue timer would fire the moment the page comes back,
  // just before the answer.
  var visibleMs = 0;
  var visibleSince = document.visibilityState === 'hidden' ? null : Date.now();
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') {
      if (visibleSince !== null) visibleMs += Date.now() - visibleSince;
      visibleSince = null;
    } else if (visibleSince === null) {
      visibleSince = Date.now();
    }
  });
  function visibleNow() {
    return visibleMs + (visibleSince === null ? 0 : Date.now() - visibleSince);
  }

  function send(method, params) {
    var payload = plainCopy(params || []);
    if (!Array.isArray(payload)) return Promise.reject(new Error('Invalid params'));
    return new Promise(function (resolve, reject) {
      var id = Math.random().toString(36).slice(2) + Date.now();
      var timer;
      var armedAt;
      function schedule(ms) {
        clearTimeout(timer);
        timer = setTimeout(check, ms);
      }
      function check() {
        var left = TIMEOUT_MS - (visibleNow() - armedAt);
        if (document.visibilityState === 'hidden' || left > 0) {
          schedule(left > 0 ? left : TIMEOUT_MS);
          return;
        }
        window.removeEventListener('message', onMessage);
        reject(new Error('NIP-07 request timeout'));
      }
      function arm() {
        armedAt = visibleNow();
        schedule(TIMEOUT_MS);
      }
      function onMessage(e) {
        if (e.source !== window) return;
        var type = e.data?.type;
        if (type !== RESPONSE_TYPE && type !== PENDING_TYPE) return;
        var p = e.data.payload;
        if (!p || p.id !== id) return;
        if (type === PENDING_TYPE) {
          arm();
          return;
        }
        clearTimeout(timer);
        window.removeEventListener('message', onMessage);
        if (p.error) reject(new Error(p.error));
        else resolve(p.result);
      }
      arm();
      window.addEventListener('message', onMessage);
      document.dispatchEvent(
        new CustomEvent(EVENT_REQ, {
          detail: { id: id, method: method, params: payload },
        })
      );
    });
  }

  /**
   * A plain JSON copy, made here in the page's own world, or undefined when there is none. The
   * request crosses to the content script as an event detail, which must be cloneable: a Proxy
   * (a Vue reactive or Svelte state object, an Immer draft) or a function-valued property made
   * the clone fail, and the request was dropped without an answer until the 60 s timeout.
   */
  function plainCopy(value) {
    try {
      var json = JSON.stringify(value);
      return json === undefined ? undefined : JSON.parse(json);
    } catch {
      return undefined;
    }
  }

  function isUint(n, max) {
    return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= max;
  }
  // Same checks and messages as lib/nip07/firefox-provider.ts; the background checks again.
  function checkEvent(event) {
    if (!event || typeof event !== 'object') return 'Event must be an object';
    if (!isUint(event.kind, 65535)) return 'Event must have kind (integer 0-65535)';
    if (typeof event.content !== 'string') return 'Event must have content (string)';
    if (
      !Array.isArray(event.tags) ||
      !event.tags.every(function (t) {
        return (
          Array.isArray(t) &&
          t.every(function (v) {
            return typeof v === 'string';
          })
        );
      })
    )
      return 'Event must have tags (array of string arrays)';
    // MAX_CREATED_AT in lib/nip07/event-template.ts: the range a JavaScript Date can hold.
    if (!isUint(event.created_at, 8640000000000))
      return 'Event must have created_at (non-negative integer, Unix seconds)';
    return null;
  }

  window.nostr = {
    getPublicKey: function () {
      return send('getPublicKey', []);
    },
    signEvent: function (event) {
      var copy = plainCopy(event);
      var err = checkEvent(copy);
      if (err) return Promise.reject(new Error(err));
      return send('signEvent', [copy]);
    },
    getRelays: function () {
      return send('getRelays', []);
    },
    nip04: {
      encrypt: function (pubkey, plaintext) {
        return send('nip04_encrypt', [pubkey, plaintext]);
      },
      decrypt: function (pubkey, ciphertext) {
        return send('nip04_decrypt', [pubkey, ciphertext]);
      },
    },
    nip44: {
      encrypt: function (pubkey, plaintext) {
        return send('nip44_encrypt', [pubkey, plaintext]);
      },
      decrypt: function (pubkey, ciphertext) {
        return send('nip44_decrypt', [pubkey, ciphertext]);
      },
    },
  };
})();
