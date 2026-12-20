import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The page-side timeout of public/nostr-provider.js, without the extension: nothing answers
 * here, so every request stays pending until the provider gives up.
 */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROVIDER = readFileSync(path.join(__dirname, '..', 'public', 'nostr-provider.js'), 'utf8');

async function loadProvider(page: Page): Promise<void> {
  await page.clock.install();
  await page.setContent('<!doctype html><title>t</title>');
  await page.evaluate(() => {
    const w = window as unknown as { __ids: string[]; __hidden: boolean };
    w.__ids = [];
    w.__hidden = false;
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => (w.__hidden ? 'hidden' : 'visible'),
    });
    document.addEventListener('nip07-request', (e) =>
      w.__ids.push((e as CustomEvent<{ id: string }>).detail.id)
    );
  });
  await page.addScriptTag({ content: PROVIDER });
}

/** Start getPublicKey and record how it settles. */
async function startRequest(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as {
      nostr: { getPublicKey: () => Promise<string> };
      __outcome: string;
    };
    w.__outcome = 'pending';
    w.nostr.getPublicKey().then(
      () => (w.__outcome = 'resolved'),
      (e: Error) => (w.__outcome = e.message)
    );
  });
}

const outcome = (page: Page) =>
  page.evaluate(() => (window as unknown as { __outcome: string }).__outcome);

const setHidden = (page: Page, hidden: boolean) =>
  page.evaluate((h) => {
    (window as unknown as { __hidden: boolean }).__hidden = h;
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);

/** What the content script posts while the extension still works on a request. */
const heartbeat = (page: Page) =>
  page.evaluate(() => {
    const id = (window as unknown as { __ids: string[] }).__ids[0];
    window.postMessage({ type: 'nip07-pending', payload: { id } }, '*');
  });

test('a request without any sign of life times out after 60 s', async ({ page }) => {
  await loadProvider(page);
  await startRequest(page);
  await page.clock.runFor(59_000);
  expect(await outcome(page)).toBe('pending');
  await page.clock.runFor(2_000);
  expect(await outcome(page)).toBe('NIP-07 request timeout');
});

test('each heartbeat from the extension gives the request a fresh 60 s', async ({ page }) => {
  await loadProvider(page);
  await startRequest(page);
  for (let i = 0; i < 5; i++) {
    await page.clock.runFor(50_000);
    await heartbeat(page);
  }
  expect(await outcome(page)).toBe('pending');
  await page.clock.runFor(61_000);
  expect(await outcome(page)).toBe('NIP-07 request timeout');
});

test('time spent hidden, e.g. behind the prompt tab, does not count', async ({ page }) => {
  await loadProvider(page);
  await startRequest(page);
  await page.clock.runFor(20_000);
  await setHidden(page, true);
  await page.clock.runFor(10 * 60_000);
  expect(await outcome(page)).toBe('pending');

  // Back in front: the 40 s that were left still apply.
  await setHidden(page, false);
  await page.clock.runFor(39_000);
  expect(await outcome(page)).toBe('pending');
  await page.clock.runFor(2_000);
  expect(await outcome(page)).toBe('NIP-07 request timeout');
});

test('ignores heartbeats for other requests', async ({ page }) => {
  await loadProvider(page);
  await startRequest(page);
  await page.clock.runFor(50_000);
  await page.evaluate(() =>
    window.postMessage({ type: 'nip07-pending', payload: { id: 'someone-else' } }, '*')
  );
  await page.clock.runFor(11_000);
  expect(await outcome(page)).toBe('NIP-07 request timeout');
});
