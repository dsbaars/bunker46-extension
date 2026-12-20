/**
 * One-off / maintenance: the line the permission prompt and the nostrconnect confirmation show
 * for a request from a private (incognito) window. Both open in a normal window, so without it
 * the user cannot tell the request apart from one made in a normal tab of the same site.
 * Run: node scripts/sync-private-window-i18n.mjs
 *
 * Inserts `privateWindowRequest` after `promptWantsAccess`.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const localesRoot = path.join(__dirname, '../public/_locales');

/** @type {Record<string, string>} */
const T = {
  en: 'Requested from a private window',
  ar: 'طُلب من نافذة خاصة',
  bg: 'Заявено от частен прозорец',
  bn: 'একটি ব্যক্তিগত উইন্ডো থেকে অনুরোধ করা হয়েছে',
  cs: 'Vyžádáno ze soukromého okna',
  da: 'Anmodet fra et privat vindue',
  de: 'Aus einem privaten Fenster angefordert',
  el: 'Ζητήθηκε από ιδιωτικό παράθυρο',
  es: 'Solicitado desde una ventana privada',
  et: 'Taotletud privaatsest aknast',
  fa: 'درخواست‌شده از یک پنجرهٔ خصوصی',
  fi: 'Pyydetty yksityisestä ikkunasta',
  fr: 'Demandé depuis une fenêtre privée',
  he: 'התבקש מחלון פרטי',
  hi: 'एक निजी विंडो से अनुरोध किया गया',
  hr: 'Zatraženo iz privatnog prozora',
  hu: 'Privát ablakból kérve',
  id: 'Diminta dari jendela pribadi',
  is: 'Beðið um úr huliðsglugga',
  it: 'Richiesto da una finestra privata',
  ja: 'プライベートウィンドウからのリクエスト',
  ko: '비공개 창에서 요청됨',
  lt: 'Paprašyta iš privataus lango',
  lv: 'Pieprasīts no privāta loga',
  mr: 'खाजगी विंडोमधून विनंती केली',
  nl: 'Aangevraagd vanuit een privévenster',
  no: 'Forespurt fra et privat vindu',
  pl: 'Żądanie z okna prywatnego',
  pt: 'Solicitado a partir de uma janela privada',
  ro: 'Solicitat dintr-o fereastră privată',
  ru: 'Запрошено из приватного окна',
  sk: 'Vyžiadané zo súkromného okna',
  sl: 'Zahtevano iz zasebnega okna',
  sv: 'Begärt från ett privat fönster',
  sw: 'Imeombwa kutoka dirisha la faragha',
  ta: 'தனிப்பட்ட சாளரத்திலிருந்து கோரப்பட்டது',
  te: 'ప్రైవేట్ విండో నుండి అభ్యర్థించబడింది',
  th: 'ขอจากหน้าต่างส่วนตัว',
  tr: 'Gizli pencereden istendi',
  uk: 'Запит із приватного вікна',
  ur: 'نجی ونڈو سے درخواست کی گئی',
  vi: 'Được yêu cầu từ một cửa sổ riêng tư',
  zh_CN: '来自隐私窗口的请求',
  zh_TW: '來自私密視窗的請求',
};

function withInsertedAfter(json, anchor, entries) {
  const out = {};
  const added = new Set(Object.keys(entries));
  for (const [key, value] of Object.entries(json)) {
    if (added.has(key)) continue;
    out[key] = value;
    if (key === anchor) Object.assign(out, entries);
  }
  for (const [key, value] of Object.entries(entries)) if (!(key in out)) out[key] = value;
  return out;
}

const problems = [];
for (const dir of fs.readdirSync(localesRoot)) {
  const f = path.join(localesRoot, dir, 'messages.json');
  if (!fs.statSync(path.join(localesRoot, dir)).isDirectory() || !fs.existsSync(f)) continue;
  const text = T[dir];
  if (!text) {
    problems.push(`no string for ${dir}`);
    continue;
  }
  const j = withInsertedAfter(JSON.parse(fs.readFileSync(f, 'utf8')), 'promptWantsAccess', {
    privateWindowRequest: { message: text },
  });
  fs.writeFileSync(f, JSON.stringify(j, null, 2) + '\n', 'utf8');
}
if (problems.length) {
  console.error(problems.join('\n'));
  process.exitCode = 1;
} else {
  console.log('Updated the private-window string in all locale files.');
}
