/**
 * Delays between the popup's automatic reconnect attempts while it shows a failed
 * connection.
 *
 * The first delay matches the background's reconnect cooldown (DEFAULT_RECONNECT_COOLDOWN_MS),
 * so a retry is never earlier than a page could trigger one. Each further failure doubles
 * the wait up to five minutes: a signer that is down for longer is not dialed every few
 * seconds for as long as the popup or options page stays open.
 */
export const AUTO_RECONNECT_DELAYS_MS = [15_000, 30_000, 60_000, 120_000, 300_000] as const;

/** Delay before automatic attempt number `attempt` (0-based); the last delay repeats. */
export function autoReconnectDelay(attempt: number): number {
  const i = Number.isInteger(attempt) && attempt > 0 ? attempt : 0;
  return AUTO_RECONNECT_DELAYS_MS[Math.min(i, AUTO_RECONNECT_DELAYS_MS.length - 1)]!;
}
