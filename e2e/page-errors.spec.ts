import { test, expect } from './fixtures/extension';
import type { BrowserContext } from '@playwright/test';

/**
 * A site without an approval must not learn whether the user's signer is connected: with a
 * session it gets the prompt either way, and without one the same answer as for a stored deny.
 * A site that is allowed is told plainly.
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

async function seed(
  context: BrowserContext,
  extensionId: string,
  session: { signerPubkey: string; relays: string[] } | null
) {
  const setup = await context.newPage();
  await setup.goto(`chrome-extension://${extensionId}/popup.html`);
  await setup.evaluate(
    ({ origin, session }) =>
      chrome.storage.local.set({
        profiles: {
          P: {
            id: 'P',
            name: 'P',
            clientSecretHex: 'ab'.repeat(32),
            ...(session ? { session } : {}),
          },
        },
        activeProfileId: 'P',
        domain_policies_P: { [origin]: { getPublicKey: { decision: 'allow', created_at: 1 } } },
      }),
    { origin: APPROVED, session }
  );
  await setup.close();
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
  // Unreachable on purpose: the signer stays disconnected.
  await seed(context, extensionId, { signerPubkey: 'cd'.repeat(32), relays: ['ws://127.0.0.1:9'] });
  await serve(context);

  expect(await getPublicKeyError(context, APPROVED)).toBe(
    'Not connected to signer. Connect in the extension popup.'
  );

  // A site without an approval is asked about, as it would be with the signer connected.
  const prompt = context.waitForEvent('page', {
    predicate: (p) => p.url().includes('/prompt.html'),
  });
  const stranger = getPublicKeyError(context, STRANGER);
  await (await prompt).close();
  expect(await stranger).toBe('Permission denied');
});

test('without a session, only an approved site is told so', async ({ context, extensionId }) => {
  await seed(context, extensionId, null);
  await serve(context);

  expect(await getPublicKeyError(context, APPROVED)).toBe(
    'Not connected to signer. Connect in the extension popup.'
  );
  expect(await getPublicKeyError(context, STRANGER)).toBe('Permission denied');
});

test('a signEvent with a reactive (Proxy) event gets an answer, not a 60 s wait', async ({
  context,
  extensionId,
}) => {
  await seed(context, extensionId, null);
  await serve(context);
  const page = await context.newPage();
  await page.goto(`${STRANGER}/`);
  await page.waitForFunction(() => !!(window as unknown as { nostr?: unknown }).nostr);
  const outcome = await page.evaluate(() => {
    const nostr = (window as unknown as { nostr: { signEvent: (e: unknown) => Promise<unknown> } })
      .nostr;
    const event = new Proxy(
      { kind: 1, content: 'hi', tags: [], created_at: Math.floor(Date.now() / 1000) },
      {}
    );
    return Promise.race([
      nostr.signEvent(event).then(
        () => 'resolved',
        (e: Error) => e.message
      ),
      new Promise((r) => setTimeout(() => r('no answer'), 5000)),
    ]);
  });
  expect(outcome).toBe('Permission denied');
});
