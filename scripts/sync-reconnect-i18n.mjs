/**
 * One-off / maintenance: merge the reconnect strings (#11) into all locale files.
 * Run: node scripts/sync-reconnect-i18n.mjs
 *
 * Rewrites `reconnectionFailedMessage` (it used to blame the bunker for revoking access,
 * which is rarely the cause) and inserts `reconnect` and `reconnectAutoRetry` right after it.
 * Each locale keeps its own form of address and its existing term for "signer".
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const localesRoot = path.join(__dirname, '../public/_locales');

/** The changed key; the new keys are inserted right after it. */
const ANCHOR_KEY = 'reconnectionFailedMessage';

/** @type {Record<string, { failed: string; reconnect: string; autoRetry: string }>} */
const T = {
  en: {
    failed: 'Could not reach your signer. Check your connection and relays, then try again.',
    reconnect: 'Reconnect',
    autoRetry: 'Trying again automatically in $1 s',
  },
  ar: {
    failed: 'تعذّر الوصول إلى موقّعك. تحقّق من اتصالك والمرحّلات، ثم حاول مجددًا.',
    reconnect: 'إعادة الاتصال',
    autoRetry: 'إعادة المحاولة تلقائيًا خلال $1 ث',
  },
  bg: {
    failed:
      'Подписващият не е достъпен. Проверете връзката и релетата си, след което опитайте отново.',
    reconnect: 'Свържи отново',
    autoRetry: 'Автоматичен нов опит след $1 с',
  },
  bn: {
    failed: 'আপনার সাইনারে পৌঁছানো যায়নি। আপনার সংযোগ ও রিলে পরীক্ষা করে আবার চেষ্টা করুন।',
    reconnect: 'পুনরায় সংযোগ করুন',
    autoRetry: '$1 সেকেন্ড পরে স্বয়ংক্রিয়ভাবে আবার চেষ্টা করা হবে',
  },
  cs: {
    failed: 'Váš podepisovatel není dostupný. Zkontrolujte připojení a relé a zkuste to znovu.',
    reconnect: 'Znovu připojit',
    autoRetry: 'Automatický další pokus za $1 s',
  },
  da: {
    failed: 'Din underskriver kunne ikke nås. Tjek din forbindelse og dine relæer, og prøv igen.',
    reconnect: 'Forbind igen',
    autoRetry: 'Prøver automatisk igen om $1 s',
  },
  de: {
    failed:
      'Ihr Signer ist nicht erreichbar. Prüfen Sie Ihre Verbindung und die Relays und versuchen Sie es erneut.',
    reconnect: 'Erneut verbinden',
    autoRetry: 'Automatischer neuer Versuch in $1 s',
  },
  el: {
    failed:
      'Δεν ήταν δυνατή η επικοινωνία με τον υπογράφοντά σας. Ελέγξτε τη σύνδεσή σας και τους αναμεταδότες και δοκιμάστε ξανά.',
    reconnect: 'Επανασύνδεση',
    autoRetry: 'Αυτόματη νέα προσπάθεια σε $1 δ',
  },
  es: {
    failed:
      'No se pudo contactar con tu firmante. Comprueba tu conexión y los relés, y vuelve a intentarlo.',
    reconnect: 'Reconectar',
    autoRetry: 'Reintento automático en $1 s',
  },
  et: {
    failed:
      'Allkirjastajaga ei õnnestunud ühendust saada. Kontrolli ühendust ja releesid ning proovi uuesti.',
    reconnect: 'Ühenda uuesti',
    autoRetry: 'Automaatne uus katse $1 s pärast',
  },
  fa: {
    failed: 'دسترسی به امضاکننده شما ممکن نشد. اتصال و رله‌ها را بررسی کنید و دوباره تلاش کنید.',
    reconnect: 'اتصال مجدد',
    autoRetry: 'تلاش خودکار دوباره تا $1 ثانیه دیگر',
  },
  fi: {
    failed: 'Allekirjoittajaan ei saatu yhteyttä. Tarkista yhteys ja releet ja yritä uudelleen.',
    reconnect: 'Yhdistä uudelleen',
    autoRetry: 'Yritetään automaattisesti uudelleen $1 s kuluttua',
  },
  fr: {
    failed:
      'Impossible de joindre votre signataire. Vérifiez votre connexion et vos relais, puis réessayez.',
    reconnect: 'Se reconnecter',
    autoRetry: 'Nouvelle tentative automatique dans $1 s',
  },
  he: {
    failed: 'לא ניתן להגיע לחותם שלך. בדוק את החיבור ואת הממסרים ונסה שוב.',
    reconnect: 'התחבר מחדש',
    autoRetry: 'ניסיון חוזר אוטומטי בעוד $1 שנ׳',
  },
  hi: {
    failed: 'आपके साइनर तक नहीं पहुँचा जा सका। अपना कनेक्शन और रिले जाँचें, फिर दोबारा कोशिश करें।',
    reconnect: 'फिर से कनेक्ट करें',
    autoRetry: '$1 सेकंड में अपने-आप फिर से कोशिश होगी',
  },
  hr: {
    failed: 'Vaš potpisnik nije dostupan. Provjerite vezu i releje pa pokušajte ponovo.',
    reconnect: 'Ponovno spoji',
    autoRetry: 'Automatski novi pokušaj za $1 s',
  },
  hu: {
    failed: 'Az aláíró nem érhető el. Ellenőrizze a kapcsolatot és a reléket, majd próbálja újra.',
    reconnect: 'Újracsatlakozás',
    autoRetry: 'Automatikus újrapróbálkozás $1 mp múlva',
  },
  id: {
    failed:
      'Penanda tangan Anda tidak dapat dijangkau. Periksa koneksi dan relay Anda, lalu coba lagi.',
    reconnect: 'Hubungkan ulang',
    autoRetry: 'Mencoba lagi otomatis dalam $1 dtk',
  },
  is: {
    failed:
      'Ekki náðist í undirritarann þinn. Athugaðu tenginguna og endurvarpana og reyndu aftur.',
    reconnect: 'Tengjast aftur',
    autoRetry: 'Reynir sjálfkrafa aftur eftir $1 sek.',
  },
  it: {
    failed:
      'Impossibile raggiungere il tuo firmatario. Controlla la connessione e i relay, poi riprova.',
    reconnect: 'Riconnetti',
    autoRetry: 'Nuovo tentativo automatico tra $1 s',
  },
  ja: {
    failed: '署名者に接続できませんでした。接続とリレーを確認してから、もう一度お試しください。',
    reconnect: '再接続',
    autoRetry: '$1 秒後に自動で再試行します',
  },
  ko: {
    failed: '서명자에 연결할 수 없습니다. 연결 상태와 릴레이를 확인한 후 다시 시도하세요.',
    reconnect: '다시 연결',
    autoRetry: '$1초 후 자동으로 다시 시도합니다',
  },
  lt: {
    failed:
      'Nepavyko pasiekti jūsų pasirašytojo. Patikrinkite ryšį ir retransliatorius, tada bandykite dar kartą.',
    reconnect: 'Prisijungti iš naujo',
    autoRetry: 'Automatiškai bandoma iš naujo po $1 s',
  },
  lv: {
    failed:
      'Neizdevās sasniegt jūsu parakstītāju. Pārbaudiet savienojumu un relejus, pēc tam mēģiniet vēlreiz.',
    reconnect: 'Savienot vēlreiz',
    autoRetry: 'Automātisks atkārtots mēģinājums pēc $1 s',
  },
  mr: {
    failed: 'तुमच्या सायनरपर्यंत पोहोचता आले नाही. तुमचे कनेक्शन आणि रिले तपासा, मग पुन्हा प्रयत्न करा.',
    reconnect: 'पुन्हा कनेक्ट करा',
    autoRetry: '$1 सेकंदांत आपोआप पुन्हा प्रयत्न केला जाईल',
  },
  nl: {
    failed:
      'Uw ondertekenaar is niet bereikbaar. Controleer uw verbinding en relays en probeer het opnieuw.',
    reconnect: 'Opnieuw verbinden',
    autoRetry: 'Automatisch opnieuw proberen over $1 s',
  },
  no: {
    failed: 'Signereren kunne ikke nås. Sjekk tilkoblingen og reléene, og prøv igjen.',
    reconnect: 'Koble til igjen',
    autoRetry: 'Prøver automatisk igjen om $1 s',
  },
  pl: {
    failed:
      'Nie udało się połączyć z podpisującym. Sprawdź połączenie i przekaźniki, a następnie spróbuj ponownie.',
    reconnect: 'Połącz ponownie',
    autoRetry: 'Automatyczna ponowna próba za $1 s',
  },
  pt: {
    failed:
      'Não foi possível contactar o seu assinador. Verifique a conexão e os relays e tente novamente.',
    reconnect: 'Reconectar',
    autoRetry: 'Nova tentativa automática em $1 s',
  },
  ro: {
    failed:
      'Semnatarul dvs. nu poate fi contactat. Verificați conexiunea și releele, apoi încercați din nou.',
    reconnect: 'Reconectare',
    autoRetry: 'Reîncercare automată în $1 s',
  },
  ru: {
    failed:
      'Не удалось связаться с вашим подписантом. Проверьте подключение и реле, затем повторите попытку.',
    reconnect: 'Переподключиться',
    autoRetry: 'Автоматическая повторная попытка через $1 с',
  },
  sk: {
    failed: 'Váš podpisovač nie je dostupný. Skontrolujte pripojenie a relé a skúste to znova.',
    reconnect: 'Znova pripojiť',
    autoRetry: 'Automatický ďalší pokus o $1 s',
  },
  sl: {
    failed:
      'Vašega podpisnika ni mogoče doseči. Preverite povezavo in releje, nato poskusite znova.',
    reconnect: 'Znova poveži',
    autoRetry: 'Samodejni ponovni poskus čez $1 s',
  },
  sv: {
    failed:
      'Det gick inte att nå din signerare. Kontrollera anslutningen och reläerna och försök igen.',
    reconnect: 'Anslut igen',
    autoRetry: 'Försöker automatiskt igen om $1 s',
  },
  sw: {
    failed:
      'Haikuwezekana kufikia kitia sahihi chako. Angalia muunganisho wako na relay, kisha ujaribu tena.',
    reconnect: 'Unganisha tena',
    autoRetry: 'Itajaribu tena kiotomatiki baada ya sekunde $1',
  },
  ta: {
    failed:
      'உங்கள் கையொப்பமிடுபவரை அணுக முடியவில்லை. உங்கள் இணைப்பையும் ரிலேக்களையும் சரிபார்த்து, மீண்டும் முயற்சிக்கவும்.',
    reconnect: 'மீண்டும் இணை',
    autoRetry: '$1 வினாடிகளில் தானாக மீண்டும் முயற்சிக்கும்',
  },
  te: {
    failed: 'మీ సైనర్‌ను చేరుకోలేకపోయాము. మీ కనెక్షన్ మరియు రిలేలను తనిఖీ చేసి, మళ్ళీ ప్రయత్నించండి.',
    reconnect: 'మళ్ళీ కనెక్ట్ చేయి',
    autoRetry: '$1 సెకన్లలో ఆటోమేటిక్‌గా మళ్ళీ ప్రయత్నిస్తుంది',
  },
  th: {
    failed: 'ไม่สามารถติดต่อผู้ลงนามของคุณได้ ตรวจสอบการเชื่อมต่อและรีเลย์ แล้วลองอีกครั้ง',
    reconnect: 'เชื่อมต่อใหม่',
    autoRetry: 'จะลองใหม่อัตโนมัติใน $1 วินาที',
  },
  tr: {
    failed: 'İmzalayıcınıza ulaşılamadı. Bağlantınızı ve röleleri kontrol edip tekrar deneyin.',
    reconnect: 'Yeniden bağlan',
    autoRetry: '$1 sn içinde otomatik olarak yeniden denenecek',
  },
  uk: {
    failed:
      "Не вдалося зв'язатися з вашим підписантом. Перевірте підключення та реле, потім спробуйте ще раз.",
    reconnect: 'Перепідключитися',
    autoRetry: 'Автоматична повторна спроба через $1 с',
  },
  ur: {
    failed: 'آپ کے سائنر تک رسائی نہیں ہو سکی۔ اپنا کنکشن اور ریلے چیک کریں، پھر دوبارہ کوشش کریں۔',
    reconnect: 'دوبارہ کنیکٹ کریں',
    autoRetry: '$1 سیکنڈ میں خودکار طور پر دوبارہ کوشش ہوگی',
  },
  vi: {
    failed:
      'Không thể liên lạc với người ký của bạn. Hãy kiểm tra kết nối và các relay, rồi thử lại.',
    reconnect: 'Kết nối lại',
    autoRetry: 'Tự động thử lại sau $1 giây',
  },
  zh_CN: {
    failed: '无法连接到您的签名器。请检查网络连接和中继，然后重试。',
    reconnect: '重新连接',
    autoRetry: '$1 秒后自动重试',
  },
  zh_TW: {
    failed: '無法連線到您的簽署者。請檢查網路連線與中繼站，然後再試一次。',
    reconnect: '重新連線',
    autoRetry: '$1 秒後自動重試',
  },
};

