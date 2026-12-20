import { describe, expect, it } from 'vitest';
import { errorForSender, PAGE_ERRORS, pageErrorForSignerFailure } from './page-errors';

describe('pageErrorForSignerFailure', () => {
  it('reports timeouts as such', () => {
    expect(pageErrorForSignerFailure(new Error('Request timed out'))).toBe(PAGE_ERRORS.timeout);
    expect(pageErrorForSignerFailure(new Error('timeout'))).toBe(PAGE_ERRORS.timeout);
  });

  it('never passes signer, relay or auth_url text on', () => {
    for (const err of [
      new Error('auth_url: https://bunker.example/approve?pubkey=' + 'ab'.repeat(32)),
      new Error('blocked: visit https://evil.example to unlock'),
      new Error('restricted: not allowed'),
      'plain string',
      undefined,
    ]) {
      expect(pageErrorForSignerFailure(err)).toBe(PAGE_ERRORS.rejected);
    }
  });
});

describe('errorForSender', () => {
  it('gives a page a fixed message, whatever was thrown', () => {
    for (const err of [new Error('QuotaExceededError: storage full'), 'text', undefined, null]) {
      expect(errorForSender(err, false)).toBe(PAGE_ERRORS.internal);
    }
  });

  it('gives an extension page the error text', () => {
    expect(errorForSender(new Error('storage full'), true)).toBe('storage full');
    expect(errorForSender({ message: 'plain object' }, true)).toBe('plain object');
    expect(errorForSender(undefined, true)).toBe('Unknown error');
    expect(errorForSender(new Error(''), true)).toBe('Unknown error');
  });
});
