import { test, expect } from './fixtures/extension';
import type { Page } from '@playwright/test';

/**
 * Drives the built prompt window with a stubbed background: the real permission
 * flow needs a connected NIP-46 signer, so the group contents are injected here.
 * Grouping and queueing semantics are covered by lib/permission-queue.spec.ts.
 */
type StubRequest = { requestId: string; event: unknown; peer?: string };
type GroupExtras = {
  identity?: { name: string | null; pubkey: string };
  allowAlways?: boolean;
  denyAlways?: boolean;
  incognito?: boolean;
  container?: boolean;
};

async function openPrompt(
  page: Page,
  extensionId: string,
  opts: {
    method: string;
    eventKind?: number;
    origin?: string;
    requests: StubRequest[];
    extras?: GroupExtras;
  }
): Promise<void> {
  await page.addInitScript(
    ({ group, extras }: { group: Record<string, unknown>; extras: GroupExtras }) => {
      const w = window as unknown as {
        __sent: unknown[];
        __listeners: ((msg: unknown) => void)[];
        __closeCalls: number;
        __keepaliveReply: unknown;
        __responseReply: unknown;
        close: () => void;
      };
      w.__sent = [];
      w.__listeners = [];
      w.__closeCalls = 0;
      w.__keepaliveReply = {};
      w.__responseReply = { applied: true };
      // Keep the window alive after a decision so the test can inspect what was sent.
      w.close = () => {
        w.__closeCalls++;
      };
      const runtime = chrome.runtime as unknown as {
        sendMessage: (msg: unknown) => Promise<unknown>;
        onMessage: {
          addListener: (fn: (msg: unknown) => void) => void;
          removeListener: () => void;
        };
      };
      runtime.sendMessage = async (msg: unknown) => {
        w.__sent.push(msg);
        if ((msg as { type: string }).type === 'GET_PERMISSION_GROUP')
          return { ...group, ...extras };
        if ((msg as { type: string }).type === 'PROMPT_KEEPALIVE') return w.__keepaliveReply;
        if ((msg as { type: string }).type === 'PERMISSION_RESPONSE') return w.__responseReply;
        return {};
      };
      runtime.onMessage.addListener = (fn) => w.__listeners.push(fn);
      runtime.onMessage.removeListener = () => {};
    },
    {
      // What the background answers: the prompt's URL carries only its id.
      group: {
        origin: opts.origin ?? 'https://client.test',
        method: opts.method,
        eventKind: opts.eventKind ?? null,
        requests: opts.requests,
      },
      extras: opts.extras ?? {},
    }
  );

  await page.goto(`chrome-extension://${extensionId}/prompt.html?id=test-prompt`);
}

function signRequests(n: number): StubRequest[] {
  return Array.from({ length: n }, (_, i) => ({
    requestId: `req-${i + 1}`,
    event: { kind: 22242, content: `request ${i + 1}`, tags: [], created_at: 1700000000 + i },
  }));
}

async function sentDecision(page: Page): Promise<{ decision?: string; approved?: string[] }> {
  return page.evaluate(() => {
    const sent = (window as unknown as { __sent: { type: string }[] }).__sent;
    return (sent.find((m) => m.type === 'PERMISSION_RESPONSE') ?? {}) as {
      decision?: string;
      approved?: string[];
    };
  });
}

test('single request looks exactly as before: no count, no pager', async ({
  page,
  extensionId,
}) => {
  await openPrompt(page, extensionId, {
    method: 'signEvent',
    eventKind: 22242,
    requests: signRequests(1),
  });

  await expect(page.getByTestId('prompt-origin')).toHaveText('https://client.test');
  await expect(page.getByTestId('prompt-origin-insecure')).toHaveCount(0);
  await expect(page.getByText('Event kind 22242')).toBeVisible();
  await expect(page.getByText(/\d+ requests/)).toHaveCount(0);
  await expect(page.getByText(/Request \d+ of \d+/)).toHaveCount(0);
  await expect(page.getByText('Applies to all requests shown here')).toHaveCount(0);
});

