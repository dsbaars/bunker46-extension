import { test, expect } from './fixtures/extension';
import type { BrowserContext } from '@playwright/test';

/**
 * A site without an approval must not learn whether the user's signer is connected: it gets
 * the same answer as for a stored deny. A site that is allowed is told plainly.
 */
const APPROVED = 'https://approved.test';
const STRANGER = 'https://stranger.test';

async function serve(context: BrowserContext) {
  for (const origin of [APPROVED, STRANGER]) {
    await context.route(`${origin}/**`, (route) =>
      route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>t</title>' })
    );
  }
}

async function getPublicKeyError(context: BrowserContext, origin: string): Promise<string> {
  const page = await context.newPage();
  await page.goto(`${origin}/`);
  await page.waitForFunction(() => !!(window as unknown as { nostr?: unknown }).nostr);
  return page.evaluate(() =>
    (window as unknown as { nostr: { getPublicKey: () => Promise<string> } }).nostr
      .getPublicKey()
      .then(
        () => 'resolved',
        (e: Error) => e.message
      )
  );
}

test('only an approved site learns that the signer is not connected', async ({
  context,
  extensionId,
}) => {
  const setup = await context.newPage();
  await setup.goto(`chrome-extension://${extensionId}/popup.html`);
  await setup.evaluate(
    (origin) =>
      chrome.storage.local.set({
        profiles: {
          P: {
            id: 'P',
            name: 'P',
            clientSecretHex: 'ab'.repeat(32),
            // Unreachable on purpose: the signer stays disconnected.
            session: { signerPubkey: 'cd'.repeat(32), relays: ['ws://127.0.0.1:9'] },
          },
        },
        activeProfileId: 'P',
        domain_policies_P: { [origin]: { getPublicKey: { decision: 'allow', created_at: 1 } } },
      }),
    APPROVED
  );
  await setup.close();
  await serve(context);

  expect(await getPublicKeyError(context, APPROVED)).toBe(
    'Not connected to signer. Connect in the extension popup.'
  );
  expect(await getPublicKeyError(context, STRANGER)).toBe('Permission denied');
});
