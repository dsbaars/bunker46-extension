import { test, expect } from './fixtures/extension';

/**
 * storage.local holds each profile's NIP-46 client secret and the permission maps. Chrome
 * exposes it to content scripts unless the extension restricts it (lib/storage-access.ts).
 * This runs code in the content script's own isolated world, as a compromised renderer or an
 * extension with the `debugger` permission could, and checks that storage is out of reach
 * there while extension pages keep their access.
 */
const PAGE_URL = 'https://storage-access.test/';

test('content scripts cannot reach storage.local; extension pages can', async ({
  context,
  extensionId,
}) => {
  await context.route(PAGE_URL, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>t</title>' })
  );
  const page = await context.newPage();

  const cdp = await context.newCDPSession(page);
  const contentScriptWorlds: number[] = [];
  cdp.on('Runtime.executionContextCreated', ({ context: ctx }) => {
    if (ctx.origin === `chrome-extension://${extensionId}`) contentScriptWorlds.push(ctx.id);
  });
  await cdp.send('Runtime.enable');
  await page.goto(PAGE_URL);
  await expect.poll(() => contentScriptWorlds.length).toBeGreaterThan(0);

  const tryStorage = async (expression: string): Promise<string> => {
    const { result } = await cdp.send('Runtime.evaluate', {
      expression,
      contextId: contentScriptWorlds.at(-1),
      awaitPromise: true,
      returnByValue: true,
    });
    return String(result.value);
  };
  const read = `chrome.storage.local.get(null).then(() => 'allowed', (e) => e.message)`;
  const write = `chrome.storage.local.set({ probe: 1 }).then(() => 'allowed', (e) => e.message)`;

  await expect.poll(() => tryStorage(read)).toMatch(/not allowed/);
  expect(await tryStorage(write)).toMatch(/not allowed/);

  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  const fromExtensionPage = await popup.evaluate(() =>
    chrome.storage.local.get(null).then(
      () => 'allowed',
      (e: Error) => e.message
    )
  );
  expect(fromExtensionPage).toBe('allowed');
});
