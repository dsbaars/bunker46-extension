/**
 * Arguments of window.nostr.nip04 / nip44 encrypt and decrypt: (peer pubkey, text).
 *
 * Checked before the permission decision, so a malformed call never reaches the prompt.
 *
 * The peer must not be one of the extension's own NIP-46 client keys. The extension and the
 * bunker encrypt their NIP-46 traffic with the conversation key of (client key, remote-signer
 * key). When the bunker's remote-signer key is the user's key, as it is for many bunkers,
 * nip44.decrypt(clientPubkey, c) computes exactly that conversation key. A page with a
 * decrypt approval could then read every request other sites send to the signer, and every
 * answer: events signed for them, DMs decrypted for them. Encrypting to oneself (NIP-17,
 * NIP-51) uses the user's pubkey, not a client pubkey, so it is unaffected.
 */

const HEX64 = /^[0-9a-f]{64}$/i;

export type CryptoParamsCheck =
  { ok: true; peer: string; text: string } | { ok: false; error: string };

export function checkCryptoParams(
  params: unknown[] | undefined,
  clientPubkeys: Iterable<string>
): CryptoParamsCheck {
  const [peer, text] = params ?? [];
  if (typeof peer !== 'string' || !HEX64.test(peer) || typeof text !== 'string') {
    return {
      ok: false,
      error: 'Invalid params: NIP-04/NIP-44 methods take a hex pubkey and a string',
    };
  }
  const normalized = peer.toLowerCase();
  for (const own of clientPubkeys) {
    if (own.toLowerCase() === normalized) {
      return {
        ok: false,
        error: "Refused: that pubkey is this extension's own NIP-46 key",
      };
    }
  }
  return { ok: true, peer: normalized, text };
}
