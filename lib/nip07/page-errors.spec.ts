import { describe, expect, it } from 'vitest';
import { PAGE_ERRORS, pageErrorForSignerFailure } from './page-errors';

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
