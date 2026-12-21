import { generateSecretKey, getPublicKey } from 'nostr-tools';
import { normalizeURL } from 'nostr-tools/utils';
import { Nip42ResilientPool } from '@/lib/nip42-pool';
import {
  BunkerSigner,
  createNostrConnectURI,
  parseBunkerInput,
  toBunkerURL,
} from 'nostr-tools/nip46';
import { bytesToHex } from '@/lib/hex';
import { KIND0_FALLBACK_RELAYS, NIP46_APP_NAME, PURPLE_PAGES_RELAY } from '@/lib/constants';
import { getNostrConnectRelays } from '@/lib/nostrconnect-relays';
import { relayPoliciesFromEvent, type RelayPolicies } from '@/lib/nip65';
import { allowedRelayUrls, isAllowedRelayUrl } from '@/lib/relay-url';
import {
  STORAGE_KEY_ALLOW_LOCAL_CLEARTEXT,
  loadLocalNetworkSetting,
  setLocalNetworkCleartextAllowed,
} from '@/lib/local-network';
import { switchRelaysChecked } from '@/lib/nip46-switch-relays';
import { newestEventWithin } from '@/lib/newest-event';
import { cleanProfileName } from '@/lib/profile-name';
import {
  describeBunkerConnectionError,
  formatBunkerConnectionError,
  fromRemoteSigner,
  type ConnectErrorDetail,
} from '@/lib/bunker-error';
import { fetchAvatarDataUrl } from '@/lib/avatar';
import { normalizeBunker46BaseUrl } from '@/lib/bunker46-url';
import {
  checkPermission,
  setPermission,
  getPermissions,
  removePermission,
  removeDomainPermissions,
  clearAllPermissions,
  deleteProfilePermissions,
  cryptoScope,
} from '@/lib/permissions';
import type { DomainPolicies } from '@/lib/permissions';
import {
  PermissionQueue,
  browsingContextFor,
  groupPolicyFor,
  isPromptDecision,
} from '@/lib/permission-queue';
import {
  PromptSurface,
  isTabSurface,
  type PromptHandle,
  type PromptSurfaceApi,
  centeredBounds,
  withTabSurface,
} from '@/lib/prompt-surface';
import type { PermissionGroup } from '@/lib/permission-queue';
import {
  shouldExposeNostrForOrigin,
  addToNostrWhitelist,
  removeFromNostrWhitelist,
  getNostrWhitelist,
  clearNostrWhitelist,
  deleteProfileWhitelist,
} from '@/lib/privacy-mode';
import { originFromSender, originFromUrl } from '@/lib/origin';
import type { NIP07SignEventInput } from '@/lib/nip07/types';
import { checkCryptoParams, isOwnTransportKey } from '@/lib/nip07/crypto-params';
import { createRetiredClientKeys } from '@/lib/retired-client-keys';
import {
  INVALID_EVENT_ERROR,
  isFutureDated,
  isValidKind,
  toEventTemplate,
} from '@/lib/nip07/event-template';
import { checkSignedEvent, SIGNED_EVENT_MISMATCH_ERROR } from '@/lib/nip07/signed-event';
import { errorForSender, PAGE_ERRORS, pageErrorForSignerFailure } from '@/lib/nip07/page-errors';
import { describeNostrConnectUri, isValidNostrConnectUri } from '@/lib/nostrconnect';
import { HANDOFF_STORAGE_PREFIX, HANDOFF_TTL_MS, type PendingHandoff } from '@/lib/handoff';
import {
  migrateToProfiles,
  getProfiles,
  getActiveProfileId,
  setActiveProfileId,
  generateNewClientSecret,
  getClientSecretBytes,
  isUserPubkey,
  profilesToSummaries,
  stripBunkerUriSecret,
  parseStoredBunkerPointer,
  stripStoredBunkerSecrets,
  updateProfiles,
} from '@/lib/profiles';
import type { Profile, Session } from '@/lib/profiles';
import {
  canUseNip46SecretForRelayProbe,
  probeRelayAuthStatus,
  type RelayAuthProbeResult,
} from '@/lib/relay-auth-probe';
import {
  getRelayAuthProbeFromCache,
  invalidateRelayAuthProbeCache,
  relayAuthProbeCacheKey,
  setRelayAuthProbeCache,
} from '@/lib/relay-auth-probe-cache';
import type { RelayUiProbeStatus } from '@/lib/relay-ui-probe';
import { SignerSlot } from '@/lib/signer-slot';
import { restrictStorageToTrustedContexts } from '@/lib/storage-access';
import {
  migratePermissionsIdentities,
  storePromptDecisionIfSameIdentity,
  updateProfilesForConnect,
  withoutSession,
} from '@/lib/identity-permissions';

const NIP07_METHOD_MAP: Record<string, string> = {
  NIP07_GET_PUBLIC_KEY: 'getPublicKey',
  NIP07_SIGN_EVENT: 'signEvent',
  NIP07_GET_RELAYS: 'getRelays',
  NIP04_ENCRYPT: 'nip04_encrypt',
  NIP04_DECRYPT: 'nip04_decrypt',
  NIP44_ENCRYPT: 'nip44_encrypt',
  NIP44_DECRYPT: 'nip44_decrypt',
};

// ---------------------------------------------------------------------------
// In-memory state
// ---------------------------------------------------------------------------

let activeProfile: Profile | null = null;
let activeProfileId: string | null = null;

/**
 * Settles once startup has run the migrations and loaded the active profile. The message
 * listener waits for it: after an idle stop, the message that wakes the background (a
 * Revoke or Log out from the popup, say) is dispatched before the async startup finishes,
 * and handlers would act on no profile while reporting success.
 */
let startupDone: Promise<void> = Promise.resolve();

/** A connected NIP-46 signer and the profile + identity it was created for. */
type ConnectedSigner = {
  signer: BunkerSigner;
  pool: Nip42ResilientPool;
  profileId: string;
  /** The session's user pubkey: the identity this signer signs as. */
  signerPubkey: string;
};

/** Close a signer and its relay sockets: BunkerSigner.close() only ends its subscription. */
async function disposeSigner(signer: BunkerSigner, pool: Nip42ResilientPool): Promise<void> {
  try {
    await signer.close();
  } catch {
    /* ignore — relay may already be gone */
  }
  try {
    pool.destroy();
  } catch {
    /* ignore */
  }
}

/**
 * The signer NIP-07 requests are served with. Connect attempts install into it only while
 * still current: SWITCH_PROFILE, REMOVE_PROFILE (of the active profile), DISCONNECT,
 * FULL_LOGOUT and every new connection move its generation on, which makes attempts still
 * in flight inert and refuses requests decided under the previous identity. Reconnects are
 * single-flight, and failed ones are remembered for the popup and the NIP-07 cooldown.
 */
const signerSlot = new SignerSlot<ConnectedSigner>({
  dispose: (e) => disposeSigner(e.signer, e.pool),
  // A signer may only ever serve the active profile.
  canInstall: (e) => e.profileId === activeProfileId,
});
/** Groups concurrent permission requests and shows them one prompt window at a time. */
const permissionQueue = new PermissionQueue({
  // The profile comes from the group, not from the current global: the user may have
  // switched profiles since the request was queued.
  checkPermission: (host, method, eventKind, profileId) =>
    checkPermission(host, method, eventKind, profileId),
  openPrompt: openPermissionPrompt,
  // Cancelled groups (disconnect, logout, another identity) take their prompt down too:
  // a window as well as a tab (Firefox for Android).
  closePrompt: (prompt) => promptSurface.cancel(prompt),
  // A prompt opens only for a request from the tab the user is looking at. Opened for a page
  // in a background tab, it would take focus from whatever the user is in, and the page could
  // take it away again by navigating: a signal any other page, a private window's included,
  // can read from its own focus events. Such a request waits until the user goes to its tab.
  mayPrompt: async (group) => {
    const tabs = group.requests.map((r) => r.tabId).filter((id) => id !== undefined);
    if (!tabs.length) return true;
    const attended = await attendedTabId();
    if (attended !== undefined && tabs.includes(attended)) return true;
    watchAttention(true);
    return false;
  },
  onIdle: () => {
    watchAttention(false);
    void promptSurface.returnFocus();
  },
});

/**
 * The tab the user is looking at: the active tab of the focused normal window. None when the
 * browser does not have the focus, or the focused window is one the extension cannot see (a
 * private window it is not allowed in: Firefox then refuses the lookup, Chrome reports an older
 * window that is not focused).
 */
async function attendedTabId(): Promise<number | undefined> {
  try {
    if (chrome.windows?.getLastFocused) {
      const win = await chrome.windows.getLastFocused({ populate: true, windowTypes: ['normal'] });
      if (!win.focused) return undefined;
      return win.tabs?.find((t: { active?: boolean }) => t.active)?.id;
    }
    // Firefox for Android has no windows API.
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    return tab?.id;
  } catch {
    return undefined;
  }
}

/**
 * Tab and window changes, watched only while a request waits for its tab. Watched always, every
 * tab switch would wake Firefox's event page, and with it a reconnect to the bunker; while a
 * request waits, the page that made it keeps the background alive anyway.
 */
let watchingAttention = false;
const onAttention = () => permissionQueue.attentionChanged();
function watchAttention(on: boolean): void {
  if (on === watchingAttention) return;
  watchingAttention = on;
  if (on) {
    chrome.tabs.onActivated.addListener(onAttention);
    chrome.windows?.onFocusChanged?.addListener(onAttention);
  } else {
    chrome.tabs.onActivated.removeListener(onAttention);
    chrome.windows?.onFocusChanged?.removeListener(onAttention);
  }
}

// ---------------------------------------------------------------------------
// nostrconnect: handoff confirmation (lib/handoff.ts)
// ---------------------------------------------------------------------------

const HANDOFF_WINDOW_SIZE = { width: 400, height: 560 } as const;
type HandoffSurface = NonNullable<PendingHandoff['surface']>;

/**
 * Opens the confirmed import in the window the link was clicked in. Without a window, Chrome
 * picks a normal one, so a link from a private window put the page's whole nostrconnect URI,
 * secret included, into the normal profile's history and session files; Firefox picks the
 * last-focused window, which may be a private one. In a private window the user may have to
 * sign in to Bunker46 there. If that window is gone, a private link opens in a new private
 * window, never a normal one.
 */
async function openHandoffImport(url: string, handoff: PendingHandoff): Promise<void> {
  if (handoff.windowId !== undefined) {
    try {
      await chrome.tabs.create({ windowId: handoff.windowId, url });
      return;
    } catch {
      /* the window was closed meanwhile */
    }
  }
  if (handoff.incognito) {
    try {
      await chrome.windows?.create?.({ incognito: true, url });
    } catch {
      /* not allowed to open one */
    }
    return;
  }
  await chrome.tabs.create({ url });
}

async function readHandoff(id: string): Promise<PendingHandoff | null> {
  const key = HANDOFF_STORAGE_PREFIX + id;
  const entry = (await chrome.storage.session.get(key))[key] as PendingHandoff | undefined;
  return entry && entry.expiresAt >= Date.now() ? entry : null;
}

async function allHandoffs(): Promise<PendingHandoff[]> {
  const all = await chrome.storage.session.get(null);
  return Object.entries(all)
    .filter(([key]) => key.startsWith(HANDOFF_STORAGE_PREFIX))
    .map(([, value]) => value as PendingHandoff);
}

async function closeHandoffSurface(surface: HandoffSurface | undefined): Promise<void> {
  try {
    if (surface?.kind === 'window') await chrome.windows.remove(surface.id);
    else if (surface?.kind === 'tab') await chrome.tabs.remove(surface.id);
  } catch {
    /* already closed */
  }
}

/** Drop the handoffs `match` selects, closing their confirmation unless `keepSurface`. */
async function dropHandoffs(
  match: (h: PendingHandoff) => boolean,
  keepSurface = false
): Promise<void> {
  for (const handoff of await allHandoffs()) {
    if (!match(handoff)) continue;
    await chrome.storage.session.remove(HANDOFF_STORAGE_PREFIX + handoff.id);
    if (!keepSurface) await closeHandoffSurface(handoff.surface);
  }
}

