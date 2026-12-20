import { test, expect } from './fixtures/extension';
import type { Page } from '@playwright/test';

/**
 * The popup reports, once, that a connect cleared the profile's permissions because it
 * connected the profile to a different identity (#13). The clearing itself is covered by
 * lib/identity-permissions.spec.ts; here only the notice message is stubbed and everything
 * else goes to the real background.
 */
const TOAST = 'Permissions cleared: this profile is now connected to a different identity.';

async function stubNotice(page: Page, cleared: boolean): Promise<void> {
  await page.addInitScript((value: boolean) => {
    const w = window as unknown as { __noticeRequests: number };
    w.__noticeRequests = 0;
    const runtime = chrome.runtime as unknown as {
      sendMessage: (msg: { type?: string }) => Promise<unknown>;
    };
    const real = runtime.sendMessage.bind(chrome.runtime);
    runtime.sendMessage = async (msg) => {
      if (msg?.type === 'TAKE_PERMISSIONS_CLEARED_NOTICE') {
        w.__noticeRequests++;
        return { cleared: value };
      }
      return real(msg);
    };
  }, cleared);
}

test('shows the notice when a connect cleared the permissions', async ({ page, extensionId }) => {
  await stubNotice(page, true);
  await page.goto(`chrome-extension://${extensionId}/popup.html`);
  await expect(page.getByText(TOAST)).toBeVisible();
});

test('asks once on open and shows nothing when nothing was cleared', async ({
  page,
  extensionId,
}) => {
  await stubNotice(page, false);
  await page.goto(`chrome-extension://${extensionId}/popup.html`);
  await expect(page.getByTestId('connection-tab-root')).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() => (window as unknown as { __noticeRequests: number }).__noticeRequests)
    )
    .toBe(1);
  await expect(page.getByText(TOAST)).toHaveCount(0);
});
