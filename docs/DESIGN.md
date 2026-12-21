# Bunker46 Extension -- Design

## What this is

A **NIP-07 compliant** browser extension that exposes `window.nostr` to web pages. Instead of holding private keys locally, it proxies every signing request to a remote NIP-46 signer (such as Bunker46) over Nostr relays. Includes per-origin permission control similar to nos2x.

## NIP-07 provider (basis)

The extension implements the [NIP-07](https://nips.nostr.com/7) `window.nostr` API as the foundation:

- **Required:** `getPublicKey(): Promise<string>`, `signEvent(event): Promise<Event>` (event: `{ created_at, kind, tags, content }`; returns full event with `id`, `pubkey`, `sig`).
- **Optional:** `nip04.encrypt(pubkey, plaintext)`, `nip04.decrypt(pubkey, ciphertext)`, `nip44.encrypt`, `nip44.decrypt`.
- **Common extension:** `getRelays(): Promise<Record<string, { read: boolean, write: boolean }>>`.

The content script runs at `document_start` and first asks the background whether to expose `window.nostr` at all (`SHOULD_INJECT_NOSTR`). The message carries no location: the background decides from the frame's own URL and origin (`sender.url`, `sender.origin`). Only http(s) origins qualify: `file:`, `data:` and other opaque origins never get the provider, and neither does a document served with `Content-Security-Policy: sandbox`, whose origin is opaque behind an http(s) URL. With privacy mode on, only origins on the profile's whitelist qualify, and the background checks that again on every NIP-07 call, so turning privacy mode on also covers pages that are already open.

No extension file is web-accessible, so a page can neither load nor probe one, and a page that gets `window.nostr` never sees a URL unique to the install:

- **Chrome:** the background injects `public/nostr-provider.js` into the main world of exactly the asking document (`scripting.executeScript` with its `documentId`) before it answers. The provider sends `nip07-request` events; the content script holds any that arrive before the answer and then bridges them to the background via `chrome.runtime.sendMessage`. Responses go back with `window.postMessage`.
- **Firefox:** the content script defines `window.nostr` itself with `exportFunction`/`cloneInto` (`lib/nip07/firefox-provider.ts`). Promises and errors are created with the page's own constructors, and Firefox leaves content-script frames out of the stacks a page can read, so the per-install `moz-extension://` UUID never reaches the page.

The `nostrconnect:` link handoff is only active where the page may see the extension and the Bunker46 handoff is on; elsewhere such links behave as without the extension. The background enforces permissions and forwards allowed requests to the NIP-46 signer. Input validation for `signEvent` is done both in the provider and in the background.

## Project structure

```
bunker46-extension/
├── entrypoints/
│   ├── background.ts            # NIP-46 client, session, permissions, message handler
│   ├── page-bridge.ts           # Content script (unlisted, see wxt.config.ts): window.nostr bridge, nostrconnect links
│   ├── popup/
│   │   ├── index.html
│   │   ├── main.ts
│   │   ├── style.css            # Tailwind 4 + @theme (shadcn dark palette)
│   │   └── App.vue              # Popup root with Connection/Permissions tabs
│   └── prompt/
│       ├── index.html
│       ├── main.ts
│       ├── style.css            # Same dark theme
│       └── App.vue              # Permission approval popup (Allow/Deny)
├── components/
│   └── ui/                      # shadcn-style primitives (CVA + Reka UI patterns)
│       ├── Badge.vue
│       ├── Button.vue
│       ├── Card.vue / CardHeader / CardTitle / CardDescription / CardContent / CardFooter
│       ├── Input.vue
│       ├── Label.vue
│       └── Separator.vue
├── lib/
│   ├── utils.ts                 # cn() helper (clsx + tailwind-merge)
│   ├── hex.ts                   # bytesToHex / hexToBytes
│   ├── constants.ts             # DEFAULT_NOSTRCONNECT_RELAYS, NIP46_APP_NAME
│   ├── origin.ts                # originFromUrl(): the http(s) origin used as permission key
│   ├── permissions.ts           # Per-origin permission storage and helpers
│   └── nip07/
│       └── types.ts             # NIP-07 event types and method names
├── env.d.ts
├── wxt.config.ts
└── package.json
```

## Connection flow

The extension connects to a remote NIP-46 signer using a single method:

**Bunker URI** -- Paste a `bunker://` URI from the remote signer into the extension popup. The background script uses `nostr-tools/nip46` `BunkerSigner.fromBunker()` to establish the connection over Nostr relays.

A "Get URI from Bunker46" button opens the configured Bunker46 instance's connections page in a new tab for convenience.

## Nostrconnect URI handling

Sites that use [NIP-46 Connect](https://github.com/nostr-protocol/nips/blob/master/46.md) (e.g. "Connect with Nostr") often navigate to a `nostrconnect://` URI. Browsers do not let extensions register as protocol handlers for custom schemes, so the extension cannot intercept programmatic navigation. It **can** intercept **link clicks** on `<a href="nostrconnect://...">`.

- **Content script:** Listens for real (trusted) clicks in the capture phase, only on pages that may see the extension and only while "Use Bunker46" is on with a Bunker46 URL set. A link whose `href` is a valid `nostrconnect://` URI (a 64-hex client pubkey, only ws(s) relays, and a `name` that does not claim to be Bunker46) is taken over; anything else keeps its normal behaviour. It sends `OPEN_NOSTRCONNECT_URI` to the background.
- **Background:** Validates the URI again and, at most once per tab every few seconds, opens a confirmation (`entrypoints/handoff/`, a popup window, or a tab where there is no windows API). It shows the site the link came from (`sender.url`), which the bunker cannot know, next to what the link claims: app name, website (flagged when it is not that site) and permissions. The pending handoff is kept in `storage.session`. Only after the user confirms does the background open `{bunker46BaseUrl}/connections?import={encodeURIComponent(uri)}`; cancelling, closing the confirmation or closing the site's tab drops it. The base URL must be https (http only on localhost); there is no default, so nothing is handed over until the user sets one.

So when a user **clicks** a nostrconnect link, they are sent to Bunker46’s connections/import flow with the URI. Programmatic `window.location = "nostrconnect://..."` is not interceptable; the user can still use "Get URI from Bunker46" and complete the flow in Bunker46 if the app only triggers navigation.

## Origin permission system

When a website calls `window.nostr` methods, the extension checks per-origin permissions before forwarding the request to the remote signer.

A permission applies to one web origin: scheme, host and non-default port, as `new URL(sender.url).origin` gives it (`https://example.com`, `http://localhost:5173`). Another port on the same host, or the plain-http variant of an https site, is a different client and is asked separately. `lib/origin.ts` holds the one function that turns a URL into this key (`originFromUrl`); it returns null for anything that is not an http(s) origin.

### Permission flow

1. Content script injects the `window.nostr` bridge into every http(s) page the background allows
2. Web page calls a NIP-07 method (e.g., `signEvent`)
3. Content script forwards the request to the background service worker
4. Background derives the origin from `sender.url`. Opaque origins (`"null"`: `file:`, `data:`,
   sandboxed frames) and non-http(s) schemes are refused outright — they would otherwise all share
   one key
5. Background checks stored permissions via `checkPermission(origin, method)`
6. If no policy exists: the request joins a group in `lib/permission-queue.ts`, keyed on its
   profile and permission scope (`origin` + `signEvent:<kind>` or `origin` + method)
7. After a short collection window, one prompt window opens for that group via
   `chrome.windows.create`; requests arriving later join the open prompt
8. User decides: Allow Always, Allow Once, Deny, or Deny Always
9. "Always" decisions are persisted to `chrome.storage.local`
10. Every request in the group is resolved or rejected based on that decision, minus any the
    user skipped in the prompt
11. The next queued group is re-checked against stored permissions before it gets a prompt, so a
    rule saved in step 9 silently covers the requests waiting behind it

Only one prompt window is open at a time. Clients often fire a burst of identical requests right
after login (e.g. one NIP-42 auth signature per relay); grouping on the permission scope means such
a burst is one prompt rather than one window per request, and a grouped decision is never broader
than the "Allow Always" offered in the same window.

### Permission storage

Stored in `chrome.storage.local` under `domain_policies_<profileId>`, one map per profile, keyed
on origin:

```
{
  "https://example.com": {
    "getPublicKey": { "decision": "allow", "created_at": 1708000000000 },
    "signEvent:1": { "decision": "allow", "created_at": 1708000000000 }
  },
  "http://localhost:5173": {
    "signEvent": { "decision": "deny", "created_at": 1708000000000 }
  }
}
```

Earlier versions keyed rules on the bare hostname. `getPermissions()` re-keys such a map the
first time it is read and writes it back once: `example.com` becomes `https://example.com` (https,
default port) and nothing else, so http and other ports are asked again. Per-kind keys are kept, an
entry already keyed on the origin wins, and keys that are not a bare hostname are dropped. The
privacy-mode whitelist (`privacyModeWhitelist_<profileId>`, a list of origins) is migrated the same
way by `getNostrWhitelist()`.

### Prompt window

A 400x380px popup window centered on the last focused browser window. Shows:

- Shield icon + "Permission Request" heading
- The requesting origin in full — scheme, host and port, wrapping rather than truncated. A plain
  `http://` scheme is shown in red next to an open-lock icon; `https://` gets a closed lock
- The requested method (and event kind for signEvent)
- A badge with the request count when the prompt covers more than one request
- Four decision buttons: Allow Always, Allow Once, Deny, Deny Always — they act on the whole group
- Closing the window without a decision = deny once, for the whole group

For grouped `signEvent` requests a pager (`Request 3 of 7`) steps through the individual events, so
each one can be inspected in the raw message viewer before deciding. `Skip` takes the current
request out of the batch — it is denied while the rest of the group follows the decision. Groups
without reviewable content (decrypt, `getPublicKey`) show the count but no pager: their requests
carry nothing that tells them apart.

### Permission management

The popup has a "Permissions" tab showing all stored policies, one entry per origin. Users can:

- See which origins have which permissions
- Revoke individual method permissions per origin
- Revoke all permissions for an origin
- Add or remove the active tab's origin on the privacy-mode whitelist

## UI design

### Theme

Dark-only, using oklch color space for perceptual consistency. Tokens defined in
Tailwind 4 `@theme` and used as direct utility classes (`bg-primary`, `text-muted-foreground`, etc.).

### Popup layout

**Header** (always visible):

- App icon (Shield in primary/15 background) + "Bunker46" / "NIP-07 Remote Signer"
- Connection badge: green "Connected" or neutral "Offline"

**Tab bar** -- two tabs:

- **Connection** -- connect/disconnect flow
- **Permissions** -- per-origin permission management

**Connection tab -- Disconnected state**:

- Single card with bunker:// URI paste input + Connect button
- "Get URI from Bunker46" button opens the configured Bunker46 instance
- Collapsible settings in footer for configuring the Bunker46 base URL

**Connection tab -- Connected state**:

- Signer pubkey card (truncated, click to copy, monospace)
- Security note about NIP-46 proxying
- Disconnect button

**Permissions tab**:

- Empty state with ShieldCheck icon when no permissions exist
- One card per origin with method badges (Allowed/Denied) and revoke buttons

**Error banner** -- shown between tabs and content when any operation fails.

### Component library

All under `components/ui/`, following shadcn-vue conventions:

- **Button** -- CVA variants: default, destructive, outline, secondary, ghost, link.
  Sizes: default, sm, lg, icon.
- **Card** -- Composable: Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter.
- **Input** -- v-model support, focus ring, monospace option via class.
- **Badge** -- Variants: default, secondary, outline, success, destructive.
- **Separator** -- Horizontal/vertical + optional label (e.g., "or" divider).
- **Label** -- Accessible label.

### Icons

Lucide icons: Shield, ShieldAlert, ShieldCheck, Link2, Unplug, Settings2, Loader2,
KeyRound, Globe, FileSignature, Trash2, ExternalLink, ChevronDown, ChevronUp.
