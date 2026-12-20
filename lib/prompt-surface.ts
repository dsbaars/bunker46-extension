/**
 * Where the permission prompt is shown.
 *
 * On desktop the prompt is a small popup window, as it always was. Firefox for Android has
 * no `windows` API at all (MDN compat data: windows.* is unsupported there), so the prompt
 * opens as a tab instead. The choice is made by feature detection, never by user agent, and
 * a browser that exposes `windows` but cannot create a popup (some mobile Chromium builds)
 * falls back to a tab as well.
 *
 * A prompt tab differs from a prompt window in four ways that this module takes care of:
 * - the page is told (`surface=tab`), so it neither resizes the browser window nor relies on
 *   `window.close()`, which a tab it did not open itself may not be allowed to call;
 * - the background closes the tab once the user has decided;
 * - focus goes back to the tab the user was on when the first prompt of a burst opened, but
 *   only once the queue has nothing more to show;
 * - leaving the prompt for another tab cancels it. On Firefox for Android, Back on the prompt
 *   tab only hides it (Firefox shows its home screen or tab list, and the prompt tab stays
 *   selected); the page sees nothing but `visibilitychange`, exactly as when the app goes to
 *   the background or the screen turns off, and `popstate` never fires because history
 *   entries without user interaction are skipped. The first unambiguous signal is the user
 *   activating another tab, typically the page that asked. The prompt tab is then closed,
 *   which denies its group like any other closed prompt.
 */

/** A prompt on screen. Window and tab ids are separate namespaces, hence the kind. */
export type PromptHandle = { kind: 'window'; id: number } | { kind: 'tab'; id: number };

export function samePromptHandle(a: PromptHandle | null, b: PromptHandle | null): boolean {
  return !!a && !!b && a.kind === b.kind && a.id === b.id;
}

/** Query parameter that tells the prompt page it was opened as a tab. */
export const PROMPT_SURFACE_PARAM = 'surface';
export const PROMPT_SURFACE_TAB = 'tab';

/** Size of the desktop prompt window, unchanged from before. */
export const PROMPT_WINDOW_SIZE = { width: 400, height: 440 } as const;

type EventLike<A extends unknown[]> = { addListener: (callback: (...args: A) => void) => void };

type WindowBounds = { left?: number; top?: number; width?: number; height?: number };

/** The slice of the extension API this module uses; `windows` is absent on Firefox for Android. */
export interface PromptSurfaceApi {
  windows?: {
    create?: (data: {
      url: string;
      type: 'popup';
      width: number;
      height: number;
      left?: number;
      top?: number;
      focused: boolean;
    }) => Promise<{ id?: number } | undefined>;
    getLastFocused?: () => Promise<WindowBounds>;
    remove?: (windowId: number) => Promise<void>;
    onRemoved?: EventLike<[number]>;
  };
  tabs: {
    create: (props: { url: string; active: boolean }) => Promise<{ id?: number } | undefined>;
    query: (query: { active: boolean; currentWindow?: boolean }) => Promise<{ id?: number }[]>;
    remove: (tabId: number) => Promise<void>;
    update: (tabId: number, props: { active: boolean }) => Promise<unknown>;
    get: (tabId: number) => Promise<{ active?: boolean; url?: string } | undefined>;
    onRemoved: EventLike<[number, ...unknown[]]>;
    onActivated: EventLike<[{ tabId: number }]>;
  };
}

/** `url` with `surface=tab` added, keeping every existing parameter (the prompt's groupKey). */
export function withTabSurface(url: string): string {
  const parsed = new URL(url);
  parsed.searchParams.set(PROMPT_SURFACE_PARAM, PROMPT_SURFACE_TAB);
  return parsed.toString();
}

