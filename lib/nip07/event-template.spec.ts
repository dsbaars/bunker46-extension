import { describe, expect, it } from 'vitest';
import {
  FUTURE_SKEW_SECONDS,
  MAX_CREATED_AT,
  isFutureDated,
  isValidKind,
  toEventTemplate,
} from './event-template';

const valid = { kind: 1, created_at: 1700000000, content: 'hi', tags: [['t', 'x']] };

describe('toEventTemplate', () => {
  it('keeps exactly kind, created_at, content and tags', () => {
    const input = {
      ...valid,
      pubkey: 'ab'.repeat(32),
      id: 'cd'.repeat(32),
      sig: 'ef'.repeat(64),
      ['con\u200Btent']: 'lookalike',
    };
    expect(toEventTemplate(input)).toEqual(valid);
  });

  it('copies the tags, so the page cannot change them afterwards', () => {
    const tags = [['t', 'x']];
    const template = toEventTemplate({ ...valid, tags })!;
    tags[0]![1] = 'changed';
    expect(template.tags).toEqual([['t', 'x']]);
  });

  it('refuses kinds outside NIP-01 and malformed fields', () => {
    for (const bad of [
      { ...valid, kind: 65536 },
      { ...valid, kind: 1e21 },
      { ...valid, kind: -1 },
      { ...valid, kind: 1.5 },
      { ...valid, created_at: 1.5 },
      { ...valid, created_at: -1 },
      // Beyond what a JavaScript Date can hold: the prompt could not show it.
      { ...valid, created_at: MAX_CREATED_AT + 1 },
      { ...valid, created_at: 9e12 },
      { ...valid, content: 1 },
      { ...valid, tags: {} },
      { ...valid, tags: [['t', 1]] },
      { ...valid, tags: ['t'] },
      null,
      'event',
    ]) {
      expect(toEventTemplate(bad)).toBeNull();
    }
  });
});

describe('isValidKind', () => {
  it('accepts 0..65535 only', () => {
    expect([0, 1, 65535].every(isValidKind)).toBe(true);
    expect([-1, 65536, 1.5, NaN, '1', 2 ** 53].some(isValidKind)).toBe(false);
  });
});

describe('isFutureDated', () => {
  const now = 1_700_000_000;
  it('allows for a little clock drift, not more', () => {
    expect(isFutureDated(now, now)).toBe(false);
    expect(isFutureDated(now + FUTURE_SKEW_SECONDS, now)).toBe(false);
    expect(isFutureDated(now + FUTURE_SKEW_SECONDS + 1, now)).toBe(true);
    expect(isFutureDated(4102444800, now)).toBe(true);
    expect(isFutureDated(0, now)).toBe(false);
  });
});

describe('MAX_CREATED_AT', () => {
  it('is the latest date a Date can hold, and accepted', () => {
    expect(Number.isNaN(new Date(MAX_CREATED_AT * 1000).getTime())).toBe(false);
    expect(Number.isNaN(new Date((MAX_CREATED_AT + 1) * 1000).getTime())).toBe(true);
    expect(toEventTemplate({ ...valid, created_at: MAX_CREATED_AT })).not.toBeNull();
  });
});
