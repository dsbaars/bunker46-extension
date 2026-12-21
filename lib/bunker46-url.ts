import { mayUseCleartext } from '@/lib/local-network';

/**
 * The base URL of the user's Bunker46 instance, which nostrconnect: links are handed to.
 *
 * It receives connection URIs, one-time secret included. So it must be https (or http on
 * this machine, and on the user's own network if they allow that; lib/local-network.ts), carry
 * no credentials, and be set by the user: there is no default, and the handoff stays off until
 * one is saved.
 */
export function normalizeBunker46BaseUrl(input: unknown): string | null {
  if (typeof input !== 'string' || !input.trim()) return null;
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (url.username || url.password) return null;
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && mayUseCleartext(url.hostname))) {
    return null;
  }
  return url.origin + url.pathname.replace(/\/+$/, '');
}