test('a group shows its size and applies one decision to all of it', async ({
  page,
  extensionId,
}) => {
  await openPrompt(page, extensionId, {
    method: 'signEvent',
    eventKind: 22242,
    requests: signRequests(5),
  });

  await expect(page.getByText('5 requests')).toBeVisible();
  await expect(page.getByText('Applies to all requests shown here')).toBeVisible();

  await page.getByRole('button', { name: 'Allow Once', exact: true }).click();
  await expect
    .poll(() => sentDecision(page))
    .toMatchObject({
      decision: 'allow_once',
      approved: ['req-1', 'req-2', 'req-3', 'req-4', 'req-5'],
    });
});

test('the pager steps through the events of a group', async ({ page, extensionId }) => {
  await openPrompt(page, extensionId, {
    method: 'signEvent',
    eventKind: 22242,
    requests: signRequests(3),
  });

  await expect(page.getByText('Request 1 of 3')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Previous request' })).toBeDisabled();

  // The event is shown without unfolding it.
  await expect(page.getByRole('button', { name: 'Hide raw message' })).toBeVisible();
  await expect(page.getByText(/"request 1"/)).toBeVisible();

  await page.getByRole('button', { name: 'Next request' }).click();
  await expect(page.getByText('Request 2 of 3')).toBeVisible();
  await expect(page.getByText(/"request 2"/)).toBeVisible();

  await page.getByRole('button', { name: 'Next request' }).click();
  await expect(page.getByRole('button', { name: 'Next request' })).toBeDisabled();
});

test('a skipped request is reported back and can be put back', async ({ page, extensionId }) => {
  await openPrompt(page, extensionId, {
    method: 'signEvent',
    eventKind: 22242,
    requests: signRequests(3),
  });

  await page.getByRole('button', { name: 'Next request' }).click();
  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  await expect(page.getByText('Skipped requests will be denied')).toBeVisible();

  await page.getByRole('button', { name: 'Include', exact: true }).click();
  await expect(page.getByText('Skipped requests will be denied')).toHaveCount(0);

  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  await page.getByRole('button', { name: 'Allow Once', exact: true }).click();

  // Only the requests the user left in the batch are reported as approved.
  await expect
    .poll(() => sentDecision(page))
    .toMatchObject({ decision: 'allow_once', approved: ['req-1', 'req-3'] });
});

test('a group without reviewable content shows the count but no pager', async ({
  page,
  extensionId,
}) => {
  await openPrompt(page, extensionId, {
    method: 'nip44_decrypt',
    requests: [
      { requestId: 'a', event: null },
      { requestId: 'b', event: null },
      { requestId: 'c', event: null },
    ],
  });

  await expect(page.getByText('NIP-44 Decrypt')).toBeVisible();
  await expect(page.getByText('3 requests')).toBeVisible();
  await expect(page.getByText(/Request \d+ of \d+/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'View raw message' })).toHaveCount(0);
});

test('the group is frozen once the prompt is on screen', async ({ page, extensionId }) => {
  await openPrompt(page, extensionId, {
    method: 'signEvent',
    eventKind: 22242,
    requests: signRequests(2),
  });
  await expect(page.getByText('2 requests')).toBeVisible();

  // Requests arriving after the prompt opened get their own group, so the prompt has
  // nothing to subscribe to and can never grow under the user's cursor.
  const listenerCount = await page.evaluate(
    () => (window as unknown as { __listeners: unknown[] }).__listeners.length
  );
  expect(listenerCount).toBe(0);

  await page.getByRole('button', { name: 'Allow Once', exact: true }).click();
  await expect
    .poll(() => sentDecision(page))
    .toMatchObject({ decision: 'allow_once', approved: ['req-1', 'req-2'] });
});

test('shows the full origin and marks plain http', async ({ page, extensionId }) => {
  await openPrompt(page, extensionId, {
    method: 'getPublicKey',
    origin: 'http://127.0.0.1:8080',
    requests: [{ requestId: 'a', event: null }],
  });

  // Scheme and port are part of the scope a rule applies to, so both are on screen.
  await expect(page.getByTestId('prompt-origin')).toHaveText('http://127.0.0.1:8080');
  await expect(page.getByTestId('prompt-origin-insecure')).toBeVisible();
});

