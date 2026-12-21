import { test as base, chromium, type BrowserContext, type Worker } from '@playwright/test';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const pathToExtension = path.join(__dirname, '..', '..', '.output', 'chrome-mv3');

/**
 * The extension's service worker, once its startup has set up storage. Tests seed
 * chrome.storage.local straight from an extension page, behind the background's back. On a
 * fresh profile the startup (migrateToProfiles) reads storage and, finding no profiles, writes an
 * empty map: a seed that lands between that read and that write is wiped, and the test goes on
 * with the active profile id it set but no profile. On a CI runner the startup can take long
 * enough for that, and a request then got "Permission denied" without any prompt.
 */
async function startedServiceWorker(context: BrowserContext): Promise<Worker> {
  const serviceWorker =
    context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  await serviceWorker.evaluate(async () => {
    while ((await chrome.storage.local.get('profiles')).profiles === undefined) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  });
  return serviceWorker;
}

/**
 * Launch the extension in a persistent context with the given locale.
 * Use for i18n e2e tests. Caller must call context.close() when done.
 * Pass a BCP 47 language tag (e.g. 'en', 'nl', 'de', 'es') so the extension's
 * chrome.i18n uses the matching _locales/* messages.
 */
export async function launchExtensionWithLocale(
  locale: string
): Promise<{ context: BrowserContext; extensionId: string }> {
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    locale,
    args: [
      `--disable-extensions-except=${pathToExtension}`,
      `--load-extension=${pathToExtension}`,
      `--lang=${locale}`,
    ],
  });
  const extensionId = (await startedServiceWorker(context)).url().split('/')[2]!;
  return { context, extensionId };
}

export const test = base.extend<{
  context: BrowserContext;
  extensionId: string;
}>({
  // eslint-disable-next-line no-empty-pattern -- Playwright fixture with no deps
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      headless: true,
      locale: 'en',
      args: [
        `--disable-extensions-except=${pathToExtension}`,
        `--load-extension=${pathToExtension}`,
        '--lang=en',
      ],
    });
    await startedServiceWorker(context);
    await use(context);
    await context.close();
  },
  extensionId: async ({ context }, use) => {
    await use((await startedServiceWorker(context)).url().split('/')[2]!);
  },
});

export const expect = test.expect;
