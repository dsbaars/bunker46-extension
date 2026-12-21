/**
 * One-off / maintenance: the line the permission prompt shows for a request from a Firefox
 * container tab. Such requests get their own prompt and limits, but a stored decision for the
 * site applies in every container, so the prompt says where the request came from.
 * Run: node scripts/sync-container-tab-i18n.mjs
 *
 * Inserts `containerTabRequest` after `privateWindowRequest`.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const localesRoot = path.join(__dirname, '../public/_locales');

/** @type {Record<string, string>} */
const T = {
  en: 'Requested from a container tab',
  ar: 'طُلب من علامة تبويب حاوية',
  bg: 'Заявено от раздел в контейнер',
  bn: 'একটি কন্টেইনার ট্যাব থেকে অনুরোধ করা হয়েছে',
  cs: 'Vyžádáno z kontejnerového panelu',
  da: 'Anmodet fra et container-faneblad',
  de: 'Aus einem Container-Tab angefordert',
  el: 'Ζητήθηκε από καρτέλα περιέκτη',
  es: 'Solicitado desde una pestaña contenedora',
  et: 'Taotletud konteineri kaardilt',
  fa: 'درخواست‌شده از یک زبانهٔ محفظه',
  fi: 'Pyydetty säiliövälilehdeltä',
  fr: 'Demandé depuis un onglet conteneur',
  he: 'התבקש מלשונית מגירה',
  hi: 'एक कंटेनर टैब से अनुरोध किया गया',
  hr: 'Zatraženo iz kartice spremnika',
  hu: 'Konténerlapról kérve',
  id: 'Diminta dari tab kontainer',
  is: 'Beðið um úr gámaflipa',
  it: 'Richiesto da una scheda contenitore',
  ja: 'コンテナータブからのリクエスト',
  ko: '컨테이너 탭에서 요청됨',
  lt: 'Paprašyta iš konteinerio kortelės',
  lv: 'Pieprasīts no konteinera cilnes',
  mr: 'कंटेनर टॅबमधून विनंती केली',
  nl: 'Aangevraagd vanuit een containertabblad',
  no: 'Forespurt fra en beholderfane',
  pl: 'Żądanie z karty z kontenera',
  pt: 'Solicitado a partir de um separador contentor',
  ro: 'Solicitat dintr-o filă container',
  ru: 'Запрошено из вкладки в контейнере',
  sk: 'Vyžiadané z kontajnerovej karty',
  sl: 'Zahtevano iz zavihka vsebnika',
  sv: 'Begärt från en innehållsflik',
  sw: 'Imeombwa kutoka kichupo cha kontena',
  ta: 'கொள்கலன் தாவலிலிருந்து கோரப்பட்டது',
  te: 'కంటైనర్ ట్యాబ్ నుండి అభ్యర్థించబడింది',
  th: 'ขอจากแท็บคอนเทนเนอร์',
  tr: 'Kapsayıcı sekmesinden istendi',
  uk: 'Запит із вкладки в контейнері',
  ur: 'کنٹینر ٹیب سے درخواست کی گئی',
  vi: 'Được yêu cầu từ một thẻ ngăn chứa',
  zh_CN: '来自身份标签页的请求',
  zh_TW: '來自身分分頁的請求',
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
  const j = withInsertedAfter(JSON.parse(fs.readFileSync(f, 'utf8')), 'privateWindowRequest', {
    containerTabRequest: { message: text },
  });
  fs.writeFileSync(f, JSON.stringify(j, null, 2) + '\n', 'utf8');
}
if (problems.length) {
  console.error(problems.join('\n'));
  process.exitCode = 1;
} else {
  console.log('Updated the container-tab string in all locale files.');
}
