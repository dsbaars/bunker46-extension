import { test, expect } from './fixtures/extension';
import type { Page } from '@playwright/test';

/**
 * The Permissions tab lists each origin once. Above five domains each card shows only its
 * domain until it is opened; https:// is left out of the label and http:// is kept.
 * GET_PERMISSIONS is stubbed; everything else goes to the real background.
 */
async function stubPermissions(page: Page, origins: string[]): Promise<void> {
  await page.addInitScript((list: string[]) => {
    const runtime = chrome.runtime as unknown as {
      sendMessage: (msg: { type?: string }) => Promise<unknown>;
    };
    const real = runtime.sendMessage.bind(chrome.runtime);
    runtime.sendMessage = async (msg) => {
      if (msg?.type === 'GET_PERMISSIONS') {
        const permissions: Record<string, unknown> = {};
        for (const origin of list) {
          permissions[origin] = { getPublicKey: { decision: 'allow', created_at: 1 } };
        }
        return { permissions };
      }
      return real(msg);
    };
  }, origins);
}

async function openPermissions(page: Page, extensionId: string): Promise<void> {
  await page.goto(`chrome-extension://${extensionId}/popup.html`);
  await page.getByRole('button', { name: 'Permissions', exact: true }).click();
}

const SIX = [
  'http://192.168.1.5:3000',
  'https://coracle.social',
  'https://iris.to',
  'https://primal.net',
  'https://snort.social',
  'https://zap.stream',
];

test('five domains or fewer stay open, without a toggle', async ({ page, extensionId }) => {
  await stubPermissions(page, SIX.slice(1));
  await openPermissions(page, extensionId);
  await expect(page.getByPlaceholder('Search domains... (5)')).toBeVisible();
  await expect(page.getByText('snort.social', { exact: true })).toBeVisible();
  await expect(page.locator('[aria-expanded]')).toHaveCount(0);
  await expect(page.getByText('Allowed')).toHaveCount(5);
});

test('above five domains each card shows only its domain until opened', async ({
  page,
  extensionId,
}) => {
  await stubPermissions(page, SIX);
  await openPermissions(page, extensionId);
  await expect(page.getByPlaceholder('Search domains... (6)')).toBeVisible();

  const snort = page.getByRole('button', { name: 'snort.social', exact: true });
  await expect(snort).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByText('Allowed')).toHaveCount(0);

  await snort.click();
  await expect(snort).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByText('Allowed')).toHaveCount(1);

  await snort.click();
  await expect(page.getByText('Allowed')).toHaveCount(0);
});

test('labels leave out https:// and keep http://', async ({ page, extensionId }) => {
  await stubPermissions(page, SIX);
  await openPermissions(page, extensionId);
  await expect(
    page.getByRole('button', { name: 'http://192.168.1.5:3000', exact: true })
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'zap.stream', exact: true })).toBeVisible();
  await expect(page.getByText('https://', { exact: false })).toHaveCount(0);
});

test('a search down to five domains opens them', async ({ page, extensionId }) => {
  await stubPermissions(page, SIX);
  await openPermissions(page, extensionId);
  await page.getByPlaceholder('Search domains... (6)').fill('https');
  await expect(page.locator('[aria-expanded]')).toHaveCount(0);
  await expect(page.getByText('Allowed')).toHaveCount(5);
});
