/**
 * One-off / maintenance: the labels the popup puts around words a remote signer or a relay
 * chose when a connect fails (lib/bunker-error.ts). The words themselves are the remote side's,
 * quoted; the label says whose they are, in the user's language, so they cannot pass for the
 * extension's own.
 * Run: node scripts/sync-remote-text-i18n.mjs
 *
 * Inserts `remoteSignerSaid`, `relaySaid` and `signerNoAckOnAnyRelay` after `errorConnectionFailed`.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const localesRoot = path.join(__dirname, '../public/_locales');

/** @type {Record<string, [remoteSignerSaid: string, relaySaid: string, signerNoAckOnAnyRelay: string]>} */
const T = {
  en: [
    'The remote signer said "$1"',
    '$1 said "$2"',
    'The signer did not acknowledge the connect request on any relay (each relay rejected it).',
  ],
  ar: [
    'قال الموقّع البعيد: "$1"',
    'قال $1: "$2"',
    'لم يؤكد الموقّع طلب الاتصال على أي ترحيل (رفضه كل ترحيل).',
  ],
  bg: [
    'Отдалеченият подписващ каза: "$1"',
    '$1 каза: "$2"',
    'Подписващият не потвърди заявката за свързване на нито един релей (всеки релей я отхвърли).',
  ],
  bn: [
    'রিমোট সাইনার বলেছে: "$1"',
    '$1 বলেছে: "$2"',
    'সাইনার কোনো রিলেতে সংযোগের অনুরোধ নিশ্চিত করেনি (প্রতিটি রিলে এটি প্রত্যাখ্যান করেছে)।',
  ],
  cs: [
    'Vzdálený podepisovatel řekl: "$1"',
    '$1 řekl: "$2"',
    'Podepisovatel nepotvrdil žádost o připojení na žádném relayi (každý relay ji odmítl).',
  ],
  da: [
    'Fjernunderskriveren sagde: "$1"',
    '$1 sagde: "$2"',
    'Underskriveren bekræftede ikke forbindelsesanmodningen på noget relæ (hvert relæ afviste den).',
  ],
  de: [
    'Der Remote-Signer sagte: "$1"',
    '$1 sagte: "$2"',
    'Der Signer hat die Verbindungsanfrage auf keinem Relay bestätigt (jedes Relay hat sie abgelehnt).',
  ],
  el: [
    'Ο απομακρυσμένος υπογράφων είπε: "$1"',
    'Το $1 είπε: "$2"',
    'Ο υπογράφων δεν επιβεβαίωσε το αίτημα σύνδεσης σε κανένα relay (κάθε relay το απέρριψε).',
  ],
  es: [
    'El firmante remoto dijo: "$1"',
    '$1 dijo: "$2"',
    'El firmante no confirmó la solicitud de conexión en ningún relay (todos los relays la rechazaron).',
  ],
  et: [
    'Kaugallkirjastaja ütles: "$1"',
    '$1 ütles: "$2"',
    'Allkirjastaja ei kinnitanud ühendustaotlust üheski relees (iga relee lükkas selle tagasi).',
  ],
  fa: [
    'امضاکنندهٔ راه‌دور گفت: "$1"',
    '$1 گفت: "$2"',
    'امضاکننده درخواست اتصال را روی هیچ رله‌ای تأیید نکرد (هر رله آن را رد کرد).',
  ],
  fi: [
    'Etäallekirjoittaja sanoi: "$1"',
    '$1 sanoi: "$2"',
    'Allekirjoittaja ei vahvistanut yhteyspyyntöä missään välittimessä (jokainen välitin hylkäsi sen).',
  ],
  fr: [
    'Le signataire distant a dit : "$1"',
    '$1 a dit : "$2"',
    "Le signataire n'a confirmé la demande de connexion sur aucun relais (chaque relais l'a rejetée).",
  ],
  he: [
    'החותם המרוחק אמר: "$1"',
    '$1 אמר: "$2"',
    'החותם לא אישר את בקשת החיבור באף ממסר (כל ממסר דחה אותה).',
  ],
  hi: [
    'रिमोट साइनर ने कहा: "$1"',
    '$1 ने कहा: "$2"',
    'साइनर ने किसी भी रिले पर कनेक्ट अनुरोध की पुष्टि नहीं की (हर रिले ने इसे अस्वीकार किया)।',
  ],
  hr: [
    'Udaljeni potpisnik je rekao: "$1"',
    '$1 je rekao: "$2"',
    'Potpisnik nije potvrdio zahtjev za povezivanje ni na jednom releju (svaki relej ga je odbio).',
  ],
  hu: [
    'A távoli aláíró ezt mondta: "$1"',
    '$1 ezt mondta: "$2"',
    'Az aláíró egyik relén sem igazolta vissza a csatlakozási kérést (minden relé elutasította).',
  ],
  id: [
    'Penanda tangan jarak jauh berkata: "$1"',
    '$1 berkata: "$2"',
    'Penanda tangan tidak mengonfirmasi permintaan koneksi di relay mana pun (setiap relay menolaknya).',
  ],
  is: [
    'Fjarundirritarinn sagði: "$1"',
    '$1 sagði: "$2"',
    'Undirritarinn staðfesti ekki tengibeiðnina á neinu endurvarpi (hvert endurvarp hafnaði henni).',
  ],
  it: [
    'Il firmatario remoto ha detto: "$1"',
    '$1 ha detto: "$2"',
    "Il firmatario non ha confermato la richiesta di connessione su nessun relay (ogni relay l'ha rifiutata).",
  ],
  ja: [
    'リモート署名者の応答:「$1」',
    '$1 の応答:「$2」',
    '署名者はどのリレーでも接続リクエストを確認しませんでした(すべてのリレーが拒否しました)。',
  ],
  ko: [
    '원격 서명자의 응답: "$1"',
    '$1의 응답: "$2"',
    '서명자가 어떤 릴레이에서도 연결 요청을 확인하지 않았습니다(모든 릴레이가 거부했습니다).',
  ],
  lt: [
    'Nuotolinis pasirašytojas atsakė: "$1"',
    '$1 atsakė: "$2"',
    'Pasirašytojas nepatvirtino prisijungimo užklausos jokiame relėje (kiekviena relė ją atmetė).',
  ],
  lv: [
    'Attālinātais parakstītājs teica: "$1"',
    '$1 teica: "$2"',
    'Parakstītājs neapstiprināja savienojuma pieprasījumu nevienā relejā (katrs relejs to noraidīja).',
  ],
  mr: [
    'रिमोट सायनर म्हणाला: "$1"',
    '$1 म्हणाला: "$2"',
    'सायनरने कोणत्याही रिलेवर कनेक्ट विनंतीची पुष्टी केली नाही (प्रत्येक रिलेने ती नाकारली).',
  ],
  nl: [
    'De externe ondertekenaar zei: "$1"',
    '$1 zei: "$2"',
    'De ondertekenaar heeft het verbindingsverzoek op geen enkele relay bevestigd (elke relay heeft het geweigerd).',
  ],
  no: [
    'Den eksterne signereren sa: "$1"',
    '$1 sa: "$2"',
    'Signereren bekreftet ikke tilkoblingsforespørselen på noe relé (hvert relé avviste den).',
  ],
  pl: [
    'Zdalny podpisujący odpowiedział: "$1"',
    '$1 odpowiedział: "$2"',
    'Podpisujący nie potwierdził prośby o połączenie na żadnym przekaźniku (każdy przekaźnik ją odrzucił).',
  ],
  pt: [
    'O assinador remoto disse: "$1"',
    '$1 disse: "$2"',
    'O assinador não confirmou o pedido de ligação em nenhum relay (cada relay rejeitou-o).',
  ],
  ro: [
    'Semnatarul de la distanță a spus: "$1"',
    '$1 a spus: "$2"',
    'Semnatarul nu a confirmat cererea de conectare pe niciun releu (fiecare releu a respins-o).',
  ],
  ru: [
    'Удалённый подписант ответил: "$1"',
    '$1 ответил: "$2"',
    'Подписант не подтвердил запрос на подключение ни на одном релее (каждый релей его отклонил).',
  ],
  sk: [
    'Vzdialený podpisovač povedal: "$1"',
    '$1 povedal: "$2"',
    'Podpisovač nepotvrdil žiadosť o pripojenie na žiadnom relayi (každý relay ju odmietol).',
  ],
  sl: [
    'Oddaljeni podpisnik je rekel: "$1"',
    '$1 je rekel: "$2"',
    'Podpisnik ni potrdil zahteve za povezavo na nobenem releju (vsak rele jo je zavrnil).',
  ],
  sv: [
    'Fjärrsigneraren sa: "$1"',
    '$1 sa: "$2"',
    'Signeraren bekräftade inte anslutningsbegäran på något relä (varje relä avvisade den).',
  ],
  sw: [
    'Kitia sahihi cha mbali kilisema: "$1"',
    '$1 ilisema: "$2"',
    'Kitia sahihi hakikuthibitisha ombi la kuunganisha kwenye relay yoyote (kila relay ililikataa).',
  ],
  ta: [
    'தொலைநிலை கையொப்பமிடுபவர் சொன்னது: "$1"',
    '$1 சொன்னது: "$2"',
    'கையொப்பமிடுபவர் எந்த ரிலேயிலும் இணைப்புக் கோரிக்கையை உறுதிப்படுத்தவில்லை (ஒவ்வொரு ரிலேயும் அதை நிராகரித்தது).',
  ],
  te: [
    'రిమోట్ సైనర్ చెప్పింది: "$1"',
    '$1 చెప్పింది: "$2"',
    'సైనర్ ఏ రిలేలోనూ కనెక్ట్ అభ్యర్థనను ధృవీకరించలేదు (ప్రతి రిలే దాన్ని తిరస్కరించింది).',
  ],
  th: [
    'ผู้ลงนามระยะไกลตอบว่า: "$1"',
    '$1 ตอบว่า: "$2"',
    'ผู้ลงนามไม่ได้ยืนยันคำขอเชื่อมต่อบนรีเลย์ใดเลย (ทุกรีเลย์ปฏิเสธ)',
  ],
  tr: [
    'Uzak imzalayıcı şunu söyledi: "$1"',
    '$1 şunu söyledi: "$2"',
    'İmzalayıcı bağlantı isteğini hiçbir rölede onaylamadı (her röle reddetti).',
  ],
  uk: [
    'Віддалений підписант відповів: "$1"',
    '$1 відповів: "$2"',
    'Підписант не підтвердив запит на підключення на жодному релеї (кожен релей його відхилив).',
  ],
  ur: [
    'ریموٹ سائنر نے کہا: "$1"',
    '$1 نے کہا: "$2"',
    'سائنر نے کسی بھی ریلے پر کنیکٹ کی درخواست کی تصدیق نہیں کی (ہر ریلے نے اسے مسترد کر دیا)۔',
  ],
  vi: [
    'Người ký từ xa trả lời: "$1"',
    '$1 trả lời: "$2"',
    'Người ký không xác nhận yêu cầu kết nối trên relay nào (mọi relay đều từ chối).',
  ],
  zh_CN: [
    '远程签名器回复:“$1”',
    '$1 回复:“$2”',
    '签名器未在任何中继上确认连接请求(每个中继都拒绝了它)。',
  ],
  zh_TW: [
    '遠端簽署者回覆:「$1」',
    '$1 回覆:「$2」',
    '簽署者未在任何中繼上確認連線請求(每個中繼都拒絕了它)。',
  ],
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
  const texts = T[dir];
  if (!texts) {
    problems.push(`no strings for ${dir}`);
    continue;
  }
  const [remoteSignerSaid, relaySaid, signerNoAckOnAnyRelay] = texts;
  const j = withInsertedAfter(JSON.parse(fs.readFileSync(f, 'utf8')), 'errorConnectionFailed', {
    remoteSignerSaid: { message: remoteSignerSaid },
    relaySaid: { message: relaySaid },
    signerNoAckOnAnyRelay: { message: signerNoAckOnAnyRelay },
  });
  fs.writeFileSync(f, JSON.stringify(j, null, 2) + '\n', 'utf8');
}
if (problems.length) {
  console.error(problems.join('\n'));
  process.exitCode = 1;
} else {
  console.log('Updated the remote-text labels in all locale files.');
}
