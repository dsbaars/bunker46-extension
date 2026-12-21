/**
 * One-off / maintenance: merge the permission prompt's kind warnings into all locale files.
 * Run: node scripts/sync-kind-warning-i18n.mjs
 *
 * Inserts `promptKindWarningCredential` and `promptKindWarningEverywhere` right after
 * `promptEventKind` (see lib/kinds.ts for which kinds get which warning). Each locale keeps
 * its own form of address and its existing words for "event kind" and "relay". Kind names and
 * NIP links in the prompt are protocol terms and are not translated.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const localesRoot = path.join(__dirname, '../public/_locales');

const ANCHOR_KEY = 'promptEventKind';

/** @type {Record<string, { credential: string; everywhere: string }>} */
const T = {
  en: {
    credential:
      'This kind works as a login. Approving it lets this site sign in as you wherever this kind is accepted, not only on its own relay or server.',
    everywhere:
      'This kind changes data that all your Nostr apps use, such as your profile, follows, relays, wallet or deletions. The effect is not limited to this site.',
  },
  ar: {
    credential:
      'يعمل هذا النوع كتسجيل دخول. الموافقة عليه تتيح لهذا الموقع تسجيل الدخول باسمك في أي مكان يُقبل فيه هذا النوع، وليس فقط على مرحّله أو خادمه.',
    everywhere:
      'يغيّر هذا النوع بيانات تستخدمها جميع تطبيقات Nostr لديك، مثل ملفك الشخصي ومن تتابعهم والمرحّلات والمحفظة أو عمليات الحذف. لا يقتصر الأثر على هذا الموقع.',
  },
  bg: {
    credential:
      'Този вид работи като вход. Ако го одобрите, този сайт може да влиза от ваше име навсякъде, където този вид се приема, а не само в собственото си реле или сървър.',
    everywhere:
      'Този вид променя данни, които използват всичките ви приложения за Nostr, като профила, следваните, релетата, портфейла или изтриванията. Ефектът не се ограничава до този сайт.',
  },
  bn: {
    credential:
      'এই কাইন্ড লগইনের মতো কাজ করে। অনুমোদন দিলে এই সাইট এমন যেকোনো জায়গায় আপনার হয়ে সাইন ইন করতে পারবে যেখানে এই কাইন্ড গ্রহণ করা হয়, শুধু তার নিজের রিলে বা সার্ভারে নয়।',
    everywhere:
      'এই কাইন্ড এমন ডেটা পরিবর্তন করে যা আপনার সব Nostr অ্যাপ ব্যবহার করে, যেমন আপনার প্রোফাইল, ফলো তালিকা, রিলে, ওয়ালেট বা মুছে ফেলা। এর প্রভাব শুধু এই সাইটে সীমাবদ্ধ নয়।',
  },
  cs: {
    credential:
      'Tento typ funguje jako přihlášení. Pokud jej schválíte, může se tento web přihlásit vaším jménem všude, kde je tento typ přijímán, nejen na vlastním relé nebo serveru.',
    everywhere:
      'Tento typ mění data, která používají všechny vaše aplikace Nostr, například profil, sledované účty, relé, peněženku nebo mazání. Účinek se neomezuje na tento web.',
  },
  da: {
    credential:
      'Denne type fungerer som et login. Hvis du godkender den, kan dette websted logge ind som dig overalt, hvor denne type accepteres, ikke kun på sit eget relæ eller sin egen server.',
    everywhere:
      'Denne type ændrer data, som alle dine Nostr-apps bruger, f.eks. din profil, dem du følger, relæer, wallet eller sletninger. Virkningen er ikke begrænset til dette websted.',
  },
  de: {
    credential:
      'Dieser Typ dient als Anmeldung. Wenn Sie ihn erlauben, kann sich diese Website überall dort in Ihrem Namen anmelden, wo dieser Typ akzeptiert wird, nicht nur bei ihrem eigenen Relay oder Server.',
    everywhere:
      'Dieser Typ ändert Daten, die alle Ihre Nostr-Apps nutzen, etwa Ihr Profil, Ihre Follows, Relays, Ihr Wallet oder Löschungen. Die Wirkung bleibt nicht auf diese Website beschränkt.',
  },
  el: {
    credential:
      'Αυτός ο τύπος λειτουργεί ως σύνδεση. Αν τον εγκρίνετε, αυτός ο ιστότοπος μπορεί να συνδέεται ως εσείς οπουδήποτε γίνεται δεκτός αυτός ο τύπος, όχι μόνο στον δικό του αναμεταδότη ή διακομιστή.',
    everywhere:
      'Αυτός ο τύπος αλλάζει δεδομένα που χρησιμοποιούν όλες οι εφαρμογές Nostr σας, όπως το προφίλ, όσους ακολουθείτε, τους αναμεταδότες, το πορτοφόλι ή διαγραφές. Η επίδραση δεν περιορίζεται σε αυτόν τον ιστότοπο.',
  },
  es: {
    credential:
      'Este tipo funciona como un inicio de sesión. Si lo apruebas, este sitio podrá iniciar sesión como tú en cualquier lugar que acepte este tipo, no solo en su propio relé o servidor.',
    everywhere:
      'Este tipo cambia datos que usan todas tus apps de Nostr, como tu perfil, a quién sigues, relés, monedero o eliminaciones. El efecto no se limita a este sitio.',
  },
  et: {
    credential:
      'See tüüp toimib sisselogimisena. Kui selle heaks kiidad, saab see sait sinu nimel sisse logida kõikjal, kus seda tüüpi aktsepteeritakse, mitte ainult oma releel või serveris.',
    everywhere:
      'See tüüp muudab andmeid, mida kasutavad kõik sinu Nostri rakendused, näiteks profiili, jälgitavaid, releesid, rahakotti või kustutamisi. Mõju ei piirdu selle saidiga.',
  },
  fa: {
    credential:
      'این نوع مانند ورود به حساب عمل می‌کند. با تأیید آن، این سایت می‌تواند هر جا که این نوع پذیرفته شود به نام شما وارد شود، نه فقط در رله یا سرور خودش.',
    everywhere:
      'این نوع داده‌هایی را تغییر می‌دهد که همه برنامه‌های Nostr شما از آن استفاده می‌کنند، مانند نمایه، دنبال‌شده‌ها، رله‌ها، کیف پول یا حذف‌ها. اثر آن به این سایت محدود نمی‌شود.',
  },
  fi: {
    credential:
      'Tämä tyyppi toimii kirjautumisena. Jos hyväksyt sen, tämä sivusto voi kirjautua nimissäsi kaikkialla, missä tämä tyyppi hyväksytään, ei vain omalle releelleen tai palvelimelleen.',
    everywhere:
      'Tämä tyyppi muuttaa tietoja, joita kaikki Nostr-sovelluksesi käyttävät, kuten profiilia, seurattuja, releitä, lompakkoa tai poistoja. Vaikutus ei rajoitu tähän sivustoon.',
  },
  fr: {
    credential:
      "Ce type sert de connexion. Si vous l'approuvez, ce site pourra se connecter en votre nom partout où ce type est accepté, pas seulement sur son propre relais ou serveur.",
    everywhere:
      "Ce type modifie des données utilisées par toutes vos applications Nostr, comme votre profil, vos abonnements, vos relais, votre portefeuille ou des suppressions. L'effet ne se limite pas à ce site.",
  },
  he: {
    credential:
      'סוג זה משמש כהתחברות. אישור שלו מאפשר לאתר הזה להתחבר בשמך בכל מקום שבו סוג זה מתקבל, ולא רק בממסר או בשרת שלו.',
    everywhere:
      'סוג זה משנה נתונים שכל אפליקציות ה-Nostr שלך משתמשות בהם, כמו הפרופיל, הנעקבים, הממסרים, הארנק או מחיקות. ההשפעה אינה מוגבלת לאתר הזה.',
  },
  hi: {
    credential:
      'यह प्रकार लॉगिन की तरह काम करता है। इसे मंज़ूरी देने पर यह साइट हर उस जगह आपके नाम से साइन इन कर सकती है जहाँ यह प्रकार स्वीकार किया जाता है, सिर्फ़ अपने रिले या सर्वर पर नहीं।',
    everywhere:
      'यह प्रकार ऐसा डेटा बदलता है जिसे आपके सभी Nostr ऐप इस्तेमाल करते हैं, जैसे आपकी प्रोफ़ाइल, फ़ॉलो सूची, रिले, वॉलेट या हटाए गए इवेंट। इसका असर सिर्फ़ इस साइट तक सीमित नहीं है।',
  },
  hr: {
    credential:
      'Ova vrsta služi kao prijava. Ako je odobrite, ova se stranica može prijaviti u vaše ime svugdje gdje se ova vrsta prihvaća, a ne samo na vlastitom releju ili poslužitelju.',
    everywhere:
      'Ova vrsta mijenja podatke koje koriste sve vaše Nostr aplikacije, poput profila, praćenih, releja, novčanika ili brisanja. Učinak nije ograničen na ovu stranicu.',
  },
  hu: {
    credential:
      'Ez a típus bejelentkezésként működik. Ha jóváhagyja, ez az oldal az Ön nevében bejelentkezhet mindenhol, ahol ezt a típust elfogadják, nem csak a saját relén vagy szerverén.',
    everywhere:
      'Ez a típus olyan adatokat módosít, amelyeket az összes Nostr-alkalmazása használ, például a profilját, a követettjeit, a reléket, a pénztárcát vagy a törléseket. A hatás nem korlátozódik erre az oldalra.',
  },
  id: {
    credential:
      'Jenis ini berfungsi sebagai login. Jika Anda menyetujuinya, situs ini dapat masuk atas nama Anda di mana pun jenis ini diterima, tidak hanya di relay atau servernya sendiri.',
    everywhere:
      'Jenis ini mengubah data yang digunakan semua aplikasi Nostr Anda, seperti profil, daftar ikuti, relay, dompet, atau penghapusan. Dampaknya tidak terbatas pada situs ini.',
  },
  is: {
    credential:
      'Þessi tegund virkar sem innskráning. Ef þú samþykkir hana getur þessi vefur skráð sig inn sem þú hvar sem þessi tegund er samþykkt, ekki aðeins á eigin endurvarpa eða netþjóni.',
    everywhere:
      'Þessi tegund breytir gögnum sem öll Nostr-forritin þín nota, svo sem prófíl, þeim sem þú fylgir, endurvörpum, veski eða eyðingum. Áhrifin takmarkast ekki við þennan vef.',
  },
  it: {
    credential:
      'Questo tipo funziona come un accesso. Se lo approvi, questo sito può accedere a tuo nome ovunque questo tipo sia accettato, non solo sul proprio relay o server.',
    everywhere:
      "Questo tipo modifica dati usati da tutte le tue app Nostr, come il profilo, i seguiti, i relay, il portafoglio o le eliminazioni. L'effetto non si limita a questo sito.",
  },
  ja: {
    credential:
      'この種類はログインとして機能します。承認すると、このサイトはこの種類が受け付けられるあらゆる場所であなたとしてログインできます。自身のリレーやサーバーに限りません。',
    everywhere:
      'この種類は、プロフィール、フォロー、リレー、ウォレット、削除など、すべての Nostr アプリが使うデータを変更します。影響はこのサイトだけにとどまりません。',
  },
  ko: {
    credential:
      '이 종류는 로그인으로 작동합니다. 승인하면 이 사이트는 자체 릴레이나 서버뿐 아니라 이 종류를 받아들이는 모든 곳에서 사용자로 로그인할 수 있습니다.',
    everywhere:
      '이 종류는 프로필, 팔로우, 릴레이, 지갑, 삭제 등 모든 Nostr 앱이 사용하는 데이터를 변경합니다. 영향은 이 사이트에만 국한되지 않습니다.',
  },
  lt: {
    credential:
      'Šis tipas veikia kaip prisijungimas. Jį patvirtinus, ši svetainė gali prisijungti jūsų vardu visur, kur šis tipas priimamas, ne tik savo retransliatoriuje ar serveryje.',
    everywhere:
      'Šis tipas keičia duomenis, kuriuos naudoja visos jūsų Nostr programos, pavyzdžiui, profilį, sekamus, retransliatorius, piniginę ar ištrynimus. Poveikis neapsiriboja šia svetaine.',
  },
  lv: {
    credential:
      'Šis tips darbojas kā pieteikšanās. Ja to apstiprināsiet, šī vietne varēs pieteikties jūsu vārdā visur, kur šis tips tiek pieņemts, ne tikai savā relejā vai serverī.',
    everywhere:
      'Šis tips maina datus, ko izmanto visas jūsu Nostr lietotnes, piemēram, profilu, sekotos, relejus, maku vai dzēšanu. Ietekme neaprobežojas ar šo vietni.',
  },
  mr: {
    credential:
      'हा प्रकार लॉगिनसारखा काम करतो. याला मंजुरी दिल्यास ही साइट हा प्रकार स्वीकारला जातो अशा कोणत्याही ठिकाणी तुमच्या नावाने साइन इन करू शकते, फक्त तिच्या स्वतःच्या रिले किंवा सर्व्हरवर नाही.',
    everywhere:
      'हा प्रकार तुमची सर्व Nostr ॲप्स वापरत असलेला डेटा बदलतो, जसे की तुमचे प्रोफाइल, फॉलो यादी, रिले, वॉलेट किंवा हटवणे. याचा परिणाम फक्त या साइटपुरता मर्यादित नाही.',
  },
  nl: {
    credential:
      'Dit type werkt als een login. Als u het goedkeurt, kan deze site zich namens u aanmelden overal waar dit type wordt geaccepteerd, niet alleen op de eigen relay of server.',
    everywhere:
      'Dit type wijzigt gegevens die al uw Nostr-apps gebruiken, zoals uw profiel, volglijst, relays, wallet of verwijderingen. Het effect blijft niet beperkt tot deze site.',
  },
  no: {
    credential:
      'Denne typen fungerer som en innlogging. Hvis du godkjenner den, kan dette nettstedet logge inn som deg overalt der denne typen godtas, ikke bare på sitt eget relé eller sin egen server.',
    everywhere:
      'Denne typen endrer data som alle Nostr-appene dine bruker, for eksempel profilen, de du følger, reléer, lommebok eller slettinger. Virkningen er ikke begrenset til dette nettstedet.',
  },
  pl: {
    credential:
      'Ten typ działa jak logowanie. Jeśli go zatwierdzisz, ta witryna będzie mogła logować się jako ty wszędzie, gdzie ten typ jest akceptowany, a nie tylko na własnym przekaźniku lub serwerze.',
    everywhere:
      'Ten typ zmienia dane używane przez wszystkie twoje aplikacje Nostr, np. profil, obserwowanych, przekaźniki, portfel lub usunięcia. Skutek nie ogranicza się do tej witryny.',
  },
  pt: {
    credential:
      'Este tipo funciona como um início de sessão. Se o aprovar, este site poderá iniciar sessão em seu nome em qualquer lugar que aceite este tipo, não apenas no seu próprio relay ou servidor.',
    everywhere:
      'Este tipo altera dados usados por todas as suas apps Nostr, como o seu perfil, quem segue, relays, carteira ou eliminações. O efeito não se limita a este site.',
  },
  ro: {
    credential:
      'Acest tip funcționează ca o autentificare. Dacă îl aprobați, acest site se poate autentifica în numele dvs. oriunde este acceptat acest tip, nu doar pe propriul releu sau server.',
    everywhere:
      'Acest tip modifică date folosite de toate aplicațiile dvs. Nostr, precum profilul, persoanele urmărite, releele, portofelul sau ștergerile. Efectul nu se limitează la acest site.',
  },
  ru: {
    credential:
      'Этот тип работает как вход в систему. Если вы его одобрите, этот сайт сможет входить от вашего имени везде, где принимается этот тип, а не только на своём реле или сервере.',
    everywhere:
      'Этот тип изменяет данные, которые используют все ваши приложения Nostr, например профиль, подписки, реле, кошелёк или удаления. Эффект не ограничивается этим сайтом.',
  },
  sk: {
    credential:
      'Tento typ funguje ako prihlásenie. Ak ho schválite, táto stránka sa môže prihlásiť vaším menom všade, kde sa tento typ prijíma, nielen na vlastnom relé alebo serveri.',
    everywhere:
      'Tento typ mení údaje, ktoré používajú všetky vaše aplikácie Nostr, napríklad profil, sledovaných, relé, peňaženku alebo mazanie. Účinok sa neobmedzuje na túto stránku.',
  },
  sl: {
    credential:
      'Ta vrsta deluje kot prijava. Če jo odobrite, se lahko to spletno mesto prijavi v vašem imenu povsod, kjer je ta vrsta sprejeta, ne le na lastnem releju ali strežniku.',
    everywhere:
      'Ta vrsta spreminja podatke, ki jih uporabljajo vse vaše aplikacije Nostr, na primer profil, sledene, releje, denarnico ali brisanja. Učinek ni omejen na to spletno mesto.',
  },
  sv: {
    credential:
      'Den här typen fungerar som en inloggning. Om du godkänner den kan den här webbplatsen logga in som dig överallt där typen accepteras, inte bara på sitt eget relä eller sin egen server.',
    everywhere:
      'Den här typen ändrar data som alla dina Nostr-appar använder, till exempel din profil, vilka du följer, reläer, plånbok eller raderingar. Effekten är inte begränsad till den här webbplatsen.',
  },
  sw: {
    credential:
      'Aina hii hufanya kazi kama kuingia. Ukiikubali, tovuti hii inaweza kuingia kwa niaba yako popote aina hii inapokubaliwa, si tu kwenye relay au seva yake yenyewe.',
    everywhere:
      'Aina hii hubadilisha data zinazotumiwa na programu zako zote za Nostr, kama wasifu wako, unaowafuata, relay, pochi au ufutaji. Athari yake haiishii kwenye tovuti hii tu.',
  },
  ta: {
    credential:
      'இந்த வகை உள்நுழைவாகச் செயல்படுகிறது. இதை அனுமதித்தால், இந்த வகை ஏற்கப்படும் எந்த இடத்திலும் இந்தத் தளம் உங்கள் பெயரில் உள்நுழைய முடியும், அதன் சொந்த ரிலே அல்லது சேவையகத்தில் மட்டுமல்ல.',
    everywhere:
      'இந்த வகை உங்கள் எல்லா Nostr பயன்பாடுகளும் பயன்படுத்தும் தரவை மாற்றுகிறது, எடுத்துக்காட்டாக உங்கள் சுயவிவரம், நீங்கள் பின்தொடர்பவர்கள், ரிலேக்கள், வாலெட் அல்லது நீக்கங்கள். இதன் விளைவு இந்தத் தளத்துடன் மட்டும் நின்றுவிடாது.',
  },
  te: {
    credential:
      'ఈ రకం లాగిన్‌లా పనిచేస్తుంది. దీన్ని ఆమోదిస్తే, ఈ రకం అంగీకరించబడే ఎక్కడైనా ఈ సైట్ మీ పేరుతో సైన్ ఇన్ చేయగలదు, దాని స్వంత రిలే లేదా సర్వర్‌లో మాత్రమే కాదు.',
    everywhere:
      'ఈ రకం మీ అన్ని Nostr యాప్‌లు ఉపయోగించే డేటాను మారుస్తుంది, ఉదాహరణకు మీ ప్రొఫైల్, మీరు ఫాలో చేసేవారు, రిలేలు, వాలెట్ లేదా తొలగింపులు. దీని ప్రభావం ఈ సైట్‌కే పరిమితం కాదు.',
  },
  th: {
    credential:
      'ประเภทนี้ทำหน้าที่เป็นการเข้าสู่ระบบ หากคุณอนุมัติ เว็บไซต์นี้จะเข้าสู่ระบบในนามของคุณได้ทุกที่ที่ยอมรับประเภทนี้ ไม่ใช่แค่ที่รีเลย์หรือเซิร์ฟเวอร์ของตัวเอง',
    everywhere:
      'ประเภทนี้เปลี่ยนข้อมูลที่แอป Nostr ทั้งหมดของคุณใช้ เช่น โปรไฟล์ รายชื่อที่ติดตาม รีเลย์ วอลเล็ต หรือการลบ ผลกระทบไม่ได้จำกัดอยู่แค่เว็บไซต์นี้',
  },
  tr: {
    credential:
      'Bu tür, oturum açma işlevi görür. Onaylarsanız bu site, bu türün kabul edildiği her yerde sizin adınıza oturum açabilir; yalnızca kendi rölesinde veya sunucusunda değil.',
    everywhere:
      'Bu tür, tüm Nostr uygulamalarınızın kullandığı verileri değiştirir; örneğin profiliniz, takip ettikleriniz, röleler, cüzdan veya silmeler. Etkisi bu siteyle sınırlı değildir.',
  },
  uk: {
    credential:
      'Цей тип працює як вхід. Якщо ви його схвалите, цей сайт зможе входити від вашого імені всюди, де приймається цей тип, а не лише на власному реле чи сервері.',
    everywhere:
      'Цей тип змінює дані, якими користуються всі ваші застосунки Nostr, наприклад профіль, підписки, реле, гаманець або видалення. Ефект не обмежується цим сайтом.',
  },
  ur: {
    credential:
      'یہ قسم لاگ اِن کی طرح کام کرتی ہے۔ اسے منظور کرنے پر یہ سائٹ ہر اس جگہ آپ کے نام سے سائن اِن کر سکتی ہے جہاں یہ قسم قبول کی جاتی ہے، صرف اپنے ریلے یا سرور پر نہیں۔',
    everywhere:
      'یہ قسم ایسا ڈیٹا بدلتی ہے جو آپ کی تمام Nostr ایپس استعمال کرتی ہیں، جیسے آپ کی پروفائل، فالو فہرست، ریلے، والیٹ یا ایونٹس کا حذف۔ اس کا اثر صرف اس سائٹ تک محدود نہیں۔',
  },
  vi: {
    credential:
      'Loại này hoạt động như thông tin đăng nhập. Nếu bạn chấp thuận, trang này có thể đăng nhập với danh nghĩa của bạn ở bất cứ đâu chấp nhận loại này, không chỉ trên relay hay máy chủ của chính nó.',
    everywhere:
      'Loại này thay đổi dữ liệu mà mọi ứng dụng Nostr của bạn sử dụng, chẳng hạn hồ sơ, danh sách theo dõi, relay, ví hoặc việc xóa. Tác động không chỉ giới hạn ở trang này.',
  },
  zh_CN: {
    credential:
      '此类型用作登录凭证。批准后，此网站可以在任何接受此类型的地方以您的身份登录，而不仅限于它自己的中继或服务器。',
    everywhere:
      '此类型会更改您所有 Nostr 应用都使用的数据，例如个人资料、关注列表、中继、钱包或删除操作。其影响不限于此网站。',
  },
  zh_TW: {
    credential:
      '此類型可作為登入憑證。核准後，此網站可在任何接受此類型的地方以您的身分登入，而不只限於它自己的中繼站或伺服器。',
    everywhere:
      '此類型會變更您所有 Nostr 應用程式都會使用的資料，例如個人檔案、追蹤清單、中繼站、錢包或刪除操作。其影響不限於此網站。',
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
  const entries = {
    promptKindWarningCredential: { message: t.credential },
    promptKindWarningEverywhere: { message: t.everywhere },
  };
  fs.writeFileSync(f, JSON.stringify(withInsertedKeys(j, entries), null, 2) + '\n', 'utf8');
}

if (missing.length) {
  console.error(`No kind warning strings for: ${missing.join(', ')}`);
  process.exitCode = 1;
} else {
  console.log('Updated kind warning strings in all locale files.');
}
