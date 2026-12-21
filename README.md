# Bunker46 Extension

[![CI](https://github.com/dsbaars/bunker46-extension/actions/workflows/ci.yml/badge.svg)](https://github.com/dsbaars/bunker46-extension/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Chrome Extension](https://img.shields.io/badge/Chrome-Extension-4285F4?logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/bunker46/hffbfaedhainmpaodhdgepnmmkmpahaa)
[![Firefox Add-on](https://img.shields.io/badge/Firefox-Add--on-FF7139?logo=firefoxbrowser&logoColor=white)](https://addons.mozilla.org/firefox/addon/bunker46/)

A **NIP-07 compliant** browser extension that exposes `window.nostr` to web pages. Instead of storing private keys in the browser, it forwards every signing request to a remote [NIP-46](https://nips.nostr.com/46) signer (such as [Bunker46](https://github.com/dsbaars/bunker46)) over Nostr relays.

## What it does

- **NIP-07 provider** — Injects `window.nostr` (getPublicKey, signEvent, getRelays, nip04/nip44) so Nostr apps can request signatures without holding keys locally.
- **Remote signer** — Connect with a `bunker://` URI or via **nostrconnect**: the extension shows a QR and copyable URI for your bunker app to scan; once connected, the session is saved so you stay connected after restart.
- **Multiple profiles** — Enable in Settings to use a profile switcher and add more than one connection; each profile has its own session, permissions, and privacy whitelist. Switch or remove profiles from the dropdown; add another connection from the Connection tab or the switcher.
- **Per-site permissions** — Each site (scheme, host and port) must be allowed, once or always, before it can use your Nostr identity. You can revoke sites or individual methods from the Permissions tab.
- **Know what you sign** — The permission prompt names the event kind and links to its entry in the [registry of kinds](https://nostr-protocol.github.io/registry-of-kinds/) and to its NIP. It warns when a signature works as a login elsewhere (relay auth, HTTP auth, Blossom), with the relay, URL or server it is valid for. It also warns when an event changes data all your Nostr apps use, such as your profile, follows, relay list, wallet or deletions. The prompt ignores clicks and key presses meant for the page underneath.
- **Privacy mode** — When enabled (Settings), `window.nostr` is only exposed on sites you add to a whitelist. Other sites cannot detect the extension. Add or remove sites from the Permissions tab.
- **Extension icon badge** — Optional (Settings): show the number of granted permissions for the current tab on the extension icon.
- **Bunker46 URL** — Optional (Settings): set the base URL of your Bunker46 instance; used when you click nostrconnect links or “Get URI from Bunker46” so the extension redirects to your instance.
- **Custom nostrconnect relays** — Optional (Settings): turn on “Specify nostrconnect relays” and set custom relay URLs for the Nostrconnect QR/URI. With the switch off, the defaults apply (`wss://relay.nip46.com`, `wss://nrs.primal.net`, `wss://bucket.coracle.social`); your list is kept for when you turn it back on.
- **Full logout** — Disconnect asks for confirmation and then disconnects, clears all permissions, and clears the privacy whitelist (for the active profile) in one step.
- **nostrconnect:// links** — Clicking a nostrconnect link first shows a confirmation with the site the link really came from, next to the app name, website and permissions the link claims (with a warning when the website is not that site). Only after you confirm does it open your configured Bunker46 instance to add the connection there.
- **Chrome & Firefox** — Built with [WXT](https://wxt.dev); Chrome and Firefox (MV3) builds are supported.

## Privacy

- **No private key in the browser.** The extension holds only its NIP-46 client key per profile, which your bunker can revoke. Disconnect and Log out replace it with a new one.
- **Which relays see your pubkey.** The extension talks to your bunker over the relays in its `bunker://` URI, or the ones your bunker moves the connection to. It only uses `wss://` relays, or `ws://` on this computer, at most 10. The setting “Unencrypted connections on my local network” also allows `ws://` relays, and an `http://` Bunker46 URL, on your own network (such as `192.168.x.x` or a `.local` name); anyone on that network can then read and change that traffic. To show your name and picture it asks for your profile (kind 0) on those relays, on `wss://purplepag.es`, and on `wss://relay.primal.net`, `wss://profiles.nostr1.com`, `wss://relay.nos.social` and `wss://directory.yabu.me`. Each of them sees your pubkey and your IP address. Only your own bunker relays receive a NIP-42 login from the extension.
- **getRelays()** reads your relay list (kind 10002) from your bunker relays and `wss://purplepag.es`. It returns nothing when you have none; it never hands sites your bunker relays.
- **Where the client key is kept.** In the extension's local storage. On Chrome, the scripts the extension runs inside web pages cannot read that storage. Firefox has no such setting, so there a browser exploit inside a web page's process could read the key.
- **Profile picture.** It is downloaded once when your profile is refreshed (https only) and kept inside the extension, so opening the popup contacts no image host. It is not fetched through a redirect.
- **Private windows.** A request from a private window never uses a decision remembered in a normal window, and the prompt offers no Always there, so nothing about a private visit is stored. The prompt says when a request comes from a private window.
- **Firefox containers.** Requests from different containers get separate prompts and limits, so a site cannot link its visits across containers through the extension. A remembered decision (Allow Always, Deny Always) is per site, as Firefox's own site permissions are, so it applies in every container. The prompt says when a request comes from a container tab.
- **What sites learn.** A site you have not approved gets nothing from your identity, and is not told whether your signer is connected or why a request was refused. With privacy mode on, sites that are not on your whitelist cannot detect the extension at all.

## Languages

The popup and prompts are localized. Supported locales (44):

| Code | Language   | Code    | Language              |
| ---- | ---------- | ------- | --------------------- |
| `ar` | Arabic     | `nl`    | Dutch                 |
| `bg` | Bulgarian  | `no`    | Norwegian             |
| `bn` | Bengali    | `pl`    | Polish                |
| `cs` | Czech      | `pt`    | Portuguese            |
| `da` | Danish     | `ro`    | Romanian              |
| `de` | German     | `ru`    | Russian               |
| `el` | Greek      | `sk`    | Slovak                |
| `en` | English    | `sl`    | Slovenian             |
| `es` | Spanish    | `sv`    | Swedish               |
| `et` | Estonian   | `sw`    | Swahili               |
| `fa` | Persian    | `ta`    | Tamil                 |
| `fi` | Finnish    | `te`    | Telugu                |
| `fr` | French     | `th`    | Thai                  |
| `he` | Hebrew     | `tr`    | Turkish               |
| `hi` | Hindi      | `uk`    | Ukrainian             |
| `hr` | Croatian   | `ur`    | Urdu                  |
| `hu` | Hungarian  | `vi`    | Vietnamese            |
| `id` | Indonesian | `zh_CN` | Chinese (Simplified)  |
| `is` | Icelandic  | `zh_TW` | Chinese (Traditional) |
| `it` | Italian    | `ja`    | Japanese              |
| `ko` | Korean     | `lt`    | Lithuanian            |
| `lv` | Latvian    | `mr`    | Marathi               |

Locale files live in `public/_locales/<code>/messages.json`. The extension uses the browser’s language when a matching locale exists; otherwise it falls back to English.

## Screenshots

| Connection                                                                                        | Permissions                                                                                          | Settings                                                                                    |
| ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| [![Connection tab](docs/screenshots/popup-connection.png)](docs/screenshots/popup-connection.png) | [![Permissions tab](docs/screenshots/popup-permissions.png)](docs/screenshots/popup-permissions.png) | [![Settings tab](docs/screenshots/popup-settings.png)](docs/screenshots/popup-settings.png) |

**Permission prompt** (when a site requests NIP-07 access):

| Signing a note                                                                                         | Signing a relay login                                                                                    | Connecting an app (nostrconnect)                                                                                |
| ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| [![Permission prompt](docs/screenshots/prompt-permission.png)](docs/screenshots/prompt-permission.png) | [![Login warning](docs/screenshots/prompt-login-warning.png)](docs/screenshots/prompt-login-warning.png) | [![Handoff confirmation](docs/screenshots/handoff-confirmation.png)](docs/screenshots/handoff-confirmation.png) |

## Installation

Install from the [Chrome Web Store](https://chromewebstore.google.com/detail/bunker46/hffbfaedhainmpaodhdgepnmmkmpahaa) or [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/bunker46/).

**Chromium-based browsers without the Chrome Web Store** (e.g. Ungoogled Chromium):

1. Download `bunker46-extension-<version>-chrome.zip` from the latest [GitHub release](https://github.com/dsbaars/bunker46-extension/releases/latest) and unzip it.
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and select the unzipped folder.

An unpacked extension does not update itself: repeat these steps for a new release.

## Development

Requires Node.js 26 (pinned in `.nvmrc`; run `nvm use`) and pnpm 11.

```bash
pnpm install
pnpm run dev          # Chrome
pnpm run dev:firefox  # Firefox (MV3)
```

## Build

```bash
pnpm run build         # .output/chrome-mv3/
pnpm run build:firefox # .output/firefox-mv3/
pnpm run zip           # Pack Chrome build
pnpm run zip:firefox   # Pack Firefox build
```

Load the relevant `.output/<target>/` directory (or the zip) as an unpacked extension in Chrome or Firefox.

## Project layout

- `entrypoints/` — Background script, content script (NIP-07 bridge + nostrconnect), popup, options page, permission prompt, nostrconnect confirmation page (`handoff/`).
- `public/` — Injected NIP-07 provider script and extension icons.
- `lib/` — Permissions storage, privacy-mode whitelist, NIP-07 types, hex helpers.
- `components/ui/` — Vue UI components (shadcn-style).

## License

MIT — see [LICENSE](LICENSE).
