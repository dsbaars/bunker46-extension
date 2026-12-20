import { NIP07_METHODS } from '@/lib/nip07/types';
import { isValidKind } from '@/lib/nip07/event-template';
import { isOriginKey, migrateHostKeyedMap } from '@/lib/origin';

const VALID_METHODS = new Set<string>(Object.values(NIP07_METHODS));

/**
 * Decrypting what the user encrypted for themselves (peer = their own pubkey: private lists,
 * drafts, a wallet) is its own scope, `<method>:self`. An approval to read messages from others
 * does not cover it, and the other way round.
 */
export const SELF_SCOPED_METHODS: ReadonlySet<string> = new Set(['nip04_decrypt', 'nip44_decrypt']);
const SELF_SCOPES = new Set([...SELF_SCOPED_METHODS].map((m) => `${m}:self`));

/** The permission scope of a NIP-04/NIP-44 call: `<method>:self` when the peer is the user. */
export function cryptoScope(method: string, peer: string, ownPubkey: string | undefined): string {
  return SELF_SCOPED_METHODS.has(method) && ownPubkey !== undefined && peer === ownPubkey
    ? `${method}:self`
    : method;
}

export type PermissionDecision = 'allow' | 'deny';

export type PermissionEntry = {
  decision: PermissionDecision;
  created_at: number;
};

/** Keyed on the requesting web origin (`https://example.com`, `http://localhost:5173`). */
export type DomainPolicies = {
  [origin: string]: {
    [method: string]: PermissionEntry;
  };
};

/** Returns the storage key for a profile's permissions. Falls back to legacy key when no profileId. */
function storageKey(profileId?: string): string {
  return profileId ? `domain_policies_${profileId}` : 'domain_policies';
}

function isSafeMethod(method: string): boolean {
  return (
    typeof method === 'string' &&
    method.length > 0 &&
    (VALID_METHODS.has(method) || SELF_SCOPES.has(method))
  );
}

/**
 * Storage key for signEvent is "signEvent:<kind>" (per kind, 0-65535). A bare "signEvent"
 * (every kind) is only kept as a deny; see BARE_SIGN_EVENT.
 */
function isSafeMethodKey(key: string): boolean {
  if (typeof key !== 'string' || !key.length) return false;
  if (VALID_METHODS.has(key) || SELF_SCOPES.has(key)) return true;
  if (key.startsWith('signEvent:')) {
    const kindPart = key.slice('signEvent:'.length);
    return /^\d{1,5}$/.test(kindPart) && isValidKind(Number(kindPart));
  }
  return false;
}

/**
 * Early versions stored "signEvent" for every kind at once. Allowing that is no longer
 * honoured or written: the prompt never asks for it, and it labelled itself only "Sign
 * Event" while covering logins and deletions alike. A bare deny still applies.
 */
const BARE_SIGN_EVENT = 'signEvent';

/** Drop bare signEvent allow rules; true when anything was dropped. */
function dropBareSignEventAllows(map: DomainPolicies): boolean {
  let changed = false;
  for (const origin of Object.keys(map)) {
    if (map[origin]?.[BARE_SIGN_EVENT]?.decision !== 'allow') continue;
    delete map[origin]![BARE_SIGN_EVENT];
    if (Object.keys(map[origin]!).length === 0) delete map[origin];
    changed = true;
  }
  return changed;
}

/**
 * Storage/grouping key for a permission scope: "signEvent:<kind>" for a kind-specific
 * signEvent, the bare method name otherwise.
 */
export function methodKey(method: string, kind?: number): string {
  if (method.startsWith('signEvent:') && /^signEvent:\d+$/.test(method)) return method;
  if (method === 'signEvent' && kind !== undefined) return `signEvent:${kind}`;
  return method;
}

/**
 * Stored rules for a profile. Rules written by versions that keyed on the bare hostname are
 * re-keyed on `https://<host>` the first time they are read, and written back once.
 */
export async function getPermissions(profileId?: string): Promise<DomainPolicies> {
  const key = storageKey(profileId);
  const raw = await chrome.storage.local.get(key);
  const stored = raw[key];
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return {};
  const { map, changed } = migrateHostKeyedMap(stored as DomainPolicies);
  const dropped = dropBareSignEventAllows(map);
  if (changed || dropped) await chrome.storage.local.set({ [key]: map });
  return map;
}

async function savePermissions(policies: DomainPolicies, profileId?: string): Promise<void> {
  const key = storageKey(profileId);
  await chrome.storage.local.set({ [key]: policies });
}

/**
 * Check permission for (origin, method). For signEvent, pass kind to check per-kind first,
 * then fallback to "signEvent" (all kinds).
 */
export async function checkPermission(
  origin: string,
  method: string,
  kind?: number,
  profileId?: string
): Promise<PermissionDecision | null> {
  if (!isOriginKey(origin)) return null;
  if (method !== 'signEvent' && !isSafeMethod(method)) return null;
  if (method === 'signEvent' && kind !== undefined && !isValidKind(kind)) return null;

  const policies = await getPermissions(profileId);
  const originPolicies = policies[origin];
  if (!originPolicies) return null;

  if (method === 'signEvent') {
    if (kind !== undefined) {
      const kindDecision = originPolicies[`signEvent:${kind}`]?.decision;
      if (kindDecision !== undefined && kindDecision !== null) return kindDecision;
    }
    return originPolicies[BARE_SIGN_EVENT]?.decision === 'deny' ? 'deny' : null;
  }

  return originPolicies[method]?.decision ?? null;
}

/**
 * Set permission. For signEvent, pass kind to allow/deny that kind only;
 * otherwise "signEvent" applies to all kinds.
 */
export async function setPermission(
  origin: string,
  method: string,
  decision: PermissionDecision,
  kind?: number,
  profileId?: string
): Promise<void> {
  if (!isOriginKey(origin)) return;
  const key = methodKey(method, kind);
  if (!isSafeMethodKey(key)) return;
  if (key === BARE_SIGN_EVENT && decision === 'allow') return;

  const policies = await getPermissions(profileId);
  if (!policies[origin]) policies[origin] = {};
  policies[origin][key] = { decision, created_at: Date.now() };
  await savePermissions(policies, profileId);
}

export async function removePermission(
  origin: string,
  method: string,
  kind?: number,
  profileId?: string
): Promise<void> {
  if (!isOriginKey(origin)) return;
  const key = methodKey(method, kind);
  if (!isSafeMethodKey(key)) return;

  const policies = await getPermissions(profileId);
  if (!policies[origin]) return;
  delete policies[origin][key];
  if (Object.keys(policies[origin]).length === 0) delete policies[origin];
  await savePermissions(policies, profileId);
}

export async function removeDomainPermissions(origin: string, profileId?: string): Promise<void> {
  if (!isOriginKey(origin)) return;
  const policies = await getPermissions(profileId);
  delete policies[origin];
  await savePermissions(policies, profileId);
}

export async function clearAllPermissions(profileId?: string): Promise<void> {
  const key = storageKey(profileId);
  await chrome.storage.local.set({ [key]: {} });
}

/** Remove all permission data for a profile (used when deleting a profile). */
export async function deleteProfilePermissions(profileId: string): Promise<void> {
  await chrome.storage.local.remove(storageKey(profileId));
}

/** Storage key of a profile's permissions, for writes that must land together with others. */
export function permissionsStorageKey(profileId: string): string {
  return storageKey(profileId);
}
