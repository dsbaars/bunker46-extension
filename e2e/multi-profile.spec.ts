import { test, expect } from './fixtures/extension';

const STORAGE_KEY_PROFILES = 'profiles';
const STORAGE_KEY_ACTIVE_PROFILE_ID = 'activeProfileId';

/** Seed extension storage with multi-profile enabled and one profile so the profile switcher appears. */
async function seedMultiProfileWithOneProfile(page: import('@playwright/test').Page) {
  const profileId = 'e2e-profile-1';
  const clientSecretHex = '0'.repeat(64); // minimal valid-length hex
  // Each test starts from a fresh install, where the background's
  // migrateToProfiles() reads storage and then initialises `profiles` to {}.
  // A seed written between that read and write is overwritten, so wait for
  // the background to finish initialising before seeding.
  await expect
    .poll(() =>
      page.evaluate(
        async (key: string) => (await chrome.storage.local.get(key))[key] !== undefined,
        STORAGE_KEY_PROFILES
      )
    )
    .toBe(true);
  await page.evaluate(
    async ({
      profilesKey,
      activeIdKey,
      pid,
      secret,
    }: {
      profilesKey: string;
      activeIdKey: string;
      pid: string;
      secret: string;
    }) => {
      await chrome.storage.local.set({
        multiProfileEnabled: true,
        [profilesKey]: {
          [pid]: {
            id: pid,
            name: 'E2E Test Profile',
            clientSecretHex: secret,
          },
        },
        [activeIdKey]: pid,
      });
    },
    {
      profilesKey: STORAGE_KEY_PROFILES,
      activeIdKey: STORAGE_KEY_ACTIVE_PROFILE_ID,
      pid: profileId,
      secret: clientSecretHex,
    }
  );
}

test.describe('Multiple profiles', () => {
  test('Settings tab shows Multiple profiles card and switch', async ({ page, extensionId }) => {
    await page.goto(`chrome-extension://${extensionId}/popup.html`);
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await expect(page.getByText('Multiple profiles')).toBeVisible();
    await expect(
      page.getByText(/Show profile switcher and allow adding multiple connections/)
    ).toBeVisible();
    await expect(page.getByRole('switch', { name: /Multiple profiles/i })).toBeVisible();
  });

  test('when multi-profile is enabled and one profile exists, profile switcher is visible', async ({
    page,
    extensionId,
  }) => {
    await page.goto(`chrome-extension://${extensionId}/popup.html`);
    await seedMultiProfileWithOneProfile(page);
    await page.goto(`chrome-extension://${extensionId}/popup.html`);
    await expect(page.getByTitle('Switch profile')).toBeVisible();
    await expect(page.getByText('E2E Test Profile')).toBeVisible();
  });

  test('profile switcher dropdown shows Add another connection', async ({ page, extensionId }) => {
    await page.goto(`chrome-extension://${extensionId}/popup.html`);
    await seedMultiProfileWithOneProfile(page);
    await page.goto(`chrome-extension://${extensionId}/popup.html`);
    await expect(page.getByTitle('Switch profile')).toBeVisible();
    await page.getByTitle('Switch profile').click();
    await expect(page.getByRole('button', { name: 'Add another connection' })).toBeVisible();
  });

  test('profiles with the same name are told apart by their npub', async ({
    page,
    extensionId,
  }) => {
    await page.goto(`chrome-extension://${extensionId}/popup.html`);
    await seedMultiProfileWithOneProfile(page);
    // Unreachable relays: the sessions stay disconnected.
    const session = (pubkey: string) => ({ signerPubkey: pubkey, relays: ['ws://127.0.0.1:9'] });
    await page.evaluate(
      async ({ a, b }) => {
        await chrome.storage.local.set({
          profiles: {
            A: { id: 'A', name: 'Alice', clientSecretHex: '1'.repeat(64), session: a },
            // A copied name with a hidden character and a direction override in it.
            B: { id: 'B', name: 'Al\u200bice\u202e', clientSecretHex: '2'.repeat(64), session: b },
          },
          activeProfileId: 'A',
        });
      },
      { a: session('aa'.repeat(32)), b: session('bb'.repeat(32)) }
    );
    await page.goto(`chrome-extension://${extensionId}/popup.html`);
    await page.getByTitle('Switch profile').click();
    const npubs = page.getByTestId('profile-npub');
    await expect(npubs).toHaveCount(2);
    const [first, second] = await npubs.allTextContents();
    expect(first).not.toBe(second);
    // The copied name is shown cleaned, so it reads the same, and only the npub differs.
    const body = await page.locator('body').innerText();
    expect(body).not.toMatch(/[\u200b\u202e]/);
  });
});
