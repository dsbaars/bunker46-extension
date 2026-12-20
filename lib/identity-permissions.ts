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

import { clearAllPermissions, getPermissions, type DomainPolicies } from '@/lib/permissions';
import { getProfiles, saveProfiles, type Profile, type ProfilesMap } from '@/lib/profiles';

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
 * One-time sweep at startup: record the identity of every connected profile, so the field
 * is in place before a session is ever removed. Idempotent, and only writes when something
 * actually changed.
 */
export async function migratePermissionsIdentities(): Promise<void> {
  const { profiles, changed } = recordPermissionsIdentities(await getProfiles());
  if (changed) await saveProfiles(profiles);
}

/** Where clearPermissionsOnIdentityChange() reads and writes; injectable for tests. */
export type IdentityPermissionsStore = {
  load: (profileId: string) => Promise<{ profile?: Profile; permissions: DomainPolicies }>;
  clear: (profileId: string) => Promise<void>;
};

const chromeStore: IdentityPermissionsStore = {
  load: async (profileId) => ({
    profile: (await getProfiles())[profileId],
    permissions: await getPermissions(profileId),
  }),
  clear: (profileId) => clearAllPermissions(profileId),
};

/**
 * Step of a connect into an EXISTING profile, run before its session is written: clears
 * the profile's permissions if `nextSignerPubkey` is not the identity they belong to.
 * Resolves with whether it cleared them.
 *
 * Ordering: this runs before the session write and before the new signer is installed, so
 * from the moment the new identity is stored no approval given to another identity exists,
 * and no request can be served under one. `isCurrent()` is checked right before the clear
 * is issued (no await in between): an attempt superseded by then clears nothing. One that
 * is superseded after the clear was issued leaves the permissions cleared: that fails
 * safe, costing a re-approval but never granting anything.
 */
export async function clearPermissionsOnIdentityChange(
  profileId: string,
  nextSignerPubkey: string,
  isCurrent: () => boolean,
  store: IdentityPermissionsStore = chromeStore
): Promise<boolean> {
  const { profile, permissions } = await store.load(profileId);
  // A profile that does not exist (yet) has nothing to clear.
  if (!profile) return false;
  const clear = shouldClearPermissions({
    recordedSignerPubkey: permissionsIdentityOf(profile),
    nextSignerPubkey,
    permissions,
  });
  if (!clear || !isCurrent()) return false;
  await store.clear(profileId);
  return true;
}
