import { describe, expect, it } from 'vitest';
import { MAX_PROFILE_NAME_LENGTH, cleanProfileName, shortNpub } from './profile-name';

describe('cleanProfileName', () => {
  it('removes control, invisible and bidi characters, and collapses whitespace', () => {
    expect(cleanProfileName('  Al\u200bice\u202e \n\t Smith\u0007 ')).toBe('Alice Smith');
    expect(cleanProfileName('\u2066Bob\u2069')).toBe('Bob');
  });

  it('caps the length, counting characters, not UTF-16 units', () => {
    const long = '😀'.repeat(MAX_PROFILE_NAME_LENGTH + 5);
    expect([...cleanProfileName(long)!]).toHaveLength(MAX_PROFILE_NAME_LENGTH);
  });

  it('gives undefined when nothing usable is left', () => {
    for (const raw of ['', '   ', '\u200b\u202e', 42, null, undefined]) {
      expect(cleanProfileName(raw)).toBeUndefined();
    }
  });
});

describe('shortNpub', () => {
  it('keeps the start and the end of the npub', () => {
    const short = shortNpub('ab'.repeat(32));
    expect(short).toMatch(/^npub1.{5}….{6}$/);
  });
});
