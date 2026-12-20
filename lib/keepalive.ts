/**
 * Keeps the background alive while something waits on it.
 *
 * An MV3 background is stopped after about 30 s without events: Firefox's event page
 * (extensions.background.idle.timeout) and Chrome's service worker alike. A pending
 * runtime.sendMessage does not count as activity. A NIP-07 request that waits on the
 * permission prompt, or on a slow remote signer, therefore loses the background, and the
 * page gets "Receiving end does not exist" while the prompt still shows. Any message to the
 * background resets that timer, so whoever waits sends a cheap ping every few seconds.
 *
 * Every keepalive is bounded: it never keeps the background up longer than `maxMs`.
 */

/** Well below the ~30 s idle timeout of both browsers. */
export const KEEPALIVE_INTERVAL_MS = 10_000;

/** How long the prompt page keeps the background up while the user has not decided. */
export const PROMPT_KEEPALIVE_MAX_MS = 15 * 60_000;

/** How long one pending NIP-07 request keeps the background up. */
export const REQUEST_KEEPALIVE_MAX_MS = 5 * 60_000;

/**
 * Call `ping` every `intervalMs` until the returned stop function runs or `maxMs` passes.
 * `ping` must not throw; errors from a background that is gone are the caller's to swallow.
 */
export function startKeepalive(
  ping: () => void,
  opts: { intervalMs?: number; maxMs: number }
): () => void {
  const intervalMs = opts.intervalMs ?? KEEPALIVE_INTERVAL_MS;
  let stopped = false;
  const interval = setInterval(() => {
    if (!stopped) ping();
  }, intervalMs);
  const bound = setTimeout(() => stop(), opts.maxMs);
  function stop(): void {
    if (stopped) return;
    stopped = true;
    clearInterval(interval);
    clearTimeout(bound);
  }
  return stop;
}

/**
 * Keepalive for any number of concurrent requests, as the content script has them: one ping
 * per interval while at least one request is pending, and each request counts for at most
 * `maxMs` from its start. `onTick` gets the ids still pending, e.g. to tell the page that its
 * requests are alive (its own timeout then runs from the last sign of life).
 */
export class PendingKeepalive {
  private readonly deadlines = new Map<string, number>();
  private interval: ReturnType<typeof setInterval> | null = null;
  private readonly intervalMs: number;
  private readonly maxMs: number;
  private readonly now: () => number;

  constructor(
    private readonly opts: {
      ping: () => void;
      onTick?: (pendingIds: string[]) => void;
      intervalMs?: number;
      maxMs?: number;
      now?: () => number;
    }
  ) {
    this.intervalMs = opts.intervalMs ?? KEEPALIVE_INTERVAL_MS;
    this.maxMs = opts.maxMs ?? REQUEST_KEEPALIVE_MAX_MS;
    this.now = opts.now ?? Date.now;
  }

  /** Ids of the requests that currently keep the background alive. */
  get pending(): string[] {
    return [...this.deadlines.keys()];
  }

  begin(id: string): void {
    this.deadlines.set(id, this.now() + this.maxMs);
    this.interval ??= setInterval(() => this.tick(), this.intervalMs);
  }

  end(id: string): void {
    this.deadlines.delete(id);
    if (this.deadlines.size === 0) this.stop();
  }

  private tick(): void {
    const now = this.now();
    for (const [id, deadline] of this.deadlines) {
      if (now >= deadline) this.deadlines.delete(id);
    }
    if (this.deadlines.size === 0) {
      this.stop();
      return;
    }
    this.opts.ping();
    this.opts.onTick?.(this.pending);
  }

  private stop(): void {
    if (this.interval !== null) clearInterval(this.interval);
    this.interval = null;
  }
}