test('the prompt window keeps the background alive until the user decides', async ({
  page,
  extensionId,
}) => {
  // The background is stopped after ~30 s without events, taking the pending request with it.
  await page.clock.install();
  await openPrompt(page, extensionId, { method: 'getPublicKey', requests: signRequests(1) });
  const keepalives = () =>
    page.evaluate(
      () =>
        (window as unknown as { __sent: { type: string }[] }).__sent.filter(
          (m) => m.type === 'PROMPT_KEEPALIVE'
        ).length
    );

  await page.clock.runFor(25_000);
  expect(await keepalives()).toBe(2);

  await page.getByRole('button', { name: 'Allow Once' }).click();
  expect((await sentDecision(page)).decision).toBe('allow_once');
  await page.clock.runFor(60_000);
  expect(await keepalives()).toBe(2);
});

test('a prompt whose group the background no longer has closes without answering', async ({
  page,
  extensionId,
}) => {
  // E.g. the background restarted while the app was paused in the background.
  await page.clock.install();
  await openPrompt(page, extensionId, { method: 'getPublicKey', requests: signRequests(1) });
  await page.evaluate(() => {
    (window as unknown as { __keepaliveReply: unknown }).__keepaliveReply = { active: false };
  });

  await page.clock.runFor(10_000);
  expect(
    await page.evaluate(() => (window as unknown as { __closeCalls: number }).__closeCalls)
  ).toBe(1);
  expect((await sentDecision(page)).decision).toBeUndefined();
});

test('a decision nothing waits for any more is reported, not silently dropped', async ({
  page,
  extensionId,
}) => {
  // E.g. the event page stopped after the prompt's keepalive ran out, and a new one has no
  // such group: a "Deny Always" must not look as if it had been stored.
  await openPrompt(page, extensionId, { method: 'getPublicKey', requests: signRequests(1) });
  await page.evaluate(() => {
    (window as unknown as { __responseReply: unknown }).__responseReply = { applied: false };
  });
  await expect(page.getByTestId('prompt-decisions')).toHaveAttribute('data-armed', 'true');
  await page.getByRole('button', { name: 'Deny Always', exact: true }).click();

  await expect(page.getByTestId('prompt-not-applied')).toContainText(
    'This request is no longer pending, so your choice was not saved.'
  );
  await expect(page.getByTestId('prompt-decisions')).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(
    await page.evaluate(() => (window as unknown as { __closeCalls: number }).__closeCalls)
  ).toBe(0);
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  expect(
    await page.evaluate(() => (window as unknown as { __closeCalls: number }).__closeCalls)
  ).toBe(1);
});

test('decisions only count once the prompt has been on screen for a moment', async ({
  page,
  extensionId,
}) => {
  await openPrompt(page, extensionId, { method: 'getPublicKey', requests: signRequests(1) });
  const decisions = page.getByTestId('prompt-decisions');

  // A click that lands right away (it was meant for the page underneath) does nothing.
  await page.evaluate(() =>
    (document.querySelector('[data-testid="prompt-decisions"] button') as HTMLElement).click()
  );
  await expect(decisions).toHaveAttribute('data-armed', 'false');
  expect(await sentDecision(page)).toEqual({});

  await expect(decisions).toHaveAttribute('data-armed', 'true');
  await page.getByRole('button', { name: 'Allow Once', exact: true }).click();
  await expect.poll(() => sentDecision(page)).toMatchObject({ decision: 'allow_once' });
});

test('a press that began before the prompt was armed does not decide it', async ({
  page,
  extensionId,
}) => {
  await openPrompt(page, extensionId, { method: 'getPublicKey', requests: signRequests(1) });
  const allowAlways = page.getByRole('button', { name: 'Allow Always', exact: true });
  const box = (await allowAlways.boundingBox())!;
  // Mouse down while the prompt is still arming, mouse up after: the second half of a
  // double-click the page asked for.
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(page.getByTestId('prompt-decisions')).toHaveAttribute('data-armed', 'true');
  await page.mouse.up();
  await page.waitForTimeout(300);
  expect(await sentDecision(page)).toEqual({});
});

