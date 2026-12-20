/**
 * One-off / maintenance: the Bunker46 URL must be https (http only on localhost), and there
 * is no default any more. Run: node scripts/sync-bunker-url-i18n.mjs
 *
 * Inserts `toastBunkerUrlInvalid` after `settingsBunkerUrlHint` and sets the placeholder to an
 * https example (a URL, not translated). Each locale keeps its own form of address.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const localesRoot = path.join(__dirname, '../public/_locales');
const ANCHOR_KEY = 'settingsBunkerUrlHint';
const PLACEHOLDER = 'https://bunker46.example.com';

/** @type {Record<string, string>} */
const T = {
  en: 'Enter an https:// URL (http:// only for localhost).',
  ar: 'أدخل عنوان URL يبدأ بـ https:// (http:// فقط لـ localhost).',
  bg: 'Въведете URL адрес с https:// (http:// само за localhost).',
  bn: 'একটি https:// URL লিখুন (http:// শুধু localhost-এর জন্য)।',
  cs: 'Zadejte adresu URL s https:// (http:// jen pro localhost).',
  da: 'Angiv en https://-URL (http:// kun til localhost).',
  de: 'Geben Sie eine https://-URL ein (http:// nur für localhost).',
  el: 'Εισαγάγετε μια διεύθυνση URL με https:// (http:// μόνο για localhost).',
  es: 'Introduce una URL https:// (http:// solo para localhost).',
  et: 'Sisesta https://-URL (http:// ainult localhosti jaoks).',
  fa: 'یک نشانی URL با https:// وارد کنید (http:// فقط برای localhost).',
  fi: 'Anna https://-URL-osoite (http:// vain localhostille).',
  fr: 'Saisissez une URL https:// (http:// uniquement pour localhost).',
  he: 'הזן כתובת URL עם https:// (http:// רק עבור localhost).',
  hi: 'एक https:// URL दर्ज करें (http:// केवल localhost के लिए)।',
  hr: 'Unesite URL s https:// (http:// samo za localhost).',
  hu: 'Adjon meg egy https:// kezdetű URL-t (http:// csak localhosthoz).',
  id: 'Masukkan URL https:// (http:// hanya untuk localhost).',
  is: 'Sláðu inn https:// vefslóð (http:// aðeins fyrir localhost).',
  it: 'Inserisci un URL https:// (http:// solo per localhost).',
  ja: 'https:// の URL を入力してください（http:// は localhost のみ）。',
  ko: 'https:// URL을 입력하세요(http://는 localhost에만 사용).',
  lt: 'Įveskite https:// URL (http:// tik localhost).',
  lv: 'Ievadiet https:// URL (http:// tikai localhost).',
  mr: 'https:// URL प्रविष्ट करा (http:// फक्त localhost साठी).',
  nl: 'Voer een https://-URL in (http:// alleen voor localhost).',
  no: 'Skriv inn en https://-URL (http:// bare for localhost).',
  pl: 'Wpisz adres URL z https:// (http:// tylko dla localhost).',
  pt: 'Introduza um URL https:// (http:// apenas para localhost).',
  ro: 'Introduceți un URL https:// (http:// doar pentru localhost).',
  ru: 'Введите URL с https:// (http:// только для localhost).',
  sk: 'Zadajte URL s https:// (http:// len pre localhost).',
  sl: 'Vnesite URL s https:// (http:// samo za localhost).',
  sv: 'Ange en https://-URL (http:// endast för localhost).',
  sw: 'Weka URL ya https:// (http:// kwa localhost pekee).',
  ta: 'https:// URL ஐ உள்ளிடவும் (http:// localhost-க்கு மட்டும்).',
  te: 'https:// URLను నమోదు చేయండి (http:// localhost కోసం మాత్రమే).',
  th: 'ป้อน URL ที่ขึ้นต้นด้วย https:// (http:// สำหรับ localhost เท่านั้น)',
  tr: 'https:// ile başlayan bir URL girin (http:// yalnızca localhost için).',
  uk: 'Введіть URL з https:// (http:// лише для localhost).',
  ur: 'https:// والا URL درج کریں (http:// صرف localhost کے لیے)۔',
  vi: 'Nhập URL https:// (http:// chỉ dành cho localhost).',
  zh_CN: '请输入 https:// 网址（http:// 仅限 localhost）。',
  zh_TW: '請輸入 https:// 網址（http:// 僅限 localhost）。',
};

function withInsertedKeys(json, entries) {
  const out = {};
  const added = new Set(Object.keys(entries));
  for (const [key, value] of Object.entries(json)) {
    if (added.has(key)) continue;
    out[key] = value;
    if (key === ANCHOR_KEY) Object.assign(out, entries);
  }
  for (const [key, value] of Object.entries(entries)) if (!(key in out)) out[key] = value;
  return out;
}

const missing = [];
for (const dir of fs.readdirSync(localesRoot)) {
  const f = path.join(localesRoot, dir, 'messages.json');
  if (!fs.statSync(path.join(localesRoot, dir)).isDirectory() || !fs.existsSync(f)) continue;
  if (!T[dir]) {
    missing.push(dir);
    continue;
  }
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));
  if (j.settingsBunkerUrlPlaceholder) j.settingsBunkerUrlPlaceholder.message = PLACEHOLDER;
  const entries = { toastBunkerUrlInvalid: { message: T[dir] } };
  fs.writeFileSync(f, JSON.stringify(withInsertedKeys(j, entries), null, 2) + '\n', 'utf8');
}
if (missing.length) {
  console.error(`No Bunker46 URL string for: ${missing.join(', ')}`);
  process.exitCode = 1;
} else {
  console.log('Updated Bunker46 URL strings in all locale files.');
}
