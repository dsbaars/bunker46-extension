/**
 * What the permission prompt tells the user about an event kind.
 *
 * Every kind links to its entry in the Nostr registry of kinds, which describes what it does.
 * Names come from nostr-tools. The NIP links and warnings below were checked by hand. Deriving
 * the NIP from the registry's prose is unreliable: it would give NIP-17 for reactions, for
 * example. Names, links and NIP labels are protocol terms and stay in English; only the
 * warnings are translated (promptKindWarning*).
 */
import * as nostrKinds from 'nostr-tools/kinds';

/**
 * - credential: the signed event works as a login or authorisation elsewhere (a relay, an HTTP
 *   API, a media server), not just as content.
 * - everywhere: the event changes or deletes data that every Nostr app of the user relies on.
 */
export type KindWarning = 'credential' | 'everywhere';

export type KindInfo = {
  kind: number;
  /** English name, when nostr-tools knows the kind. */
  name?: string;
  /** The kind's entry in the registry of kinds. */
  registryUrl: string;
  /** The NIP or other spec that defines the kind, where checked. */
  spec?: { label: string; url: string };
  warning?: KindWarning;
};

const REGISTRY_URL = 'https://nostr-protocol.github.io/registry-of-kinds/';
const nip = (n: string) => ({ label: `NIP-${n}`, url: `https://nips.nostr.com/${n}` });
const BLOSSOM = { label: 'Blossom', url: 'https://github.com/hzrd149/blossom' };

/** Checked by hand; add a kind only after confirming its NIP. */
const CURATED: Record<number, { spec: { label: string; url: string }; warning?: KindWarning }> = {
  0: { spec: nip('01'), warning: 'everywhere' },
  1: { spec: nip('10') },
  3: { spec: nip('02'), warning: 'everywhere' },
  4: { spec: nip('04') },
  5: { spec: nip('09'), warning: 'everywhere' },
  6: { spec: nip('18') },
  7: { spec: nip('25') },
  13: { spec: nip('59') },
  14: { spec: nip('17') },
  16: { spec: nip('18') },
  1059: { spec: nip('59') },
  62: { spec: nip('62'), warning: 'everywhere' },
  1984: { spec: nip('56') },
  7375: { spec: nip('60') },
  7376: { spec: nip('60') },
  9734: { spec: nip('57') },
  9735: { spec: nip('57') },
  10000: { spec: nip('51') },
  10002: { spec: nip('65'), warning: 'everywhere' },
  10019: { spec: nip('61'), warning: 'everywhere' },
  10050: { spec: nip('17'), warning: 'everywhere' },
  10063: { spec: BLOSSOM, warning: 'everywhere' },
  10096: { spec: nip('96'), warning: 'everywhere' },
  17375: { spec: nip('60'), warning: 'everywhere' },
  22242: { spec: nip('42'), warning: 'credential' },
  24133: { spec: nip('46') },
  24242: { spec: BLOSSOM, warning: 'credential' },
  27235: { spec: nip('98'), warning: 'credential' },
  30023: { spec: nip('23') },
  30078: { spec: nip('78') },
};
// NIP-29 group moderation: only an admin's signature has an effect.
for (let kind = 9000; kind <= 9009; kind++) CURATED[kind] = { spec: nip('29') };

/**
 * What to show from the event itself next to a warning: for a login, where it is valid; for a
 * change that every app sees, what changes. Tag and field names are protocol terms, shown as is.
 */
const DETAILS: Record<number, { tags?: string[]; countTag?: string; contentKeys?: string[] }> = {
  0: { contentKeys: ['nip05', 'lud16', 'lud06'] },
  3: { countTag: 'p' },
  5: { tags: ['e', 'a', 'k'] },
  62: { tags: ['relay'] },
  10002: { tags: ['r'] },
  10019: { tags: ['mint', 'pubkey'] },
  10050: { tags: ['relay'] },
  10063: { tags: ['server'] },
  10096: { tags: ['server'] },
  22242: { tags: ['relay'] },
  24242: { tags: ['t', 'server', 'expiration'] },
  27235: { tags: ['u', 'method'] },
};

/** At most this many detail rows; the rest is summed up as "+N". */
export const MAX_DETAIL_ROWS = 5;

export type KindDetail = { name: string; value: string };

/** The details of `event` worth showing for its kind (see DETAILS), capped at MAX_DETAIL_ROWS. */
export function kindDetails(kind: number, event: unknown): { rows: KindDetail[]; more: number } {
  const spec = Object.hasOwn(DETAILS, kind) ? DETAILS[kind] : undefined;
  const e = (event ?? {}) as { tags?: unknown; content?: unknown };
  const tags = Array.isArray(e.tags) ? e.tags : [];
  const rows: KindDetail[] = [];
  if (spec?.tags) {
    for (const tag of tags) {
      if (!Array.isArray(tag) || typeof tag[1] !== 'string') continue;
      if (!spec.tags.includes(tag[0])) continue;
      const value =
        tag[0] === 'expiration' && /^\d+$/.test(tag[1])
          ? new Date(Number(tag[1]) * 1000).toISOString()
          : tag[1];
      rows.push({ name: tag[0], value });
    }
  }
  if (spec?.countTag) {
    const n = tags.filter((t) => Array.isArray(t) && t[0] === spec.countTag).length;
    rows.push({ name: spec.countTag, value: `×${n}` });
  }
  if (spec?.contentKeys && typeof e.content === 'string') {
    try {
      const content = JSON.parse(e.content) as Record<string, unknown>;
      for (const key of spec.contentKeys) {
        if (typeof content?.[key] === 'string' && content[key]) {
          rows.push({ name: key, value: content[key] as string });
        }
      }
    } catch {
      /* not JSON: nothing to show */
    }
  }
  return { rows: rows.slice(0, MAX_DETAIL_ROWS), more: Math.max(0, rows.length - MAX_DETAIL_ROWS) };
}

/** "ClientAuth" -> "Client Auth", "HTTPAuth" -> "HTTP Auth". */
function spacedName(constant: string): string {
  return constant.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2');
}

const NAMES = new Map<number, string>();
for (const [constant, value] of Object.entries(nostrKinds)) {
  if (typeof value === 'number' && !NAMES.has(value)) NAMES.set(value, spacedName(constant));
}

export function kindInfo(kind: number): KindInfo {
  const curated = Object.hasOwn(CURATED, kind) ? CURATED[kind] : undefined;
  return {
    kind,
    name: NAMES.get(kind),
    registryUrl: `${REGISTRY_URL}#kind-${kind}`,
    spec: curated?.spec,
    warning: curated?.warning,
  };
}