test('typing into the page underneath cannot reach and press a decision', async ({
  page,
  extensionId,
}) => {
  await openPrompt(page, extensionId, { method: 'getPublicKey', requests: signRequests(1) });
  const decisions = page.getByTestId('prompt-decisions');
  await expect(decisions).toHaveAttribute('data-armed', 'true');
  // Someone filling in a login form: name, Tab, password, Tab, password again, Enter. In the
  // prompt window the two Tabs from Deny wrap around to "Allow Always"; focus it here directly,
  // as the Tab order of this test page differs.
  await page.keyboard.type('alice', { delay: 40 });
  await page.keyboard.press('Tab');
  await page.keyboard.type('hunter2', { delay: 40 });
  await page.getByRole('button', { name: 'Allow Always', exact: true }).focus();
  await page.keyboard.type('hunter2', { delay: 40 });
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  expect(await sentDecision(page)).toEqual({});
  await expect(decisions).toHaveAttribute('data-armed', 'true');
});

test('the prompt opens with focus on Deny, so a stray Enter declines', async ({
  page,
  extensionId,
}) => {
  await openPrompt(page, extensionId, { method: 'getPublicKey', requests: signRequests(1) });
  await expect(page.getByRole('button', { name: 'Deny', exact: true })).toBeFocused();
  await expect(page.getByTestId('prompt-decisions')).toHaveAttribute('data-armed', 'true');
  await page.keyboard.press('Enter');
  await expect.poll(() => sentDecision(page)).toMatchObject({ decision: 'deny_once' });
});

test('the prompt names the kind and links to what it does', async ({ page, extensionId }) => {
  await openPrompt(page, extensionId, {
    method: 'signEvent',
    eventKind: 7,
    requests: [
      { requestId: 'r', event: { kind: 7, content: '+', tags: [], created_at: 1700000000 } },
    ],
  });
  const kind = page.getByTestId('prompt-kind');
  await expect(kind).toContainText('Event kind 7');
  await expect(page.getByTestId('prompt-kind-registry')).toHaveAttribute(
    'href',
    'https://nostr-protocol.github.io/registry-of-kinds/#kind-7'
  );
  await expect(page.getByTestId('prompt-kind-registry')).toHaveText('Reaction');
  await expect(page.getByTestId('prompt-kind-spec')).toHaveAttribute(
    'href',
    'https://nips.nostr.com/25'
  );
  await expect(page.getByTestId('prompt-kind-warning')).toHaveCount(0);
});

test('a login kind is flagged with where the login is valid', async ({ page, extensionId }) => {
  await openPrompt(page, extensionId, {
    method: 'signEvent',
    eventKind: 22242,
    requests: [
      {
        requestId: 'r',
        event: {
          kind: 22242,
          content: '',
          tags: [
            ['relay', 'wss://other-relay.example'],
            ['challenge', 'abc'],
          ],
          created_at: 1700000000,
        },
      },
    ],
  });
  const warning = page.getByTestId('prompt-kind-warning');
  await expect(warning).toHaveAttribute('data-warning', 'credential');
  await expect(warning).toContainText('works as a login');
  await expect(page.getByTestId('prompt-kind-details')).toContainText(
    'relaywss://other-relay.example'
  );
  await expect(page.getByTestId('prompt-kind-spec')).toHaveText('NIP-42');
});

test('a kind that acts on every app is flagged', async ({ page, extensionId }) => {
  await openPrompt(page, extensionId, {
    method: 'signEvent',
    eventKind: 5,
    requests: [
      {
        requestId: 'r',
        event: { kind: 5, content: '', tags: [['e', 'ab'.repeat(32)]], created_at: 1700000000 },
      },
    ],
  });
  await expect(page.getByTestId('prompt-kind-warning')).toHaveAttribute(
    'data-warning',
    'everywhere'
  );
  // What would be deleted is on the prompt itself.
  await expect(page.getByTestId('prompt-kind-details')).toContainText('e' + 'ab'.repeat(32));
});

test('the prompt shows which identity it decides for', async ({ page, extensionId }) => {
  await openPrompt(page, extensionId, {
    method: 'getPublicKey',
    requests: [{ requestId: 'r', event: null }],
    extras: { identity: { name: 'Alice', pubkey: 'ab'.repeat(32) } },
  });
  const identity = page.getByTestId('prompt-identity');
  await expect(identity).toContainText('Alice');
  await expect(identity).toContainText('npub1');
});