/** The confirmation page as a popup window, or as a tab where there is no windows API. */
async function openHandoffSurface(id: string): Promise<HandoffSurface> {
  const url = chrome.runtime.getURL(`handoff.html?id=${encodeURIComponent(id)}`);
  if (typeof chrome.windows?.create === 'function') {
    let lastFocused: Awaited<ReturnType<typeof chrome.windows.getLastFocused>> | undefined;
    try {
      lastFocused = await chrome.windows.getLastFocused();
    } catch {
      lastFocused = undefined;
    }
    const win = await chrome.windows.create({
      url,
      type: 'popup',
      ...HANDOFF_WINDOW_SIZE,
      ...centeredBounds(lastFocused, HANDOFF_WINDOW_SIZE),
      focused: true,
    });
    if (win?.id != null) return { kind: 'window', id: win.id };
  }
  const tab = (await chrome.tabs.create({ url: withTabSurface(url), active: true })) as unknown as
    { id?: number } | undefined;
  if (tab?.id == null) throw new Error('Could not open the confirmation');
  return { kind: 'tab', id: tab.id };
}

function isHandoffPage(sender: { url?: string }): boolean {
  return !!sender.url?.startsWith(chrome.runtime.getURL('handoff.html'));
}

/** The handoff a confirmation page shows: from its own URL, never from the message. */
function handoffIdFromSender(sender: { url?: string }): string | null {
  if (!isHandoffPage(sender)) return null;
  try {
    return new URL(sender.url!).searchParams.get('id');
  } catch {
    return null;
  }
}

// A handoff is for the page it was clicked on: gone with that tab, or with its confirmation.
chrome.tabs.onRemoved.addListener((tabId: number) => {
  void dropHandoffs((h) => h.tabId === tabId);
  void dropHandoffs((h) => h.surface?.kind === 'tab' && h.surface.id === tabId, true);
});
chrome.windows?.onRemoved?.addListener((windowId: number) => {
  void dropHandoffs((h) => h.surface?.kind === 'window' && h.surface.id === windowId, true);
});

/** Last nostrconnect: handoff per tab (see OPEN_NOSTRCONNECT_URI). */
const HANDOFF_INTERVAL_MS = 5_000;
const lastHandoffAt = new Map<number, number>();
chrome.tabs.onRemoved.addListener((tabId: number) => lastHandoffAt.delete(tabId));

/**
 * A request is for the page that made it. When its tab closes or loads a new page nobody waits
 * for the answer any more, so it is denied and its prompt goes away (lib/permission-queue.ts).
 */
chrome.tabs.onRemoved.addListener((tabId: number) => permissionQueue.cancelTab(tabId));

// The local-network setting (lib/local-network.ts) changes in the popup; follow it here.
chrome.storage.onChanged.addListener(
  (changes: Record<string, { newValue?: unknown }>, area: string) => {
    const change = changes[STORAGE_KEY_ALLOW_LOCAL_CLEARTEXT];
    if (area !== 'local' || !change) return;
    setLocalNetworkCleartextAllowed(change.newValue === true);
    void applyLocalNetworkSetting().catch((e) =>
      console.warn(BUNKER_LOG_PREFIX, 'could not apply the local-network setting', e)
    );
  }
);

/**
 * Applies a change of the local-network setting to the session in use, not only to the next
 * connection. Turned on, a session that could not connect because of it tries again now.
 * Turned off, a signer connected over a relay that is no longer allowed is closed, and the
 * session reconnects over the relays that still are, if any.
 */
async function applyLocalNetworkSetting(): Promise<void> {
  await startupDone;
  await loadActiveProfileFromStorage();
  const session = activeProfile?.session;
  if (!session) return;
  const installed = signerSlot.boundTo(activeProfileId, session.signerPubkey);
  if (installed) {
    if (installed.signer.bp.relays.every((relay) => isAllowedRelayUrl(relay))) return;
    await signerSlot.reset();
  } else {
    signerSlot.clearFailure();
  }
  await reconnectFromSession({ respectCooldown: true });
}
const cancelOnNavigation = (tabId: number, changeInfo: { status?: string }) => {
  if (changeInfo.status === 'loading') permissionQueue.cancelTab(tabId);
};

/**
 * Whether a document of `tabId` still exists, asked of its content script (page-bridge.ts), which
 * every document with window.nostr has. A document that has gone, or sits in the back/forward
 * cache, does not answer.
 */
async function documentStillThere(tabId: number, documentId: string): Promise<boolean> {
  try {
    const reply: unknown = await chrome.tabs.sendMessage(
      tabId,
      { type: 'NIP07_DOCUMENT_PING' },
      { documentId }
    );
    return (reply as { alive?: unknown } | undefined)?.alive === true;
  } catch {
    return false;
  }
}

/**
 * Chrome reports a same-document navigation (history.pushState or replaceState, a fragment
 * change) as status 'loading' too, while the page that asked still waits for its answer. So on a
 * status change only the requests of documents that are gone are dropped. Before a new page
 * commits the old document may still answer; 'complete' checks again.
 */
const cancelGoneDocuments = (tabId: number, changeInfo: { status?: string }) => {
  if (changeInfo.status !== 'loading' && changeInfo.status !== 'complete') return;
  // A request without a document id (Chrome before 106) keeps the old rule.
  if (changeInfo.status === 'loading') permissionQueue.cancelTabWithoutDocument(tabId);
  for (const documentId of permissionQueue.documentsInTab(tabId)) {
    void documentStillThere(tabId, documentId).then((there) => {
      if (!there) permissionQueue.cancelDocument(tabId, documentId);
    });
  }
};

if (import.meta.env.FIREFOX) {
  // Only status changes wake the event page. Unfiltered, every title or favicon change in any
  // tab woke it (and with it a reconnect to the bunker), so any page could keep it running by
  // changing document.title. Chrome has no filter argument for this event.
  const onUpdated = chrome.tabs.onUpdated as unknown as {
    addListener: (listener: typeof cancelOnNavigation, filter?: { properties: string[] }) => void;
  };
  try {
    onUpdated.addListener(cancelOnNavigation, { properties: ['status'] });
  } catch {
    onUpdated.addListener(cancelOnNavigation);
  }
} else {
  chrome.tabs.onUpdated.addListener(cancelGoneDocuments);
}

// ---------------------------------------------------------------------------
// Profile state management
// ---------------------------------------------------------------------------

/**
 * Moves on whenever this background changes the active profile in memory. Handlers reload the
 * active profile from storage on every call; a reload that overlapped such a change may have
 * read the state from before it, and assigning that would put the previous profile back into
 * memory, so it is dropped. Memory is then the newer of the two.
 */
let activeStateEpoch = 0;
/** Changes of the active profile under way: memory set, storage write not yet done. */
let activeChangesInFlight = 0;

/**
 * Runs a change of the active profile (memory, maybe a signer install, then storage). `change`
 * starts synchronously, so checks made just before it still hold when it sets memory.
 */
async function changeActiveProfile(change: () => Promise<void>): Promise<void> {
  activeChangesInFlight++;
  activeStateEpoch++;
  try {
    await change();
  } finally {
    activeChangesInFlight--;
    activeStateEpoch++;
  }
}

/** Replaces the active profile's object in memory after a write to storage. */
function setActiveProfileObject(profile: Profile | null): void {
  activeStateEpoch++;
  activeProfile = profile;
}

async function loadActiveProfileFromStorage(): Promise<void> {
  if (activeChangesInFlight > 0) return;
  const epoch = activeStateEpoch;
  // Read both, then assign both: a reader in between must never see the id of one profile
  // next to the profile object of another.
  const [id, profiles] = await Promise.all([getActiveProfileId(), getProfiles()]);
  if (epoch !== activeStateEpoch || activeChangesInFlight > 0) return;
  activeProfileId = id ?? null;
  activeProfile = id ? (profiles[id] ?? null) : null;
}

/**
 * The profile a popup or options page acts on: the one it shows (`msg.profileId`), which
 * must exist, or the active profile when it sends none. A page left open across a profile
 * switch must not act on whichever profile is active now. Null when there is none.
 */
async function targetProfileId(msg: { profileId?: string }): Promise<string | null> {
  if (msg.profileId === undefined) return activeProfileId;
  if (typeof msg.profileId !== 'string') return null;
  return Object.hasOwn(await getProfiles(), msg.profileId) ? msg.profileId : null;
}

/**
 * Store `session` on an existing profile, only while `stillWanted()` holds. The check runs
 * inside the profiles lock, right before the write: a connection that finishes after a
 * logout or disconnect must not bring the session back, and a disconnect that arrives
 * during the write is queued behind it and clears it. Connecting the profile to another
 * identity clears its permissions in the same write (updateProfilesForConnect). Resolves
 * with the written profile and whether permissions were cleared, or null when nothing was
 * written.
 */
async function persistProfileSession(
  profileId: string,
  session: Session,
  stillWanted: () => boolean = () => true
): Promise<{ profile: Profile; permissionsCleared: boolean } | null> {
  const write = await updateProfilesForConnect(profileId, (profiles) => {
    const existing = profiles[profileId];
    if (!existing || !stillWanted()) return null;
    return (profiles[profileId] = { ...existing, session });
  });
  if (!write) return null;
  // Prompts opened under the previous identity must not decide for the new one.
  if (write.identityChanged) permissionQueue.cancelProfile(profileId);
  if (profileId === activeProfileId) setActiveProfileObject(write.result);
  return { profile: write.result, permissionsCleared: write.permissionsCleared };
}

/** Client keys replaced or deleted; still refused as NIP-04/NIP-44 peers. */
const retiredClientKeys = createRetiredClientKeys();

async function retireClientKeysOf(profiles: Profile[]): Promise<void> {
  try {
    await retiredClientKeys.retire(profiles.map((p) => getPublicKey(getClientSecretBytes(p))));
  } catch (e) {
    console.warn(BUNKER_LOG_PREFIX, 'could not record a retired client key', e);
  }
}

/** Every NIP-46 client pubkey of this extension: of each profile, and retired ones. */
async function ownClientPubkeys(): Promise<string[]> {
  const current = Object.values(await getProfiles()).map((p) =>
    getPublicKey(getClientSecretBytes(p))
  );
  return [...current, ...(await retiredClientKeys.load())];
}

async function clearProfileSession(profileId: string): Promise<void> {
  // Retired before it is replaced, so no request can find it in neither list.
  const before = (await getProfiles())[profileId];
  if (before) await retireClientKeysOf([before]);
  const replaced: { profile?: Profile } = {};
  const cleared = await updateProfiles((profiles) => {
    const existing = profiles[profileId];
    if (!existing) return null;
    replaced.profile = existing;
    // Remembers the session's identity: a later connect to another one clears the
    // profile's permissions instead of carrying them over (lib/identity-permissions.ts).
    // A fresh client key: the old one stays authorized in the bunker until the user revokes
    // it there, and must not be reused for the next connection, maybe to another bunker.
    return (profiles[profileId] = {
      ...withoutSession(existing),
      clientSecretHex: generateNewClientSecret().hex,
    });
  });
  // Another writer may have changed the key between the read above and the write.
  if (replaced.profile) await retireClientKeysOf([replaced.profile]);
  if (!cleared) return;
  if (profileId === activeProfileId) {
    setActiveProfileObject(cleared);
    // Close a signer still serving this session, with its sockets, and make a reconnect
    // that started from the old session (a NIP-07 request in flight) unable to install.
    await signerSlot.reset();
  }
}

/**
 * Profile whose permissions a connect just cleared because it changed the profile's
 * identity, until the popup has shown that (TAKE_PERMISSIONS_CLEARED_NOTICE). In memory:
 * a service-worker restart drops the notice, never the clearing.
 */
let permissionsClearedNotice: string | null = null;

/** After a connect that cleared the profile's permissions has installed its signer. */
function notePermissionsCleared(profileId: string): void {
  permissionsClearedNotice = profileId;
  // Every allowed-permission badge belonged to the cleared rules.
  void clearAllBadges();
}

// ---------------------------------------------------------------------------
// Badge helpers
// ---------------------------------------------------------------------------

