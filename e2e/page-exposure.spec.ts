import { test, expect } from './fixtures/extension';
import type { BrowserContext, Page } from '@playwright/test';

/**
 * What a web page can learn about the extension. Pages are served by route() on .test hosts,
 * so nothing leaves the machine.
 */
const SITE = 'https://exposure.test';
const BUNKER46 = 'https://bunker46.test';
const NOSTRCONNECT =
  'nostrconnect://' + 'a'.repeat(64) + '?relay=wss%3A%2F%2Frelay.example&secret=s3cret';

/** Records window messages and clicks from the first moment page script runs. */
const PAGE = `<!doctype html><title>t</title>
<script>
  window.__msgs = [];
  addEventListener('message', (e) => { try { __msgs.push(JSON.stringify(e.data)); } catch {} });
  addEventListener('click', (e) => { window.__click = e; }, true);
</script>
<a id="nc" href="${NOSTRCONNECT}">connect</a>`;

/**
 * Dispatches the events the extension's content script listens for, with getters in their
 * detail, from the first moment page script runs and again after load. Copying the detail into
 * the content script's world would run the getters, which tells the page the extension is
 * there.
 */
const PROBE_PAGE = `<!doctype html><title>probe</title>
<script>
  window.__hits = [];
  // The provider's request event, and the event WXT content scripts announce themselves with
  // (named after the extension id, which is public for a store build).
  const types = ['nip07-request'];
  const id = new URLSearchParams(location.search).get('id');
  if (id) types.push(id + ':content:wxt:content-script-started');
  const probe = (type, when) => document.dispatchEvent(new CustomEvent(type, { detail: {
    get id() { __hits.push(when + ' ' + type); return 'probe'; },
    get method() { return 'probe'; },
    get contentScriptName() { __hits.push(when + ' ' + type); return 'probe'; },
    get messageId() { return 'probe'; },
  } }));
  for (const type of types) probe(type, 'head');
  addEventListener('load', () => { for (const type of types) probe(type, 'load'); });
</script>`;

async function serve(context: BrowserContext, headers: Record<string, string> = {}) {
  await context.route(`${SITE}/**`, (route) =>
    route.fulfill({ contentType: 'text/html', headers, body: PAGE })
  );
  // Registered last, so it takes precedence over the route above.
  await context.route(`${SITE}/probe**`, (route) =>
    route.fulfill({ contentType: 'text/html', headers, body: PROBE_PAGE })
  );
  await context.route(`${BUNKER46}/**`, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>bunker46</title>' })
  );
}

async function setStorage(context: BrowserContext, extensionId: string, items: object) {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/popup.html`);
  await page.evaluate((i) => chrome.storage.local.set(i), items);
  await page.close();
}

/** window.nostr after the content script had time to get its answer. */
async function nostrAfterLoad(page: Page): Promise<string> {
  await page.waitForTimeout(1500);
  return page.evaluate(() => typeof (window as unknown as { nostr?: unknown }).nostr);
}

/** Click the nostrconnect link for real and report whether something swallowed it. */
async function clickNostrConnect(page: Page): Promise<boolean> {
  await page.click('#nc', { noWaitAfter: true });
  return page.evaluate(
    () => (window as unknown as { __click?: Event }).__click?.defaultPrevented ?? false
  );
}

test('no extension file can be loaded by a page', async ({ context, extensionId }) => {
  await serve(context);
  const page = await context.newPage();
  await page.goto(`${SITE}/`);
  const status = await page.evaluate(async (id) => {
    try {
      return String((await fetch(`chrome-extension://${id}/nostr-provider.js`)).status);
    } catch {
      return 'blocked';
    }
  }, extensionId);
  expect(status).toBe('blocked');
});

test('a page gets window.nostr from the injected provider and no WXT announcement', async ({
  context,
}) => {
  await serve(context);
  const page = await context.newPage();
  await page.goto(`${SITE}/`);
  expect(await nostrAfterLoad(page)).toBe('object');
  const msgs = await page.evaluate(() => (window as unknown as { __msgs: string[] }).__msgs);
  expect(msgs.filter((m) => m.includes('wxt'))).toEqual([]);
});

test('privacy mode leaves a non-whitelisted page with nothing to detect', async ({
  context,
  extensionId,
}) => {
  await setStorage(context, extensionId, {
    privacyMode: true,
    useBunker46: true,
    bunker46BaseUrl: BUNKER46,
  });
  await serve(context);
  const page = await context.newPage();
  await page.goto(`${SITE}/`);

  expect(await nostrAfterLoad(page)).toBe('undefined');
  // A forged request gets no answer at all.
  await page.evaluate(() =>
    document.dispatchEvent(
      new CustomEvent('nip07-request', { detail: { id: 'x', method: 'getPublicKey' } })
    )
  );
  await page.waitForTimeout(500);
  const msgs = await page.evaluate(() => (window as unknown as { __msgs: string[] }).__msgs);
  expect(msgs).toEqual([]);
  // The nostrconnect: link behaves as without the extension.
  expect(await clickNostrConnect(page)).toBe(false);
});

