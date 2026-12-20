/**
 * Arguments of window.nostr.nip04 / nip44 encrypt and decrypt: (peer pubkey, text).
 *
 * The shape is checked before the permission decision, so a malformed call never reaches the
 * prompt, and its answer is the same whatever the connection state.
 *
 * The peer must not be one of the extension's own NIP-46 client keys, current or retired. The
 * extension and the bunker encrypt their NIP-46 traffic with the conversation key of (client
 * key, remote-signer key). When the bunker's remote-signer key is the user's key, as it is for
 * many bunkers, nip44.decrypt(clientPubkey, c) computes exactly that conversation key. A page
 * with a decrypt approval could then read every request other sites send to the signer, and
 * every answer: events signed for them, DMs decrypted for them. A key replaced by Log out or
 * removed with its profile still decrypts what was recorded while it was in use, so it stays
 * refused. Encrypting to oneself (NIP-17, NIP-51) uses the user's pubkey, not a client pubkey,
 * so it is unaffected.
 *
 * That refusal is decided only after the permission decision, just before the signer would be
 * asked, and in words that do not name the reason (see isOwnTransportKey). Decided earlier, or
 * in its own words, it told any page whether a pubkey it tried is this extension's client key,
 * which names the user's remote signer.
 */

const HEX64 = /^[0-9a-f]{64}$/i;

export type CryptoParamsCheck =
  { ok: true; peer: string; text: string } | { ok: false; error: string };

export function checkCryptoParams(params: unknown[] | undefined): CryptoParamsCheck {
  const [peer, text] = params ?? [];
  if (typeof peer !== 'string' || !HEX64.test(peer) || typeof text !== 'string') {
    return {
      ok: false,
      error: 'Invalid params: NIP-04/NIP-44 methods take a hex pubkey and a string',
    };
  }
  return { ok: true, peer: peer.toLowerCase(), text };
}

/** Whether `peer` (normalized by checkCryptoParams) is one of the extension's client keys. */
export function isOwnTransportKey(peer: string, clientPubkeys: Iterable<string>): boolean {
  for (const own of clientPubkeys) {
    if (own.toLowerCase() === peer) return true;
  }
  return false;
}