const BUNKER_CONNECT_TIMEOUT_MS = 30_000;
const STORAGE_KEY_SHOW_BADGE = 'showNostrBadge';
const NOSTR_BADGE_COLOR = '#a855f7';

async function getShowNostrBadge(): Promise<boolean> {
  const raw = await chrome.storage.local.get(STORAGE_KEY_SHOW_BADGE);
  return raw[STORAGE_KEY_SHOW_BADGE] !== false;
}

function setBadgeForTab(tabId: number, count: number): void {
  try {
    const text = count > 0 ? (count > 9 ? '9+' : String(count)) : '';
    chrome.action.setBadgeText({ tabId, text });
    if (count > 0) {
      chrome.action.setBadgeBackgroundColor({ tabId, color: NOSTR_BADGE_COLOR });
    }
  } catch {
    /* ignore e.g. invalid tabId */
  }
}

function countAllowedPermissions(policies: DomainPolicies, origin: string): number {
  const originPolicies = policies[origin];
  if (!originPolicies) return 0;
  return Object.values(originPolicies).filter((p) => p.decision === 'allow').length;
}

async function updateBadgeForTabsWithOrigin(origin: string): Promise<void> {
  const profileId = activeProfileId ?? undefined;
  const showBadge = await getShowNostrBadge();
  if (!showBadge) {
    await clearBadgeForTabsWithOrigin(origin);
    return;
  }
  const [policies, inject] = await Promise.all([
    getPermissions(profileId),
    shouldExposeNostrForOrigin(origin, profileId),
  ]);
  const count = inject ? countAllowedPermissions(policies, origin) : 0;
  await setBadgeForTabsWithOrigin(origin, count);
}

async function clearBadgeForTabsWithOrigin(origin: string): Promise<void> {
  await setBadgeForTabsWithOrigin(origin, 0);
}

async function setBadgeForTabsWithOrigin(origin: string, count: number): Promise<void> {
  type BadgeTab = { id?: number; url?: string; incognito?: boolean };
  let tabs: BadgeTab[];
  try {
    tabs = await new Promise((resolve) => {
      chrome.tabs.query({}, (result: BadgeTab[]) => resolve(result ?? []));
    });
  } catch {
    return;
  }
  for (const tab of tabs) {
    if (tab.id == null || !tab.url) continue;
    // Stored approvals do not apply in private windows (see SHOULD_INJECT_NOSTR).
    if (originFromUrl(tab.url) === origin) setBadgeForTab(tab.id, tab.incognito ? 0 : count);
  }
}

async function clearAllBadges(): Promise<void> {
  let tabs: { id?: number }[];
  try {
    tabs = await new Promise((resolve) => {
      chrome.tabs.query({}, (result: { id?: number }[]) => resolve(result ?? []));
    });
  } catch {
    return;
  }
  for (const tab of tabs) {
    if (tab.id != null) setBadgeForTab(tab.id, 0);
  }
}

// ---------------------------------------------------------------------------
// NIP-65 relay list
// ---------------------------------------------------------------------------

const NIP65_KIND_RELAY_LIST = 10002;
const NIP65_FETCH_TIMEOUT_MS = 8_000;

/** NIP-65 lists for getRelays(), per profile and identity, so a page cannot open a pool per call. */
const NIP65_CACHE_MS = 5 * 60_000;
const nip65Cache = new Map<string, { at: number; value: Promise<RelayPolicies> }>();

/**
 * The user's NIP-65 relay list for getRelays(): from the session relays (authenticated with the
 * NIP-46 client key, as the bunker connection is) and purplepag.es (no AUTH; kind 10002 is
 * public, and the kind-0 lookup already asks it). Empty when there is none: the session relays
 * are where the bunker is reached, not where the user reads and writes. Cached briefly, and
 * concurrent calls share one fetch.
 */
function fetchNip65RelayPolicies(
  cacheKey: string,
  pubkey: string,
  sessionRelays: string[],
  nip46ClientSecret: Uint8Array
): Promise<RelayPolicies> {
  const cached = nip65Cache.get(cacheKey);
  if (cached && Date.now() - cached.at < NIP65_CACHE_MS) return cached.value;
  const entry: { at: number; value: Promise<RelayPolicies> } = {
    at: Date.now(),
    value: Promise.resolve({}),
  };
  entry.value = (async () => {
    const usable = allowedRelayUrls(sessionRelays);
    const relays = normalizedRelayUrls([...usable, PURPLE_PAGES_RELAY]);
    const pool = new Nip42ResilientPool(nip46ClientSecret, usable, {
      maxWaitForConnection: 4_000,
    });
    try {
      // The newest list delivered by the deadline: one relay that connects late and never
      // answers delays the result, but does not void what the others sent.
      const event = await newestEventWithin(
        pool,
        relays,
        { kinds: [NIP65_KIND_RELAY_LIST], authors: [pubkey] },
        NIP65_FETCH_TIMEOUT_MS
      );
      if (!event) throw new Error('no NIP-65 relay list');
      return event.pubkey === pubkey ? relayPoliciesFromEvent(event) : {};
    } catch {
      // Not remembered: the next call tries again.
      if (nip65Cache.get(cacheKey) === entry) nip65Cache.delete(cacheKey);
      return {};
    } finally {
      pool.close(relays);
    }
  })();
  nip65Cache.set(cacheKey, entry);
  return entry.value;
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error(message)), ms)),
  ]);
}

/**
 * Probe each relay URL with a raw WebSocket to detect fast failures (HTTP 503,
 * connection refused, mid-connect closes, etc.) before the nostr-tools pool
 * times out silently.
 *
 * Rules:
 * - onerror  → unreachable (HTTP error, TLS failure, …)
 * - onclose before onopen → unreachable (server closed mid-handshake)
 * - onopen   → reachable; close gracefully (ws is OPEN so no console warning)
 * - timeout  → possibly reachable (slow relay); do NOT call ws.close() while
 *              still CONNECTING to avoid "WebSocket is closed before the
 *              connection is established" console warnings
 */
const RELAY_PROBE_TIMEOUT_MS = 5_000;
function probeRelays(relays: string[]): Promise<Map<string, boolean>> {
  if (!relays.length) return Promise.resolve(new Map());
  return Promise.all(
    relays.map(
      (url) =>
        new Promise<[string, boolean]>((resolve) => {
          try {
            const ws = new WebSocket(url);
            let settled = false;

            const settle = (reachable: boolean) => {
              if (settled) return;
              settled = true;
              resolve([url, reachable]);
            };

            const timer = setTimeout(() => {
              if (ws.readyState === WebSocket.OPEN) {
                try {
                  ws.close(1000, 'probe-timeout');
                } catch {
                  /* ignore */
                }
              }
              settle(true);
            }, RELAY_PROBE_TIMEOUT_MS);

            ws.addEventListener('open', () => {
              clearTimeout(timer);
              settle(true);
              // Now safe to close: the socket is OPEN (readyState 1)
              try {
                ws.close(1000, 'probe');
              } catch {
                /* ignore */
              }
            });

            ws.addEventListener('error', () => {
              clearTimeout(timer);
              settle(false);
            });

            // onclose fires after onerror for HTTP-error cases, and also when
            // the server closes the connection mid-handshake.  If we haven't
            // settled yet (i.e. onopen never fired) the relay is unreachable.
            ws.addEventListener('close', () => {
              clearTimeout(timer);
              settle(false);
            });
          } catch {
            resolve([url, false]);
          }
        })
    )
  ).then((results) => new Map(results));
}

/**
 * Race a promise against a relay probe. If ALL relays fail immediately
 * (e.g. HTTP 503), reject with a clear error before the main timeout fires.
 * If any relay is reachable the probe defers to the main promise indefinitely.
 */