/** Insert new entries right after ANCHOR_KEY, preserving the order of everything else. */
function withInsertedKeys(json, entries) {
  const out = {};
  const added = new Set(Object.keys(entries));
  for (const [key, value] of Object.entries(json)) {
    if (added.has(key)) continue; // re-inserted at the anchor below
    out[key] = value;
    if (key === ANCHOR_KEY) Object.assign(out, entries);
  }
  // Anchor missing (shouldn't happen): fall back to appending.
  for (const [key, value] of Object.entries(entries)) if (!(key in out)) out[key] = value;
  return out;
}

const missing = [];
for (const dir of fs.readdirSync(localesRoot)) {
  const f = path.join(localesRoot, dir, 'messages.json');
  if (!fs.statSync(path.join(localesRoot, dir)).isDirectory() || !fs.existsSync(f)) continue;
  const t = T[dir];
  if (!t) {
    missing.push(dir);
    continue;
  }
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));
  j[ANCHOR_KEY] = { message: t.failed };
  const entries = {
    reconnect: { message: t.reconnect },
    reconnectAutoRetry: { message: t.autoRetry },
  };
  fs.writeFileSync(f, JSON.stringify(withInsertedKeys(j, entries), null, 2) + '\n', 'utf8');
}

if (missing.length) {
  console.error(`No reconnect strings for: ${missing.join(', ')}`);
  process.exitCode = 1;
} else {
  console.log('Updated reconnect strings in all locale files.');
}
