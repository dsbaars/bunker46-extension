import { test, expect } from './fixtures/extension';
import type { BrowserContext, Page } from '@playwright/test';

/**
 * A request belongs to the document that made it. A single-page client that changes its route
 * (history.pushState, a fragment) is still the same document and still waits for the answer;
 * a new page is not.
 */
const SITE = 'https://spa.test';

async function setup(context: BrowserContext, extensionId: string): Promise<void> {
  const setupPage = await context.newPage();
  await setupPage.goto(`chrome-extension://${extensionId}/popup.html`);
  await setupPage.evaluate(() =>
    chrome.storage.local.set({
      profiles: {
        P: {
          id: 'P',
          name: 'P',
          clientSecretHex: 'ab'.repeat(32),
          // Unreachable on purpose; a site without an approval is asked about anyway.
          session: { signerPubkey: 'cd'.repeat(32), relays: ['ws://127.0.0.1:9'] },
        },
      },
      activeProfileId: 'P',
    })
  );
  await setupPage.close();
  await context.route(`${SITE}/**`, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>spa</title>' })
  );
}

async function requestWithPrompt(context: BrowserContext): Promise<{ page: Page; prompt: Page }> {
  const page = await context.newPage();
  await page.goto(`${SITE}/`);
  await page.waitForFunction(() => !!(window as unknown as { nostr?: unknown }).nostr);
  const prompt = context.waitForEvent('page', {
    predicate: (p) => p.url().includes('/prompt.html'),
  });
  await page.evaluate(() => {
    const w = window as unknown as {
      nostr: { getPublicKey: () => Promise<string> };
      __result?: string;
    };
    void w.nostr.getPublicKey().then(
      () => (w.__result = 'resolved'),
      (e: Error) => (w.__result = e.message)
    );
  });
  return { page, prompt: await prompt };
}

test('a route change in a single-page client keeps its request and prompt', async ({
  context,
  extensionId,
}) => {
  await setup(context, extensionId);
  const { page, prompt } = await requestWithPrompt(context);

  await page.evaluate(() => history.pushState({}, '', '/thread/1'));
  await page.evaluate(() => (location.hash = '#reply'));
  await page.waitForTimeout(1000);
  expect(prompt.isClosed()).toBe(false);
  expect(await page.evaluate(() => (window as unknown as { __result?: string }).__result)).toBe(
    undefined
  );

  // Deciding still reaches the page that asked.
  await prompt.close();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __result?: string }).__result))
    .toBe('Permission denied');
});

test('loading a new page drops the request and takes its prompt down', async ({
  context,
  extensionId,
}) => {
  await setup(context, extensionId);
  const { page, prompt } = await requestWithPrompt(context);

  // The prompt can close before goto() returns, which waits for the new page's load event:
  // a close event that has already fired never reaches a listener added afterwards.
  const closed = prompt.waitForEvent('close', { timeout: 10_000 });
  await page.goto(`${SITE}/elsewhere`);
  await closed;
});
