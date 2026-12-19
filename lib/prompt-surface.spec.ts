import { describe, it, expect, vi } from 'vitest';
import {
  PromptSurface,
  centeredBounds,
  isTabSurface,
  samePromptHandle,
  withTabSurface,
  type PromptHandle,
  type PromptSurfaceApi,
} from '@/lib/prompt-surface';

const PROMPT_URL =
  'chrome-extension://abc/prompt.html?groupKey=p%7Chttps%3A%2F%2Fa.com%7CgetPublicKey';

type Listener<A extends unknown[]> = (...args: A) => void;

/** A fake extension API; `windows` is left out to emulate Firefox for Android. */
function fakeApi(opts: { windows?: boolean; createWindowFails?: boolean; activeTab?: number }) {
  const windowRemoved: Listener<[number]>[] = [];
  const tabRemoved: Listener<[number]>[] = [];
  let nextTab = 100;
  let activeTab: number | undefined = opts.activeTab ?? 1;
  const openTabs = new Set<number>([1, 2]);

  const tabs = {
    create: vi.fn(async ({ url }: { url: string; active: boolean }) => {
      const id = nextTab++;
      openTabs.add(id);
      activeTab = id;
      return { id, url };
    }),
    query: vi.fn(async () => (activeTab === undefined ? [] : [{ id: activeTab }])),
    remove: vi.fn(async (id: number) => {
      if (!openTabs.delete(id)) throw new Error('no such tab');
      tabRemoved.forEach((l) => l(id));
    }),
    update: vi.fn(async (id: number, _props?: { active: boolean }) => {
      if (!openTabs.has(id)) throw new Error('no such tab');
      activeTab = id;
      return { id };
    }),
    onRemoved: { addListener: vi.fn((l: Listener<[number]>) => tabRemoved.push(l)) },
  };
  const windows = {
    create: vi.fn(async () => {
      if (opts.createWindowFails) throw new Error('popup windows are not supported');
      return { id: 42 };
    }),
    getLastFocused: vi.fn(async () => ({ left: 100, top: 50, width: 1200, height: 800 })),
    onRemoved: { addListener: vi.fn((l: Listener<[number]>) => windowRemoved.push(l)) },
  };
  const api = (opts.windows ? { windows, tabs } : { tabs }) as unknown as PromptSurfaceApi;
  return {
    api,
    tabs,
    windows,
    get activeTab() {
      return activeTab;
    },
    /** The user closes a tab or window. */
    closeTab: (id: number) => {
      openTabs.delete(id);
      tabRemoved.forEach((l) => l(id));
    },
    closeWindow: (id: number) => windowRemoved.forEach((l) => l(id)),
  };
}

describe('prompt surface helpers', () => {
  it('marks a URL as a tab surface and keeps its other parameters', () => {
    const url = new URL(withTabSurface(PROMPT_URL));
    expect(url.searchParams.get('groupKey')).toBe('p|https://a.com|getPublicKey');
    expect(isTabSurface(url.search)).toBe(true);
    expect(isTabSurface(new URL(PROMPT_URL).search)).toBe(false);
  });

  it('compares handles on kind and id', () => {
    expect(samePromptHandle({ kind: 'tab', id: 3 }, { kind: 'tab', id: 3 })).toBe(true);
    expect(samePromptHandle({ kind: 'tab', id: 3 }, { kind: 'window', id: 3 })).toBe(false);
    expect(samePromptHandle(null, { kind: 'tab', id: 3 })).toBe(false);
  });

  it('centres the window over the last focused one, as before', () => {
    expect(centeredBounds({ left: 100, top: 50, width: 1200, height: 800 })).toEqual({
      left: 500,
      top: 230,
    });
    expect(centeredBounds(undefined)).toEqual({ left: undefined, top: undefined });
  });
});

