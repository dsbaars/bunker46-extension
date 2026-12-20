import type { BunkerSigner } from 'nostr-tools/nip46';
import { allowedRelayUrls } from '@/lib/relay-url';

/**
 * The relays a remote signer's NIP-46 switch_relays answer may move the session to: those that
 * pass the same check as every other relay list from outside the extension (lib/relay-url.ts).
 * Null keeps the current relays: an answer that is not a list, or names no usable relay.
 */
export function checkedSwitchRelaysReply(reply: string): string[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(reply);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;
  const allowed = allowedRelayUrls(parsed);
  return allowed.length ? allowed : null;
}

/**
 * NIP-46 switch_relays after a nostrconnect pairing, as nostr-tools' fromURI asks it unless told
 * not to (skipSwitchRelays), with the remote signer's answer checked first. Unchecked, a remote
 * signer could move the session to any number of relays, plain ws:// hosts on the user's network
 * included: the live session opened them, and every reconnect would dial them again.
 *
 * Waits at most `waitMs` for the answer, as nostr-tools does; a later answer still applies.
 */
export async function switchRelaysChecked(signer: BunkerSigner, waitMs = 1_000): Promise<void> {
  const sendRequest = signer.sendRequest.bind(signer);
  signer.sendRequest = async (method: string, params: string[]): Promise<string> => {
    const reply = await sendRequest(method, params);
    return method === 'switch_relays' ? JSON.stringify(checkedSwitchRelaysReply(reply)) : reply;
  };
  await Promise.race([
    new Promise<void>((resolve) => setTimeout(resolve, waitMs)),
    signer.switchRelays().catch(() => false),
  ]);
}