test('privacy mode: events a page dispatches tell it nothing either', async ({
  context,
  extensionId,
}) => {
  await setStorage(context, extensionId, { privacyMode: true });
  await serve(context);
  const page = await context.newPage();
  await page.goto(`${SITE}/probe?id=${extensionId}`);
  expect(await nostrAfterLoad(page)).toBe('undefined');
  expect(await page.evaluate(() => (window as unknown as { __hits: string[] }).__hits)).toEqual([]);
});

test('a CSP-sandboxed document does not act as its URL origin', async ({ context }) => {
  await serve(context, { 'content-security-policy': 'sandbox allow-scripts' });
  const page = await context.newPage();
  await page.goto(`${SITE}/upload`);
  expect(await nostrAfterLoad(page)).toBe('undefined');
});

test('nostrconnect: links are only taken over when the handoff is on', async ({
  context,
  extensionId,
}) => {
  await serve(context);
  const off = await context.newPage();
  await off.goto(`${SITE}/`);
  await nostrAfterLoad(off);
  expect(await clickNostrConnect(off)).toBe(false);

  await setStorage(context, extensionId, { useBunker46: true, bunker46BaseUrl: BUNKER46 });
  const on = await context.newPage();
  await on.goto(`${SITE}/`);
  await nostrAfterLoad(on);
  // First a confirmation that names the site the link came from.
  const confirmation = context.waitForEvent('page', (p) => p.url().includes('/handoff.html'));
  expect(await clickNostrConnect(on)).toBe(true);
  const page = await confirmation;
  await expect(page.getByTestId('handoff-origin')).toHaveText(SITE);
  await expect(page.getByTestId('handoff-target')).toHaveText(BUNKER46);
  await expect(page.getByTestId('handoff-decisions')).toHaveAttribute('data-armed', 'true');
  // The tab the extension opens may start loading before route() reaches it, so check
  // the request rather than the page.
  const handoff = context.waitForEvent('request', (r) => r.url().startsWith(BUNKER46));
  await page.getByRole('button', { name: 'Open in Bunker46' }).click();
  expect((await handoff).url()).toContain(`${BUNKER46}/connections?import=nostrconnect`);
});

test('a cancelled nostrconnect: handoff opens nothing', async ({ context, extensionId }) => {
  await setStorage(context, extensionId, { useBunker46: true, bunker46BaseUrl: BUNKER46 });
  await serve(context);
  const site = await context.newPage();
  await site.goto(`${SITE}/`);
  await nostrAfterLoad(site);
  const requests: string[] = [];
  context.on('request', (r) => requests.push(r.url()));
  const confirmation = context.waitForEvent('page', (p) => p.url().includes('/handoff.html'));
  await clickNostrConnect(site);
  const page = await confirmation;
  // Listen before clicking: the page may close before click() returns.
  const closed = page.waitForEvent('close');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await closed;
  await site.waitForTimeout(500);
  expect(requests.filter((u) => u.startsWith(BUNKER46))).toEqual([]);
});

test('typing into the page underneath cannot reach and press "Open in Bunker46"', async ({
  context,
  extensionId,
}) => {
  await setStorage(context, extensionId, { useBunker46: true, bunker46BaseUrl: BUNKER46 });
  await serve(context);
  const site = await context.newPage();
  await site.goto(`${SITE}/`);
  await nostrAfterLoad(site);
  const requests: string[] = [];
  context.on('request', (r) => requests.push(r.url()));
  const confirmation = context.waitForEvent('page', (p) => p.url().includes('/handoff.html'));
  await clickNostrConnect(site);
  const page = await confirmation;
  const decisions = page.getByTestId('handoff-decisions');
  await expect(decisions).toHaveAttribute('data-armed', 'true');
  // Someone still typing when the confirmation opened: the keys land on "Open", and the Enter
  // that ends their input would press it.
  await page.getByRole('button', { name: 'Open in Bunker46' }).focus();
  await page.keyboard.type('hunter2', { delay: 40 });
  await page.keyboard.press('Enter');
  await page.waitForTimeout(500);
  expect(requests.filter((u) => u.startsWith(BUNKER46))).toEqual([]);
  await expect(decisions).toHaveAttribute('data-armed', 'true');
});