/** `url` without query and fragment: which page it is, whatever group it shows. */
function promptPageOf(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    // Not `origin`: it is "null" for schemes such as moz-extension: in some engines.
    return `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
  } catch {
    return undefined;
  }
}

/** True when the prompt page at `search` (location.search) was opened as a tab. */
export function isTabSurface(search: string): boolean {
  return new URLSearchParams(search).get(PROMPT_SURFACE_PARAM) === PROMPT_SURFACE_TAB;
}

/** Centre a window of `size` over `over`, as the prompt window always was. */
export function centeredBounds(
  over: WindowBounds | undefined,
  size: { width: number; height: number } = PROMPT_WINDOW_SIZE
): { left?: number; top?: number } {
  const left =
    over?.left !== undefined && over.width !== undefined
      ? Math.round(over.left + (over.width - size.width) / 2)
      : undefined;
  const top =
    over?.top !== undefined && over.height !== undefined
      ? Math.round(over.top + (over.height - size.height) / 2)
      : undefined;
  return { left, top };
}

export class PromptSurface {
  /** Prompt tabs this module opened and that are still open. */
  private readonly promptTabs = new Set<number>();
  /** Prompt tabs being closed by this module; their removal is expected, not a cancel. */
  private readonly closing = new Set<number>();
  /** Tab to return to when the queue drains; set by the first tab prompt of a burst. */
  private returnTabId: number | undefined;
  /** URL of the prompt page without its query, to recognise a prompt tab by its URL. */
  private promptPage: string | undefined;
  private listeningToTabs = false;

  /**
   * Registers the close listeners right away: in an MV3 background they must be added
   * synchronously at startup, or a prompt closed while the background slept is missed.
   */
  constructor(
    private readonly api: PromptSurfaceApi,
    private readonly onClosed: (handle: PromptHandle) => void
  ) {
    this.api.windows?.onRemoved?.addListener((id) => this.onClosed({ kind: 'window', id }));
    if (!this.hasWindows) this.listenToTabs();
  }

  /** False on Firefox for Android, where the prompt always opens as a tab. */
  get hasWindows(): boolean {
    return typeof this.api.windows?.create === 'function';
  }

  /** Show the prompt at `url`. Rejects only if neither a window nor a tab could be opened. */
  async open(url: string): Promise<PromptHandle> {
    if (this.hasWindows) {
      try {
        return await this.openWindow(url);
      } catch {
        // `windows` exists but cannot create a popup here: show the prompt as a tab.
      }
    }
    return this.openTab(url);
  }

  /**
   * Close a prompt after the user decided. A prompt window closes itself, as before; a tab
   * is closed here. Never throws: the tab may already be gone.
   */
  async close(handle: PromptHandle): Promise<void> {
    if (handle.kind !== 'tab') return;
    // Marked before the first await: activating another tab as a result of this removal
    // must not be read as the user leaving the prompt.
    this.closing.add(handle.id);
    try {
      await this.api.tabs.remove(handle.id);
    } catch {
      this.closing.delete(handle.id); // already closed
    }
  }

  /**
   * Take down a prompt that was not decided, e.g. because its profile disconnected or got
   * another identity: a window as well as a tab. Never throws.
   */
  async cancel(handle: PromptHandle): Promise<void> {
    if (handle.kind === 'tab') return this.close(handle);
    try {
      await this.api.windows?.remove?.(handle.id);
    } catch {
      /* already closed */
    }
  }

  /**
   * Bring back the tab the user was on before the prompts of this burst. Call when the
   * queue has nothing more to show; a no-op unless a tab prompt was opened.
   */
  async returnFocus(): Promise<void> {
    const tabId = this.returnTabId;
    this.returnTabId = undefined;
    if (tabId === undefined) return;
    try {
      await this.api.tabs.update(tabId, { active: true });
    } catch {
      /* the tab was closed meanwhile */
    }
  }

  private async openWindow(url: string): Promise<PromptHandle> {
    const windows = this.api.windows!;
    let lastFocused: WindowBounds | undefined;
    try {
      lastFocused = await windows.getLastFocused?.();
    } catch {
      lastFocused = undefined;
    }
    const win = await windows.create!({
      url,
      type: 'popup',
      ...PROMPT_WINDOW_SIZE,
      ...centeredBounds(lastFocused),
      focused: true,
    });
    if (win?.id == null) throw new Error('Could not open permission prompt');
    return { kind: 'window', id: win.id };
  }

  private async openTab(url: string): Promise<PromptHandle> {
    this.listenToTabs();
    // Remember where the user was, unless that is one of our own prompts (a burst of
    // prompts shown one after another): then the first one's return tab stays.
    if (this.returnTabId === undefined) {
      const active = await this.activeTabId();
      if (active !== undefined && !this.promptTabs.has(active)) this.returnTabId = active;
    }
    this.promptPage = promptPageOf(url);
    const tab = await this.api.tabs.create({ url: withTabSurface(url), active: true });
    if (tab?.id == null) throw new Error('Could not open permission prompt');
    this.promptTabs.add(tab.id);
    return { kind: 'tab', id: tab.id };
  }

  /**
   * Another tab became active. If an open prompt tab is no longer the active one, the user
   * left it (on Android: Back, then the page from the tab list or "Continue"): close it,
   * which denies its group. Decided on the current state, not on event order, so a prompt
   * tab being closed or the next prompt opening never counts as leaving.
   */
  private async handleActivated(tabId: number): Promise<void> {
    if (this.promptTabs.has(tabId)) return;
    const open = [...this.promptTabs].filter((id) => !this.closing.has(id));
    if (!open.length) return;
    // The next group's prompt may be activated before tabs.create resolved with its id.
    if (await this.isPromptPageTab(tabId)) return;
    for (const id of open) {
      let prompt: { active?: boolean } | undefined;
      try {
        prompt = await this.api.tabs.get(id);
      } catch {
        continue; // gone already; its removal is reported by onRemoved
      }
      if (!prompt || prompt.active || this.closing.has(id) || !this.promptTabs.has(id)) continue;
      // The user chose where to go; do not pull them back to the page afterwards.
      this.returnTabId = undefined;
      await this.close({ kind: 'tab', id });
    }
  }

  private async isPromptPageTab(tabId: number): Promise<boolean> {
    if (!this.promptPage) return false;
    try {
      const tab = await this.api.tabs.get(tabId);
      return !!tab?.url && promptPageOf(tab.url) === this.promptPage;
    } catch {
      return false;
    }
  }

  private async activeTabId(): Promise<number | undefined> {
    try {
      const [tab] = await this.api.tabs.query({ active: true, currentWindow: true });
      return tab?.id ?? undefined;
    } catch {
      return undefined;
    }
  }

  private listenToTabs(): void {
    if (this.listeningToTabs) return;
    this.listeningToTabs = true;
    this.api.tabs.onRemoved.addListener((tabId) => {
      this.closing.delete(tabId);
      if (!this.promptTabs.delete(tabId)) return;
      this.onClosed({ kind: 'tab', id: tabId });
    });
    this.api.tabs.onActivated.addListener(({ tabId }) => {
      void this.handleActivated(tabId);
    });
  }
}
