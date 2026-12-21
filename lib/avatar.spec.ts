import { describe, expect, it, vi } from 'vitest';
import { fetchAvatarDataUrl, MAX_AVATAR_BYTES } from './avatar';

function response(body: Uint8Array, type: string, status = 200) {
  return new Response(body as unknown as BodyInit, { status, headers: { 'content-type': type } });
}

describe('fetchAvatarDataUrl', () => {
  it('turns a small https image into a data: URL, without credentials or referrer', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response(new Uint8Array([1, 2, 3]), 'image/png'));
    await expect(
      fetchAvatarDataUrl('https://cdn.example/me.png', fetchImpl as unknown as typeof fetch)
    ).resolves.toBe('data:image/png;base64,AQID');
    expect(fetchImpl.mock.calls[0]![1]).toMatchObject({
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    });
  });

  it('refuses http, credentials, other types, errors and large files', async () => {
    const ok = vi.fn().mockResolvedValue(response(new Uint8Array([1]), 'image/png'));
    for (const url of [
      'http://cdn.example/me.png',
      'https://u:p@cdn.example/me.png',
      'data:x',
      1,
    ]) {
      await expect(fetchAvatarDataUrl(url, ok as unknown as typeof fetch)).resolves.toBeNull();
    }
    expect(ok).not.toHaveBeenCalled();

    for (const res of [
      response(new Uint8Array([1]), 'image/svg+xml'),
      response(new Uint8Array([1]), 'text/html'),
      response(new Uint8Array([1]), 'image/png', 404),
      response(new Uint8Array(MAX_AVATAR_BYTES + 1), 'image/png'),
    ]) {
      const fetchImpl = vi.fn().mockResolvedValue(res);
      await expect(
        fetchAvatarDataUrl('https://cdn.example/me.png', fetchImpl as unknown as typeof fetch)
      ).resolves.toBeNull();
    }
    const failing = vi.fn().mockRejectedValue(new Error('network'));
    await expect(
      fetchAvatarDataUrl('https://cdn.example/me.png', failing as unknown as typeof fetch)
    ).resolves.toBeNull();
  });

  it('follows no redirect: every hop would be requested before it could be checked', async () => {
    const plain = vi.fn().mockResolvedValue(response(new Uint8Array([1, 2, 3]), 'image/png'));
    await fetchAvatarDataUrl('https://cdn.example/me.png', plain as unknown as typeof fetch);
    expect(plain.mock.calls[0]![1]).toMatchObject({ redirect: 'error' });
    // fetch rejects a redirect with redirect: 'error'.
    const redirecting = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(
      fetchAvatarDataUrl('https://cdn.example/me.png', redirecting as unknown as typeof fetch)
    ).resolves.toBeNull();
  });

  it('still refuses a response whose final URL is not https', async () => {
    const redirected = (url: string) => {
      const res = response(new Uint8Array([1, 2, 3]), 'image/png');
      Object.defineProperty(res, 'url', { value: url });
      return res;
    };
    const toHttp = vi.fn().mockResolvedValue(redirected('http://cdn2.example/me.png'));
    await expect(
      fetchAvatarDataUrl('https://cdn.example/me.png', toHttp as unknown as typeof fetch)
    ).resolves.toBeNull();
  });
});
