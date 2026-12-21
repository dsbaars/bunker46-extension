import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'fs';
import path from 'path';

const LOCALES_DIR = path.join(process.cwd(), 'public', '_locales');

type MessagesJson = Record<string, { message: string }>;

function loadMessages(locale: string): MessagesJson {
  const filePath = path.join(LOCALES_DIR, locale, 'messages.json');
  return JSON.parse(readFileSync(filePath, 'utf-8')) as MessagesJson;
}

function getMessageKeys(messages: MessagesJson): string[] {
  return Object.keys(messages).sort();
}

describe('i18n locale files', () => {
  const locales = readdirSync(LOCALES_DIR).filter((name) => {
    const full = path.join(LOCALES_DIR, name);
    return path.basename(full) !== 'messages.json' && path.extname(name) === '';
  });

  it('has at least en and one other locale', () => {
    expect(locales).toContain('en');
    expect(locales.length).toBeGreaterThanOrEqual(2);
  });

  const enMessages = loadMessages('en');
  const enKeys = getMessageKeys(enMessages);

  it('en has expected message keys (extName, tab labels, etc.)', () => {
    expect(enMessages).toHaveProperty('extName');
    expect(enMessages).toHaveProperty('extDescription');
    expect(enMessages).toHaveProperty('tabConnection');
    expect(enMessages).toHaveProperty('tabPermissions');
    expect(enMessages).toHaveProperty('tabSettings');
    expect(enMessages).toHaveProperty('connect');
    expect(enMessages).toHaveProperty('promptPermissionRequest');
  });

  describe.each(locales)('%s has same keys as en and non-empty messages', (locale) => {
    it(`${locale} messages.json is valid and complete`, () => {
      const messages = loadMessages(locale);
      const keys = getMessageKeys(messages);
      expect(keys).toEqual(enKeys);

      for (const key of enKeys) {
        const entry = messages[key];
        expect(entry, `missing entry for key: ${key}`).toBeDefined();
        expect(entry!.message, `empty message for key: ${key}`).toBeDefined();
        expect(typeof entry!.message).toBe('string');
        expect(entry!.message.length).toBeGreaterThan(0);
      }
    });
  });
});

/**
 * The prompt's decision buttons, method labels and warnings are how the user knows what they
 * approve. A swapped or blurred label in one locale works as a prompt bypass for its users, so
 * every locale is checked for what a test can check.
 */
describe('the meaning of security strings', () => {
  const en = loadMessages('en');
  const others = readdirSync(LOCALES_DIR).filter(
    (name) => name !== 'en' && path.extname(name) === ''
  );
  const placeholders = (s: string) => (s.match(/\$\d/g) ?? []).sort().join(',');
  // Bidi embeddings, overrides and isolates, zero-width space, word joiner and invisible
  // operators, BOM, soft hyphen, Arabic letter mark. ZWNJ, ZWJ, LRM and RLM are left out: some
  // scripts need them.
  const HIDDEN = /[\u202a-\u202e\u2066-\u2069\u200b\u2060-\u2064\ufeff\u00ad\u061c]/u;

  describe.each(others)('%s', (locale) => {
    const m = loadMessages(locale);

    it('keeps every placeholder, and has no HTML or hidden characters', () => {
      for (const key of Object.keys(en)) {
        const text = m[key]!.message;
        expect(placeholders(text), `${locale}.${key}`).toBe(placeholders(en[key]!.message));
        expect(HIDDEN.test(text), `${locale}.${key}`).toBe(false);
        expect(/<[a-z/!]/i.test(text), `${locale}.${key}`).toBe(false);
      }
    });

    it('has four different decision buttons', () => {
      const buttons = [
        'promptAllowAlways',
        'promptAllowOnce',
        'promptDenyOnce',
        'promptDenyAlways',
      ];
      const labels = buttons.map((key) => m[key]!.message.trim().toLocaleLowerCase());
      expect(new Set(labels).size).toBe(4);
    });

    it('labels decrypt with another word than encrypt, and than "hide"', () => {
      const verb = (key: string) =>
        m[key]!.message.replace(/[\u200e\u200f]|NIP-\d+|[-()]/g, ' ')
          .trim()
          .split(/\s+/)[0]!;
      for (const nip of ['nip04', 'nip44']) {
        const decrypt = verb(`method_${nip}_decrypt`).toLocaleLowerCase();
        expect(decrypt).not.toBe(verb(`method_${nip}_encrypt`).toLocaleLowerCase());
        expect(decrypt).not.toBe(
          m.promptHideRawMessage!.message.trim().split(/\s+/)[0]!.toLocaleLowerCase()
        );
      }
    });
  });

  // Words a review found used with the wrong meaning; they must not come back.
  it('Swahili decrypts with "simbua" and encrypts with "simba", never "ficha" (hide)', () => {
    const sw = loadMessages('sw');
    for (const nip of ['nip04', 'nip44']) {
      expect(sw[`method_${nip}_decrypt`]!.message).toMatch(/simbua/i);
      expect(sw[`method_${nip}_decrypt`]!.message).not.toMatch(/ficha/i);
      expect(sw[`method_${nip}_encrypt`]!.message).not.toMatch(/simbua/i);
    }
  });

  it('Tamil does not label decrypt with its word for encryption', () => {
    const ta = loadMessages('ta');
    for (const key of [
      'method_nip04_decrypt',
      'method_nip44_decrypt',
      'promptDecryptSelfWarning',
    ]) {
      expect(ta[key]!.message).not.toMatch(/மறைகுறியாக்க/);
    }
  });
});
