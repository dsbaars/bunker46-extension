/**
 * Which identity a profile's stored permissions belong to, and clearing them when a
 * connect changes it (#13).
 *
 * Permissions ("Allow always" / "Deny always" per site) are stored per profile, but a
 * profile can be connected to another identity: Disconnect removes only the session, and
 * the connect form then reuses the same profile. Approvals given while the profile signed
 * as one npub must not silently apply to another, so a connect that changes the identity
 * clears them. Reconnecting the same identity keeps them.
 *
 * The identity is the session's signerPubkey while the profile has a session, and
 * `permissionsSignerPubkey` (written when Disconnect removes the session) otherwise.
 *
 * The privacy-mode whitelist is left alone: it only decides whether `window.nostr` is
 * exposed on a site and grants nothing by itself; every request still needs a permission.
 */

import { getPermissions, permissionsStorageKey, type DomainPolicies } from '@/lib/permissions';
import {
  STORAGE_KEY_PROFILES,
  getProfiles,
  updateProfiles,
  withProfilesLock,
  type Profile,
  type ProfilesMap,
  type ProfilesMutator,
} from '@/lib/profiles';

/** The identity the profile's permissions were granted under, or undefined when unknown. */
export function permissionsIdentityOf(profile: Profile | undefined): string | undefined {
  return profile?.session?.signerPubkey ?? profile?.permissionsSignerPubkey;
}

/**
 * Whether connecting an existing profile to `nextSignerPubkey` must clear its permissions.
 *
 * Nothing to clear means nothing to decide. An unknown identity (a profile disconnected
 * before identities were recorded) counts as different: that fails safe, at the cost of at
 * most one re-approval for a user who reconnects the same identity after upgrading.
 */
export function shouldClearPermissions(args: {
  recordedSignerPubkey: string | undefined;
  nextSignerPubkey: string;
  permissions: DomainPolicies;
}): boolean {
  if (Object.keys(args.permissions).length === 0) return false;
  if (!args.recordedSignerPubkey) return true;
  return args.recordedSignerPubkey !== args.nextSignerPubkey;
}

/**
 * The profile without its session, remembering the session's identity as the one its
 * permissions belong to. Used by Disconnect and Logout.
 */
export function withoutSession(profile: Profile): Profile {
  const { session, ...rest } = profile;
  return session?.signerPubkey ? { ...rest, permissionsSignerPubkey: session.signerPubkey } : rest;
}

/**
 * Record the session's identity on every connected profile where it is missing or stale.
 * Idempotent; `changed` is false when nothing had to be written.
 */
export function recordPermissionsIdentities(profiles: ProfilesMap): {
  profiles: ProfilesMap;
  changed: boolean;
} {
  let changed = false;
  const out: ProfilesMap = {};
  for (const [id, profile] of Object.entries(profiles)) {
    const signerPubkey = profile.session?.signerPubkey;
    if (signerPubkey && profile.permissionsSignerPubkey !== signerPubkey) {
      out[id] = { ...profile, permissionsSignerPubkey: signerPubkey };
      changed = true;
    } else {
      out[id] = profile;
    }
  }
  return { profiles: changed ? out : profiles, changed };
}

/**
 * One-time sweep at startup, under the profiles lock: record the identity of every
 * connected profile, so the field is in place before a session is ever removed.
 * Idempotent, and only writes when something actually changed.
 */
export async function migratePermissionsIdentities(): Promise<void> {
  await updateProfiles((profiles) => {
    const { profiles: recorded, changed } = recordPermissionsIdentities(profiles);
    if (!changed) return null;
    Object.assign(profiles, recorded);
    return true;
  });
}

/**
 * updateProfiles() for a connect that writes a session into `profileId`: when that session
 * is not the identity the profile's permissions belong to, the permissions are cleared in
 * the same write. New profiles have nothing to clear.
 *
 * One locked step. Under the profiles lock, `mutate` runs synchronously on the freshly read
 * map and makes the connect's is-current check there; right after it, with no await in
 * between, the profiles and the cleared permissions go out in a single
 * chrome.storage.local.set, so both land or neither does. The permissions live under their
 * own key (`domain_policies_<id>`), outside the map, which is why plain updateProfiles()
 * cannot write them.
 *
 * A connect superseded before its write (mutate returns null) changes nothing. One
 * superseded after it has written a coherent state, the new session with no approvals
 * from another identity, which a disconnect or logout queued behind it then handles as
 * usual.
 */
export function updateProfilesForConnect<T>(
  profileId: string,
  mutate: ProfilesMutator<T>
): Promise<{ result: T; permissionsCleared: boolean; identityChanged: boolean } | null> {
  return withProfilesLock(async () => {
    const profiles = await getProfiles();
    const permissions = await getPermissions(profileId);
    // Taken before mutate, which may replace or edit the profile in place.
    const existed = profiles[profileId] !== undefined;
    const recordedSignerPubkey = permissionsIdentityOf(profiles[profileId]);

    const result = mutate(profiles);
    if (result === null || result === undefined) return null;

    const nextSignerPubkey = profiles[profileId]?.session?.signerPubkey;
    // Prompts still open for the previous identity must not decide for this one.
    const identityChanged = existed && recordedSignerPubkey !== nextSignerPubkey;
    const permissionsCleared =
      existed &&
      !!nextSignerPubkey &&
      shouldClearPermissions({ recordedSignerPubkey, nextSignerPubkey, permissions });
    await chrome.storage.local.set({
      [STORAGE_KEY_PROFILES]: profiles,
      ...(permissionsCleared ? { [permissionsStorageKey(profileId)]: {} } : {}),
    });
    return { result, permissionsCleared, identityChanged };
  });
}

/**
 * Whether a prompt decision may still be stored as a rule: only while the profile has the
 * identity the prompt's requests were made under. A prompt opened while the profile signed
 * as A can outlive a Disconnect and a connect to B; its "Allow always" must not become a
 * rule B is then served under.
 */
export function mayStorePromptDecision(
  groupSignerPubkey: string | undefined,
  profile: Profile | undefined
): boolean {
  return !!groupSignerPubkey && permissionsIdentityOf(profile) === groupSignerPubkey;
}

/**
 * Store a prompt decision (`write`) only while the profile still has the identity the
 * prompt was opened under; resolves with whether it was stored. Runs under the profiles
 * lock, so it is ordered against updateProfilesForConnect(): it either lands before a
 * connect to another identity (whose write then clears it) or sees the new identity and
 * stores nothing.
 */
export function storePromptDecisionIfSameIdentity(
  profileId: string | undefined,
  groupSignerPubkey: string | undefined,
  write: () => Promise<void>
): Promise<boolean> {
  return withProfilesLock(async () => {
    const profile = profileId ? (await getProfiles())[profileId] : undefined;
    if (!mayStorePromptDecision(groupSignerPubkey, profile)) return false;
    await write();
    return true;
  });
}
