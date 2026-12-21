import { normalizeURL } from 'nostr-tools/utils';
import { revealInvisible } from '@/lib/reveal-invisible';

/**
 * Text a relay or the remote signer chose, as the popup may show it: invisible and control
 * characters made visible, and cut short, so it cannot pass for the extension's own words.
 */
export function relayText(text: string, max = 80): string {
  // eslint-disable-next-line no-control-regex
  const visible = revealInvisible(text.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')).trim();
  return visible.length > max ? `${visible.slice(0, max)}…` : visible;
}

/** A failure whose words came from the remote signer (or the relays carrying its traffic). */
export class RemoteSignerError extends Error {
  override name = 'RemoteSignerError';
}

/** nostr-tools' own messages about the request, with no remote text in them. */
const LIBRARY_MESSAGE =
  /^nostr-tools\/nip46: (?:timeout after|subscription to the remote signer was closed|signer was closed|remote signer response has neither)/;

/**
 * Marks what a NIP-46 call to the remote signer rejects with as the signer's words. nostr-tools
 * rejects with the signer's own error string (`new Error(error)`), or quotes its answer ("result
 * is not ack: …") or a relay's ("failed to send … to any relay: …"). Its own messages, and an
 * AggregateError of relay rejections (formatted per relay), are left as they are.
 */
export function fromRemoteSigner<T>(call: Promise<T>): Promise<T> {
  return call.catch((e: unknown) => {
    if (typeof AggregateError !== 'undefined' && e instanceof AggregateError) throw e;
    const message = e instanceof Error ? e.message : String(e ?? '');
    if (LIBRARY_MESSAGE.test(message)) throw e;
    throw new RemoteSignerError(message, { cause: e });
  });
}

function safeNormalize(url: string): string {
  try {
    return normalizeURL(url);
  } catch {
    return url;
  }
}

/**
 * Words a relay or the remote signer chose, apart from the label around them, so the popup can
 * put that label in the user's language (connectErrorText). Null for the extension's own
 * messages.
 */
export type ConnectErrorDetail =
  | { kind: 'remoteSigner'; said: string }
  | { kind: 'relays'; lines: { host: string; said: string }[] };

export function describeBunkerConnectionError(
  e: unknown,
  relays: string[]
): ConnectErrorDetail | null {
  const urls = [...new Set(relays.map(safeNormalize))];
  // nostr-tools publishes the connect RPC with Promise.any over the relays, so when every relay
  // rejects the publish the error is an AggregateError, one reason per relay.
  if (typeof AggregateError !== 'undefined' && e instanceof AggregateError) {
    const inner = Array.isArray(e.errors) ? e.errors : [];
    if (inner.length > 0) {
      return {
        kind: 'relays',
        lines: inner.map((err, i) => ({
          host: (urls[i] ?? `#${i + 1}`).replace(/^wss?:\/\//i, ''),
          said: relayText(err instanceof Error ? err.message : String(err)),
        })),
      };
    }
  }
  if (e instanceof RemoteSignerError) return { kind: 'remoteSigner', said: relayText(e.message) };
  return null;
}

/**
 * The connect error in English, for the background console and as the popup's fallback. Words
 * a relay or the remote signer chose are labelled as theirs, quoted and cut short; the
 * extension's own messages are shown as they are.
 */
export function formatBunkerConnectionError(e: unknown, relays: string[]): string {
  const detail = describeBunkerConnectionError(e, relays);
  if (detail?.kind === 'relays') {
    const lines = detail.lines.map((l) => `${l.host} said "${l.said}"`);
    return (
      `Signer did not acknowledge the connect request on any relay ` +
      `(each relay rejected the publish). ${lines.join(' · ')}`
    );
  }
  if (detail?.kind === 'remoteSigner') return `The remote signer said "${detail.said}"`;
  if (e instanceof Error) return relayText(e.message, 200);
  return typeof e === 'string' ? relayText(e, 200) : 'Connection failed';
}

/** A connect error detail as the popup shows it, with the labels translated by `t`. */
export function connectErrorText(
  detail: ConnectErrorDetail,
  t: (key: string, ...substitutions: string[]) => string
): string {
  if (detail.kind === 'remoteSigner') return t('remoteSignerSaid', detail.said);
  const lines = detail.lines.map((l) => t('relaySaid', l.host, l.said));
  return `${t('signerNoAckOnAnyRelay')} ${lines.join(' · ')}`;
}
