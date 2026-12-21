# Bunker46 Extension — Security Assessment

**Assessors:** Shannon (autonomous AI pentesting agent), rounds 1–2; Claude Code (multi-agent review), round 3
**Scope:** TypeScript WXT browser extension codebase
**Method:** Static analysis plus dynamic tests of the built extension in headless Chromium and
Firefox against a local fake relay and bunker; no live exploitation of real services.

**Originally assessed at:** `dce17d6`
**Last verified against:** `bd49111`

> **How to read this document.** Steps 1–2 describe the extension as it stands. Step 3 lists the
> findings that are still open, and "Resolved in round 3" lists what the third round fixed. Step 4
> records what was reviewed and found clean, so a later round does not repeat the work. Findings
> resolved in earlier rounds were removed and the open ones renumbered, so finding IDs do not
> carry across revisions of this document.
>
> Three review rounds have been done:
>
> - Round 1 at `dce17d6`.
> - Round 2 on the surface added since: multi-profile, prompt grouping, NIP-42 relay
>   authentication, per-kind `signEvent` permissions, kind-0 metadata, the options page.
> - Round 3 reviewed the whole surface at `856caff`. It produced 59 findings, and three
>   independent verifiers checked them: all 59 against the code, and 45 also by reproducing
>   them and by weighing their impact. 54 were confirmed and 5 refuted. Separate checks covered content-script access to `storage.local`, and login kinds
>   (22242, 27235, 24242) under "Allow Always", which turned out to be intended behaviour with an
>   information gap. PR #27 fixed the confirmed findings (main up to `df9c0eb`), apart from one
>   that is not a finding: the NIP-46 secret in a screenshot fixture belongs to a test-only
>   account (Step 4). On `df9c0eb`,
>   two gap hunts covered private windows and the Firefox event-page lifecycle (8 confirmed, 2
>   refuted), and a check of every fix found 40 fixed, 4 accepted by design, 9 partly fixed and 1
>   not fixed, and confirmed 6 new findings. A completeness review then named five untested
>   areas: detecting the extension with privacy mode on, linking browsing contexts, where the
>   extension connects, the security labels in every locale, and the Firefox provider. Hunts on
>   those confirmed 16 findings (two of them the same issue) and refuted 4. PR #30 fixed every
>   confirmed finding and every partial fix from these passes (main `6ab8c69`), apart from the
>   residuals in Step 3. PR #31 then added an opt-in setting for unencrypted connections to the
>   user's own network, and fixed one more gap found while this document was rewritten (main
>   `bd49111`).
>
> When changing security-relevant code, update this file and bump "Last verified against".

**Threat model.** Attackers are: any web page (including frames, sandboxed or opaque documents,
popups, private windows and Firefox containers); a malicious relay; a network attacker on
`ws://` or `http://`; an attacker-supplied `bunker://` or `nostrconnect:` URI; another extension;
a local attacker with access to the profile files (accepted risk); and the supply chain.

**Severity.** Critical: signatures, decryptions, the pubkey or the client secret without approval.
High: a prompt or origin-scope bypass, the client secret reachable from web content, or code
execution in an extension page. Medium: needs a privileged position or unusual interaction, or a
meaningful privacy leak (identity linkage, linking private sessions or containers, detecting the
extension where the README says it cannot be detected). Low: defence in depth, robustness, minor
leaks, a page DoS-ing the extension. Info: hardening.

---

## Step 1: Extension Architecture Analysis

### 1.1 Configuration and Manifest

**`wxt.config.ts`:**

