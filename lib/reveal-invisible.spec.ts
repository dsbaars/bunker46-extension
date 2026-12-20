import { describe, expect, it } from 'vitest';
import { revealInvisible } from './reveal-invisible';

describe('revealInvisible', () => {
  it('turns zero-width, bidi and separator characters into visible escapes', () => {
    expect(revealInvisible('con\u200Btent')).toBe('con\\u200Btent');
    expect(revealInvisible('https://example.com/\u202Egnp.exe')).toBe(
      'https://example.com/\\u202Egnp.exe'
    );
    expect(revealInvisible('a\u2066b\u2069c\uFEFF')).toBe('a\\u2066b\\u2069c\\uFEFF');
    expect(revealInvisible('line\u2028break')).toBe('line\\u2028break');
  });

  it('leaves ordinary text alone, including non-Latin scripts and emoji', () => {
    for (const text of [
      'hello',
      'Straße',
      '\u0645\u0631\u062D\u0628\u0627',
      '\u3053\u3093\u306B\u3061\u306F',
      '\u{1F44B}',
      'tab\tand\nnewline',
    ]) {
      expect(revealInvisible(text)).toBe(text);
    }
  });
});
