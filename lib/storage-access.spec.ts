import { describe, expect, it, vi } from 'vitest';
import { restrictStorageToTrustedContexts } from './storage-access';

describe('restrictStorageToTrustedContexts', () => {
  it('limits the area to trusted contexts', async () => {
    const setAccessLevel = vi.fn().mockResolvedValue(undefined);
    await expect(restrictStorageToTrustedContexts({ setAccessLevel })).resolves.toBe('restricted');
    expect(setAccessLevel).toHaveBeenCalledExactlyOnceWith({ accessLevel: 'TRUSTED_CONTEXTS' });
  });

  it('is a no-op where the browser has no setAccessLevel (Firefox)', async () => {
    await expect(restrictStorageToTrustedContexts({})).resolves.toBe('unsupported');
    await expect(restrictStorageToTrustedContexts(undefined)).resolves.toBe('unsupported');
  });

  it('passes a refusal on to the caller', async () => {
    const setAccessLevel = vi.fn().mockRejectedValue(new Error('not supported'));
    await expect(restrictStorageToTrustedContexts({ setAccessLevel })).rejects.toThrow(
      'not supported'
    );
  });
});
