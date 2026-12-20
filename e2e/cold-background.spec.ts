import { test, expect } from './fixtures/extension';
import type { Page } from '@playwright/test';

/**
 * A change from the popup must land even when its message is what wakes the background.
 * Chrome stops an idle service worker after ~30 s; the next message is dispatched before the
 * async startup has loaded the active profile, and used to be applied to no profile while the
 * popup reported success.
 */
const SITE = 'https://site.test';
const allow = { decision: 'allow', created_at: 1 };

async function seed(page: Page) {
  await page.evaluate(
    ({ site, rule }) =>
      chrome.storage.local.set({
        profiles: {
          P: {
            id: 'P',
            name: 'P',
            clientSecretHex: 'ab'.repeat(32),
            // Unreachable on purpose: the reconnect at startup fails fast and stays local.
            session: { signerPubkey: 'cd'.repeat(32), relays: ['ws://127.0.0.1:9'] },
          },
        },
        activeProfileId: 'P',
        domain_policies_P: { [site]: { getPublicKey: rule, 'signEvent:1': rule } },
        privacyModeWhitelist_P: [site],
      }),
    { site: SITE, rule: allow }
  );
}

/** Stop the extension's service worker the way Chrome does when it is idle. */
async function stopServiceWorker(page: Page, extensionId: string) {
  const cdp = await page.context().newCDPSession(page);
  const running = new Map<string, string>();
  cdp.on('ServiceWorker.workerVersionUpdated', ({ versions }) => {
    for (const v of versions) {
      if (v.scriptURL.startsWith(`chrome-extension://${extensionId}/`)) {
        running.set(v.versionId, v.runningStatus);
      }
    }
  });
  await cdp.send('ServiceWorker.enable');
  await expect.poll(() => running.size).toBeGreaterThan(0);
  for (const [versionId] of running) await cdp.send('ServiceWorker.stopWorker', { versionId });
  await expect.poll(() => [...running.values()].every((s) => s === 'stopped')).toBe(true);
  await cdp.detach();
}

async function openSettledPopup(page: Page, extensionId: string) {
  await page.goto(`chrome-extension://${extensionId}/popup.html`);
  await page.waitForTimeout(1000);
}

test('Revoke lands when its message wakes the background', async ({ page, extensionId }) => {
  await openSettledPopup(page, extensionId);
  await seed(page);
  await stopServiceWorker(page, extensionId);

  const reply = await page.evaluate(
    (origin) =>
      chrome.runtime.sendMessage({ type: 'REMOVE_PERMISSION', origin, method: 'signEvent:1' }),
    SITE
  );
  expect(reply).toEqual({});
  const stored = await page.evaluate(() => chrome.storage.local.get('domain_policies_P'));
  expect(stored.domain_policies_P).toEqual({ [SITE]: { getPublicKey: allow } });
});

test('Log out lands when its message wakes the background', async ({ page, extensionId }) => {
  await openSettledPopup(page, extensionId);
  await seed(page);
  await stopServiceWorker(page, extensionId);

  await page.evaluate(() => chrome.runtime.sendMessage({ type: 'FULL_LOGOUT' }));
  const stored = await page.evaluate(() =>
    chrome.storage.local.get(['profiles', 'domain_policies_P', 'privacyModeWhitelist_P'])
  );
  expect(stored.profiles.P.session).toBeUndefined();
  // A fresh client key: the old one may still be authorized in the bunker.
  expect(stored.profiles.P.clientSecretHex).toMatch(/^[0-9a-f]{64}$/);
  expect(stored.profiles.P.clientSecretHex).not.toBe('ab'.repeat(32));
  expect(stored.domain_policies_P ?? {}).toEqual({});
  expect(stored.privacyModeWhitelist_P ?? []).toEqual([]);
});

test('a change is applied to the profile the page shows, not the active one', async ({
  page,
  extensionId,
}) => {
  await openSettledPopup(page, extensionId);
  await seed(page);
  await page.evaluate(
    ({ site, rule }) =>
      chrome.storage.local.set({
        profiles: {
          P: { id: 'P', name: 'P', clientSecretHex: 'ab'.repeat(32) },
          Q: { id: 'Q', name: 'Q', clientSecretHex: 'ef'.repeat(32) },
        },
        activeProfileId: 'Q',
        domain_policies_Q: { [site]: { 'signEvent:1': rule } },
      }),
    { site: SITE, rule: allow }
  );
  await stopServiceWorker(page, extensionId);

  // A popup still showing P revokes P's rule, although Q is active by now.
  await page.evaluate(
    (origin) =>
      chrome.runtime.sendMessage({ type: 'REMOVE_DOMAIN_PERMISSIONS', origin, profileId: 'P' }),
    SITE
  );
  const stored = await page.evaluate(() =>
    chrome.storage.local.get(['domain_policies_P', 'domain_policies_Q'])
  );
  expect(stored.domain_policies_P).toEqual({});
  expect(stored.domain_policies_Q).toEqual({ [SITE]: { 'signEvent:1': allow } });

  const refused = await page.evaluate(() =>
    chrome.runtime.sendMessage({
      type: 'REMOVE_PERMISSION',
      origin: 'x',
      method: 'y',
      profileId: 'gone',
    })
  );
  expect(refused).toEqual({ error: 'Unknown profile' });
});