function withRelayProbe<T>(promise: Promise<T>, relays: string[]): Promise<T> {
  if (!relays.length) return promise;
  const probe = probeRelays(relays).then((results) => {
    const failed = relays.filter((r) => results.get(r) === false);
    if (failed.length === relays.length) {
      const names = failed.map((r) => r.replace(/^wss?:\/\//, '')).join(', ');
      throw new Error(
        `Could not connect to ${relays.length === 1 ? 'relay' : 'any relay'}: ${names}`
      );
    }
    // At least one relay is up; yield to the main promise forever
    return new Promise<T>(() => {});
  });
  return Promise.race([promise, probe]);
}

// ---------------------------------------------------------------------------
// Bunker connect diagnostics (NIP-46 publish uses Promise.any per relay)
// ---------------------------------------------------------------------------

const BUNKER_LOG_PREFIX = '[Bunker46]';

/** Log helper: same URI shape but `secret` query value redacted. */
function redactBunkerUriForLog(uri: string): string {
  try {
    const normalized = uri.trim().replace(/^bunker:\/\//, 'https://');
    const u = new URL(normalized);
    if (u.searchParams.has('secret')) u.searchParams.set('secret', '(redacted)');
    return `bunker://${u.host}${u.pathname}${u.search}`;
  } catch {
    return '(unparseable bunker URI)';
  }
}

function normalizedRelayUrls(relays: string[]): string[] {
  return [...new Set(relays.map((r) => normalizeURL(r)))];
}

function logBunkerFailure(phase: string, e: unknown, relays: string[]): void {
  const urls = normalizedRelayUrls(relays);
  console.error(BUNKER_LOG_PREFIX, phase, {
    relayCount: urls.length,
    relays: urls,
    message: formatBunkerConnectionError(e, relays),
  });
  if (typeof AggregateError !== 'undefined' && e instanceof AggregateError && e.errors?.length) {
    e.errors.forEach((err, i) => {
      const relay = urls[i] ?? `(index ${i})`;
      console.error(BUNKER_LOG_PREFIX, `  relay ${relay}:`, err);
    });
  } else if (e instanceof Error && e.stack) {
    console.error(BUNKER_LOG_PREFIX, '  stack:', e.stack);
  }
}

// ---------------------------------------------------------------------------
// Kind 0 metadata fetch (name / picture)
// ---------------------------------------------------------------------------

const KIND0_FETCH_TIMEOUT_MS = 8_000;

/**
 * Fetch kind 0 (metadata) for the signer pubkey from session relays,
 * {@link PURPLE_PAGES_RELAY}, then {@link KIND0_FALLBACK_RELAYS} (deduped).
 * The pool queries them in parallel; the newest matching event delivered before every relay
 * has answered, or before KIND0_FETCH_TIMEOUT_MS, is used.
 * Updates the profile's name and picture in storage. Fire-and-forget.
 */
async function fetchKind0ForProfile(
  profileId: string,
  pubkey: string,
  relays: string[]
): Promise<void> {
  const sessionRelays = allowedRelayUrls(relays);
  const relayList = normalizedRelayUrls([
    ...sessionRelays,
    PURPLE_PAGES_RELAY,
    ...KIND0_FALLBACK_RELAYS,
  ]);
  if (!relayList.length) return;
  const profiles = await getProfiles();
  const profile = profiles[profileId];
  if (!profile) return;
  // Queried across session + public directory relays, but only the session relays may
  // receive a NIP-42 signature: kind 0 is public, and the hardcoded relays are ones the
  // user never chose.
  // Well inside the lookup's own deadline: one relay that never answers the connection must
  // not run the clock out on every other relay's result.
  const pool = new Nip42ResilientPool(getClientSecretBytes(profile), sessionRelays, {
    maxWaitForConnection: 4_000,
  });
  try {
    // The newest kind 0 delivered by the deadline (see fetchNip65RelayPolicies).
    const event = await newestEventWithin(
      pool,
      relayList,
      { kinds: [0], authors: [pubkey] },
      KIND0_FETCH_TIMEOUT_MS
    );
    pool.close(relayList);
    if (!event?.content) return;

    const metadata = JSON.parse(event.content) as Record<string, unknown>;

    // Whatever identity the bunker claims, its kind 0 names the profile: stored cleaned and
    // short, and always shown next to a short npub (lib/profile-name.ts).
    let name = cleanProfileName(metadata.name);
    if (!name && typeof metadata.nip05 === 'string') {
      const nip05 = metadata.nip05.trim();
      name = cleanProfileName(nip05.includes('@') ? nip05.split('@')[0] : nip05);
    }

    // Fetched once here and kept as a data: URL; extension pages load no remote images
    // (lib/avatar.ts). Without a usable picture the stored one is dropped as well.
    const picture = await fetchAvatarDataUrl(metadata.picture);

    const updated = await updateProfiles((profiles) => {
      const existing = profiles[profileId];
      if (!existing) return null;
      const next: Profile = { ...existing, ...(name !== undefined ? { name } : {}) };
      if (picture) next.picture = picture;
      else delete next.picture;
      return (profiles[profileId] = next);
    });
    if (updated && profileId === activeProfileId) setActiveProfileObject(updated);
  } catch {
    try {
      pool.close(relayList);
    } catch {
      /* ignore */
    }
  }
}

// ---------------------------------------------------------------------------
// Connection helpers
// ---------------------------------------------------------------------------

/**
 * Reconnect the active profile from its stored session + client secret.
 *
 * Concurrent callers share one attempt, and its signer is installed only if the profile
 * is still active and nothing (switch, disconnect, logout, new connection) invalidated
 * the attempt meanwhile; otherwise it is closed. With `respectCooldown`, a recent failed
 * attempt returns false instead of dialing again: NIP-07 requests come from pages, which
 * must not be able to drive a connect loop against the user's relays and bunker.
 */
function reconnectFromSession(opts?: { respectCooldown?: boolean }): Promise<boolean> {
  const profileId = activeProfileId;
  const profile = activeProfile;
  if (!profileId || !profile) return Promise.resolve(false);
  // Connected means boundTo(profile, signerPubkey), as GET_SESSION and the NIP-07 path
  // check it; a signer for another identity is replaced rather than reported as fine.
  return signerSlot.reconnect(profileId, () => connectFromSession(profileId, profile), {
    ...opts,
    signerPubkey: profile.session?.signerPubkey,
  });
}

/** True when the active profile has a session but no signer created for it. */
function activeProfileNeedsSigner(): boolean {
  const session = activeProfile?.session;
  return !!session && !signerSlot.boundTo(activeProfileId, session.signerPubkey);
}

/**
 * Connection state of the active profile, as GET_SESSION and RECONNECT report it to the
 * popup. Reads state only; starting a reconnect is up to the caller.
 */
function sessionStatus() {
  // The relays a reconnect of the active profile tries (and, after a failure, tried).
  // The relays a reconnect would use: stored ones pass the relay check again (lib/relay-url.ts).
  const sessionRelays = allowedRelayUrls(activeProfile?.session?.relays ?? []);
  if (signerSlot.isReconnecting(activeProfileId)) {
    return {
      connected: false,
      reconnecting: true,
      reconnectingRelays: sessionRelays,
      activeProfileId,
      profileName: cleanProfileName(activeProfile?.name),
      profilePicture: activeProfile?.picture,
    };
  }
  if (activeProfile?.session && activeProfileNeedsSigner()) {
    if (signerSlot.hasFailed(activeProfileId)) {
      return {
        connected: false,
        reconnectionFailed: true,
        reconnectionFailedRelays: sessionRelays,
        activeProfileId,
        profileName: cleanProfileName(activeProfile.name),
        profilePicture: activeProfile.picture,
      };
    }
    // No signer and no attempt recorded yet: the caller has just started one, or will.
    return {
      connected: false,
      reconnecting: true,
      reconnectingRelays: sessionRelays,
      activeProfileId,
      profileName: cleanProfileName(activeProfile.name),
      profilePicture: activeProfile.picture,
    };
  }
  if (activeProfile?.session) {
    return {
      connected: true,
      signerPubkey: activeProfile.session.signerPubkey,
      relays: allowedRelayUrls(activeProfile.session.relays),
      profileName: cleanProfileName(activeProfile.name),
      profilePicture: activeProfile.picture,
      activeProfileId,
    };
  }
  return { connected: false, activeProfileId };
}

/**
 * The connect attempt behind reconnectFromSession(). It works from the `profile` snapshot
 * taken when the attempt started, so a profile switch meanwhile cannot mix one profile's
 * session with another's client key. Resolves null on failure, after closing what it
 * opened: a timed-out connect would otherwise keep its pool and sockets alive.
 */
async function connectFromSession(
  profileId: string,
  profile: Profile
): Promise<ConnectedSigner | null> {
  const session = profile.session;
  if (!session?.signerPubkey || !session.relays?.length) return null;
  let logRelays: string[] = session.relays;
  let signer: BunkerSigner | null = null;
  let pool: Nip42ResilientPool | null = null;
  try {
    const secret = getClientSecretBytes(profile);
    let bp: { pubkey: string; relays: string[]; secret: string | null };
    // Earlier versions stored a NIP-05 address as typed. It is resolved one last time here,
    // accepted only if the signer still reports the same identity, and then pinned.
    let unpinnedInput: string | null = null;
    // Stored relays are checked again: sessions from earlier versions, or from a switch_relays
    // answer taken unchecked, may name relays the extension no longer connects to.
    const pinned = parseStoredBunkerPointer(session.bunkerUri);
    if (pinned) {
      bp = { ...pinned, relays: allowedRelayUrls(pinned.relays), secret: null };
    } else if (session.bunkerUri) {
      const resolved = await parseBunkerInput(session.bunkerUri);
      const resolvedRelays = allowedRelayUrls(resolved?.relays ?? []);
      if (!resolved?.pubkey || !resolvedRelays.length) return null;
      bp = { pubkey: resolved.pubkey, relays: resolvedRelays, secret: null };
      unpinnedInput = session.bunkerUri;
    } else {
      bp = {
        pubkey: session.signerPubkey,
        relays: allowedRelayUrls(session.relays),
        secret: null,
      };
    }
    if (!bp.relays.length) {
      console.warn(BUNKER_LOG_PREFIX, 'reconnectFromSession: no usable relay in the session', {
        relays: session.relays,
      });
      return null;
    }
    logRelays = bp.relays;
    console.info(BUNKER_LOG_PREFIX, 'reconnectFromSession: connecting', {
      targetPubkey: bp.pubkey.slice(0, 16) + '…',
      relays: normalizedRelayUrls(bp.relays),
      hasBunkerSecretInUri: Boolean(bp.secret),
    });
    pool = new Nip42ResilientPool(secret, bp.relays, { maxWaitForConnection: 10_000 });
    signer = BunkerSigner.fromBunker(secret, bp, { pool });
    await withTimeout(
      withRelayProbe(fromRemoteSigner(signer.connect()), bp.relays),
      BUNKER_CONNECT_TIMEOUT_MS,
      'Reconnection timed out.'
    );
    // The approvals and the identity check of #13 are bound to session.signerPubkey. A
    // signer that now answers for another identity must not be installed under that label.
    if ((await fromRemoteSigner(signer.getPublicKey())) !== session.signerPubkey) {
      throw new Error(
        unpinnedInput !== null
          ? 'The remote signer behind this NIP-05 address reports a different identity now. Connect again to trust it.'
          : 'The remote signer reports a different identity now. Connect again to trust it.'
      );
    }
    if (unpinnedInput !== null) await pinResolvedBunkerPointer(profileId, unpinnedInput, bp);
    invalidateRelayAuthProbeCache();
    console.info(BUNKER_LOG_PREFIX, 'reconnectFromSession: ok');
    return { signer, pool, profileId, signerPubkey: session.signerPubkey };
  } catch (e) {
    logBunkerFailure('reconnectFromSession failed', e, logRelays);
    if (signer && pool) await disposeSigner(signer, pool);
    else pool?.destroy();
    return null;
  }
}

/**
 * Replace a stored NIP-05 address with the bunker:// pointer it resolved to, if the session
 * still holds that address (a disconnect or new connection meanwhile wins).
 */
async function pinResolvedBunkerPointer(
  profileId: string,
  storedInput: string,
  bp: { pubkey: string; relays: string[] }
): Promise<void> {
  const written = await updateProfiles((profiles) => {
    const existing = profiles[profileId];
    if (!existing?.session || existing.session.bunkerUri !== storedInput) return null;
    return (profiles[profileId] = {
      ...existing,
      session: {
        ...existing.session,
        relays: bp.relays,
        bunkerUri: toBunkerURL({ pubkey: bp.pubkey, relays: bp.relays, secret: null }),
      },
    });
  });
  if (written && profileId === activeProfileId) setActiveProfileObject(written);
}

const INVALID_SIGNER_PUBKEY_ERROR = 'The remote signer did not answer with a valid public key.';

/** Result of a connect whose profile/generation was invalidated before it could be installed. */
const CONNECT_SUPERSEDED_ERROR = 'Active profile changed while connecting. Try again.';

/**
 * Take out a profile connectWithBunkerUri created for an attempt that was superseded
 * after its write. Its id is a fresh UUID no other code path knows yet, so nothing else
 * can have changed it.
 */
async function removeProfileCreatedByConnect(profileId: string): Promise<void> {
  await updateProfiles((profiles) => {
    if (!profiles[profileId]) return null;
    delete profiles[profileId];
    return true;
  });
}

/**
 * Connect to a bunker via URI.
 * If `asNewProfile` is true or no active profile exists, a new profile is created.
 * Otherwise the active profile's session is updated.
 */
async function connectWithBunkerUri(
  uri: string,
  opts?: { asNewProfile?: boolean }
): Promise<{
  success: boolean;
  signerPubkey?: string;
  profileId?: string;
  error?: string;
  errorDetail?: ConnectErrorDetail;
  permissionsCleared?: boolean;
}> {
  // Captured before the first await: the generation this connection may install into,
  // and the profile it is for. A switch, disconnect or logout while it connects makes
  // it stale, and then it must neither write a session nor activate a profile.
  const ticket = signerSlot.ticket();
  const createNew = opts?.asNewProfile === true || !activeProfileId;
  const baseProfileId = activeProfileId;
  const baseProfile = activeProfile;
  const stillCurrent = (profileId: string) =>
    signerSlot.isCurrent(ticket) && (createNew || activeProfileId === profileId);

  let relaysForError: string[] = [];
  let signer: BunkerSigner | null = null;
  let pool: Nip42ResilientPool | null = null;
  try {
    const parsed = await parseBunkerInput(uri);
    if (!parsed) return { success: false, error: 'Invalid bunker URI' };
    // A pasted URI (or the NIP-05 document behind it) decides where the extension connects:
    // only wss://, or ws:// on this machine (lib/relay-url.ts).
    const bp = { ...parsed, relays: allowedRelayUrls(parsed.relays ?? []) };
    if (!bp.relays.length) {
      return {
        success: false,
        error: parsed.relays?.length
          ? 'No usable relays in bunker URI: wss:// is required (ws:// only for localhost)'
          : 'No relays in bunker URI',
      };
    }
    relaysForError = bp.relays;

    console.info(BUNKER_LOG_PREFIX, 'connectWithBunkerUri: start', {
      uri: redactBunkerUriForLog(uri),
      targetPubkey: bp.pubkey.slice(0, 16) + '…',
      relays: normalizedRelayUrls(bp.relays),
      hasSignerSecretInUri: Boolean(bp.secret),
      asNewProfile: createNew,
    });

    let profileId: string;
    let clientSecretBytes: Uint8Array;
    let clientSecretHex: string;

    if (createNew) {
      const { hex, bytes } = generateNewClientSecret();
      clientSecretHex = hex;
      clientSecretBytes = bytes;
      profileId = crypto.randomUUID();
    } else {
      profileId = baseProfileId!;
      clientSecretBytes = getClientSecretBytes(baseProfile!);
      clientSecretHex = baseProfile!.clientSecretHex;
    }

    pool = new Nip42ResilientPool(clientSecretBytes, bp.relays, {
      maxWaitForConnection: 10_000,
    });
    signer = BunkerSigner.fromBunker(clientSecretBytes, bp, { pool });

    console.info(BUNKER_LOG_PREFIX, 'connectWithBunkerUri: awaiting signer.connect()…');
    await withTimeout(
      withRelayProbe(fromRemoteSigner(signer.connect()), bp.relays),
      BUNKER_CONNECT_TIMEOUT_MS,
      'Connection timed out. The bunker may be slow or unreachable—check relays and try again.'
    );
    console.info(BUNKER_LOG_PREFIX, 'connectWithBunkerUri: connect RPC ok, fetching public key…');

    const signerPubkey = await fromRemoteSigner(signer.getPublicKey());
    if (!isUserPubkey(signerPubkey)) throw new Error(INVALID_SIGNER_PUBKEY_ERROR);
    // Store the pointer that was connected to, never the input: a NIP-05 address would be
    // resolved again at every reconnect and let its domain choose another remote signer.
    // The one-time connect secret has served its purpose and is left out.
    const session: Session = {
      signerPubkey,
      relays: bp.relays,
      bunkerUri: toBunkerURL({ pubkey: bp.pubkey, relays: bp.relays, secret: null }),
    };

    // Written only while this connection still belongs to the state it was started for:
    // the check runs inside the profiles lock, right before the write, so a disconnect,
    // logout or removal runs entirely before it (no write) or after it (and undoes it).
    // A profile removed meanwhile is not recreated. Connecting an existing profile to
    // another identity clears its permissions in the same write (#13).
    const write = await updateProfilesForConnect(profileId, (profiles) => {
      if (!stillCurrent(profileId)) return null;
      if (createNew) return (profiles[profileId] = { id: profileId, clientSecretHex, session });
      const existing = profiles[profileId];
      if (!existing) return null;
      return (profiles[profileId] = {
        ...existing,
        id: existing.id ?? profileId,
        clientSecretHex: existing.clientSecretHex ?? clientSecretHex,
        session,
      });
    });
    const saved = write?.result ?? null;
    const permissionsCleared = write?.permissionsCleared ?? false;
    // Prompts opened under the previous identity must not decide for the new one.
    if (write?.identityChanged) permissionQueue.cancelProfile(profileId);
    if (!saved || !stillCurrent(profileId)) {
      // Superseded while the write was in flight (the user switched, disconnected or
      // logged out in those milliseconds). An existing profile's session stays: a
      // disconnect or logout is queued behind the write and clears it, and after a
      // switch it is a valid session for that profile. A profile created here is taken
      // out again, because the caller is told to try again and a retry would create a
      // duplicate.
      if (saved && createNew) await removeProfileCreatedByConnect(profileId);
      await disposeSigner(signer, pool);
      return { success: false, error: CONNECT_SUPERSEDED_ERROR };
    }
    const entry: ConnectedSigner = { signer, pool, profileId, signerPubkey };
    let installed = false;
    await changeActiveProfile(async () => {
      const previousActiveId = activeProfileId;
      const previousActive = activeProfile;
      activeProfileId = profileId;
      activeProfile = saved;
      // replace() moves the generation on: requests decided under the previous identity
      // are refused, and the previous signer is closed with its sockets. It cannot fail
      // here (checked just above, no await in between); the branch is defensive.
      installed = await signerSlot.replace(ticket, entry);
      // The slot owns or has closed them now.
      signer = null;
      pool = null;
      if (!installed) {
        activeProfileId = previousActiveId;
        activeProfile = previousActive;
        return;
      }
      await setActiveProfileId(profileId);
    });
    if (!installed) {
      if (createNew) await removeProfileCreatedByConnect(profileId);
      return { success: false, error: CONNECT_SUPERSEDED_ERROR };
    }
    invalidateRelayAuthProbeCache();
    if (permissionsCleared) notePermissionsCleared(profileId);

    void fetchKind0ForProfile(profileId, signerPubkey, bp.relays);

    console.info(BUNKER_LOG_PREFIX, 'connectWithBunkerUri: success', {
      signerPubkey: signerPubkey.slice(0, 16) + '…',
      permissionsCleared,
    });
    return { success: true, signerPubkey, profileId, permissionsCleared };
  } catch (e) {
    // A timed-out connect keeps running inside nostr-tools; closing the pool ends it.
    if (signer && pool) await disposeSigner(signer, pool);
    else pool?.destroy();
    if (relaysForError.length) logBunkerFailure('connectWithBunkerUri failed', e, relaysForError);
    else console.error(BUNKER_LOG_PREFIX, 'connectWithBunkerUri failed (no relays context)', e);
    return {
      success: false,
      error: formatBunkerConnectionError(e, relaysForError),
      // Lets the popup label a relay's or the signer's words in the user's language.
      errorDetail: describeBunkerConnectionError(e, relaysForError) ?? undefined,
    };
  }
}

/** One-time secret for nostrconnect URI (bunker echoes it back to confirm). */
function randomNostrConnectSecret(): string {
  return bytesToHex(generateSecretKey());
}

/**
 * Start connecting via nostrconnect: generate a URI, show it as QR/copy;
 * wait for bunker to connect in the background and persist session when done.
 */
/**
 * The nostrconnect pairing waiting for a bunker, if any. Cancel (CANCEL_NOSTRCONNECT) aborts
 * it, and so does starting another: otherwise whoever answered with the URI's one-time secret
 * within the timeout would still become the remote signer of an activated profile.
 */
let nostrConnectPairing: AbortController | null = null;

function startNostrConnectConnection(opts?: { asNewProfile?: boolean }): Promise<{ uri: string }> {
  return (async () => {
    nostrConnectPairing?.abort();
    const pairing = new AbortController();
    nostrConnectPairing = pairing;
    // Captured before the first await; see connectWithBunkerUri. The bunker may answer up
    // to 30 s later, after the user switched profiles, disconnected or logged out.
    const ticket = signerSlot.ticket();
    const createNew = opts?.asNewProfile === true || !activeProfileId;

    let profileId: string;
    let clientSecretBytesVal: Uint8Array;
    let clientSecretHex: string;

    if (createNew) {
      const { hex, bytes } = generateNewClientSecret();
      clientSecretHex = hex;
      clientSecretBytesVal = bytes;
      profileId = crypto.randomUUID();
    } else {
      profileId = activeProfileId!;
      clientSecretBytesVal = getClientSecretBytes(activeProfile!);
      clientSecretHex = activeProfile!.clientSecretHex;
    }

    const clientPubkey = getPublicKey(clientSecretBytesVal);

    const relays = allowedRelayUrls((await getNostrConnectRelays()).relays);
    if (!relays.length) {
      throw new Error(
        'No usable nostrconnect relays: wss:// is required (ws:// only for localhost)'
      );
    }

    // Built after the relay list is known: only these relays may receive a NIP-42 signature.
    const pool = new Nip42ResilientPool(clientSecretBytesVal, relays, {
      maxWaitForConnection: 10_000,
    });

    const oneTimeSecret = randomNostrConnectSecret();
    const uri = createNostrConnectURI({
      clientPubkey,
      relays,
      secret: oneTimeSecret,
      name: NIP46_APP_NAME,
    });

    const stillCurrent = () =>
      !pairing.signal.aborted &&
      signerSlot.isCurrent(ticket) &&
      (createNew || activeProfileId === profileId);

    // Wait for bunker to connect in the background; create/persist profile only on success.
    // Cancelling, or the usual timeout, ends the wait on every relay (lib/resilient-pool.ts).
    const signal = AbortSignal.any([
      pairing.signal,
      AbortSignal.timeout(BUNKER_CONNECT_TIMEOUT_MS),
    ]);
    // nostr-tools would apply the remote signer's switch_relays answer unchecked; it is asked
    // here instead, with the answer checked (lib/nip46-switch-relays.ts).
    BunkerSigner.fromURI(clientSecretBytesVal, uri, { pool, skipSwitchRelays: true }, signal)
      .then(
        async (signer) => {
          // An answer that raced the end of the wait is not taken: once the timeout has
          // passed, whoever learned the URI meanwhile must not become the remote signer.
          if (signal.aborted) {
            await disposeSigner(signer, pool);
            return;
          }
          let installed = false;
          try {
            await switchRelaysChecked(signer);
            const signerPubkey = await signer.getPublicKey();
            if (!isUserPubkey(signerPubkey)) throw new Error(INVALID_SIGNER_PUBKEY_ERROR);
            const sessionRelays = allowedRelayUrls(signer.bp.relays);
            const session: Session = {
              signerPubkey,
              relays: sessionRelays.length ? sessionRelays : relays,
              // toBunkerURL() embeds bp.secret; the one-time token is not persisted.
              bunkerUri: stripBunkerUriSecret(
                toBunkerURL({
                  ...signer.bp,
                  relays: sessionRelays.length ? sessionRelays : relays,
                })
              ),
            };
            const connected: ConnectedSigner = { signer, pool, profileId, signerPubkey };

            // Cancelled while the bunker was answering: nothing is created or bound.
            if (pairing.signal.aborted) {
              await disposeSigner(signer, pool);
              return;
            }
            if (createNew) {
              // The bunker approved this new client, so the profile is kept even when the
              // user moved on meanwhile; it just does not take over from what they chose.
              // Written behind the profiles lock, so it cannot write back a map read before
              // a logout cleared the active profile's session.
              const created: Profile = { id: profileId, clientSecretHex, session };
              await updateProfiles((profiles) => (profiles[profileId] = created));
              if (!stillCurrent()) {
                await disposeSigner(signer, pool);
                return;
              }
              await changeActiveProfile(async () => {
                activeProfileId = profileId;
                activeProfile = created;
                installed = await signerSlot.replace(ticket, connected);
                if (installed) await setActiveProfileId(profileId);
              });
              if (!installed) return;
            } else {
              // An existing profile's session is not written back after a switch,
              // disconnect or logout: that would undo what the user just did. A disconnect
              // or logout arriving during the write is queued behind it and clears it.
              const written = await persistProfileSession(profileId, session, stillCurrent);
              if (!written || !stillCurrent()) {
                await disposeSigner(signer, pool);
                return;
              }
              installed = await signerSlot.replace(ticket, connected);
              if (!installed) return;
              if (written.permissionsCleared) notePermissionsCleared(profileId);
            }

            invalidateRelayAuthProbeCache();
            void fetchKind0ForProfile(profileId, signerPubkey, session.relays);
          } catch {
            // Once installed, the slot owns the signer; otherwise close what was opened.
            if (!installed) await disposeSigner(signer, pool);
          }
        },
        () => {
          // Timed out, cancelled or closed. Popup may poll GET_SESSION; no need to surface it
          // here, but the pool's relay sockets must not outlive the attempt.
          pool.destroy();
        }
      )
      .finally(() => {
        if (nostrConnectPairing === pairing) nostrConnectPairing = null;
      });

    return { uri };
  })();
}

// ---------------------------------------------------------------------------
// Permission enforcement
// ---------------------------------------------------------------------------

/**
 * Shows permission prompts: a popup window on desktop, a tab where the browser has no
 * windows API (Firefox for Android). Created at startup, so its close listeners are
 * registered synchronously; closing a prompt either way denies its group.
 */
const promptSurface = new PromptSurface(
  { windows: chrome.windows, tabs: chrome.tabs } as unknown as PromptSurfaceApi,
  (handle) => {
    permissionQueue.handlePromptClosed(handle);
  }
);

/**
 * Opens the prompt for a group of requests. Resolves with its window or tab handle. The URL
 * carries only the group's random prompt id: the browser keeps it in history and session
 * restore, also for requests from private windows. The prompt asks for everything else.
 */
async function openPermissionPrompt(group: PermissionGroup): Promise<PromptHandle> {
  if (!group.promptId) throw new Error('Prompt without an id');
  const qs = new URLSearchParams({ id: group.promptId });
  return promptSurface.open(chrome.runtime.getURL(`prompt.html?${qs.toString()}`));
}

/**
 * Chrome: run public/nostr-provider.js in the main world of exactly the document that asked.
 * It used to be a web-accessible resource that the content script loaded by URL, which let
 * any page probe for the extension (privacy mode included) and read its URL from stacks.
 * documentIds pins the target, so a tab that navigated meanwhile gets nothing.
 */
async function injectPageProvider(sender: {
  tab?: { id?: number };
  frameId?: number;
  documentId?: string;
}): Promise<boolean> {
  const tabId = sender.tab?.id;
  if (tabId === undefined) return false;
  const target = sender.documentId
    ? { tabId, documentIds: [sender.documentId] }
    : { tabId, frameIds: [sender.frameId ?? 0] };
  try {
    await chrome.scripting.executeScript({
      target,
      world: 'MAIN',
      files: ['nostr-provider.js'],
      injectImmediately: true,
    });
    return true;
  } catch (e) {
    console.warn(BUNKER_LOG_PREFIX, 'could not inject the NIP-07 provider', e);
    return false;
  }
}

async function enforcePermission(
  /** The sender's origin as originFromSender() returned it. */
  origin: string,
  /** The permission scope's method: NIP-07 method, or `<method>:self` (see cryptoScope). */
  method: string,
  params: unknown[] | undefined,
  profileId: string | null,
  /** The profile's identity when the request was made; a prompt decision is tied to it. */
  signerPubkey: string | undefined,
  opts: {
    /** False once Disconnect, Log out or a profile switch ended the session it was made in. */
    stillCurrent: () => boolean;
    /** Made from a private window: no "always" rule is used or stored for it. */
    incognito?: boolean;
    /** Private window, Firefox container or default (browsingContextFor). */
    browsingContext?: string;
    /** The requesting tab: the request is dropped when it closes or loads a new page. */
    tabId?: number;
    /** The requesting document (Chrome): its requests stay while it exists. */
    documentId?: string;
    /** signEvent dated in the future: never covered by a stored allow; a stored deny applies. */
    futureDated?: boolean;
  }
): Promise<{ allowed: boolean; error?: string }> {
  const {
    stillCurrent,
    incognito = false,
    browsingContext,
    tabId,
    documentId,
    futureDated = false,
  } = opts;

  let kind: number | undefined;
  if (method === 'signEvent') {
    // The kind selects the permission scope. Without a valid one the request would be
    // scoped to the blanket `signEvent` rule, and the prompt would not name a kind.
    const rawKind = (params?.[0] as { kind?: unknown } | undefined)?.kind;
    if (!isValidKind(rawKind)) return { allowed: false, error: INVALID_EVENT_ERROR };
    kind = rawKind;
  }

  // Private windows share stored rules with normal ones, so none apply there; on plain http
  // (other than loopback) a remembered allow would serve whoever is on the network path.
  // A stored allow never covers a future-dated event: once signed it outranks every later
  // version of a replaceable kind until that date, which no standing approval was given for.
  // A stored deny still refuses it without a prompt.
  const policy = groupPolicyFor(origin, { incognito, futureDated });
  const decision = await checkPermission(origin, method, kind, profileId ?? undefined);
  if (decision === 'allow' && policy.rememberAllow) return { allowed: true };
  if (decision === 'deny' && policy.rememberDeny) {
    return { allowed: false, error: 'Permission denied' };
  }

  // A Log out cancels the prompts it finds; a request that reaches the queue afterwards
  // would open a new one, and its "Allow always" would outlive the logout.
  if (!stillCurrent()) {
    return {
      allowed: false,
      error: 'Active profile changed while this request was pending. Try again.',
    };
  }

  const allowed = await permissionQueue.request({
    origin,
    method,
    eventKind: kind,
    rawEvent: method === 'signEvent' ? params?.[0] : undefined,
    peer: method.startsWith('nip') && typeof params?.[0] === 'string' ? params[0] : undefined,
    profileId: profileId ?? undefined,
    signerPubkey,
    incognito,
    browsingContext,
    policy,
    tabId,
    documentId,
    variant: futureDated ? 'future' : undefined,
  });
  return allowed ? { allowed: true } : { allowed: false, error: 'Permission denied' };
}

// ---------------------------------------------------------------------------
// Message listener
// ---------------------------------------------------------------------------

/** Message types that may only be sent from extension pages (popup, prompt, options), not content scripts. */
const PRIVILEGED_MESSAGE_TYPES = new Set([
  'PERMISSION_RESPONSE',
  'GET_SESSION',
  'RECONNECT',
  'CONNECT_BUNKER_URI',
  'CONNECT_VIA_NOSTRCONNECT',
  'CANCEL_NOSTRCONNECT',
  'GET_HANDOFF',
  'HANDOFF_RESPONSE',
  'GET_PROFILES',
  'SWITCH_PROFILE',
  'REMOVE_PROFILE',
  'RENAME_PROFILE',
  'FETCH_PROFILE_METADATA',
  'ADD_TO_NOSTR_WHITELIST',
  'GET_NOSTR_WHITELIST',
  'REMOVE_FROM_NOSTR_WHITELIST',
  'SET_SHOW_NOSTR_BADGE',
  'DISCONNECT',
  'FULL_LOGOUT',
  'GET_PERMISSION_GROUP',
  'PROMPT_KEEPALIVE',
  'GET_PERMISSIONS',
  'REMOVE_PERMISSION',
  'REMOVE_DOMAIN_PERMISSIONS',
  'TAKE_PERMISSIONS_CLEARED_NOTICE',
  'RELAY_AUTH_PROBE',
]);

function isExtensionPage(sender: { url?: string }): boolean {
  if (!sender?.url) return false;
  const base = chrome.runtime.getURL('');
  return sender.url === base || sender.url.startsWith(base);
}

function isPromptPage(sender: { url?: string }): boolean {
  if (!sender?.url) return false;
  return sender.url.startsWith(chrome.runtime.getURL('prompt.html'));
}

/** The prompt id of a prompt page, read from its own URL (not from the message). */
function promptIdFromSender(sender: { url?: string }): string | null {
  if (!isPromptPage(sender)) return null;
  try {
    return new URL(sender.url!).searchParams.get('id') || null;
  } catch {
    return null;
  }
}

const CRYPTO_MESSAGE_TYPES = new Set([
  'NIP04_ENCRYPT',
  'NIP04_DECRYPT',
  'NIP44_ENCRYPT',
  'NIP44_DECRYPT',
]);

chrome.runtime.onMessage.addListener(
  (
    msg: {
      type: string;
      uri?: string;
      method?: string;
      params?: unknown[];
      origin?: string;
      approved?: unknown;
      decision?: string;
      enabled?: boolean;
      profileId?: string;
      asNewProfile?: boolean;
      name?: string;
      relays?: string[];
    },
    sender: {
      url?: string;
      /** The sending document's real origin; differs from url's for an opaque origin. */
      origin?: string;
      tab?: { id?: number; windowId?: number; incognito?: boolean; cookieStoreId?: string };
      frameId?: number;
      documentId?: string;
    },
    sendResponse: (response: unknown) => void
  ) => {
    (async () => {
      await startupDone;
      // Restrict privileged messages to extension pages only (defense-in-depth).
      if (PRIVILEGED_MESSAGE_TYPES.has(msg.type)) {
        if (
          msg.type === 'GET_PERMISSION_GROUP' ||
          msg.type === 'PERMISSION_RESPONSE' ||
          msg.type === 'PROMPT_KEEPALIVE'
        ) {
          if (!isPromptPage(sender)) return { error: 'Unauthorized' };
        } else if (msg.type === 'GET_HANDOFF' || msg.type === 'HANDOFF_RESPONSE') {
          if (!isHandoffPage(sender)) return { error: 'Unauthorized' };
        } else if (!isExtensionPage(sender)) {
          return { error: 'Unauthorized' };
        }
      }

      // Keepalives (lib/keepalive.ts): receiving any message resets the ~30 s idle timer that
      // stops the background while a prompt or a NIP-07 request waits. Nothing else to do.
      if (msg.type === 'NIP07_KEEPALIVE') return {};
      if (msg.type === 'PROMPT_KEEPALIVE') {
        // Also tells the prompt whether its group is still pending. A prompt can outlive the
        // background that opened it (Firefox for Android pauses the whole app in the
        // background, and the event page is stopped once it resumes): it then shows a request
        // nobody waits for any more. Such a prompt is taken down, never answered.
        const promptId = promptIdFromSender(sender);
        const active = promptId !== null && permissionQueue.getPromptGroup(promptId) !== undefined;
        const tabId = sender.tab?.id;
        if (!active && tabId !== undefined && isTabSurface(new URL(sender.url!).search)) {
          void promptSurface.cancel({ kind: 'tab', id: tabId });
        }
        return { active };
      }

      // --- Prompt window responses ---
      if (msg.type === 'PERMISSION_RESPONSE' && isPromptDecision(msg.decision)) {
        // The prompt id comes from the prompt window's own URL, not from the message body.
        // `applied: false` tells the prompt that nothing waits for this decision any more (the
        // background restarted, or the request went away), so it says so instead of closing
        // as if the choice, a "Deny Always" say, had been taken.
        const promptId = promptIdFromSender(sender);
        if (!promptId) return { applied: false };
        const group = permissionQueue.getPromptGroup(promptId);
        if (!group) return { applied: false };

        // The requests the prompt actually showed and the user did not skip. Anything
        // else in the group is denied, so a stale or half-loaded prompt fails closed.
        const approved = Array.isArray(msg.approved)
          ? msg.approved.filter((id): id is string => typeof id === 'string')
          : [];

        // Store the rule before resolving: the next group in the queue is re-checked
        // against stored permissions and may no longer need a prompt.
        // A prompt may only ever create a kind-scoped signEvent rule — the bare
        // `signEvent` key is the fallback for *every* kind and exists only for installs
        // that predate per-kind permissions.
        const isBareSignEvent = group.method === 'signEvent' && group.eventKind === undefined;
        // The prompt hides an "always" the group's policy rules out; a forged one is taken
        // as "once" rather than stored.
        const remember =
          (msg.decision === 'allow_always' && group.policy.rememberAllow) ||
          (msg.decision === 'deny_always' && group.policy.rememberDeny);
        if (remember && !isBareSignEvent) {
          // Only while the profile still has the identity the prompt was opened under: a
          // prompt can outlive a Disconnect and a connect to another identity, and its rule
          // would then apply to that one (#13). Otherwise nothing is stored and the whole
          // group is denied.
          const stored = await storePromptDecisionIfSameIdentity(
            group.profileId,
            group.signerPubkey,
            () =>
              setPermission(
                group.origin,
                group.method,
                msg.decision === 'allow_always' ? 'allow' : 'deny',
                group.method === 'signEvent' ? group.eventKind : undefined,
                // The profile the requests were made under, not whichever is active now.
                group.profileId
              )
          );
          if (!stored) {
            permissionQueue.resolvePrompt(promptId, 'deny_once', []);
            if (group.prompt) void promptSurface.close(group.prompt);
            return { applied: true };
          }
          void updateBadgeForTabsWithOrigin(group.origin);
        }

        const applied = permissionQueue.resolvePrompt(promptId, msg.decision, approved) !== null;
        // A prompt window closes itself; a prompt tab (no windows API) is closed here.
        if (applied && group.prompt) void promptSurface.close(group.prompt);
        return { applied };
      }

      // --- Session / profile management ---
      if (msg.type === 'RELAY_AUTH_PROBE' && Array.isArray(msg.relays)) {
        await loadActiveProfileFromStorage();
        // Only relays the extension would connect to for a session (lib/relay-url.ts): the
        // popup asks about relays from a URI it has not connected yet.
        const raw = allowedRelayUrls(msg.relays);
        if (!raw.length) return { results: {} as Record<string, RelayUiProbeStatus> };

        const secret =
          activeProfile?.session?.relays?.length &&
          canUseNip46SecretForRelayProbe(activeProfile.session.relays, raw)
            ? getClientSecretBytes(activeProfile)
            : null;

        const usedSigning = Boolean(secret);
        const cacheKey = relayAuthProbeCacheKey(activeProfileId ?? null, raw, usedSigning);
        const cached = getRelayAuthProbeFromCache(cacheKey);
        if (cached) return { results: cached };

        const results: Record<string, RelayUiProbeStatus> = {};
        await Promise.all(
          raw.map(async (url) => {
            try {
              const r: RelayAuthProbeResult = await probeRelayAuthStatus(url, secret);
              results[url] = r;
            } catch {
              results[url] = 'failed';
            }
          })
        );
        setRelayAuthProbeCache(cacheKey, results);
        return { results };
      }

      if (msg.type === 'GET_SESSION') {
        await loadActiveProfileFromStorage();
        if (activeProfileNeedsSigner()) {
          // Kick off reconnect in the background (shared with any attempt already
          // running), so the popup doesn't block for 30 s on a slow/failing relay. After a
          // failure this dials again only once the cooldown has passed: reopening the
          // popup later retries, while a popup polling GET_SESSION cannot loop.
          void reconnectFromSession({ respectCooldown: true });
        }
        return sessionStatus();
      }

      if (msg.type === 'RECONNECT') {
        await loadActiveProfileFromStorage();
        if (activeProfileNeedsSigner()) {
          // An explicit request from the popup: forget the failure and its cooldown and
          // dial now (shared with any attempt already running). Extension pages only, so
          // a web page cannot use this to skip the cooldown.
          signerSlot.clearFailure();
          invalidateRelayAuthProbeCache();
          void reconnectFromSession();
        }
        return sessionStatus();
      }

      if (msg.type === 'CONNECT_BUNKER_URI' && msg.uri) {
        return await connectWithBunkerUri(msg.uri, { asNewProfile: msg.asNewProfile });
      }

      if (msg.type === 'CANCEL_NOSTRCONNECT') {
        nostrConnectPairing?.abort();
        nostrConnectPairing = null;
        return {};
      }

      if (msg.type === 'CONNECT_VIA_NOSTRCONNECT') {
        return await startNostrConnectConnection({ asNewProfile: msg.asNewProfile });
      }

      if (msg.type === 'GET_PROFILES') {
        const [profiles, currentActiveId] = await Promise.all([
          getProfiles(),
          getActiveProfileId(),
        ]);
        return {
          profiles: profilesToSummaries(profiles),
          activeProfileId: currentActiveId,
        };
      }

      if (msg.type === 'SWITCH_PROFILE' && msg.profileId) {
        const targetId = msg.profileId;
        const profiles = await getProfiles();
        if (!profiles[targetId]) return { success: false, error: 'Profile not found' };

        invalidateRelayAuthProbeCache();

        // Closes the current signer and makes any connect still in flight inert, so it
        // cannot install the previous profile's signer under this one (A -> B -> A).
        await signerSlot.reset();
        // Prompts of the previous profile would decide for an identity no longer in use.
        if (activeProfileId && activeProfileId !== targetId) {
          permissionQueue.cancelProfile(activeProfileId);
        }

        const target = profiles[targetId];
        await changeActiveProfile(async () => {
          activeProfileId = targetId;
          activeProfile = target;
          await setActiveProfileId(targetId);
        });

        // Reconnect in background so UI can update immediately
        if (target.session?.signerPubkey) void reconnectFromSession();

        return {
          success: true,
          activeProfileId: targetId,
          profileName: cleanProfileName(target.name),
          profilePicture: target.picture,
          hasSession: Boolean(target.session?.signerPubkey),
          reconnectingRelays: allowedRelayUrls(target.session?.relays ?? []),
        };
      }

      if (msg.type === 'REMOVE_PROFILE' && msg.profileId) {
        const targetId = msg.profileId;
        const target = (await getProfiles())[targetId];
        if (!target) return { success: false, error: 'Profile not found' };

        invalidateRelayAuthProbeCache();
        // Its client key is deleted with it; recorded traffic under it stays protected.
        await retireClientKeysOf([target]);

        const wasActive = targetId === activeProfileId;
        // Its open and queued prompts decide for nothing any more.
        permissionQueue.cancelProfile(targetId);

        // Only removing the active profile changes the identity requests are served with.
        if (wasActive) await signerSlot.reset();

        // Remove profile and its data. Behind the profiles lock, so it cannot write back a
        // map read before another writer's change, and `profiles` is what was stored.
        const removed: { profile?: Profile } = {};
        const profiles =
          (await updateProfiles((current) => {
            removed.profile = current[targetId];
            delete current[targetId];
            return current;
          })) ?? {};
        if (removed.profile && removed.profile.clientSecretHex !== target.clientSecretHex) {
          await retireClientKeysOf([removed.profile]);
        }
        await deleteProfilePermissions(targetId);
        await deleteProfileWhitelist(targetId);

        let newActiveId: string | null = null;

        if (wasActive) {
          // Switch to another profile if available
          const remaining = Object.keys(profiles);
          newActiveId = remaining[0] ?? null;
          const next = newActiveId ? (profiles[newActiveId] ?? null) : null;
          await changeActiveProfile(async () => {
            activeProfileId = newActiveId;
            activeProfile = next;
            await setActiveProfileId(newActiveId);
          });

          // Reconnect if new active profile has session
          let connected = false;
          if (activeProfile?.session?.signerPubkey) {
            connected = await reconnectFromSession();
          }
          void connected; // suppress unused warning
        }

        await clearAllBadges();

        return {
          success: true,
          newActiveProfileId: wasActive ? newActiveId : activeProfileId,
        };
      }

      if (msg.type === 'RENAME_PROFILE' && msg.profileId && typeof msg.name === 'string') {
        const profileId = msg.profileId;
        const name = cleanProfileName(msg.name);
        const renamed = await updateProfiles((profiles) => {
          const existing = profiles[profileId];
          if (!existing) return null;
          return (profiles[profileId] = { ...existing, name });
        });
        if (!renamed) return { success: false, error: 'Profile not found' };
        if (msg.profileId === activeProfileId) setActiveProfileObject(renamed);
        return { success: true };
      }

      // One-shot: whether a connect cleared the active profile's permissions because it
      // changed the profile's identity. The popup asks after connecting and when it opens.
      if (msg.type === 'TAKE_PERMISSIONS_CLEARED_NOTICE') {
        const cleared =
          permissionsClearedNotice !== null && permissionsClearedNotice === activeProfileId;
        if (cleared) permissionsClearedNotice = null;
        return { cleared };
      }

      if (msg.type === 'FETCH_PROFILE_METADATA' && msg.profileId) {
        const profiles = await getProfiles();
        const profile = profiles[msg.profileId];
        if (!profile?.session?.signerPubkey) {
          return { success: false, error: 'Profile has no signer pubkey' };
        }
        await fetchKind0ForProfile(
          msg.profileId,
          profile.session.signerPubkey,
          profile.session.relays ?? []
        );
        const updated = await getProfiles();
        const p = updated[msg.profileId];
        return {
          success: true,
          name: p?.name,
          picture: p?.picture,
        };
      }

      if (msg.type === 'SHOULD_INJECT_NOSTR') {
        // The origin comes from the browser (the frame that sent this), not from the message.
        const origin = originFromSender(sender);
        if (!origin) return { inject: false, nostrconnect: false };
        // Ensure profile is loaded (service worker may have restarted)
        if (activeProfileId === null) await loadActiveProfileFromStorage();
        const profileId = activeProfileId ?? undefined;
        const [exposed, policies, showBadge, settings] = await Promise.all([
          shouldExposeNostrForOrigin(origin, profileId),
          getPermissions(profileId),
          getShowNostrBadge(),
          chrome.storage.local.get(['useBunker46', 'bunker46BaseUrl']),
        ]);
        // Chrome: the provider goes into this document before the answer does. Firefox
        // defines window.nostr from the content script instead.
        const inject = exposed && (import.meta.env.FIREFOX || (await injectPageProvider(sender)));
        // Approvals from normal windows do not apply in a private one, so none are counted there.
        const count =
          showBadge && inject && sender.tab?.incognito !== true
            ? countAllowedPermissions(policies, origin)
            : 0;
        const tabId = sender.tab?.id;
        if (tabId !== undefined) {
          setBadgeForTab(tabId, count);
        }
        // The nostrconnect: handoff only where the page may see the extension at all.
        return {
          inject,
          nostrconnect:
            exposed &&
            settings.useBunker46 === true &&
            normalizeBunker46BaseUrl(settings.bunker46BaseUrl) !== null,
        };
      }

      if (msg.type === 'ADD_TO_NOSTR_WHITELIST' && typeof msg.origin === 'string') {
        const profileId = await targetProfileId(msg);
        if (!profileId) return { error: 'Unknown profile' };
        await addToNostrWhitelist(msg.origin, profileId);
        return {};
      }

      if (msg.type === 'GET_NOSTR_WHITELIST') {
        const profileId = await targetProfileId(msg);
        return { whitelist: profileId ? await getNostrWhitelist(profileId) : [] };
      }

      if (msg.type === 'REMOVE_FROM_NOSTR_WHITELIST' && typeof msg.origin === 'string') {
        const profileId = await targetProfileId(msg);
        if (!profileId) return { error: 'Unknown profile' };
        await removeFromNostrWhitelist(msg.origin, profileId);
        void updateBadgeForTabsWithOrigin(msg.origin);
        return {};
      }

      if (msg.type === 'SET_SHOW_NOSTR_BADGE' && typeof msg.enabled === 'boolean') {
        await chrome.storage.local.set({ [STORAGE_KEY_SHOW_BADGE]: msg.enabled });
        if (!msg.enabled) await clearAllBadges();
        return {};
      }

      if (msg.type === 'GET_HANDOFF') {
        const id = handoffIdFromSender(sender);
        const handoff = id ? await readHandoff(id) : null;
        if (!handoff) return { handoff: null };
        const settings = await chrome.storage.local.get('bunker46BaseUrl');
        return {
          handoff: {
            origin: handoff.origin,
            incognito: handoff.incognito === true,
            request: describeNostrConnectUri(handoff.uri),
            target: normalizeBunker46BaseUrl(settings.bunker46BaseUrl),
          },
        };
      }

      if (msg.type === 'HANDOFF_RESPONSE') {
        const id = handoffIdFromSender(sender);
        const handoff = id ? await readHandoff(id) : null;
        if (id) await chrome.storage.session.remove(HANDOFF_STORAGE_PREFIX + id);
        if (!handoff) return {};
        const data = await chrome.storage.local.get(['useBunker46', 'bunker46BaseUrl']);
        const base = normalizeBunker46BaseUrl(data.bunker46BaseUrl);
        if (msg.decision === 'open' && data.useBunker46 === true && base) {
          await openHandoffImport(
            `${base}/connections?import=${encodeURIComponent(handoff.uri)}`,
            handoff
          );
        } else if (handoff.surface?.kind === 'tab' && handoff.tabId !== undefined) {
          // Firefox for Android: back to the page the link was on.
          void Promise.resolve(chrome.tabs.update(handoff.tabId, { active: true })).catch(() => {});
        }
        if (handoff.surface?.kind === 'tab') void closeHandoffSurface(handoff.surface);
        return {};
      }

      // Open nostrconnect URI in Bunker46 (only when "Use bunker46" is enabled)
      if (msg.type === 'OPEN_NOSTRCONNECT_URI' && msg.uri) {
        if (!isValidNostrConnectUri(msg.uri)) return { error: 'Invalid nostrconnect URI' };
        const data = await chrome.storage.local.get(['useBunker46', 'bunker46BaseUrl']);
        if (data.useBunker46 !== true) return {};
        // Only to an instance the user set (https, or http on this machine); no default.
        const base = normalizeBunker46BaseUrl(data.bunker46BaseUrl);
        if (!base) return {};
        // One handoff per tab every few seconds: a page cannot turn clicks into a stream of
        // tabs opening the user's bunker app.
        const tabId = sender.tab?.id;
        const now = Date.now();
        if (tabId !== undefined) {
          if (now - (lastHandoffAt.get(tabId) ?? 0) < HANDOFF_INTERVAL_MS) return {};
          lastHandoffAt.set(tabId, now);
        }
        // Not straight to the bunker: the user first sees which site the link came from,
        // next to what the link claims (entrypoints/handoff/). One per tab; a newer click
        // replaces the older confirmation.
        const origin = originFromSender(sender);
        if (!origin) return {};
        if (tabId !== undefined) await dropHandoffs((h) => h.tabId === tabId);
        const id = crypto.randomUUID();
        const key = HANDOFF_STORAGE_PREFIX + id;
        const pending: PendingHandoff = {
          id,
          uri: msg.uri,
          origin,
          // The confirmation opens in a normal window; it says when the link was not.
          incognito: sender.tab?.incognito === true,
          tabId,
          windowId: sender.tab?.windowId,
          expiresAt: Date.now() + HANDOFF_TTL_MS,
        };
        await chrome.storage.session.set({ [key]: pending });
        const surface = await openHandoffSurface(id);
        await chrome.storage.session.set({ [key]: { ...pending, surface } });
        return {};
      }

      if (msg.type === 'DISCONNECT') {
        invalidateRelayAuthProbeCache();
        // Also makes connects still in flight inert: none may bring the session back.
        await signerSlot.reset();
        // Prompts shown for this session must not outlive it (#13).
        if (activeProfileId) permissionQueue.cancelProfile(activeProfileId);
        if (activeProfileId) await clearProfileSession(activeProfileId);
        return {};
      }

      if (msg.type === 'FULL_LOGOUT') {
        const profileId = await targetProfileId(msg);
        if (!profileId) return { error: 'Unknown profile' };
        invalidateRelayAuthProbeCache();
        // Closes the signer, forgets reconnect failures, and makes connects in flight inert.
        if (profileId === activeProfileId) await signerSlot.reset();
        // Prompts shown for this session must not outlive it (#13).
        permissionQueue.cancelProfile(profileId);
        await clearProfileSession(profileId);
        await clearAllPermissions(profileId);
        await clearNostrWhitelist(profileId);
        await clearAllBadges();
        return {};
      }

      if (msg.type === 'GET_PERMISSION_GROUP') {
        const promptId = promptIdFromSender(sender);
        const group = promptId ? permissionQueue.getPromptGroup(promptId) : undefined;
        if (!group) return { requests: [] };
        const profile = group.profileId ? (await getProfiles())[group.profileId] : undefined;
        return {
          origin: group.origin,
          method: group.method,
          eventKind: group.eventKind ?? null,
          requests: group.requests.map((r) => ({
            requestId: r.requestId,
            event: r.rawEvent ?? null,
            peer: r.peer ?? null,
          })),
          // Who is asked: the page cannot change this, unlike anything in the request.
          identity: group.signerPubkey
            ? { name: cleanProfileName(profile?.name) ?? null, pubkey: group.signerPubkey }
            : null,
          allowAlways: group.policy.rememberAllow,
          denyAlways: group.policy.rememberDeny,
          // The prompt opens in a normal window; it says when the request did not come from one.
          incognito: group.incognito === true,
          container: group.browsingContext.startsWith('firefox-container-'),
        };
      }

      if (msg.type === 'GET_PERMISSIONS') {
        const profileId = await targetProfileId(msg);
        return { permissions: profileId ? await getPermissions(profileId) : {} };
      }

      if (msg.type === 'REMOVE_PERMISSION' && typeof msg.origin === 'string' && msg.method) {
        const profileId = await targetProfileId(msg);
        if (!profileId) return { error: 'Unknown profile' };
        await removePermission(msg.origin, msg.method, undefined, profileId);
        void updateBadgeForTabsWithOrigin(msg.origin);
        return {};
      }

      if (msg.type === 'REMOVE_DOMAIN_PERMISSIONS' && typeof msg.origin === 'string') {
        const profileId = await targetProfileId(msg);
        if (!profileId) return { error: 'Unknown profile' };
        await removeDomainPermissions(msg.origin, profileId);
        void updateBadgeForTabsWithOrigin(msg.origin);
        return {};
      }

      // --- NIP-07 from content script ---
      const nip07Method = NIP07_METHOD_MAP[msg.type];
      if (nip07Method) {
        // Rules are scoped to the full origin: another port or plain http on the same host
        // is a different client. Opaque origins, including CSP-sandboxed documents behind an
        // http(s) URL, are refused: they would all share one scope.
        const origin = originFromSender(sender);
        if (!origin) return { error: 'Invalid origin' };
        await loadActiveProfileFromStorage();
        // Privacy mode and the whitelist can change after the page loaded; the page keeps
        // its provider, so check again on every call.
        if (!(await shouldExposeNostrForOrigin(origin, activeProfileId ?? undefined))) {
          return { error: PAGE_ERRORS.denied };
        }
        // Validate before anything else, so malformed input gets the same answer whatever
        // the connection state, and before the permission decision. From here on only the
        // normalized template is used: for the permission scope, in the prompt and for the
        // signer. The page's own object, with whatever extra keys it carries, goes nowhere.
        let signEventInput: NIP07SignEventInput | null = null;
        if (msg.type === 'NIP07_SIGN_EVENT') {
          signEventInput = toEventTemplate(msg.params?.[0]);
          if (!signEventInput) return { error: INVALID_EVENT_ERROR };
        }
        let cryptoArgs: [string, string] | null = null;
        if (CRYPTO_MESSAGE_TYPES.has(msg.type)) {
          // The shape only. Whether the peer is one of this extension's own client keys is
          // decided after the permission decision (lib/nip07/crypto-params.ts).
          const checked = checkCryptoParams(msg.params);
          if (!checked.ok) return { error: checked.error };
          cryptoArgs = [checked.peer, checked.text];
        }

        // Whether this site already holds an approval that applies to this request. Only then
        // may it learn that there is no session; anyone else gets the same answer as for a
        // stored deny.
        // An approval from a normal window does not apply in a private one: counting it would
        // tell a private-window page what was approved for its origin.
        // Decrypting the user's own data is its own scope (lib/permissions.ts).
        const permissionMethod = cryptoArgs
          ? cryptoScope(nip07Method, cryptoArgs[0], activeProfile?.session?.signerPubkey)
          : nip07Method;
        const incognito = sender.tab?.incognito === true;
        const futureDated = signEventInput !== null && isFutureDated(signEventInput.created_at);
        const approved =
          groupPolicyFor(origin, { incognito, futureDated }).rememberAllow &&
          (await checkPermission(
            origin,
            permissionMethod,
            signEventInput?.kind,
            activeProfileId ?? undefined
          )) === 'allow';

        // Without a session nothing can be served, and only a site with an approval learns
        // why. With one, the request goes to the permission decision whether or not the
        // signer is connected right now: a site without an approval gets the prompt either
        // way, so neither the answer nor its timing tells it the connection state.
        if (!activeProfile?.session) {
          return { error: approved ? PAGE_ERRORS.notConnected : PAGE_ERRORS.denied };
        }

        // Snapshot the identity this request is decided for. activeProfile,
        // activeProfileId and the installed signer are module state that SWITCH_PROFILE,
        // DISCONNECT, FULL_LOGOUT or a new connection can replace while the permission
        // prompt is open; each of those moves the signer generation on.
        const reqProfile = activeProfile;
        const reqSession = activeProfile.session;
        const reqProfileId = activeProfileId;
        const reqGeneration = signerSlot.generation;

        const permResult = await enforcePermission(
          origin,
          permissionMethod,
          signEventInput ? [signEventInput] : (cryptoArgs ?? msg.params),
          reqProfileId,
          reqSession.signerPubkey,
          {
            stillCurrent: () =>
              activeProfileId === reqProfileId && signerSlot.generation === reqGeneration,
            incognito,
            browsingContext: browsingContextFor(sender.tab),
            tabId: sender.tab?.id,
            documentId: import.meta.env.FIREFOX ? undefined : sender.documentId,
            futureDated,
          }
        );
        if (!permResult.allowed) {
          return { error: permResult.error ?? 'Permission denied' };
        }

        // Signing now would use a different identity than the one the user approved for.
        // Comparing profile ids alone is not enough: A -> B -> A ends on the same id.
        if (activeProfileId !== reqProfileId || signerSlot.generation !== reqGeneration) {
          return { error: 'Active profile changed while this request was pending. Try again.' };
        }
        // Connect only for an allowed request, so a page without access cannot make the
        // extension dial the bunker. Shared with any reconnect already in flight, and held
        // back for a while after a failure, so requests cannot become a connect loop.
        if (!signerSlot.boundTo(reqProfileId, reqSession.signerPubkey)) {
          await reconnectFromSession({ respectCooldown: true });
          if (activeProfileId !== reqProfileId || signerSlot.generation !== reqGeneration) {
            return { error: 'Active profile changed while this request was pending. Try again.' };
          }
        }
        // Only a signer created for this profile and this identity may answer.
        const reqSigner = signerSlot.boundTo(reqProfileId, reqSession.signerPubkey)?.signer;
        if (!reqSigner) return { error: PAGE_ERRORS.notConnected };

        // A peer that is one of this extension's NIP-46 client keys would let the signer
        // decrypt the extension's own NIP-46 traffic. Refused only here, after the permission
        // decision, in the words a failed signer call gets, and after a round trip to the
        // signer, so that neither the answer nor its timing tells a page that the pubkey it
        // tried is this extension's client key (lib/nip07/crypto-params.ts).
        if (cryptoArgs && isOwnTransportKey(cryptoArgs[0], await ownClientPubkeys())) {
          await withTimeout(
            Promise.resolve().then(() => reqSigner.ping()),
            BUNKER_CONNECT_TIMEOUT_MS,
            'ping timed out'
          ).catch(() => {});
          return { error: PAGE_ERRORS.rejected };
        }

        try {
          if (msg.type === 'NIP07_GET_PUBLIC_KEY') {
            const pubkey = await reqSigner.getPublicKey();
            if (pubkey !== reqSession.signerPubkey) {
              return {
                error: 'The signer reports a different identity. Reconnect in the extension popup.',
              };
            }
            return { result: pubkey };
          }

          if (msg.type === 'NIP07_SIGN_EVENT' && signEventInput) {
            // Only a valid signature by this identity over exactly the approved template.
            const signed = checkSignedEvent(
              await reqSigner.signEvent(signEventInput),
              signEventInput,
              reqSession.signerPubkey
            );
            if (!signed) return { error: SIGNED_EVENT_MISMATCH_ERROR };
            return { result: signed };
          }

          if (msg.type === 'NIP07_GET_RELAYS') {
            // NIP-07: { [url]: { read, write } }.
            return {
              result: await fetchNip65RelayPolicies(
                `${reqProfileId}|${reqSession.signerPubkey}`,
                reqSession.signerPubkey,
                reqSession.relays,
                getClientSecretBytes(reqProfile)
              ),
            };
          }

          if (cryptoArgs) {
            const [peer, text] = cryptoArgs;
            if (msg.type === 'NIP04_ENCRYPT')
              return { result: await reqSigner.nip04Encrypt(peer, text) };
            if (msg.type === 'NIP04_DECRYPT')
              return { result: await reqSigner.nip04Decrypt(peer, text) };
            if (msg.type === 'NIP44_ENCRYPT')
              return { result: await reqSigner.nip44Encrypt(peer, text) };
            if (msg.type === 'NIP44_DECRYPT')
              return { result: await reqSigner.nip44Decrypt(peer, text) };
          }
        } catch (e) {
          // The signer's or a relay's own words stay here (lib/nip07/page-errors.ts).
          console.warn(BUNKER_LOG_PREFIX, `${msg.type} failed`, e);
          return { error: pageErrorForSignerFailure(e) };
        }
      }

      return { error: 'Unknown message type' };
    })()
      .then(sendResponse)
      .catch((e) => {
        console.error(BUNKER_LOG_PREFIX, `${msg.type} failed`, e);
        sendResponse({ error: errorForSender(e, isExtensionPage(sender)) });
      });
    return true;
  }
);

// WXT requires a synchronous main(); the listeners above are registered at module load,
// so only this startup work is async (#7).
export default defineBackground(() => {
  // Before anything else: content scripts must not reach the client secrets or the
  // permission maps in storage.local. Nothing below depends on it, so it is not awaited.
  restrictStorageToTrustedContexts(chrome.storage.local).catch((e) =>
    console.warn(BUNKER_LOG_PREFIX, 'could not restrict storage.local to trusted contexts', e)
  );

  startupDone = (async () => {
    // Run migration (idempotent) before anything else
    await migrateToProfiles();
    // Clean up one-time connect secrets stored by earlier versions (idempotent).
    await stripStoredBunkerSecrets();
    // Record each connected profile's identity before any session can be removed (#13).
    await migratePermissionsIdentities();

    // Whether relays and a Bunker46 on the user's own network may be reached without TLS,
    // before the first reconnect to a stored session.
    await loadLocalNetworkSetting();
    // Load the active profile; the message listener waits until here.
    await loadActiveProfileFromStorage();
    if (activeProfile?.session && !signerSlot.current) void reconnectFromSession();
  })().catch((e) => console.error(BUNKER_LOG_PREFIX, 'background startup failed', e));
});
