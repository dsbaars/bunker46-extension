import { NIP07_METHODS } from '@/lib/nip07/types';
import { isOriginKey, migrateHostKeyedMap } from '@/lib/origin';

const VALID_METHODS = new Set<string>(Object.values(NIP07_METHODS));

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
  return typeof method === 'string' && method.length > 0 && VALID_METHODS.has(method);
}

/** Storage key for signEvent can be "signEvent" (all kinds) or "signEvent:<kind>" (per-kind). */
function isSafeMethodKey(key: string): boolean {
  if (typeof key !== 'string' || !key.length) return false;
  if (VALID_METHODS.has(key)) return true;
  if (key.startsWith('signEvent:')) {
    const kindPart = key.slice('signEvent:'.length);
    return /^\d+$/.test(kindPart) && kindPart.length <= 10;
  }
  return false;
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
  if (changed) await chrome.storage.local.set({ [key]: map });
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
  if (method === 'signEvent' && kind !== undefined && (typeof kind !== 'number' || kind < 0))
    return null;

  const policies = await getPermissions(profileId);
  const originPolicies = policies[origin];
  if (!originPolicies) return null;

  if (method === 'signEvent' && kind !== undefined) {
    const kindKey = `signEvent:${kind}`;
    const kindDecision = originPolicies[kindKey]?.decision;
    if (kindDecision !== undefined && kindDecision !== null) return kindDecision;
    return originPolicies['signEvent']?.decision ?? null;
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
