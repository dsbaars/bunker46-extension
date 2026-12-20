import { describe, expect, it } from 'vitest';
import { memberSummaries } from './member-summary';

const profile = (fields: Record<string, string>) => ({
  kind: 0,
  content: JSON.stringify(fields),
  tags: [],
});

describe('memberSummaries', () => {
  it('shows the field in which profiles differ, not one they share', () => {
    const lines = memberSummaries(0, [
      profile({ nip05: 'alice@example.com', lud16: 'alice@wallet.example' }),
      profile({ nip05: 'alice@example.com', lud16: 'attacker@wallet.example' }),
    ]);
    expect(lines).toEqual(['lud16 alice@wallet.example', 'lud16 attacker@wallet.example']);
  });

  it('shows the content from where it differs when no listed field does', () => {
    const lines = memberSummaries(0, [
      profile({ nip05: 'alice@example.com', about: 'hello', website: 'https://alice.example' }),
      profile({ nip05: 'alice@example.com', about: 'hello', website: 'https://evil.example' }),
    ]);
    expect(lines[0]).not.toBe(lines[1]);
    expect(lines[0]).toContain('alice.example');
    expect(lines[1]).toContain('evil.example');
  });

  it('tells notes apart that share their first 60 characters', () => {
    const start = 'x'.repeat(70);
    const lines = memberSummaries(1, [
      { kind: 1, content: `${start} pay alice`, tags: [] },
      { kind: 1, content: `${start} pay mallory`, tags: [] },
    ]);
    expect(lines[0]).toMatch(/^….*pay alice$/);
    expect(lines[1]).toMatch(/^….*pay mallory$/);
  });

  it('shows the first differing tag of follow lists of the same size', () => {
    const p = (hex: string) => ['p', hex.repeat(64)];
    const lines = memberSummaries(3, [
      { kind: 3, content: '', tags: [p('a'), p('b')] },
      { kind: 3, content: '', tags: [p('a'), p('c')] },
    ]);
    expect(lines[0]).toContain('b'.repeat(20));
    expect(lines[1]).toContain('c'.repeat(20));
  });

  it('gives identical requests, and a request on its own, their plain line', () => {
    const note = { kind: 1, content: 'same note', tags: [] };
    expect(memberSummaries(1, [note, note])).toEqual(['same note', 'same note']);
    expect(memberSummaries(0, [profile({ nip05: 'a@b.example' })])).toEqual(['nip05 a@b.example']);
    expect(memberSummaries(null, [{ content: '' }])).toEqual(['—']);
  });

  it('makes invisible characters visible', () => {
    const [line] = memberSummaries(1, [{ kind: 1, content: 'pay\u200balice', tags: [] }]);
    expect(line).not.toContain('\u200b');
  });
});