- **Permissions:** `['storage', 'tabs']` on Firefox; `['storage', 'tabs', 'windows', 'scripting']`
  plus `host_permissions: ['<all_urls>']` elsewhere
  ([wxt.config.ts:57-59](../wxt.config.ts#L57-L59)). `scripting` and the host access let the
  background inject the NIP-07 provider into a page's main world on Chrome. `windows` backs the
  prompt and handoff popup windows, the check for the tab the user is looking at, and a private
  window for a private handoff. Where that API is missing (Firefox for Android) prompts open as
  tabs ([prompt-surface.ts](../lib/prompt-surface.ts)).
- **Content script:** `entrypoints/page-bridge.ts` is an unlisted script, not a WXT content
  script. A `build:manifestGenerated` hook adds it to the manifest: `<all_urls>`, top frames
  only, `document_start` ([wxt.config.ts:10-17](../wxt.config.ts#L10-L17)). It has no WXT
  content-script context, so WXT sends no DOM event or window message into pages.
- **Web-accessible resources:** none ([wxt.config.ts:53-56](../wxt.config.ts#L53-L56)).
- **CSP:** `extension_pages: "script-src 'self'; object-src 'self'; img-src 'self' data:"` on both
  browsers ([wxt.config.ts:66-68](../wxt.config.ts#L66-L68)). No `connect-src`, because the
  background needs its relay sockets. No `upgrade-insecure-requests`: on Firefox it turned
  `ws://localhost` relays into `wss://`.
- **Firefox:** gecko id `@bunker46-extension`, `data_collection_permissions: required: ['none']`,
  `gecko_android.strict_min_version: '142.0'`.
- **Build:** `modulePreload: false`; the Firefox sources zip leaves out `docs/`, `e2e/`,
  `scripts/` and local test output ([wxt.config.ts:36-45](../wxt.config.ts#L36-L45)). Dev server
  on port 3456 (dev only).

**Effective manifests (`.output/chrome-mv3`, `.output/firefox-mv3`):**

- `content_scripts`: one entry, `page-bridge.js`, `matches: ['<all_urls>']`,
  `run_at: 'document_start'`. No `all_frames`, `match_about_blank` or
  `match_origin_as_fallback`.
- No `web_accessible_resources`, no `externally_connectable`, no `incognito` key. Both browsers
  run the extension in private windows only when the user allows it, and then with one background
  for normal and private windows (Chrome's default spanning mode; Firefox has no other).
- Background: `service_worker: background.js` on Chrome, `scripts: [background.js]` (a
  non-persistent event page) on Firefox.

### 1.2 Entrypoints Map

| Entrypoint     | Path                         | Role                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| -------------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Background     | `entrypoints/background.ts`  | Service worker (Chrome) or event page (Firefox): profiles, sessions, the NIP-46 signer, the permission queue and checks, provider injection, the handoff, badges, relay probes, the message router. Listeners are registered at module load; `defineBackground()` restricts `storage.local`, then runs migrations, reads the local-network setting and loads the active profile behind `startupDone`, which the message listener awaits ([background.ts:2436-2458](../entrypoints/background.ts#L2436-L2458)). |
| Content script | `entrypoints/page-bridge.ts` | `defineUnlistedScript`, registered by the build hook. Returns at once for an opaque origin. Asks `SHOULD_INJECT_NOSTR` (no location sent). Chrome: holds early `nip07-request` events unread, then bridges them to the background. Firefox: defines `window.nostr` itself. Handles trusted `nostrconnect:` clicks where allowed.                                                                                                                                                                               |
| Page provider  | `public/nostr-provider.js`   | Chrome only. Injected by the background with `scripting.executeScript` into the main world of exactly the asking document. Defines `window.nostr`, copies arguments to plain JSON, checks events, and talks to the content script by `CustomEvent` and `window.postMessage`.                                                                                                                                                                                                                                   |
| Popup UI       | `entrypoints/popup/`         | Vue 3: connection, profiles, permissions, relay settings. Reads and writes setting keys in `storage.local` and sends privileged messages, with the profile id it shows for permission, whitelist and logout changes.                                                                                                                                                                                                                                                                                           |
| Options page   | `entrypoints/options/`       | Full-tab mount of the popup's `App.vue`. Same trust level as the popup.                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Prompt UI      | `entrypoints/prompt/`        | Vue 3: permission prompt for a group of requests. Its URL holds only a random prompt id (and `surface=tab` in tab mode); it gets the origin, method, kind, requests, identity and policy from `GET_PERMISSION_GROUP`. Sends `PERMISSION_RESPONSE` and `PROMPT_KEEPALIVE`.                                                                                                                                                                                                                                      |
| Handoff page   | `entrypoints/handoff/`       | Vue 3: confirmation before a page's `nostrconnect:` link is handed to the user's Bunker46. Its URL holds only a random handoff id (and `surface=tab` in tab mode); it sends `GET_HANDOFF` and `HANDOFF_RESPONSE`.                                                                                                                                                                                                                                                                                              |

**`lib/` (45 modules):**

- **Secrets and profiles:** `profiles.ts` (per-profile client secret and session, the profiles
  lock, migrations, `parseStoredBunkerPointer`, `stripBunkerUriSecret`, `isUserPubkey`; **holds
  the extension's secrets**), `identity-permissions.ts` (which identity a profile's rules belong
  to; clears them on a change of identity), `retired-client-keys.ts` (pubkeys of replaced client
  keys, newest 50), `storage-access.ts` (`setAccessLevel` for `storage.local`),
  `profile-name.ts` (cleans names; short npub).
- **Permissions and prompts:** `origin.ts` (`originFromUrl`, `originFromSender`,
  `isInsecureOrigin`, legacy hostname migration), `permissions.ts` (per-profile rules per origin
  and scope, `cryptoScope`), `permission-queue.ts` (groups, per-context limits, `groupPolicyFor`,
  `browsingContextFor`, prompt ids), `prompt-surface.ts` (window or tab), `prompt-arming.ts`
  (input guard), `kinds.ts` (kind names, registry and NIP links, warnings), `member-summary.ts`
  (one line per group member), `reveal-invisible.ts`, `privacy-mode.ts` (privacy mode and the
  whitelist), `keepalive.ts`, `domains.ts` and `json-highlight.ts` (display only).
- **NIP-07:** `nip07/types.ts` (`NIP07_METHODS`), `nip07/event-template.ts` (normalized
  template, kind and `created_at` limits, `isFutureDated`), `nip07/signed-event.ts` (checks the
  signer's event), `nip07/crypto-params.ts` (NIP-04/NIP-44 arguments, own-client-key check),
  `nip07/page-errors.ts` (fixed page texts), `nip07/firefox-provider.ts`.
- **NIP-46 and relays:** `signer-slot.ts` (the one installed signer, generations, reconnect
  cooldown), `nip42-pool.ts` and `resilient-pool.ts` (relay pool, NIP-42 scope and budget,
  per-relay abort signals), `relay-url.ts` (the relay rule), `local-network.ts` (the opt-in
  setting for unencrypted connections to the user's own network), `nip46-switch-relays.ts`,
  `nip65.ts`, `newest-event.ts`, `relay-auth-probe.ts`, `relay-auth-probe-cache.ts`,
  `relay-ui-probe.ts`, `nostrconnect-relays.ts`, `bunker-error.ts` (labels remote text),
  `reconnect-backoff.ts`, `constants.ts` (default and fallback relays).
- **Handoff and pictures:** `nostrconnect.ts` (URI validation, name skeleton), `handoff.ts`
  (pending handoff, claimed-site match), `bunker46-url.ts` (base URL rule), `avatar.ts`
  (picture fetch).
- **Helpers:** `hex.ts`, `utils.ts`, `i18n.ts`.

`components/ui/` holds shared Vue components; `ProfileAvatar.vue` shows the stored `data:` URL.

### 1.3 WXT-Specific Patterns

- **`defineBackground()`** has a synchronous main. The message listener, the tab and window
  listeners, the storage listener for the local-network setting and the prompt surface's close
  listeners are registered at module load, so a restarted background never misses the event
  that woke it. The listener awaits `startupDone` (migrations, `stripStoredBunkerSecrets`,
  identity migration, the local-network setting, loading the active profile)
  before it handles anything ([background.ts:1728](../entrypoints/background.ts#L1728)).
- **`defineUnlistedScript()`** for the content script, added to the manifest by the build hook.
  WXT's content-script context dispatched a DOM event named after the extension id into every
  page and listened for it; the unlisted script has none of that. It checks that the extension
  is still there with `chrome.runtime.id` ([page-bridge.ts:48-54](../entrypoints/page-bridge.ts#L48-L54)).
- **Per-browser code** via `import.meta.env.FIREFOX`: the Firefox provider, the status filter on
  `tabs.onUpdated`, and no `documentId` on Firefox.
- **Injection gate:** the background decides from `originFromSender(sender)` (Step 4, "Origin from
  the browser"), privacy mode and the per-profile whitelist. On Chrome it injects the provider
  before it answers `inject: true`; the content script acts only on an explicit `true`
  ([background.ts:2042-2075](../entrypoints/background.ts#L2042-L2075)).
- **`chrome.*`** is used throughout; no `browser.*` polyfill.
- **Storage:** `chrome.storage.local` for everything kept, `chrome.storage.session` for pending
  handoffs; no sync. On Chrome the background restricts `storage.local` to trusted contexts
  (extension pages and the background) at startup; content scripts cannot reach it
  ([storage-access.ts](../lib/storage-access.ts)). Firefox has no `setAccessLevel` for
  `storage.local` (finding 2). Keys in `storage.local`:
  - `profiles` — map of profiles: `id`, `clientSecretHex`, a cleaned `name`, `picture` as a
    `data:` URL, `permissionsSignerPubkey`, and an optional `session` (`signerPubkey`, `relays`,
    and `bunkerUri`, a `bunker://` pointer to the remote signer stored without its `secret`)
  - `activeProfileId`
  - `domain_policies_<profileId>` — rules per origin and scope (`getPublicKey`,
    `signEvent:<kind>`, `nip44_decrypt:self`, …)
  - `privacyModeWhitelist_<profileId>` — list of origins
  - `retiredClientPubkeys` — pubkeys of replaced or deleted client keys, newest 50
  - `privacyMode`, `showNostrBadge`, `useBunker46`, `bunker46BaseUrl`, `nostrConnectRelays`,
    `specifyNostrConnectRelays`, `multiProfileEnabled`, `allowLocalNetworkCleartext` (off unless
    the user turns it on)
  - **Legacy** (moved into the first profile and deleted by `migrateToProfiles()`):
    `nip46_session`, `nip46_client_secret_hex`, `domain_policies`, `privacyModeWhitelist`
    ([profiles.ts:49-52](../lib/profiles.ts#L49-L52), [profiles.ts:281-290](../lib/profiles.ts#L281-L290))
  - Keys from earlier versions on a bare hostname are re-keyed on `https://<host>` when first
    read; a bare `signEvent` allow is dropped on read (Step 4).

  In `storage.session`: `handoff_<uuid>` — a pending handoff (the page's `nostrconnect:` URI
  and origin, a private-window flag, the tab and window the link was clicked in, and the
  confirmation's window or tab), for at most 10 minutes ([handoff.ts:12-31](../lib/handoff.ts#L12-L31)).

- **`@` alias:** imports only; no user-controlled path resolution.

### 1.4 TypeScript and Message Passing

- **env.d.ts** declares a partial `chrome`; message payloads have no schema types.
- **Background listener:** `msg` has optional `type`, `uri`, `method`, `params`, `origin`,
  `approved`, `decision`, `enabled`, `profileId`, `asNewProfile`, `name`, `relays`. `sender` is
  typed with `url`, `origin`, `tab` (`id`, `windowId`, `incognito`, `cookieStoreId`), `frameId`
  and `documentId` ([background.ts:1701-1726](../entrypoints/background.ts#L1701-L1726)).
- **Sender gating:** `PRIVILEGED_MESSAGE_TYPES` lists 26 types that only extension pages may send
  ([background.ts:1644-1671](../entrypoints/background.ts#L1644-L1671)). Of those,
  `GET_PERMISSION_GROUP`, `PERMISSION_RESPONSE` and `PROMPT_KEEPALIVE` must come from
  `prompt.html`, and `GET_HANDOFF` and `HANDOFF_RESPONSE` from `handoff.html`
  ([background.ts:1730-1742](../entrypoints/background.ts#L1730-L1742)). The content script may
  send only `SHOULD_INJECT_NOSTR`, `OPEN_NOSTRCONNECT_URI`, `NIP07_KEEPALIVE` and the seven
  NIP-07 types. Unknown types get `{ error: 'Unknown message type' }`.
- **Background to content script:** only `NIP07_DOCUMENT_PING` (Chrome), sent with
  `tabs.sendMessage` and the document's id, to ask whether a document still exists
  ([background.ts:412-423](../entrypoints/background.ts#L412-L423)).
- **Payload validation:** per field. `toEventTemplate()` builds the normalized `signEvent`
  template ([event-template.ts:37-50](../lib/nip07/event-template.ts#L37-L50));
  `checkCryptoParams()` requires a 64-hex peer and a string
  ([crypto-params.ts:28-37](../lib/nip07/crypto-params.ts#L28-L37)); both run before the
  connection check and the permission decision. `isValidNostrConnectUri()` for page URIs,
  `allowedRelayUrls()` for every relay list from outside, `isPromptDecision()` for decisions,
  `approved` filtered to strings, `isOriginKey()` and `isSafeMethodKey()` for storage keys, and
  `targetProfileId()` for the profile a popup or options page acts on.

---

## Step 2: Extension-Specific Attack Surface Mapping

### 2.1 Manifest & Permissions

| Issue                    | Finding                                                                                                                                                                                                                                                                    |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Broad permissions        | The content script runs in every top-level document. Chrome also holds `host_permissions: <all_urls>` and `scripting`, which the main-world injection needs; the content script already implies that host access at install. See finding 5.                                |
| Unused permissions       | None. `storage` throughout; `tabs` for badges, tab and navigation events, `incognito` and `cookieStoreId`, the attended tab and prompt tabs; `windows` for the prompt and handoff windows, focus changes and a private import window; `scripting` for the Chrome provider. |
| Host granularity         | Narrowing would need a whitelist-only posture, which privacy mode offers but does not make the default.                                                                                                                                                                    |
| Web-accessible resources | None. A page cannot load, frame or probe any extension file: not `nostr-provider.js`, `prompt.html`, `handoff.html` or `options.html`.                                                                                                                                     |
| Private windows          | No `incognito` key: where the user allows the extension in private windows, one background serves them and normal windows, so state is shared unless the code keeps it apart (Step 4, "Browsing contexts").                                                                |

### 2.2 Content Scripts

| Issue           | Finding                                                                                                                                                                                                                                                                                                                                                                                                                                |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DOM XSS         | No `innerHTML`, `document.write` or `eval` in the content script or either provider. The content script adds nothing to the DOM.                                                                                                                                                                                                                                                                                                       |
| URL matching    | Every top-level document, but nothing is exposed until the background answers. A document whose `self.origin` differs from `location.origin` (CSP `sandbox`) returns at once ([page-bridge.ts:66](../entrypoints/page-bridge.ts#L66)).                                                                                                                                                                                                 |
| Message passing | The message type comes from a fixed map, looked up with `Object.hasOwn` ([page-bridge.ts:170](../entrypoints/page-bridge.ts#L170)); the page cannot add `uri`, `origin` or `profileId`. The background takes the origin from the browser (`sender.url`, `sender.origin`); the content script sends no location.                                                                                                                        |
| Provider        | Chrome: the background runs `nostr-provider.js` in the main world of the asking document, pinned by `documentIds` ([background.ts:1534-1556](../entrypoints/background.ts#L1534-L1556)). Firefox: `window.nostr` is defined with `exportFunction`/`cloneInto` from the content script ([firefox-provider.ts:60-119](../lib/nip07/firefox-provider.ts#L60-L119)). No URL unique to the install reaches the page.                        |
| Early requests  | Chrome only: `nip07-request` events that arrive before the answer are held, at most 50, and their `detail` is read only once the page may have `window.nostr`; otherwise they are dropped unread ([page-bridge.ts:79-90](../entrypoints/page-bridge.ts#L79-L90), [page-bridge.ts:123-127](../entrypoints/page-bridge.ts#L123-L127)). Reading `detail` runs the page's getters, so reading early told any page the extension was there. |
| User gestures   | The `nostrconnect:` click listener exists only when the background answers `nostrconnect: true` (page exposed, handoff on, valid Bunker46 URL), takes trusted clicks only, and swallows only links that pass `isValidNostrConnectUri` ([page-bridge.ts:104-121](../entrypoints/page-bridge.ts#L104-L121)).                                                                                                                             |
| postMessage     | Chrome: responses go to the page's own window with `'*'`; the provider accepts only `e.source === window` and its own request id ([nostr-provider.js:60-74](../public/nostr-provider.js#L60-L74)). `nip07-pending` only re-arms the provider's timeout for that id. Firefox: no postMessage; promises and errors are made with the page's own constructors.                                                                            |
| Keepalive       | While a request is pending, `NIP07_KEEPALIVE` every 10 s, each request counted for at most 5 minutes ([keepalive.ts](../lib/keepalive.ts)).                                                                                                                                                                                                                                                                                            |
| Storage         | The content script uses no `chrome.storage`. Chrome denies `storage.local` to content scripts; Firefox cannot (finding 2).                                                                                                                                                                                                                                                                                                             |

### 2.3 Background / Service Worker

| Issue                 | Finding                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Message listener      | One listener, behind `startupDone`, with the three-tier sender gate of 1.4. `isExtensionPage` compares `sender.url` with `chrome.runtime.getURL('')`; prompt and handoff messages take their id from the sender's own URL, never from the message. Residual risk: code execution in an extension page.                                                                                                                                                                                |
| Non-gated types       | `SHOULD_INJECT_NOSTR` (decides from the sender), `OPEN_NOSTRCONNECT_URI` (validates the URI, needs `useBunker46` and a valid base URL, one per tab every 5 s, opens only the confirmation), `NIP07_KEEPALIVE` (returns `{}` at once), and the NIP-07 types.                                                                                                                                                                                                                           |
| Storage               | The secrets at rest are each profile's `clientSecretHex` under `profiles`; the bunker URI's one-time `secret` is stripped before storing. Unencrypted (finding 1). Chrome keeps content scripts out of `storage.local`; Firefox does not (finding 2).                                                                                                                                                                                                                                 |
| Network               | WebSockets: the session relays (bunker); the nostrconnect relays (three defaults or the user's); kind 0 from the session relays, `wss://purplepag.es` and four fallback relays; NIP-65 from the session relays and `wss://purplepag.es`; relay probes from the background and the popup. Every relay list from outside passes the relay rule (Step 4). HTTPS: the profile picture (no redirects) and NIP-05 resolution at connect. Only authorized relays receive a NIP-42 signature. |
| Timers, keepalives    | No `chrome.alarms`. The prompt sends `PROMPT_KEEPALIVE` (at most 15 minutes) and the content script `NIP07_KEEPALIVE` (at most 5 minutes per request) every 10 s. On Firefox `tabs.onUpdated` listens to status changes only, so title changes do not wake the event page. Page-driven reconnects respect a 15 s cooldown after a failure ([signer-slot.ts:43](../lib/signer-slot.ts#L43)).                                                                                           |
| Tab and window events | `tabs.onRemoved` drops the tab's requests and handoffs, and a navigation its requests; on Chrome only documents that no longer answer the ping lose their requests. For the attended-tab check, `tabs.onActivated` and `windows.onFocusChanged` are watched only while a request waits for its tab ([background.ts:229-241](../entrypoints/background.ts#L229-L241)); where prompts open as tabs (Firefox for Android), the prompt surface also watches `tabs.onActivated`.           |
| Native messaging      | Not used.                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

**PERMISSION_RESPONSE:** only `prompt.html` may send it, and the group is the one whose random
prompt id is in the prompt's own URL, while that prompt is on screen
([background.ts:1762-1819](../entrypoints/background.ts#L1762-L1819),
[permission-queue.ts:300-304](../lib/permission-queue.ts#L300-L304)). A prompt from an earlier
group or an earlier background matches nothing and gets `applied: false`. The decision applies
only to the request ids the prompt reports as approved; an "always" the group's policy rules out
is taken as "once"; a rule is stored only while the profile still has the identity the prompt
was opened under.

### 2.4 WXT-Specific

| Issue               | Finding                                                                                                                                                                                                                                                                                                        |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `browser.*` usage   | None; `chrome.*` inside extension scripts only.                                                                                                                                                                                                                                                                |
| Content-script type | Unlisted script plus build hook; no WXT `ContentScriptContext`, so no DOM event, window message or location watcher in pages.                                                                                                                                                                                  |
| CSP in config       | Set explicitly and stricter than the default for images. On Firefox it leaves out the default `upgrade-insecure-requests`, which broke `ws://` relays on loopback; the code limits relays to `wss://` or loopback `ws://` (and `ws://` to the user's own network if they turn that on), and pictures to https. |
| `@` alias           | Imports only; no user input in path resolution.                                                                                                                                                                                                                                                                |
| WAR                 | None.                                                                                                                                                                                                                                                                                                          |

### 2.5 TypeScript / Data Handling

| Issue                     | Finding                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `any` in message handlers | No `any` on the main handler; `params` is `unknown[]`.                                                                                                                                                                                                                                                                                                       |
| Unsafe casts              | Storage reads still cast (`getProfiles()` returns `raw[key] as ProfilesMap`). Attacker-written storage is trusted. On Chrome only extension pages and the background can write it; on Firefox the content-script world can (finding 2).                                                                                                                      |
| Storage schema            | No schema, but keys are guarded: `isOriginKey()` accepts only a canonical http(s) origin (which also rules out `__proto__`, `constructor`, `prototype`), and method keys must be a NIP-07 method, a `:self` decrypt scope, or `signEvent:<0-65535>` ([origin.ts:70-73](../lib/origin.ts#L70-L73), [permissions.ts:53-61](../lib/permissions.ts#L53-L61)).    |
| signEvent input           | One normalized template `{kind, created_at, content, tags}`: kind a safe integer 0–65535, `created_at` a non-negative integer up to 8.64e12, `content` a string, every tag an array of strings. Extra keys go nowhere. Both providers check the same with the same messages.                                                                                 |
| NIP-04/NIP-44 input       | A 64-hex peer (lower-cased) and a string, checked before the decision. Decrypting with the user's own pubkey is its own scope (`nip04_decrypt:self`, `nip44_decrypt:self`).                                                                                                                                                                                  |
| Relay URLs                | `allowedRelayUrls()`: `wss://`, or `ws://` to loopback (and to the user's own network if they turn on the local-network setting, [local-network.ts](../lib/local-network.ts)), no credentials, at most 10, and the URL the pool will dial must pass too and name the same host ([relay-url.ts:16-55](../lib/relay-url.ts#L16-L55)). See finding 4 for paths. |

### 2.6 Handoff Confirmation Page

- **Input:** a pending handoff in `storage.session`, read by the id in the page's own URL
  (`handoff.html?id=<uuid>`); `GET_HANDOFF` and `HANDOFF_RESPONSE` are accepted only from
  `handoff.html` ([background.ts:337-349](../entrypoints/background.ts#L337-L349)).
- **Shows:** the origin the browser reported, with plain http marked; "Requested from a private
  window" where that applies; what the link claims (name, website), with invisible characters
  made visible and a warning when the website is not the asking site or a subdomain of it
  ([handoff.ts:62-74](../lib/handoff.ts#L62-L74)); the permissions with the prompt's labels; the
  relays; the Bunker46 instance it would open.
- **Flow:** "Open in Bunker46" re-checks `useBunker46` and the base URL, then opens
  `{base}/connections?import={encodeURIComponent(uri)}` in the window the link was clicked in,
  or a new private window for a private link whose window is gone
  ([background.ts:258-276](../entrypoints/background.ts#L258-L276),
  [background.ts:2118-2136](../entrypoints/background.ts#L2118-L2136)). Cancel, closing the
  confirmation, closing the site's tab or ten minutes drop it.
- **Input guard:** the same arming as the prompt, with Cancel focused first; any key other than
  Enter or Space starts the wait again
  ([handoff/App.vue:55-77](../entrypoints/handoff/App.vue#L55-L77)).

---

## Step 3: Open findings

Renumbered for this revision; these IDs do not match earlier revisions of this document.

| #   | Vulnerability                                                                  | Location                                                                                                                                                                                                      | Attack vector                                                                                                                                                                                                                                                                 | Severity                                             | Fix                                                                                                                                                                                                     |
| --- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Client secret stored unencrypted                                               | [profiles.ts:17-32](../lib/profiles.ts#L17-L32) (`profiles` key)                                                                                                                                              | Access to the browser profile's files (malware running as the user, an unlocked stolen machine, an unencrypted backup) yields each profile's `clientSecretHex`, a bearer credential for the bunker                                                                            | Medium (accepted risk; see §3.1)                     | Optional passphrase lock; see §3.1 for why encryption without a user secret does not help. No NIP change; NIP-07 calls fail with an "unlock" error while locked                                         |
| 2   | Firefox: content-script world can read `storage.local`                         | [storage-access.ts:25-31](../lib/storage-access.ts#L25-L31), [background.ts:2439-2441](../entrypoints/background.ts#L2439-L2441)                                                                              | Code running in the extension's content-script world of any page (on Firefox: a compromised content process) reads every client secret and writes "allow" rules. Firefox has no `setAccessLevel` for `storage.local`                                                          | Medium (needs a browser exploit; see §3.2)           | Nothing the extension can set on Firefox; the passphrase lock of §3.1 would cover it. The README says so. No NIP change                                                                                 |
| 3   | No proof of possession for the remote signer's pubkey                          | [background.ts:1246-1247](../entrypoints/background.ts#L1246-L1247), [background.ts:1427-1428](../entrypoints/background.ts#L1427-L1428), [background.ts:2405-2414](../entrypoints/background.ts#L2405-L2414) | A remote signer the attacker runs (an attacker-supplied `bunker://` URI) reports the victim's real pubkey. Signing fails the event check, but encrypt and decrypt results cannot be checked                                                                                   | Low (see §3.3)                                       | Optional: at connect, ask for one signature over a throwaway event and verify it against the reported pubkey. Adds one NIP-46 `sign_event` request at connect                                           |
| 4   | `ws://` to loopback (or, opt-in, the local network) accepts any path and query | [relay-url.ts:16-27](../lib/relay-url.ts#L16-L27)                                                                                                                                                             | A pasted `bunker://` URI, a NIP-05 document or a `switch_relays` answer names `ws://127.0.0.1:<port>/<path>?<query>` (or, with the local-network setting on, a host on the user's network); the extension sends a WebSocket handshake (an HTTP GET) there, at every reconnect | Low (see §3.4)                                       | Allow only the root path without a query for `ws://` (loopback and local network), or ask the user to confirm such a relay. A local relay at a sub-path would need `wss://`; otherwise no NIP-46 change |
| 5   | Content script on every page; any site can ask for prompts                     | [wxt.config.ts:10-17](../wxt.config.ts#L10-L17), [privacy-mode.ts:63-72](../lib/privacy-mode.ts#L63-L72)                                                                                                      | With privacy mode off (the default), every http(s) page gets `window.nostr` and can raise permission prompts                                                                                                                                                                  | Low (inherent to NIP-07; defence in depth; see §3.5) | Optional: make privacy mode (the whitelist) the default. NIP-07 is unchanged for whitelisted sites; others would not see `window.nostr`                                                                 |

### 3.1 Finding 1 — what the stored client secret is worth

The extension never holds the user's identity key. That key lives in the remote signer; this is
the point of the bunker + extension split. What is stored is `clientSecretHex`, the per-profile
NIP-46 _client_ keypair: an authorization, not an identity.

That does not make it harmless. Combined with the session's remote-signer pointer and relays
(both non-secret), it is a **bearer credential**: whoever holds it can connect to the bunker as
the authorized client and request signatures and decryptions under the user's real pubkey, up to
whatever the bunker's policy allows. What differs from a stolen `nsec` is the recovery path, not
the immediate blast radius:

|                    | `nsec` held by the extension                 | client secret + bunker                                                                                                                                                                       |
| ------------------ | -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Revocable          | No — the identity is permanently compromised | Yes, revoke the connection in the bunker. Disconnect and Log out give the profile a new client key, but the old one stays authorized in the bunker until it is revoked there.                |
| Constrainable      | No                                           | Only as a whole. The extension requests no NIP-46 permissions and serves every origin with one client key per profile, so the bunker can limit what the client key may do, but not per site. |
| Observable         | No                                           | Yes, the bunker sees every request                                                                                                                                                           |
| Reusable elsewhere | Yes, importable into any client              | No                                                                                                                                                                                           |

Hence Medium rather than High, and materially better than extensions that keep the `nsec` itself.

**What has been done.**

- The bunker URI's `secret` is a one-time connect token. It is stripped before any session is
  stored (`stripBunkerUriSecret`), and a startup sweep (`stripStoredBunkerSecrets`) cleans up
  installs that predate this.
- Disconnect and Log out replace the profile's client key, so a later connection, maybe to
  another bunker, never reuses an authorized key. The old pubkey is kept in
  `retiredClientPubkeys` (Step 4, "Own client keys").
- On Chrome the background restricts `storage.local` to trusted contexts, so code in the
  content-script world cannot read the secret (Step 4, "Storage access"). Firefox has no such
  setting (finding 2).
- The README's Privacy section says where the client key is kept.

**Why encryption at rest does not fix the rest.** The background must reconnect unattended, so
any key it can derive without the user is equally derivable by an attacker with the same file
access. Two consequences:

- Wrapping the secret with a non-extractable WebCrypto key in IndexedDB raises the bar against
  "grep the LevelDB for 64 hex characters" and casual exposure through backups, but the
  browser's own key material is recoverable with OS-user access. Obfuscation-grade; it would
  overstate the protection in this document.
- The client key **cannot** be a non-extractable `CryptoKey` in its own right: WebCrypto has no
  secp256k1, so the raw bytes must exist in JS memory. Any "hardware-bound key" plan is off the
  table.

**The one option that works** is an optional passphrase lock: derive a key with PBKDF2/Argon2
from a user passphrase, encrypt `clientSecretHex`, and keep the extension locked until unlocked;
NIP-07 requests fail with an "unlock" error until then. It defends against profile-directory
theft and against the Firefox content-script route of finding 2, at the cost of unattended
reconnect. Opt-in, so the trade-off is the user's.

Absent that, this is an accepted risk, stated in the README.

### 3.2 Finding 2 — `storage.local` on Firefox

Chrome exposes `storage.local` to an extension's content scripts by default. Round 3 showed that
code in that world could read the client secret and write "allow" rules for its own origin,
through a compromised renderer or another extension with the `debugger` permission. The
background now calls `setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })` at startup; in a
Chromium test the restriction held across browser restarts, also when it was not set again.

Firefox 160 has no `setAccessLevel` for `storage.local`, so the call is skipped there. A test on
Firefox 160 read `profiles` and `domain_policies_<id>` from the content-script world. The
extension's own content script never touches storage, so the attacker needs code in that world:
on Firefox, a compromised content process (the `debugger` route does not exist there). With the
secret it reaches the bunker directly (§3.1); with write access it can also grant itself rules.
Firefox content scripts have no `storage.session`, so pending handoffs are out of reach.

Medium: the position is privileged, but the gain is the whole bearer credential. There is no
setting the extension can use; the passphrase lock of §3.1 is the only cover.

### 3.3 Finding 3 — the remote signer's pubkey is a claim

NIP-46 `get_public_key` returns whatever the remote signer says. Since round 3 the extension
requires 64 lower-case hex characters, asks again on every reconnect and requires the stored
identity, answers `getPublicKey` only with that identity, and returns a signed event only if it
is a valid signature by that identity over exactly the approved template
([signed-event.ts:29-55](../lib/nip07/signed-event.ts#L29-L55)).

What it cannot check: NIP-04 and NIP-44 results carry no signature. A remote signer the attacker
runs, reached through an attacker-supplied `bunker://` URI, can report the victim's pubkey. The
popup then shows the victim's npub, name and picture; `getPublicKey` gives approved sites the
victim's pubkey; encrypt plaintext goes to the attacker's signer, and decrypt results are what it
returns.

Low: it needs the user to connect an attacker's bunker, and the first `signEvent` fails visibly.
A fix within NIP-46: at connect, ask the remote signer to sign one throwaway event (random
content, never published) and verify it against the reported pubkey. A bunker may ask the user to
approve that request, and encrypt and decrypt still cannot be verified.

### 3.4 Finding 4 — `ws://` on loopback and the local network

The relay rule allows `ws://` to loopback (`localhost`, `*.localhost`, `127.0.0.0/8`, `[::1]`) so a
local relay or bunker works. It checks scheme, host, credentials and count, but not path or
query: `ws://127.0.0.1:8080/admin?action=reboot` passes. Relay lists from outside reach it
through a pasted `bunker://` URI, the NIP-05 document behind a typed address, or a remote signer's
`switch_relays` answer. The extension then sends a WebSocket handshake, an HTTP GET with that
path and query and an extension `Origin`, to the local port, again at every reconnect, and a
NIP-42 AUTH signature if the service answers as a relay. The response does not reach the
attacker. Low: a blind request to local services.

The local-network setting (off by default) widens the same rule to the user's own network:
private and link-local addresses and local names, with any path and query. Turned on, a pasted
URI can send that handshake to a device on the network as well. The same setting allows an
`http://` Bunker46 URL there, so the one-time secret in a confirmed `nostrconnect:` handoff, like
NIP-42 AUTH signatures and pubkeys on a local `ws://` relay, crosses that network unencrypted
(NIP-46 message contents stay NIP-44 encrypted). The setting says the traffic can be read and
changed there; turning it on is the user's choice.

### 3.5 Finding 5 — every page can ask

Round 2 rated this Medium. At `bd49111` the content script still runs in every top-level
document, and with privacy mode off (the default) every http(s) page gets `window.nostr` and can
raise prompts. Since then, prompts open only for the tab the user is looking at; at most 20
requests in 5 groups wait per origin and browsing context; the prompt arms only after 750 ms of
focus without typing; and it names the identity, the kind and its warnings. Under this
document's rubric that makes the rest defence in depth: Low. The remaining step is making the
whitelist the default.

---

## Resolved in round 3

Commits on main; one row per fix commit. "Partly" marks a fix that a later commit finished.
Severities are the verified ones.

### PR #27 (main `594a28f`..`df9c0eb`)

| Commit               | Change                                                                 | Findings resolved                                                                                                                                                                                                                                                                                                                                                                                                    |
| -------------------- | ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `594a28f`            | Keep `storage.local` out of reach of content scripts (Chrome)          | Code in the content-script world (a compromised renderer, or an extension with the `debugger` permission) could read the client secret and write "allow" rules (medium)                                                                                                                                                                                                                                              |
| `9bcbacc`            | Stop pages from detecting or fingerprinting the extension              | A CSP-sandboxed document acted as its URL's origin (medium); the web-accessible provider exposed the Firefox install UUID and let Chrome pages probe for the extension (medium); WXT's window message announced the extension id (low); `nostrconnect:` clicks swallowed on every page (low); privacy mode checked only at page load (low); method names looked up on the prototype chain (refuted; hardened anyway) |
| `7f03b5b`            | Make Revoke and Log out land after an idle restart                     | Log out, Revoke and whitelist removal did nothing after an idle restart while the UI reported success (high); a stale popup acted on another profile (medium); work in flight survived Disconnect and Log out (low); profile id and profile could tear (info, partly)                                                                                                                                                |
| `2ad43b3`            | Keep the permission prompt from being decided by stray input           | Keyjacking and double-click-jacking of the prompt (medium, partly)                                                                                                                                                                                                                                                                                                                                                   |
| `2d07784`            | Refuse NIP-04/NIP-44 calls aimed at the NIP-46 transport key           | A decrypt approval could read the extension's own NIP-46 traffic (medium); NIP-04/NIP-44 arguments checked only after the prompt (info)                                                                                                                                                                                                                                                                              |
| `439bf3f`            | Pin the remote signer instead of re-resolving a NIP-05 address         | A NIP-05 domain chose the remote signer and the AUTH relays at every reconnect (medium)                                                                                                                                                                                                                                                                                                                              |
| `0d4cc42`            | Tell the user what a signEvent kind does before they approve it        | Login kinds (22242, 27235, 24242) and kinds that change data in every app were approved without saying what they do (intended behaviour with an information gap; medium for the login kinds)                                                                                                                                                                                                                         |
| `a15055c`            | Sign only a normalized event template, within NIP-01 limits            | Extra and look-alike keys shown and forwarded (low); a kind outside 0–65535 shown wrongly (info); a legacy bare `signEvent` allow covered every kind (low); `created_at` not limited (low, partly); bidi and invisible characters in the raw view (info); tags not checked to be string arrays (low; round-2 finding 5)                                                                                              |
| `424548b`            | Check the remote signer's identity and output                          | Signer identity and signed events never checked (low, partly; the rest is finding 3)                                                                                                                                                                                                                                                                                                                                 |
| `d27ae32`            | Tell pages less about the signer and its connection                    | Unapproved pages learned the connection state and stored denies (low, partly); signer and relay error text reached pages (low)                                                                                                                                                                                                                                                                                       |
| `a688b85`            | Give the permission prompt the context to decide                       | Encrypt and decrypt prompts showed no peer (low, partly); a group's Allow covered members never shown (low, partly); the prompt did not name the identity and survived a profile switch (low, partly); Allow Always on plain http (low); approvals shared with private windows (low); the Permissions tab cut off origins (info)                                                                                     |
| `1876ca3`            | Drop permission requests whose page is gone, and cap them              | Requests outlived their page, and the queue was unbounded (low)                                                                                                                                                                                                                                                                                                                                                      |
| `b7be542`            | Return getRelays() as NIP-07 specifies, without the bunker relays      | Every getRelays call opened an authenticated pool (low); getRelays returned the bunker relays (low); getRelays had the wrong shape (info)                                                                                                                                                                                                                                                                            |
| `4eed68f`            | Harden the relay pool against single misbehaving relays                | Unverified ids suppressed genuine events (low); the first relay's CLOSED ended a subscription (low); the fastest relay decided "newest" (low); one hanging relay voided the kind-0 lookup (low, partly); late probe sockets stayed open (low); a relay got a signature for every challenge after a rejected AUTH (info; not effective); relay URLs from outside not checked (low, partly)                            |
| `4d3c26d`            | Hand nostrconnect: links only to a Bunker46 the user set               | The Bunker46 URL defaulted to a dev URL and accepted any scheme (low); `redirect.html` forwarded any uri (low; round-2 finding 4)                                                                                                                                                                                                                                                                                    |
| `2c2545d`            | End sessions cleanly and keep remote text and images out of the popup  | nostrconnect pairing could not be cancelled (low); Log out kept the client key (low); remote avatars loaded in extension pages (low; round-2 finding 3); relay text shown verbatim (low, partly); the shared nprofile carried the bunker relays (info)                                                                                                                                                               |
| `0172924`            | Least-privilege release, pinned actions, provenance                    | A write token went to tag-pinned actions (low); the toolchain ran in the privileged job (low); release tags not pinned and no integrity evidence (low); the sources zip carried every file (info); no type-check in CI, provider not linted (info); open-ended overrides (info)                                                                                                                                      |
| `d2a5686`            | Ask again for future-dated events, and scope decrypting one's own data | Any `created_at` accepted under a stored allow (low); a decrypt approval covered the user's own data (low)                                                                                                                                                                                                                                                                                                           |
| `d4a14d7`            | Confirm a nostrconnect: handoff, showing where the link came from      | Any click handed the bunker app a page's URI under any claimed name (low)                                                                                                                                                                                                                                                                                                                                            |
| `df9c0eb`            | Refuse avatar redirects to http and hide internal errors from pages    | Review follow-ups: a picture redirect ending on http was used (low; replaced by `5c27e9e`); internal error text reached pages (low)                                                                                                                                                                                                                                                                                  |
| `dd7692a`, `77671c9` | Docs: kind information, a Privacy section, screenshots                 | Kind-0 lookups on hardcoded relays with no opt-out (low): accepted by design and documented                                                                                                                                                                                                                                                                                                                          |

### PR #30 (main `665db84`..`6ab8c69`)

| Commit                                     | Change                                                                   | Findings resolved                                                                                                                                                                                                                                                                             |
| ------------------------------------------ | ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `665db84`                                  | Keep private-window requests apart from normal ones                      | A shared pending limit linked private and normal visits (medium); a private page learned normal-window approvals while the signer was unreachable (low); prompt and handoff did not say a request came from a private window (low); the badge counted normal approvals on private tabs (info) |
| `5578c5c`                                  | Give each permission prompt its own id                                   | Prompt URLs put private-window sites in normal history (low); a prompt left from a stopped event page decided the next group with the same scope (low)                                                                                                                                        |
| `92fa2c2`                                  | Say so when a prompt's decision was not taken                            | A decision nothing waited for was dropped silently, "Deny Always" included (low)                                                                                                                                                                                                              |
| `df410c7`                                  | Stop tab title changes from waking the event page (Firefox)              | Any page kept the event page alive and timed its bunker reconnects (info)                                                                                                                                                                                                                     |
| `e616729`                                  | Refuse the extension's own NIP-46 keys without saying so                 | The client-key refusal ran before the decision and named itself, an identity oracle (medium); retired client keys were forgotten (low); connection state in timing and reconnects before the decision (low; finishes `d27ae32`)                                                               |
| `2aaac8a`                                  | Count AUTH signatures, not connections                                   | The AUTH budget did not limit signatures (info; finishes `4eed68f`)                                                                                                                                                                                                                           |
| `b04e714`                                  | Keep the prompt unarmed while keys are being typed                       | Keyjacking with two Tabs (medium; finishes `2ad43b3`)                                                                                                                                                                                                                                         |
| `cb69493`                                  | Check the relays a remote signer switches to, and stored ones            | `switch_relays` answers and stored sessions not checked (low; finishes part of `4eed68f`)                                                                                                                                                                                                     |
| `e54fa47`                                  | End the pairing wait on every relay at its timeout                       | With several relays, a pairing answer after the timeout still created a profile (low)                                                                                                                                                                                                         |
| `fb69759`                                  | Keep requests of a page that only changed its route (Chrome)             | A same-document navigation denied pending requests (low)                                                                                                                                                                                                                                      |
| `2c37d12`                                  | Answer getRelays and the profile lookup with what arrived in time        | One slow relay voided getRelays (low) and the kind-0 lookup (low; finishes `4eed68f`)                                                                                                                                                                                                         |
| `86410e0`                                  | Accept only a well-formed public key from a remote signer                | The connect answer was stored as identity unchecked (low; part of `424548b`)                                                                                                                                                                                                                  |
| `5bab3f0`                                  | Refuse dates a Date cannot hold, and never blank the prompt              | A `created_at` above 8.64e12 blanked the prompt (info)                                                                                                                                                                                                                                        |
| `c3ef8cf`                                  | Show what tells the requests of a group apart                            | Member lines of different requests looked the same (low; finishes `a688b85`)                                                                                                                                                                                                                  |
| `b1ee1d9`                                  | Clean profile names and show the npub next to them                       | Raw kind-0 names in the profile switcher (low; finishes `a688b85`)                                                                                                                                                                                                                            |
| `00f6f81`                                  | Label what a remote signer says when a connect fails                     | Bunker-chosen text unlabelled in the popup (low; finishes `2c2545d`)                                                                                                                                                                                                                          |
| `2afbef8`                                  | Keep a reload from storage from undoing a profile switch                 | A reload could revert a switch for one request (info; finishes `7f03b5b`)                                                                                                                                                                                                                     |
| `315db2f`                                  | Read no request detail before the background has decided                 | The early request buffer ran page getters, so pages detected the extension with privacy mode on (medium)                                                                                                                                                                                      |
| `69de313`                                  | Drop WXT's content-script event that let pages detect the extension      | WXT's DOM event let pages off the whitelist detect the extension on Chrome and Firefox (medium; found by two hunts)                                                                                                                                                                           |
| `10f68ea`                                  | Keep requests from different containers apart (Firefox)                  | A shared pending limit linked visits in two containers (medium); requests from two containers shared a group (low; remembered decisions stay per site by design, Step 4)                                                                                                                      |
| `714e629`                                  | Open a prompt only for the tab the user is looking at                    | Prompt focus as a channel across origins and private windows (low)                                                                                                                                                                                                                            |
| `6519dad`                                  | Open the Bunker46 import in the window the link was clicked in           | A handoff from an incognito tab wrote the full `nostrconnect:` URI into normal history (low)                                                                                                                                                                                                  |
| `6288c89`                                  | Match the protected name in any spelling, and no parent-domain claims    | The "Bunker46" name filter was bypassed by look-alikes and invisible characters (low); a parent domain counted as the asking site (info)                                                                                                                                                      |
| `c8003b7`                                  | Apply the relay rule to the popup's probes and to what the pool dials    | The popup's fallback probe skipped the relay rule (low); the check and the pool parsed different strings (info)                                                                                                                                                                               |
| `5c27e9e`                                  | Follow no redirect for profile pictures; ws:// on loopback on Firefox    | The picture fetch followed https→http redirects (low)                                                                                                                                                                                                                                         |
| `89593c3`                                  | Say "decrypt" where a prompt asks to decrypt, in Swahili and Tamil       | Swahili and Tamil prompts described a decrypt request as hiding or encrypting (medium)                                                                                                                                                                                                        |
| `3810ede`                                  | Test placeholders, hidden characters and decision labels in every locale | No test guarded the security labels, and the sync scripts could undo corrections (info; with `89593c3`)                                                                                                                                                                                       |
| `1763e3a`                                  | Label what a remote signer or relay says in the user's language          | The "remote signer said" label was English in every other locale (low)                                                                                                                                                                                                                        |
| `35ac2bf`                                  | Answer a signEvent with a reactive object instead of hanging (Chrome)    | Proxy and reactive events were dropped without an answer on Chrome (info)                                                                                                                                                                                                                     |
| `8c8ce6c`, `872ac50`, `c3526eb`, `6ab8c69` | Docs: README entrypoints and relay rule, private windows, design notes   | —                                                                                                                                                                                                                                                                                             |

### PR #31 (main `50f9d94`..`bd49111`)

| Commit    | Change                                                                   | Findings resolved                                                                                       |
| --------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| `50f9d94` | Allow unencrypted connections to the local network, opt in               | — (a new setting, off by default; it widens the relay and Bunker46 URL rules to the user's own network) |
| `0a47249` | Apply the local-network setting at once, and accept absolute local names | —                                                                                                       |
| `bd49111` | Keep the handoff confirmation unarmed while keys are being typed         | The handoff confirmation could be decided by typed keys (low; found while this document was rewritten)  |

**Refuted, by pass:**

- Round 3 at `856caff` (5): a page invalidating its own WXT context, method names looked up on
  the prototype chain, unserialized permission writes, the default nostrconnect relays being
  authorized for AUTH, and `window.nostr` appearing only after a round trip. Step 4, "Accepted
  behaviour and refuted claims".
- Gap hunts on `df9c0eb` (2): the normal-window whitelist deciding exposure in private windows,
  and a Firefox provider call pending across an extension reload never settling. Step 4, same
  item.
- Fix check on `df9c0eb`: no refutations; its four "accepted by design" items are three of the
  round-3 refutations and the kind-0 directory lookups. Step 4, same item.
- Completeness hunts (4): the Firefox CSP upgrading `ws://` on loopback (a breakage, not a
  vulnerability; changed anyway in `5c27e9e`), the handoff passing a page's relays to Bunker46
  unchecked (the extension opens no socket to them; Step 4, "Where the extension connects"), and
  two others without security impact.

---

## Step 4: Areas reviewed and found clean

Recorded so a later round does not repeat the work. Each item was re-checked against `bd49111`.

**Message boundary**

- **Sender gating.** All 26 privileged types are gated; `isExtensionPage` covers the options page.
  Prompt and handoff messages need their own page and read their id from its URL. The content
  script builds every message itself, so a page cannot choose a type (prototype names such as
  `constructor` miss the `Object.hasOwn` lookup) or add fields. `chrome.runtime` is undefined in
  pages, and there is no `externally_connectable`.
- **No NIP-07 answer without a rule or a decision.** Every NIP-07 type goes through
  `enforcePermission`; a request is allowed only by a stored allow the group policy honours, or by
  the prompt reporting its id as approved. Closing or cancelling a prompt denies.
- **Method allowlist.** The content script's map, the background's `NIP07_METHOD_MAP` and
  `NIP07_METHODS` list the same seven methods; nothing exposed is ungated.
- **startupDone and profile targeting.** After an idle stop, the waking message (a Revoke, a
  whitelist removal, Log out) waits for startup, so it acts on the loaded profile. The popup and
  options page send the profile id they show; `targetProfileId()` acts on it or refuses an
  unknown one ([background.ts:509-513](../entrypoints/background.ts#L509-L513)). A reload from
  storage that overlaps a change of the active profile is dropped (`activeStateEpoch`).

**Origins and scopes**

- **Origin from the browser.** NIP-07 calls and the injection decision use
  `originFromSender(sender)`: the http(s) origin of `sender.url`, refused when `sender.origin`
  differs ([origin.ts:42-47](../lib/origin.ts#L42-L47)). The content script also returns when
  `self.origin !== location.origin`. Firefox may omit `sender.origin`, but the content-script
  check holds there: on Firefox 160 a CSP-sandboxed document, its popups, a sandboxed SVG
  document, popups from sandboxed iframes, and `data:`, `blob:`, `about:blank` and `srcdoc`
  documents never got `window.nostr`.
- **Origin scoping.** Rules and the whitelist are keyed on scheme, host and non-default port.
  `http://localhost:5173` and `http://localhost:8080`, or http and https on one host, are separate
  scopes (an "Allow Always" for `http://127.0.0.1:<port>` was not used for `localhost` or another
  port). Entries from earlier versions on a bare hostname are re-keyed on `https://<host>` once;
  http and other ports are asked again, which fails safe.
- **Group keys.** `profileId|origin|methodKey`, plus `|incognito`, `|future` and `|in:<container>`
  where they apply ([permission-queue.ts:160-178](../lib/permission-queue.ts#L160-L178)). `|`
  cannot occur in a canonical origin, so two origins, profiles, contexts or variants never share
  a prompt group.
- **Per-kind permissions.** `methodKey` is the one source for group and storage keys;
  `isSafeMethodKey` accepts `signEvent:` with a kind of 0–65535 only. A bare `signEvent` allow
  from early versions is dropped on read and never written; a bare deny still applies
  ([permissions.ts:63-80](../lib/permissions.ts#L63-L80)). No kind-X-via-kind-Y bypass exists.
- **Plain http.** On http other than loopback no allow is remembered or honoured, the prompt
  offers no "Allow Always", and a forged one is taken as once; a deny still is remembered
  ([permission-queue.ts:81-90](../lib/permission-queue.ts#L81-L90)).
- **Own data.** Decrypting with the user's own pubkey as peer is a separate scope; an approval
  for messages from others does not cover it, and the other way round.

**Browsing contexts**

- **Private windows.** Stored rules never answer a private-window request and none are stored
  from one, in either direction; the prompt offers no "always" there, and a forged one is taken
  as once. `sender.tab.incognito` comes from the browser. The badge shows 0 on private tabs.
  "Not connected" is given only where a stored approval applies, through the same
  `groupPolicyFor`. Closing a private tab or window drops its requests. Nothing about
  private-window requests goes into extension storage. The prompt and handoff URLs hold only a
  random id (and `surface=tab` in tab mode), and the handoff opens its import in the window the
  link was clicked in, or a new private window.
- **Limits and groups per context.** Private windows, each Firefox container (`cookieStoreId`)
  and the default context each have their own pending limit (20 requests in 5 groups per origin)
  and their own groups ([permission-queue.ts:186-192](../lib/permission-queue.ts#L186-L192),
  [permission-queue.ts:250-259](../lib/permission-queue.ts#L250-L259)). The private/normal oracle
  was rerun on both browsers: every linked trial stayed pending, like the controls. The prompt
  says when a request comes from a private window or a container tab.
- **Prompt only for the attended tab.** A group that needs the user waits until one of its tabs is
  the active tab of the focused normal window; nothing opens when the browser has no focus or the
  focused window is one the extension cannot see
  ([background.ts:189-222](../entrypoints/background.ts#L189-L222)). A page in a background tab
  can no longer pull focus at times it chooses. Requests covered by a stored rule are still
  answered at once.
- **Top-level only.** The content script has no `all_frames`, so third-party iframes cannot run
  the limit or focus channels; a tracker needs the top-level page.

**The prompt**

- **Group lifetime.** A group is frozen when its prompt opens; later requests start a new group.
  Only one prompt is on screen. The prompt id is a random UUID, so a prompt from an earlier group
  or an earlier background matches nothing; its keepalive answers `active: false` and a stale
  prompt tab is closed. A decision that finds nothing waiting gets `applied: false`, and the
  prompt says it was not saved. Closing a prompt denies its group. Switching profile,
  Disconnect, Log out, removal and a connect to another identity cancel the profile's groups and
  take the prompt down.
- **Requests tied to their page.** A tab that closes or loads a new page has its requests denied;
  on Chrome, a document that still answers the ping keeps them, so `pushState` and hash changes no
  longer cancel. A document in the back/forward cache does not answer, so its requests go.
  Firefox does not report same-document navigations and keeps the status-filtered listener.
- **Tab mode (Firefox for Android).** Leaving the prompt tab for another tab closes it, which
  denies its group; decided on current tab state, so closing a decided prompt or opening the next
  one never counts ([prompt-surface.ts:233-251](../lib/prompt-surface.ts#L233-L251)).
- **Input guard.** Decisions count only after 750 ms visible and focused; any key other than Enter
  or Space starts the wait again; a press that began before arming does not count; initial focus
  is on "Deny" ([prompt-arming.ts](../lib/prompt-arming.ts),
  [prompt/App.vue:68-88](../entrypoints/prompt/App.vue#L68-L88)). Double-click-jacking is covered
  by the press rule.
- **What the prompt shows.** The origin in full (scheme, host, port; never truncated; plain http in
  red with an open lock); the identity as profile name plus short npub, set by the background; the
  kind with its registry and NIP links and a warning for login kinds and kinds that change data in
  every app, with the relay, URL, method or server from the request ([kinds.ts](../lib/kinds.ts));
  one line per member that shows what tells it apart ([member-summary.ts](../lib/member-summary.ts));
  the raw event, expanded, with zero-width, bidi and separator characters as `\uXXXX`; the peers
  of NIP-04/NIP-44 requests; a warning with the date for future-dated events. The origin, name,
  npub and peers are shown in their own elements, never inside a message text, so no locale
  string can move or hide them.
- **Display equals what is signed.** The normalized template is the one object used for the scope,
  the prompt and the signer; the page's object goes nowhere. Nothing changes it between prompt and
  signer.
- **Future-dated events.** A `signEvent` dated more than 10 minutes ahead is never covered by a
  stored allow, goes in a group of its own without "Allow Always", and a stored deny still refuses
  it ([event-template.ts:56-68](../lib/nip07/event-template.ts#L56-L68)).
- **Burst handling.** A burst of identical requests collapses into one prompt; beyond 20 waiting
  requests per origin and context the rest are refused at once.
- **Forged prompts.** A `prompt.html` opened with a made-up id renders nothing to decide: no group
  matches.

**Answers to pages**

- **Event checks in both providers.** Kind, `created_at`, content and tags are checked with the
  same messages on Chrome and Firefox, and again in the background. On Chrome the provider makes a
  plain JSON copy in the page first, so Proxy and reactive objects are signed like plain ones.
- **Firefox provider.** No `moz-extension://` URL or install UUID reached any page-readable
  property in about 40 error cases (null, revoked or trapping Proxies, cycles, BigInt, throwing
  `toJSON` and getters, deep nesting, same-origin iframes). `copyFromPage` runs no page code:
  Xrays hide getters and Proxy traps. A page's own Promise class receives the exported executor
  but gains nothing: each replay re-copies, re-checks and sends a new request through
  permissions.
- **Signed-event and identity checks.** `getPublicKey` answers only with the session's identity;
  a signed event is returned only if `verifyEvent` holds, the pubkey is the session's identity and
  kind, `created_at`, content and tags equal the approved template. The page gets the NIP-01
  fields only. Every reconnect asks `get_public_key` and installs the signer only on the stored
  identity.
- **Page errors.** Signer and relay failures map to fixed texts (timeout or rejection); an error
  thrown outside the signer call gives pages a fixed text ([page-errors.ts](../lib/nip07/page-errors.ts)).
  No bunker string, relay reason, `auth_url` or signer pubkey reaches a page.
- **Connection state.** With a session, a site without an approval gets the prompt whether or not
  the signer is connected, and the bunker is dialled only for an allowed request
  ([background.ts:2302-2355](../entrypoints/background.ts#L2302-L2355)). Without any session a site
  without an approval gets an instant "Permission denied", as for a stored deny; prompting there
  would ask for something that cannot be served.
- **Own client keys.** A NIP-04/NIP-44 peer equal to any profile's current client pubkey, or one of
  the newest 50 retired ones, is refused after the decision and the connection, after a ping to the
  signer, with the text of a failed signer call ([background.ts:2357-2369](../entrypoints/background.ts#L2357-L2369)).
  Neither text nor timing tells a page that it guessed a client key. Encrypting to oneself uses
  the user's pubkey and is unaffected.
- **Response routing.** A response goes back through the sending document's message channel; after
  a navigation nothing reaches the new document. The provider ignores messages from other windows,
  so cross-origin frames can neither read nor forge responses, and `nip07-pending` cannot turn a
  pending request into a result.
- **Provider injection target.** Chrome injects with the asking document's `documentId`, so a tab
  that navigated meanwhile gets nothing. Without a document id (Chrome before 106) it targets the
  frame id; a document that replaced the asking one could then get the provider object, but its
  requests are bridged only where its own decision allows, and the background checks again on
  every call.
- **Page-side timeout.** The Chrome provider fails a request after 60 s of visible time without a
  sign of life; `nip07-pending` re-arms it for its own id only.
- **Relay or network tampering.** NIP-46 replies are NIP-44 encrypted and MACed under the client
  and remote-signer keys, and filtered by author and `#p`; a relay or `ws://` attacker can drop or
  delay them, not forge them.

**Detection and privacy mode**

- **Nothing for pages off the whitelist.** No web-accessible file; no WXT context, DOM event or
  window message; early `nip07-request` events are dropped unread; no click listener, keepalive or
  replies unless the page may see the extension; a forged plain request gets no reply. Privacy
  mode and the whitelist are checked again on every NIP-07 call
  ([background.ts:2259-2263](../entrypoints/background.ts#L2259-L2263)). `e2e/page-exposure.spec.ts`
  dispatches both old detection events with getters, early and after load, and expects none to
  run.
- **Badge.** It counts the site's allow rules only where the page may see the extension, and 0 on
  private tabs.

**Lifecycle**

- **Keepalives.** Bounded: 15 minutes per prompt, 5 minutes per request, one ping per interval
  whatever the number of requests. `NIP07_KEEPALIVE` returns before any storage or NIP-07 work. Any
  content-script message resets the idle timer anyway.
- **Firefox event page.** Listeners are registered at module load, and the handoff's
  `tabs.onRemoved` and `windows.onRemoved` fire after a suspension. Pending handoffs in
  `storage.session` survive it, and `GET_HANDOFF` and `HANDOFF_RESPONSE` work against a fresh
  background. A request pending when the event page stops fails on the page; its prompt then
  matches nothing. In-memory limits (pending limit, handoff interval) reset when the event page
  stops, but pending requests keep it running, so they cannot be reset while they matter. The
  pairing abort, the signer slot and the "permissions cleared" notice live in memory: a restart
  drops the notice, never the clearing.
- **SignerSlot.** Every connect takes a ticket before its first await; switch, removal of the active
  profile, Disconnect, Log out and a new connection move the generation on, so attempts in flight
  are inert and requests decided under the previous identity are refused. Reconnects are
  single-flight, and page-driven ones wait out a 15 s cooldown after a failure. `RECONNECT`, which
  skips it, is privileged.
- **Identity binding of rules.** A prompt's "always" is stored under the profiles lock only while
  the profile still has the identity the prompt was opened under; a connect to another identity
  clears the profile's rules in the same write.
- **Profiles lock and migrations.** Every read-modify-write of `profiles` runs behind one lock.
  `migrateToProfiles` is idempotent and verifies its write before deleting legacy keys. (A legacy
  session without a legacy client secret gets a new key and cannot reconnect; robustness, not
  security.)
- **Profile isolation.** `domain_policies_<id>` and `privacyModeWhitelist_<id>` are per profile and
  deleted on `REMOVE_PROFILE`. A request carries its profile from entry to the stored rule.

**Secrets and storage**

- **Secret exposure to the UI.** `profilesToSummaries` projects
  `{id, name, picture, signerPubkey, connected}`; no handler returns `clientSecretHex` or
  `session.bunkerUri`; logs print pubkey prefixes, and `redactBunkerUriForLog` hides a
  `secret`. The clipboard gets only the pubkey (npub, hex, nprofile without relays) and the
  extension's own `nostrconnect:` URI.
- **Storage access.** Chrome: `storage.local` is restricted to trusted contexts at startup; a
  content script cannot lift it; `e2e/storage-access.spec.ts` evaluates in the real content-script
  world. In a Chromium test the restriction held across browser restarts. `storage.session` is
  trusted-only by default on Chrome, and Firefox content scripts have no `storage.session`.
  Another extension cannot read this extension's storage through any API. Firefox: finding 2.
- **Bunker URI secret.** `stripBunkerUriSecret` and nostr-tools' parser read the same query, so
  they agree on whether a `secret` exists; every stored session is a `bunker://` pointer without
  one.
- **Key generation.** Client keys and the nostrconnect secret come from `generateSecretKey`
  (`crypto.getRandomValues`); profile, prompt and handoff ids from `crypto.randomUUID`.
- **Test fixture.** `scripts/screenshot-storage-snapshot.json` holds a NIP-46 client secret and
  bunker URI of a test-only account; secret scanners may flag it.

**NIP-46 and NIP-42**

- **Who can start a connection.** `CONNECT_BUNKER_URI`, `CONNECT_VIA_NOSTRCONNECT` and `RECONNECT`
  are privileged. A page's `nostrconnect:` link only opens the handoff confirmation; it never
  connects the extension.
- **NIP-05 pinning.** A connect stores the `bunker://` pointer it connected to; reconnects read it
  offline. A legacy NIP-05 session is resolved once more, accepted only on the stored identity, and
  pinned. nostr-tools resolves NIP-05 with `redirect: "error"`.
- **nostrconnect pairing.** The secret is checked by nostr-tools; Cancel, a new pairing or the 30 s
  timeout abort the wait on every relay (each gets its own signal); an answer that races the end
  is disposed of. `switch_relays` is asked by the background and its answer filtered
  ([nip46-switch-relays.ts](../lib/nip46-switch-relays.ts)). The pubkey must be 64 lower-case hex.
- **`auth_url`.** No `onauth` callback is set, so a bunker's `auth_url` is never opened.
- **NIP-42 scope.** Only authorized relays (the session's, or the pairing's) get a signer; the
  reactive `auth-required` signer is offered only when every relay in a call is authorized. The
  signer declines a template that is not kind 22242 or whose relay tag is not authorized, and signs
  at most 5 per relay per minute, counted per signature on both paths
  ([nip42-pool.ts:54-85](../lib/nip42-pool.ts#L54-L85)). `makeAuthEvent` fixes kind 22242 and empty
  content; only the challenge is relay-chosen. The hardcoded kind-0 relays and `purplepag.es` are
  never authorized.
- **`RELAY_AUTH_PROBE`.** Privileged; checks its list with the relay rule; signs only when every
  probed relay is a session relay; one AUTH per probe, matched by event id; results cached per
  profile and signing flag, in memory, invalidated on connection changes.

**Where the extension connects**

- **Relay rule everywhere.** Pasted URIs (popup and background), NIP-05 documents, the nostrconnect
  setting, `switch_relays` answers, stored sessions on reconnect, getRelays, the kind-0 lookup, the
  popup's probes including the fallback, `RELAY_AUTH_PROBE`, and the URL the pool dials. When the
  local-network setting changes, the signer in use is checked too: one connected over a relay that
  is no longer allowed is closed, and the session reconnects over the relays that still are. In
  browser tests (setting off), 18 pasted relays (LAN, credentials, http, loopback) gave exactly 10
  dialled and stored and no LAN connection; a mixed `switch_relays` answer and a legacy session
  with LAN relays dialled none of the LAN ones. Edge cases: `127.1`, `2130706433`, `0x7f000001`
  and `[0:0:0:0:0:0:0:1]` count as loopback, and so does `localhost.` (one trailing dot is
  ignored); `[::ffff:127.0.0.1]`, `0.0.0.0`, `127.0.0.1.nip.io` and userinfo are refused, with the
  setting on as well; `ws://192.168.1.1` is refused unless the user turns the setting on, which
  still refuses public hosts; `*.localhost` resolves to loopback in both browsers.
- **No other egress.** Three WebSocket constructors in the source (background probes,
  `relay-auth-probe.ts`, `relay-ui-probe.ts`), the nostr-tools pool, the picture fetch and NIP-05.
  Relay lists in kind 0 or kind 10002 are never dialled; kind-10002 tags only become the getRelays
  result. A page's `nostrconnect:` relays are shown on the handoff page and passed to Bunker46,
  never dialled by the extension.
- **Profile pictures.** Fetched once by the background: https only, no credentials or referrer, no
  redirects, raster types, at most 256 KB, kept as a `data:` URL; extension pages load images only
  from the extension and `data:` ([avatar.ts:23-57](../lib/avatar.ts#L23-L57)). The URL may name
  any https host, LAN included: a blind GET without credentials, chosen only by whoever signs the
  identity's kind 0.
- **Kind 0 and NIP-65.** nostr-tools delivers an event only if it matches the filter and its
  signature verifies, and the pool records ids only after that; a relay can withhold or replay
  genuine events, not forge them. The newest event that arrives by the deadline wins
  ([newest-event.ts](../lib/newest-event.ts)). NIP-65 results are checked to be the user's own and
  cached for 5 minutes per profile and identity; names are cleaned and capped at 64 characters.
- **Relay pool robustness.** EOSE and CLOSED count over every relay; malformed frames are dropped
  inside nostr-tools; probe sockets that open after their timeout are closed; kind-0 and NIP-65
  pools are closed on success and failure.

**Handoff**

- **Bunker46 URL.** No default; https, or http on loopback (and on the user's own network with the
  local-network setting on), without credentials; checked on save,
  before every handoff and before opening the tab ([bunker46-url.ts](../lib/bunker46-url.ts)).
  `tabs.create` refuses `javascript:` URLs anyway.
- **Trigger.** Trusted clicks only; one per tab every 5 s; a newer click replaces the older
  confirmation; the origin comes from the sender.
- **What a page can claim.** A URI whose `name` contains "bunker46" in any spelling (compatibility
  forms, accents, invisible characters, look-alike letters, digits of any script, separators) is
  refused ([nostrconnect.ts:83-98](../lib/nostrconnect.ts#L83-L98)); whitespace variants, NBSP and
  U+FEFF included. The claimed website matches only the asking host or a subdomain of it; siblings
  under a public suffix are flagged.

**Extension pages**

- **Injection sinks.** No `v-html`, `innerHTML`, `insertAdjacentHTML`, `eval` or `new Function` in
  the source; the shipped bundles have no `eval`, string timers or source maps. `:src` bindings are
  the extension icon, locally generated QR `data:` URLs and the stored picture `data:` URL. `:href`
  bindings are the fixed registry and NIP links from `lib/kinds.ts`. Remote text (names, relay and
  signer words, origins, JSON tokens) is rendered as text. `lib/json-highlight.ts` emits tokens, not
  HTML.
- **Remote text in the popup.** A relay's or the remote signer's words are labelled as theirs, in
  the user's language, cut to 80 characters, with control and invisible characters made visible
  ([bunker-error.ts](../lib/bunker-error.ts)).
- **Profile names.** Cleaned of control, invisible and bidi characters, at most 64 characters, and
  shown next to a short npub, which a name cannot copy.
- **Options page trust model.** Extension-origin document, matched by `isExtensionPage`, not
  web-accessible. In its own tab the current-tab origin is null, so no whitelist action targets
  it.
- **`lib/domains.ts`** is display-only and not on the decision path.
- **Locale files.** Every locale has the same keys and placeholders as English, no HTML, no bidi
  overrides or hidden characters, four distinct decision labels and a decrypt label distinct from
  encrypt; `lib/i18n.spec.ts` checks this.

**Supply chain**

- **CI.** Workflow permissions are `contents: read`; checkouts do not persist the token; every action
  is pinned to a commit SHA, kept current by Dependabot; the publish job holds the write token and
  runs no project code; release tags point at the built commit; zips ship with `SHA256SUMS` and a
  build-provenance attestation. Triggers are `push` and `pull_request`; no attacker-controlled
  context is interpolated into `run:`.
- **Dependencies.** Lockfile entries resolve from the npm registry with integrity hashes; installs
  use `--frozen-lockfile`; dependency build scripts stay disabled (`allowBuilds`); overrides are
  bounded to one major.
- **Shipped bundles and sources zip.** No remote code, no dev-server code. The Firefox sources zip
  leaves out docs, tests and `scripts/`.

**Accepted behaviour and refuted claims**

- **Kind-0 directory lookups.** The user's pubkey goes to the session relays, `purplepag.es` and
  four fallback relays, in parallel, with no opt-out. Accepted by design and listed in the README's
  Privacy section; only session relays receive AUTH.
- **Remembered decisions across containers.** An "Allow Always" or "Deny Always" is per site, as
  Firefox's own site permissions are, so it applies in every container; the README says so.
  Requests from two containers never share a group or a limit.
- **Login kinds under "Allow Always".** Still possible, by design; the prompt shows the warning and
  where the login is valid.
- **Decrypt approvals cover every peer** except the user's own pubkey. Per-peer approvals were left
  out on purpose: a messaging client would raise one prompt per contact.
- **Whitelist in private windows.** The privacy-mode whitelist also decides exposure there (refuted
  as a finding): privacy mode is off by default, and a whitelisted site sees `window.nostr` in any
  window.
- **Unserialized permission writes.** Popup revocations and prompt rules are unlocked
  read-modify-writes of `domain_policies_<id>`. Refuted: no attacker can time the lost update, and
  two clicks would have to land within about 1 ms.
- **Default nostrconnect relays authorized for AUTH.** Refuted: they are that session's bunker
  relays, so AUTH there adds nothing the connection does not already show. The comment in
  `lib/constants.ts` that connecting "needs no AUTH event" holds only while those relays do not ask
  for one.
- **Own WXT context and async `window.nostr`.** A page could invalidate its own WXT context
  (self-harm only); the context is gone since `69de313`. `window.nostr` appears only after a round
  trip to the background, so inline scripts may not see it at first: not a security property.
- **Firefox provider across a reload.** A call pending when the extension reloads or updates never
  settles, and a kept reference to the old `window.nostr` throws. No attacker can cause it.

### Open questions

1. Whether Bunker46 applies its own relay policy to an imported `nostrconnect:` URI. The extension
   passes on `ws://` relays to any host, as NIP-46 allows, and does not dial them itself. Also what
   the Bunker46 app shows for look-alike names.
2. Firefox for Android: tab-mode prompts were tested on an emulator and on a Pixel 9 Pro when
   Android support was added (PR #24), but no security pass ran there. Private tabs, the handoff
   tab and the attended-tab gate were reviewed from the code only.
3. Timing: no pass measured whether the work done at `document_start` (the `SHOULD_INJECT_NOSTR`
   round trip, the Chrome injection) lets a page off the whitelist tell that the extension is
   installed.
4. Prerendered documents: whether a prerendered page can queue a request or reach
   `SHOULD_INJECT_NOSTR` before activation. Not reproduced in headless Chromium.
5. Headed browsers: all dynamic tests ran headless (Chromium 161, Firefox 160). Headless Chromium
   does not model OS window focus, so the fix for the focus channel was confirmed on Firefox only.
   Chrome stable and Edge (its own store id) were not tested.

---

## Summary

- **Architecture:** one background (service worker on Chrome, event page on Firefox), one unlisted
  content script on every top frame, the NIP-07 provider injected by the background (Chrome) or
  defined from the content script (Firefox), no web-accessible resources; popup, options, prompt
  and handoff pages; a multi-profile secret store.
- **Round 3:** 59 findings at `856caff` (54 confirmed), then 8 from gap hunts, 6 new and 10
  incomplete from a check of every fix, and 15 distinct issues from five more hunts. PR #27 fixed
  the first set; PR #30 fixed the rest and every partial fix; PR #31 fixed one more gap found
  while this document was rewritten. The most severe was a High (Revoke
  and Log out silently lost after an idle restart). Mediums included detection with privacy mode
  on, sandboxed documents acting as their URL's origin, linking private windows and containers,
  keyjacking, the client-key oracle, the NIP-05 signer swap and decrypting the extension's own
  NIP-46 traffic.
- **Open, in priority order:**
  1. **Findings 1 and 2** (Medium) — the client secret is a revocable bearer credential, readable
     with profile-file access and, on Firefox, from a compromised content process. The remaining
     move is an optional passphrase lock (§3.1).
  2. **Findings 3–5** (Low) — no proof of possession for the remote signer's pubkey, any path on
     loopback `ws://` (and on the user's own network when they allow it), and the whitelist not
     being the default.
