import { test, expect } from './fixtures/extension';
import type { Page } from '@playwright/test';

/**
 * The popup's failed-connection state (#11), driven with a stubbed background: a real
 * failed reconnect needs a profile whose signer cannot be reached. The building blocks
 * of the background side are unit-tested: SignerSlot's cooldown and clearFailure() in
 * lib/signer-slot.spec.ts, the popup's retry schedule in lib/reconnect-backoff.spec.ts.
 * The RECONNECT and GET_SESSION handlers themselves, and RECONNECT being refused to
 * content scripts, have no automated test; they were checked against the real extension.
 */
const FAILED_SESSION = {
  connected: false,
  reconnectionFailed: true,
  reconnectionFailedRelays: ['wss://relay.example.com'],
  activeProfileId: 'p1',
  profileName: 'Alice',
};

async function openFailedPopup(page: Page, extensionId: string): Promise<void> {
  await page.addInitScript((failedSession) => {
    const w = window as unknown as { __sent: { type: string }[] };
    w.__sent = [];
    const runtime = chrome.runtime as unknown as {
      sendMessage: (msg: { type: string }) => Promise<unknown>;
    };
    runtime.sendMessage = async (msg) => {
      w.__sent.push(msg);
      switch (msg.type) {
        case 'GET_SESSION':
          return failedSession;
        case 'RECONNECT':
          return {
            connected: false,
            reconnecting: true,
            reconnectingRelays: failedSession.reconnectionFailedRelays,
            activeProfileId: failedSession.activeProfileId,
          };
        case 'GET_PROFILES':
          return {
            profiles: [{ id: 'p1', name: 'Alice', connected: false }],
            activeProfileId: 'p1',
          };
        case 'GET_PERMISSIONS':
          return { permissions: {} };
        case 'GET_NOSTR_WHITELIST':
          return { whitelist: [] };
        default:
          return {};
      }
    };
  }, FAILED_SESSION);
  await page.goto(`chrome-extension://${extensionId}/popup.html`);
}

function sentTypes(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    (window as unknown as { __sent: { type: string }[] }).__sent.map((m) => m.type)
  );
}

test('failed connection offers Reconnect, with removal as a secondary action', async ({
  page,
  extensionId,
}) => {
  await openFailedPopup(page, extensionId);

  await expect(page.getByText(/Could not reach your signer/)).toBeVisible();
  await expect(page.getByText(/revoked access/)).toHaveCount(0);
  await expect(page.getByTestId('reconnect-button')).toBeVisible();
  await expect(page.getByTestId('reconnect-button')).toHaveText(/Reconnect/);
  await expect(page.getByTestId('remove-profile-button')).toBeVisible();
  // The popup schedules its own retry and says so.
  await expect(page.getByTestId('auto-reconnect-countdown')).toHaveText(
    /Trying again automatically in \d+ s/
  );
});

test('Reconnect sends RECONNECT and shows the reconnecting state', async ({
  page,
  extensionId,
}) => {
  await openFailedPopup(page, extensionId);
  await page.getByTestId('reconnect-button').click();

  await expect.poll(() => sentTypes(page)).toContain('RECONNECT');
  // Same spinner as after a profile switch, while the background reconnects.
  await expect(page.getByText('Loading')).toBeVisible();
  await expect(page.getByText('wss://relay.example.com'.replace('wss://', ''))).toBeVisible();
});

test('the popup retries on its own once the countdown ends', async ({ page, extensionId }) => {
  await page.clock.install();
  await openFailedPopup(page, extensionId);
  await expect(page.getByTestId('auto-reconnect-countdown')).toHaveText(
    /Trying again automatically in 15 s/
  );
  expect(await sentTypes(page)).not.toContain('RECONNECT');

  await page.clock.fastForward(16_000);
  await expect.poll(() => sentTypes(page)).toContain('RECONNECT');
});

test('Remove this profile still asks for confirmation', async ({ page, extensionId }) => {
  await openFailedPopup(page, extensionId);
  await page.getByTestId('remove-profile-button').click();

  await expect(page.getByText('Remove profile?')).toBeVisible();
  expect(await sentTypes(page)).not.toContain('REMOVE_PROFILE');
});
