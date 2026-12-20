/**
 * Keeps chrome.storage.local out of reach of content scripts.
 *
 * Chrome exposes storage.local to content scripts by default. Ours never uses it, but it runs
 * in the renderer of every site the user visits. Code that gets into that context could read
 * each profile's NIP-46 client secret and write "allow" rules for its own origin. That code
 * could come from a compromised renderer, or from another extension that has the `debugger`
 * permission and evaluates in our isolated world. TRUSTED_CONTEXTS limits the area to
 * extension pages and the background. The browser enforces the limit, and a content script
 * cannot lift it itself.
 *
 * Firefox has no setAccessLevel for storage.local (checked on 160), so there this is a no-op.
 */

export type StorageAccessLevel = 'TRUSTED_CONTEXTS' | 'TRUSTED_AND_UNTRUSTED_CONTEXTS';

export type AccessLevelArea = {
  setAccessLevel?: (options: { accessLevel: StorageAccessLevel }) => Promise<void>;
};

/**
 * Restrict `area` to trusted contexts where the browser supports it. Resolves to whether the
 * restriction is in place; rejects if the browser refused it.
 */
export async function restrictStorageToTrustedContexts(
  area: AccessLevelArea | undefined
): Promise<'restricted' | 'unsupported'> {
  if (typeof area?.setAccessLevel !== 'function') return 'unsupported';
  await area.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  return 'restricted';
}
