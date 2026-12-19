/**
 * Holds the single NIP-46 signer the background serves NIP-07 requests with, and decides
 * which connection attempt may install it.
 *
 * Connecting is slow (relay round trips, up to 30 s), and while an attempt runs the user
 * can switch profiles, disconnect, log out or connect something else. A signer must never
 * outlive the state it was created for: every attempt takes a ticket when it starts, and
 * its signer is installed only if nothing invalidated that ticket in the meantime.
 * Otherwise it is closed, together with its relay connections.
 *
 * Reconnects are single-flight per (profile, generation): any number of concurrent callers
 * (NIP-07 requests from pages, the popup, a profile switch) share one connect attempt. A
 * failed attempt is remembered, so callers that respect the cooldown cannot turn page
 * requests into a connect loop.
 */

export interface SignerSlotEntry {
  /** Profile the signer was created for. */
  profileId: string;
  /** User pubkey that profile's session expects this signer to sign as. */
  signerPubkey: string;
}

/** Taken when a connection attempt starts; stale once the generation moves on. */
export type SignerTicket = { readonly generation: number };

export interface SignerSlotOptions<E> {
  /** Closes a signer and its relay connections. Errors are swallowed. */
  dispose: (entry: E) => void | Promise<void>;
  /**
   * Extra check made synchronously at install time, e.g. that the entry's profile is
   * still the active one. An entry that fails it is disposed.
   */
  canInstall?: (entry: E) => boolean;
  /** How long a failed reconnect blocks callers that pass `respectCooldown`. */
  cooldownMs?: number;
  now?: () => number;
}

type Flight = { profileId: string; generation: number; promise: Promise<boolean> };
type Failure = { profileId: string; generation: number; at: number };

export const DEFAULT_RECONNECT_COOLDOWN_MS = 15_000;

export class SignerSlot<E extends SignerSlotEntry> {
  private gen = 0;
  private entry: E | null = null;
  private flight: Flight | null = null;
  private failure: Failure | null = null;
  private readonly cooldownMs: number;
  private readonly now: () => number;

  constructor(private readonly opts: SignerSlotOptions<E>) {
    this.cooldownMs = opts.cooldownMs ?? DEFAULT_RECONNECT_COOLDOWN_MS;
    this.now = opts.now ?? Date.now;
  }

  /** Changes whenever the identity requests are served with may have changed. */
  get generation(): number {
    return this.gen;
  }

  /** The installed signer, if any. */
  get current(): E | null {
    return this.entry;
  }

  /** Take at the start of a connection attempt, before any await. */
  ticket(): SignerTicket {
    return { generation: this.gen };
  }

  isCurrent(ticket: SignerTicket): boolean {
    return ticket.generation === this.gen;
  }

  /** The installed signer, but only if it was created for this profile and identity. */
  boundTo(profileId: string | null | undefined, signerPubkey: string | undefined): E | null {
    const entry = this.entry;
    if (!entry || !profileId || !signerPubkey) return null;
    return entry.profileId === profileId && entry.signerPubkey === signerPubkey ? entry : null;
  }

  /**
   * Invalidate everything: close the installed signer, and make every attempt still in
   * flight inert. Use on profile switch, disconnect and logout.
   */
  async reset(): Promise<void> {
    this.gen++;
    this.flight = null;
    this.failure = null;
    const old = this.entry;
    this.entry = null;
    if (old) await this.disposeQuietly(old);
  }

  /**
   * Install a reconnected signer for the identity the current generation already serves.
   * Stale or ineligible entries are disposed instead. Returns whether it was installed.
   */
  async install(ticket: SignerTicket, entry: E): Promise<boolean> {
    if (!this.eligible(ticket, entry)) {
      await this.disposeQuietly(entry);
      return false;
    }
    await this.swapIn(entry);
    return true;
  }

  /**
   * Install the signer of a new connection. The identity may have changed, so the
   * generation moves on: requests decided under the previous one are refused.
   */
  async replace(ticket: SignerTicket, entry: E): Promise<boolean> {
    if (!this.eligible(ticket, entry)) {
      await this.disposeQuietly(entry);
      return false;
    }
    this.gen++;
    this.flight = null;
    await this.swapIn(entry);
    return true;
  }

  /** True while a reconnect for this profile in the current generation is running. */
  isReconnecting(profileId: string | null | undefined): boolean {
    const f = this.flight;
    return !!f && !!profileId && f.profileId === profileId && f.generation === this.gen;
  }

  /** True when the last reconnect for this profile in the current generation failed. */
  hasFailed(profileId: string | null | undefined): boolean {
    const f = this.failure;
    return !!f && !!profileId && f.profileId === profileId && f.generation === this.gen;
  }

  /** Forget a failed reconnect, so the next attempt starts without cooldown. */
  clearFailure(): void {
    this.failure = null;
  }

  /**
   * Reconnect `profileId`, sharing an attempt already in flight for it. `attempt` must
   * capture everything it needs synchronously, and resolve with the connected entry or
   * null (it may also throw). Its result is installed only if still current.
   *
   * With `signerPubkey`, an installed signer counts as connected only if boundTo() accepts
   * it, the same test callers use; one for another identity is replaced by a new attempt.
   * Without it, any signer installed for the profile counts.
   */
  reconnect(
    profileId: string,
    attempt: (ticket: SignerTicket) => Promise<E | null>,
    opts?: { respectCooldown?: boolean; signerPubkey?: string }
  ): Promise<boolean> {
    const connected =
      opts && 'signerPubkey' in opts
        ? this.boundTo(profileId, opts.signerPubkey) !== null
        : this.entry?.profileId === profileId;
    if (connected) return Promise.resolve(true);
    const generation = this.gen;
    const inFlight = this.flight;
    if (inFlight && inFlight.profileId === profileId && inFlight.generation === generation) {
      return inFlight.promise;
    }
    if (opts?.respectCooldown && this.hasFailed(profileId)) {
      if (this.now() - this.failure!.at < this.cooldownMs) return Promise.resolve(false);
    }

    const ticket: SignerTicket = { generation };
    const flight: Flight = { profileId, generation, promise: Promise.resolve(false) };
    // Registered before `attempt` runs, so a synchronous throw still clears it below.
    this.flight = flight;
    flight.promise = (async () => {
      try {
        let entry: E | null = null;
        try {
          entry = await attempt(ticket);
        } catch {
          entry = null;
        }
        if (!entry) {
          if (this.isCurrent(ticket)) this.failure = { profileId, generation, at: this.now() };
          return false;
        }
        return await this.install(ticket, entry);
      } finally {
        if (this.flight === flight) this.flight = null;
      }
    })();
    return flight.promise;
  }

  private eligible(ticket: SignerTicket, entry: E): boolean {
    return this.isCurrent(ticket) && this.opts.canInstall?.(entry) !== false;
  }

  private async swapIn(entry: E): Promise<void> {
    this.failure = null;
    const old = this.entry;
    this.entry = entry;
    if (old && old !== entry) await this.disposeQuietly(old);
  }

  private async disposeQuietly(entry: E): Promise<void> {
    try {
      await this.opts.dispose(entry);
    } catch {
      /* best effort: the relay may already be gone */
    }
  }
}
