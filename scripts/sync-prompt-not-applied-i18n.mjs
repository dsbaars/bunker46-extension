/**
 * One-off / maintenance: what the permission prompt says when its decision reached a background
 * with nothing waiting for it any more (the event page or service worker restarted, or the
 * request went away). Before, the prompt closed as if the choice, even "Deny Always", had been
 * taken. Run: node scripts/sync-prompt-not-applied-i18n.mjs
 *
 * Inserts `promptNoLongerPending` after `privateWindowRequest`. Each locale keeps its own form
 * of address.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const localesRoot = path.join(__dirname, '../public/_locales');

/** @type {Record<string, string>} */
const T = {
  en: 'This request is no longer pending, so your choice was not saved. The site can ask again.',
  ar: 'لم يعد هذا الطلب قيد الانتظار، لذلك لم يُحفظ اختيارك. يمكن للموقع أن يطلب مرة أخرى.',
  bg: 'Тази заявка вече не чака отговор, затова изборът ви не беше запазен. Сайтът може да попита отново.',
  bn: 'এই অনুরোধটি আর অপেক্ষমাণ নেই, তাই আপনার পছন্দ সংরক্ষিত হয়নি। সাইটটি আবার জানতে চাইতে পারে।',
  cs: 'Tento požadavek už nečeká na vyřízení, proto vaše volba nebyla uložena. Stránka se může zeptat znovu.',
  da: 'Denne anmodning venter ikke længere, så dit valg blev ikke gemt. Siden kan spørge igen.',
  de: 'Diese Anfrage ist nicht mehr offen, daher wurde Ihre Auswahl nicht gespeichert. Die Website kann erneut fragen.',
  el: 'Αυτό το αίτημα δεν εκκρεμεί πλέον, οπότε η επιλογή σας δεν αποθηκεύτηκε. Ο ιστότοπος μπορεί να ρωτήσει ξανά.',
  es: 'Esta solicitud ya no está pendiente, así que tu elección no se guardó. El sitio puede volver a preguntar.',
  et: 'See taotlus ei oota enam vastust, seega sinu valikut ei salvestatud. Sait võib uuesti küsida.',
  fa: 'این درخواست دیگر در انتظار نیست، بنابراین انتخاب شما ذخیره نشد. سایت می‌تواند دوباره درخواست کند.',
  fi: 'Tämä pyyntö ei ole enää avoinna, joten valintaasi ei tallennettu. Sivusto voi kysyä uudelleen.',
  fr: "Cette demande n'est plus en attente, votre choix n'a donc pas été enregistré. Le site peut vous redemander.",
  he: 'הבקשה הזו כבר לא ממתינה, ולכן הבחירה שלך לא נשמרה. האתר יכול לבקש שוב.',
  hi: 'यह अनुरोध अब लंबित नहीं है, इसलिए आपकी पसंद सहेजी नहीं गई। साइट फिर से पूछ सकती है।',
  hr: 'Ovaj zahtjev više ne čeka odgovor, pa vaš odabir nije spremljen. Stranica može ponovno pitati.',
  hu: 'Ez a kérés már nem várakozik, ezért a választása nem lett mentve. A webhely újra kérdezhet.',
  id: 'Permintaan ini sudah tidak menunggu lagi, jadi pilihan Anda tidak disimpan. Situs dapat meminta lagi.',
  is: 'Þessi beiðni bíður ekki lengur, svo val þitt var ekki vistað. Vefsvæðið getur spurt aftur.',
  it: 'Questa richiesta non è più in attesa, quindi la tua scelta non è stata salvata. Il sito può chiedere di nuovo.',
  ja: 'このリクエストはすでに保留中ではないため、選択内容は保存されませんでした。サイトは再度リクエストできます。',
  ko: '이 요청은 더 이상 대기 중이 아니므로 선택 내용이 저장되지 않았습니다. 사이트에서 다시 요청할 수 있습니다.',
  lt: 'Ši užklausa nebelaukia atsakymo, todėl jūsų pasirinkimas neišsaugotas. Svetainė gali paklausti dar kartą.',
  lv: 'Šis pieprasījums vairs negaida atbildi, tāpēc jūsu izvēle netika saglabāta. Vietne var jautāt vēlreiz.',
  mr: 'ही विनंती आता प्रलंबित नाही, म्हणून तुमची निवड जतन झाली नाही. साइट पुन्हा विचारू शकते.',
  nl: 'Dit verzoek staat niet meer open, dus uw keuze is niet opgeslagen. De site kan het opnieuw vragen.',
  no: 'Denne forespørselen venter ikke lenger, så valget ditt ble ikke lagret. Nettstedet kan spørre igjen.',
  pl: 'To żądanie już nie czeka na odpowiedź, więc twój wybór nie został zapisany. Strona może zapytać ponownie.',
  pt: 'Este pedido já não está pendente, por isso a sua escolha não foi guardada. O site pode voltar a perguntar.',
  ro: 'Această solicitare nu mai este în așteptare, așa că alegerea dvs. nu a fost salvată. Site-ul poate întreba din nou.',
  ru: 'Этот запрос больше не ожидает ответа, поэтому ваш выбор не сохранён. Сайт может запросить снова.',
  sk: 'Táto požiadavka už nečaká na vybavenie, preto vaša voľba nebola uložená. Stránka sa môže opýtať znova.',
  sl: 'Ta zahteva ne čaka več, zato vaša izbira ni bila shranjena. Spletno mesto lahko vpraša znova.',
  sv: 'Den här begäran väntar inte längre, så ditt val sparades inte. Webbplatsen kan fråga igen.',
  sw: 'Ombi hili halisubiri tena, kwa hiyo chaguo lako halikuhifadhiwa. Tovuti inaweza kuuliza tena.',
  ta: 'இந்தக் கோரிக்கை இனி நிலுவையில் இல்லை, எனவே உங்கள் தேர்வு சேமிக்கப்படவில்லை. தளம் மீண்டும் கேட்கலாம்.',
  te: 'ఈ అభ్యర్థన ఇక పెండింగ్‌లో లేదు, కాబట్టి మీ ఎంపిక సేవ్ కాలేదు. సైట్ మళ్లీ అడగవచ్చు.',
  th: 'คำขอนี้ไม่ได้รอการตอบอีกต่อไป จึงไม่ได้บันทึกตัวเลือกของคุณ ไซต์สามารถขอใหม่ได้',
  tr: 'Bu istek artık beklemede değil, bu yüzden seçiminiz kaydedilmedi. Site yeniden sorabilir.',
  uk: 'Цей запит більше не очікує відповіді, тому ваш вибір не збережено. Сайт може запитати знову.',
  ur: 'یہ درخواست اب زیرِ التوا نہیں ہے، اس لیے آپ کا انتخاب محفوظ نہیں ہوا۔ سائٹ دوبارہ پوچھ سکتی ہے۔',
  vi: 'Yêu cầu này không còn chờ xử lý nữa, nên lựa chọn của bạn chưa được lưu. Trang web có thể hỏi lại.',
  zh_CN: '此请求已不再等待处理，因此未保存您的选择。该网站可以再次请求。',
  zh_TW: '此請求已不再等待處理，因此未儲存您的選擇。該網站可以再次請求。',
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
    promptNoLongerPending: { message: text },
  });
  fs.writeFileSync(f, JSON.stringify(j, null, 2) + '\n', 'utf8');
}
if (problems.length) {
  console.error(problems.join('\n'));
  process.exitCode = 1;
} else {
  console.log('Updated the prompt not-applied string in all locale files.');
}
