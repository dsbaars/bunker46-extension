/**
 * Shows characters that change how text looks without being visible themselves: zero-width
 * characters, bidi overrides and isolates, the soft hyphen, line and paragraph separators,
 * Hangul fillers. A page can use them to make what it asks to sign look different from what
 * it is (an overridden URL, a key that only looks like "content"). Each becomes its \uXXXX
 * escape, which is also what it means inside the JSON the prompt shows.
 */
const INVISIBLE =
  /[\u00AD\u061C\u115F\u1160\u180E\u2028\u2029\u3164\uFEFF\uFFA0\u200B-\u200F\u202A-\u202E\u2060-\u206F]/g;

export function revealInvisible(text: string): string {
  return text.replace(
    INVISIBLE,
    (ch) => `\\u${ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`
  );
}
