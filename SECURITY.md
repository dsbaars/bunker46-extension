# Security Policy

## Supported versions

Only the newest [GitHub release](https://github.com/dsbaars/bunker46-extension/releases) gets
security fixes. Every change merged into `main` is released there first; the
[Chrome Web Store](https://chromewebstore.google.com/detail/bunker46/hffbfaedhainmpaodhdgepnmmkmpahaa)
and [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/bunker46/) listings follow after
their review, so they can lag several releases behind. Please check that the problem still exists in
the newest GitHub release or on `main` before reporting it.

## Reporting a vulnerability

Please **do not** open a public issue or pull request for a security problem. Use one of these
private channels instead:

- **GitHub private vulnerability reporting** (preferred):
  [report a vulnerability](https://github.com/dsbaars/bunker46-extension/security/advisories/new)
- **Email:** [barge.lifter843@tupe.top](mailto:barge.lifter843@tupe.top)

A useful report includes:

- the affected version or commit, and the browser and its version;
- steps to reproduce, or a proof of concept;
- the impact: what an attacker gains, and what they need for it (a malicious web page, a network
  position, a malicious relay, …);
- a suggested fix, if you have one.

## What to expect

This project has a single maintainer, so handling is best effort. After receiving a report, I will:

1. acknowledge it and try to reproduce it;
2. keep you informed while I work on a fix;
3. publish a fixed release and a GitHub security advisory, crediting you unless you prefer to stay
   anonymous.

Please give me reasonable time to ship a fix before disclosing the issue publicly.

## Scope

In scope is this extension, in particular:

- permission enforcement and the permission prompt: which origin a decision applies to, and
  whether the prompt shows what is actually approved;
- the `window.nostr` provider, the content-script bridge, and the messages between pages, content
  scripts and the background;
- the NIP-46 connection: which identity answers a request, connect secrets, and NIP-42 relay
  authentication;
- storage of client secrets, sessions and permissions;
- anything that lets a web page sign, encrypt or decrypt, learn the user's public key, or drive the
  extension's network traffic without the user's approval.

Out of scope (please report these to the project concerned):

- the remote signer itself: [Bunker46](https://github.com/dsbaars/bunker46) or any other NIP-46
  signer (for Bunker46, use its own
  [private vulnerability reporting](https://github.com/dsbaars/bunker46/security/advisories/new));
- relays, `nostr-tools` and other dependencies, unless the problem lies in how this extension uses
  them;
- browser bugs;
- attacks that require an attacker who already controls the user's browser profile or operating
  system.

[docs/SECURITY_ASSESSMENT.md](docs/SECURITY_ASSESSMENT.md) describes the extension's attack surface
and the findings reviewed so far.
