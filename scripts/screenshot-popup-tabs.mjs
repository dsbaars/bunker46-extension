/**
 * Takes screenshots of each popup tab (Connection, Permissions, Settings) and of the
 * permission prompt.
 *
 * Prompt: the real prompt page. This script answers its GET_PERMISSION_GROUP the way the
 * background would, as e2e/permission-prompt.spec.ts does, so no connection is needed.
 * Popup: a demo profile with example permissions is written to storage, and the page answers
 * GET_SESSION (connected), the relay probe and the profile metadata itself. Everything else
 * (profiles, permissions, whitelist, settings) comes from the real background. All network
 * access is blocked, so no bunker, relay or account is involved and the result is the same
 * on every run.
 *
 * Run: pnpm run build && pnpm run screenshots
 *      SCREENSHOTS=prompt pnpm run screenshots   (prompt only)
 * Screenshots are saved to docs/screenshots/, 360px wide (the #app element).
 */
import { chromium } from '@playwright/test';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pathToExtension = path.resolve(__dirname, '..', '.output', 'chrome-mv3');
const outDir = path.resolve(__dirname, '..', 'docs', 'screenshots');

const POPUP_WIDTH = 360;

/** Example origin shown in the prompt screenshots. */
const PROMPT_ORIGIN = 'https://example.com';

/**
 * Screenshot the prompt for one signEvent request of `event.kind`. The background's reply to
 * GET_PERMISSION_GROUP is stubbed in the page; everything else is the real prompt.
 */
async function shootPrompt(context, extensionOrigin, { file, event, collapseRaw = false }) {
  const page = await context.newPage();
  await page.addInitScript(
    (group) => {
      window.close = () => {};
      chrome.runtime.sendMessage = async (msg) =>
        msg?.type === 'GET_PERMISSION_GROUP' ? group : {};
    },
    {
      requests: [{ requestId: 'screenshot', event }],
      identity: { name: DEMO.name, pubkey: DEMO.pubkey },
    }
  );
  await page.setViewportSize({ width: POPUP_WIDTH, height: 640 });
  const qs = new URLSearchParams({
    groupKey: `|${PROMPT_ORIGIN}|signEvent:${event.kind}`,
    origin: PROMPT_ORIGIN,
    method: 'signEvent',
    eventKind: String(event.kind),
  });
  await page.goto(`${extensionOrigin}/prompt.html?${qs.toString()}`);
  // Buttons are dimmed until the prompt has been on screen for a moment.
  await page.locator('[data-testid="prompt-decisions"][data-armed="true"]').waitFor();
  if (collapseRaw) await page.getByRole('button', { name: 'Hide raw message' }).click();
  // No hover state, and no focus ring on the initially focused "Deny" button.
  await page.mouse.move(0, 0);
  await page.evaluate(() => document.activeElement?.blur());
  await page.waitForTimeout(150);
  await page.locator('#app').screenshot({ path: path.join(outDir, file) });
  console.log(`Saved docs/screenshots/${file}`);
  await page.close();
}

/**
 * Screenshot the nostrconnect handoff confirmation. The background's reply to GET_HANDOFF is
 * stubbed in the page: a link from one site that names another app.
 */
async function shootHandoff(context, extensionOrigin) {
  const page = await context.newPage();
  await page.addInitScript(
    (handoff) => {
      window.close = () => {};
      chrome.runtime.sendMessage = async (msg) => (msg?.type === 'GET_HANDOFF' ? { handoff } : {});
    },
    {
      origin: 'https://evil.example',
      request: {
        clientPubkey: 'a'.repeat(64),
        relays: ['wss://relay.example.com'],
        name: 'Primal',
        url: 'https://primal.net',
        perms: ['sign_event:1', 'sign_event:22242', 'nip44_encrypt'],
      },
      target: 'https://bunker46.example.com',
    }
  );
  await page.setViewportSize({ width: POPUP_WIDTH, height: 640 });
  await page.goto(`${extensionOrigin}/handoff.html?id=screenshot`);
  await page.locator('[data-testid="handoff-decisions"][data-armed="true"]').waitFor();
  await page.mouse.move(0, 0);
  await page.evaluate(() => document.activeElement?.blur());
  await page.waitForTimeout(150);
  await page.locator('#app').screenshot({ path: path.join(outDir, 'handoff-confirmation.png') });
  console.log('Saved docs/screenshots/handoff-confirmation.png');
  await page.close();
}

/**
 * The demo identity shown in the popup screenshots. Its pubkey belongs to no one: it is derived
 * from sha256("bunker46 screenshot demo identity (not a real account)").
 */
const DEMO = {
  profileId: 'demo',
  name: 'Alice',
  pubkey: '79517cc4932139ee9b85bde3d85195d6a16b540e3e6a5a7b72dccbdd33021178',
  relays: ['wss://relay.nsec.app', 'wss://nos.lol'],
};

