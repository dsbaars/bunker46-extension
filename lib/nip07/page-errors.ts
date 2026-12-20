/**
 * What a page is told when a NIP-07 call fails after it was allowed.
 *
 * Errors from the remote signer and its relays used to reach the page verbatim: bunker error
 * strings, relay OK/CLOSED reasons chosen by the relay, and for an auth_url challenge the
 * remote signer's pubkey and URL. The page gets one of a few fixed messages instead; the full
 * error goes to the background console only.
 */
export const PAGE_ERRORS = {
  notConnected: 'Not connected to signer. Connect in the extension popup.',
  denied: 'Permission denied',
  timeout: 'The signer did not respond in time',
  rejected: 'The signer rejected the request',
} as const;

export function pageErrorForSignerFailure(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err ?? '');
  return /time(d)? ?out/i.test(message) ? PAGE_ERRORS.timeout : PAGE_ERRORS.rejected;
}