describe('prompt surface with a windows API (desktop)', () => {
  it('opens a centred popup window with the URL unchanged', async () => {
    const f = fakeApi({ windows: true });
    const surface = new PromptSurface(f.api, vi.fn());

    expect(surface.hasWindows).toBe(true);
    await expect(surface.open(PROMPT_URL)).resolves.toEqual({ kind: 'window', id: 42 });
    expect(f.windows.create).toHaveBeenCalledWith({
      url: PROMPT_URL,
      type: 'popup',
      width: 400,
      height: 440,
      left: 500,
      top: 230,
      focused: true,
    });
    expect(f.tabs.create).not.toHaveBeenCalled();
  });

  it('reports a closed prompt window and does not listen to tabs', () => {
    const f = fakeApi({ windows: true });
    const onClosed = vi.fn();
    new PromptSurface(f.api, onClosed);

    f.closeWindow(42);
    expect(onClosed).toHaveBeenCalledWith({ kind: 'window', id: 42 });
    expect(f.tabs.onRemoved.addListener).not.toHaveBeenCalled();
  });

  it('leaves closing a prompt window to the window itself', async () => {
    const f = fakeApi({ windows: true });
    const surface = new PromptSurface(f.api, vi.fn());
    await surface.close({ kind: 'window', id: 42 });
    await surface.returnFocus();
    expect(f.tabs.remove).not.toHaveBeenCalled();
    expect(f.tabs.update).not.toHaveBeenCalled();
  });

  it('falls back to a tab when a popup window cannot be created', async () => {
    const f = fakeApi({ windows: true, createWindowFails: true });
    const onClosed = vi.fn();
    const surface = new PromptSurface(f.api, onClosed);

    const handle = await surface.open(PROMPT_URL);
    expect(handle).toEqual({ kind: 'tab', id: 100 });
    // Listening to tabs starts with the first tab prompt.
    f.closeTab(100);
    expect(onClosed).toHaveBeenCalledWith({ kind: 'tab', id: 100 });
  });
});

describe('prompt surface without a windows API (Firefox for Android)', () => {
  it('opens the prompt as an active tab marked as such', async () => {
    const f = fakeApi({});
    const surface = new PromptSurface(f.api, vi.fn());

    expect(surface.hasWindows).toBe(false);
    await expect(surface.open(PROMPT_URL)).resolves.toEqual({ kind: 'tab', id: 100 });
    const [{ url, active }] = f.tabs.create.mock.calls[0]!;
    expect(active).toBe(true);
    expect(isTabSurface(new URL(url).search)).toBe(true);
  });

  it('reports only its own prompt tabs as closed', async () => {
    const f = fakeApi({});
    const onClosed = vi.fn();
    const surface = new PromptSurface(f.api, onClosed);
    // Registered at construction: the background may have slept since.
    expect(f.tabs.onRemoved.addListener).toHaveBeenCalledTimes(1);

    const handle = (await surface.open(PROMPT_URL)) as PromptHandle;
    f.closeTab(2); // some other tab
    expect(onClosed).not.toHaveBeenCalled();
    f.closeTab(handle.id);
    expect(onClosed).toHaveBeenCalledWith({ kind: 'tab', id: 100 });
  });

  it('closes a decided prompt tab and tolerates one that is already gone', async () => {
    const f = fakeApi({});
    const surface = new PromptSurface(f.api, vi.fn());
    const handle = await surface.open(PROMPT_URL);

    await surface.close(handle);
    expect(f.tabs.remove).toHaveBeenCalledWith(100);
    await expect(surface.close(handle)).resolves.toBeUndefined();
  });

  it('returns focus to the page the user was on, once per burst of prompts', async () => {
    const f = fakeApi({ activeTab: 1 });
    const surface = new PromptSurface(f.api, vi.fn());

    const first = await surface.open(PROMPT_URL);
    await surface.close(first);
    // The next prompt of the burst opens while the previous prompt tab was active.
    const second = await surface.open(PROMPT_URL);
    expect(second).toEqual({ kind: 'tab', id: 101 });

    await surface.returnFocus();
    await surface.close(second);
    expect(f.tabs.update).toHaveBeenCalledWith(1, { active: true });
    expect(f.activeTab).toBe(1);

    await surface.returnFocus();
    expect(f.tabs.update).toHaveBeenCalledTimes(1);
  });

  it('does not treat its own prompt tab as the page to return to', async () => {
    const f = fakeApi({ activeTab: 1 });
    const surface = new PromptSurface(f.api, vi.fn());

    await surface.open(PROMPT_URL); // tab 100 becomes active
    await surface.returnFocus(); // back to tab 1
    f.tabs.update.mockClear();

    // Prompt tab 100 is still open and active when the next burst starts.
    await f.tabs.update(100, { active: true });
    f.tabs.update.mockClear();
    await surface.open(PROMPT_URL);
    await surface.returnFocus();
    expect(f.tabs.update).not.toHaveBeenCalled();
  });

  it('survives a return tab that was closed meanwhile', async () => {
    const f = fakeApi({ activeTab: 2 });
    const surface = new PromptSurface(f.api, vi.fn());
    await surface.open(PROMPT_URL);
    f.closeTab(2);
    await expect(surface.returnFocus()).resolves.toBeUndefined();
  });

  it('rejects when not even a tab can be opened', async () => {
    const f = fakeApi({});
    f.tabs.create.mockResolvedValueOnce({ id: undefined } as never);
    const surface = new PromptSurface(f.api, vi.fn());
    await expect(surface.open(PROMPT_URL)).rejects.toThrow('Could not open permission prompt');
  });
});