/** Storage as the extension writes it: one connected profile with a few approvals. */
function demoStorage() {
  const allow = { decision: 'allow', created_at: 1766188800000 };
  const deny = { decision: 'deny', created_at: 1766188800000 };
  const remoteSigner = 'a'.repeat(64);
  return {
    profiles: {
      [DEMO.profileId]: {
        id: DEMO.profileId,
        name: DEMO.name,
        clientSecretHex: '1'.repeat(64),
        session: {
          signerPubkey: DEMO.pubkey,
          relays: DEMO.relays,
          bunkerUri: `bunker://${remoteSigner}?${DEMO.relays.map((r) => `relay=${encodeURIComponent(r)}`).join('&')}`,
        },
      },
    },
    activeProfileId: DEMO.profileId,
    [`domain_policies_${DEMO.profileId}`]: {
      'https://example.com': { getPublicKey: allow, 'signEvent:1': allow, 'signEvent:7': allow },
      'https://nostr.example.org': { getPublicKey: allow, nip44_decrypt: allow },
      'https://tracker.example': { getPublicKey: deny },
    },
    [`privacyModeWhitelist_${DEMO.profileId}`]: ['https://example.com'],
    showNostrBadge: true,
  };
}

/**
 * Runs in the popup before its own code: answers the messages that would need a live bunker or
 * relays (the connection status, the relay probe, profile metadata); passes the rest on.
 */
function stubConnection({ session, profileName }) {
  const send = chrome.runtime.sendMessage.bind(chrome.runtime);
  chrome.runtime.sendMessage = async (msg, ...rest) => {
    switch (msg?.type) {
      case 'GET_SESSION':
      case 'RECONNECT':
        return session;
      case 'RELAY_AUTH_PROBE':
        return { results: Object.fromEntries((msg.relays ?? []).map((r) => [r, 'ok'])) };
      case 'FETCH_PROFILE_METADATA':
        return { success: true, name: profileName };
      default:
        return send(msg, ...rest);
    }
  };
}

async function main() {
  if (!fs.existsSync(path.join(pathToExtension, 'manifest.json'))) {
    console.error('Extension not built. Run: pnpm run build');
    process.exit(1);
  }

  const promptOnly = process.env.SCREENSHOTS === 'prompt';
  fs.mkdirSync(outDir, { recursive: true });

  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    args: [
      `--disable-extensions-except=${pathToExtension}`,
      `--load-extension=${pathToExtension}`,
      // Nothing leaves the machine: every host name fails to resolve.
      '--host-resolver-rules=MAP * ~NOTFOUND',
    ],
  });

  let [serviceWorker] = context.serviceWorkers();
  if (!serviceWorker) {
    serviceWorker = await context.waitForEvent('serviceworker');
  }
  const extensionId = serviceWorker.url().split('/')[2];
  const extensionOrigin = `chrome-extension://${extensionId}`;

  const now = Math.floor(Date.now() / 1000);
  // A note: the kind's name and NIP link, and the event itself.
  await shootPrompt(context, extensionOrigin, {
    file: 'prompt-permission.png',
    event: {
      kind: 1,
      content: 'Hello from Bunker46',
      tags: [['client', 'bunker46-extension']],
      created_at: now,
    },
  });
  // A relay login (NIP-42): the warning and the relay it is valid for.
  await shootPrompt(context, extensionOrigin, {
    file: 'prompt-login-warning.png',
    event: {
      kind: 22242,
      content: '',
      tags: [
        ['relay', 'wss://relay.example.com'],
        ['challenge', 'b6a1e4c2'],
      ],
      created_at: now,
    },
    collapseRaw: true,
  });

  await shootHandoff(context, extensionOrigin);

  if (promptOnly) {
    await context.close();
    return;
  }

  const optionsPage = await context.newPage();
  await optionsPage.goto(`${extensionOrigin}/options.html`);
  await optionsPage.evaluate((data) => chrome.storage.local.set(data), demoStorage());
  // Restart the background so it loads the demo profile like after a browser restart.
  const cdp = await context.newCDPSession(optionsPage);
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.stopAllWorkers');
  await cdp.detach();
  await optionsPage.close();

  const page = await context.newPage();
  await page.addInitScript(stubConnection, {
    session: {
      connected: true,
      signerPubkey: DEMO.pubkey,
      relays: DEMO.relays,
      profileName: DEMO.name,
      activeProfileId: DEMO.profileId,
    },
    profileName: DEMO.name,
  });
  await page.setViewportSize({ width: POPUP_WIDTH, height: 640 });
  await page.goto(`${extensionOrigin}/popup.html`);
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(600);

  const app = page.locator('#app');

  await app.screenshot({
    path: path.join(outDir, 'popup-connection.png'),
  });
  console.log('Saved docs/screenshots/popup-connection.png');

  await page.getByRole('button', { name: 'Permissions', exact: true }).click();
  await page.waitForTimeout(400);
  await app.screenshot({
    path: path.join(outDir, 'popup-permissions.png'),
  });
  console.log('Saved docs/screenshots/popup-permissions.png');

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.waitForTimeout(400);
  await app.screenshot({
    path: path.join(outDir, 'popup-settings.png'),
  });
  console.log('Saved docs/screenshots/popup-settings.png');

  await context.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