test('a request from a private window says so', async ({ page, extensionId }) => {
  await openPrompt(page, extensionId, {
    method: 'getPublicKey',
    requests: [{ requestId: 'r', event: null }],
    extras: { incognito: true, allowAlways: false, denyAlways: false },
  });
  await expect(page.getByTestId('prompt-private-window')).toHaveText(
    'Requested from a private window'
  );
});

test('a request from a Firefox container tab says so', async ({ page, extensionId }) => {
  await openPrompt(page, extensionId, {
    method: 'getPublicKey',
    requests: signRequests(1),
    extras: { container: true },
  });
  await expect(page.getByTestId('prompt-container')).toHaveText('Requested from a container tab');
  await expect(page.getByTestId('prompt-private-window')).toHaveCount(0);
});

test('a request from a normal window has no private-window line', async ({ page, extensionId }) => {
  await openPrompt(page, extensionId, {
    method: 'getPublicKey',
    requests: [{ requestId: 'r', event: null }],
  });
  await expect(page.getByTestId('prompt-origin')).toBeVisible();
  await expect(page.getByTestId('prompt-private-window')).toHaveCount(0);
});

test('no "Always" where it cannot be remembered', async ({ page, extensionId }) => {
  await openPrompt(page, extensionId, {
    method: 'getPublicKey',
    origin: 'http://example.com',
    requests: [{ requestId: 'r', event: null }],
    extras: { allowAlways: false, denyAlways: true },
  });
  await expect(page.getByRole('button', { name: 'Allow Once', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Allow Always', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Deny Always', exact: true })).toBeVisible();
});

test('NIP-44 prompts list the other parties', async ({ page, extensionId }) => {
  await openPrompt(page, extensionId, {
    method: 'nip44_decrypt',
    requests: [
      { requestId: 'a', event: null, peer: 'ab'.repeat(32) },
      { requestId: 'b', event: null, peer: 'ab'.repeat(32) },
      { requestId: 'c', event: null, peer: 'cd'.repeat(32) },
    ],
  });
  const peers = page.getByTestId('prompt-peers');
  await expect(peers.locator('li')).toHaveCount(2);
  await expect(peers).toContainText('×2');
});

test('a signEvent group lists every request and shows the event', async ({ page, extensionId }) => {
  await openPrompt(page, extensionId, {
    method: 'signEvent',
    eventKind: 22242,
    requests: signRequests(3),
  });
  const members = page.getByTestId('prompt-members');
  await expect(members.locator('li')).toHaveCount(3);
  await expect(members).toContainText('request 3');
  await members.locator('li').nth(2).click();
  await expect(page.getByText('Request 3 of 3')).toBeVisible();
  // Shown without unfolding anything.
  await expect(page.getByText(/"request 3"/)).toBeVisible();
});

test('an event dated in the future is flagged with its date', async ({ page, extensionId }) => {
  await openPrompt(page, extensionId, {
    method: 'signEvent',
    eventKind: 0,
    requests: [
      {
        requestId: 'r',
        event: { kind: 0, content: '{}', tags: [], created_at: 4102444800 },
      },
    ],
  });
  const warning = page.getByTestId('prompt-future-warning');
  await expect(warning).toBeVisible();
  await expect(warning).toContainText('2100');
});

test('a date no formatter can show does not blank the prompt', async ({ page, extensionId }) => {
  await openPrompt(page, extensionId, {
    method: 'signEvent',
    eventKind: 0,
    requests: [{ requestId: 'r1', event: { kind: 0, content: '{}', tags: [], created_at: 9e12 } }],
  });
  await expect(page.getByTestId('prompt-decisions').getByRole('button')).toHaveCount(4);
});

test('decrypting your own data is labelled as such', async ({ page, extensionId }) => {
  await openPrompt(page, extensionId, {
    method: 'nip44_decrypt:self',
    requests: [{ requestId: 'r', event: null, peer: 'ab'.repeat(32) }],
  });
  await expect(page.getByText('NIP-44 Decrypt (your own data)')).toBeVisible();
  await expect(page.getByTestId('prompt-self-warning')).toBeVisible();
});
