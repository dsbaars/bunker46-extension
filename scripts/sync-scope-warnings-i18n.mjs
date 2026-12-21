/**
 * One-off / maintenance: strings for future-dated events and for decrypting the user's own
 * data (a separate permission scope). Run: node scripts/sync-scope-warnings-i18n.mjs
 *
 * Inserts `promptFutureDatedWarning` ($1 = the date) and `promptDecryptSelfWarning` after
 * `promptKindWarningEverywhere`, and `method_nip04_decrypt_self` / `method_nip44_decrypt_self`
 * after `method_nip44_decrypt`. The method labels are each locale's existing label plus its
 * phrase for "your own data". Each locale keeps its own form of address.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const localesRoot = path.join(__dirname, '../public/_locales');

/** @type {Record<string, { future: string; self: string; own: string }>} */
const T = {
  en: {
    future:
      'This event is dated $1, in the future. Until then it can override later updates of the same kind, such as a newer profile, follow list or relay list.',
    self: 'This decrypts data you encrypted for yourself, such as private lists, drafts or a wallet. It is approved separately from messages with others.',
    own: 'your own data',
  },
  ar: {
    future:
      'هذا الحدث مؤرَّخ بتاريخ $1 في المستقبل. وحتى ذلك الحين يمكنه أن يحلّ محلّ التحديثات اللاحقة من النوع نفسه، مثل ملف شخصي أو قائمة متابعة أو قائمة مرحّلات أحدث.',
    self: 'يفكّ هذا تشفير بيانات شفّرتها لنفسك، مثل القوائم الخاصة أو المسودات أو المحفظة. وتتم الموافقة عليه بشكل منفصل عن الرسائل مع الآخرين.',
    own: 'بياناتك الخاصة',
  },
  bg: {
    future:
      'Това събитие е с дата $1, в бъдещето. Дотогава то може да измести по-късни промени от същия вид, като по-нов профил, списък със следвани или списък с релета.',
    self: 'Така се дешифрират данни, които сте шифровали за себе си, като лични списъци, чернови или портфейл. Това се одобрява отделно от съобщенията с други хора.',
    own: 'вашите собствени данни',
  },
  bn: {
    future:
      'এই ইভেন্টের তারিখ $1, যা ভবিষ্যতে। ততদিন পর্যন্ত এটি একই ধরনের পরবর্তী আপডেটকে সরিয়ে দিতে পারে, যেমন নতুন প্রোফাইল, ফলো তালিকা বা রিলে তালিকা।',
    self: 'এটি এমন ডেটা ডিক্রিপ্ট করে যা আপনি নিজের জন্য এনক্রিপ্ট করেছেন, যেমন ব্যক্তিগত তালিকা, খসড়া বা ওয়ালেট। অন্যদের সঙ্গে বার্তার থেকে এটি আলাদাভাবে অনুমোদিত হয়।',
    own: 'আপনার নিজের ডেটা',
  },
  cs: {
    future:
      'Tato událost je datována $1, tedy v budoucnosti. Do té doby může nahradit pozdější změny stejného typu, například novější profil, seznam sledovaných nebo seznam relé.',
    self: 'Tím se dešifrují data, která jste zašifrovali sami pro sebe, například soukromé seznamy, koncepty nebo peněženka. Schvaluje se to zvlášť, odděleně od zpráv s ostatními.',
    own: 'vaše vlastní data',
  },
  da: {
    future:
      'Denne hændelse er dateret $1, altså i fremtiden. Indtil da kan den fortrænge senere opdateringer af samme type, f.eks. en nyere profil, følgeliste eller relæliste.',
    self: 'Dette dekrypterer data, du har krypteret til dig selv, f.eks. private lister, kladder eller en wallet. Det godkendes separat fra beskeder med andre.',
    own: 'dine egne data',
  },
  de: {
    future:
      'Dieses Event ist auf den $1 datiert, also in der Zukunft. Bis dahin kann es spätere Änderungen derselben Art verdrängen, etwa ein neueres Profil, eine neuere Follow-Liste oder Relay-Liste.',
    self: 'Damit werden Daten entschlüsselt, die Sie für sich selbst verschlüsselt haben, etwa private Listen, Entwürfe oder ein Wallet. Dafür wird getrennt von Nachrichten mit anderen zugestimmt.',
    own: 'Ihre eigenen Daten',
  },
  el: {
    future:
      'Αυτό το συμβάν έχει ημερομηνία $1, στο μέλλον. Μέχρι τότε μπορεί να αντικαταστήσει μεταγενέστερες ενημερώσεις του ίδιου τύπου, όπως νεότερο προφίλ, λίστα ακολουθούμενων ή λίστα αναμεταδοτών.',
    self: 'Αυτό αποκρυπτογραφεί δεδομένα που κρυπτογραφήσατε για τον εαυτό σας, όπως ιδιωτικές λίστες, πρόχειρα ή ένα πορτοφόλι. Εγκρίνεται ξεχωριστά από τα μηνύματα με άλλους.',
    own: 'τα δικά σας δεδομένα',
  },
  es: {
    future:
      'Este evento tiene fecha del $1, en el futuro. Hasta entonces puede reemplazar actualizaciones posteriores del mismo tipo, como un perfil, una lista de seguidos o una lista de relés más recientes.',
    self: 'Esto descifra datos que cifraste para ti mismo, como listas privadas, borradores o un monedero. Se aprueba por separado de los mensajes con otras personas.',
    own: 'tus propios datos',
  },
  et: {
    future:
      'See sündmus on dateeritud $1, tulevikku. Seni võib see tõrjuda sama tüüpi hilisemaid uuendusi, näiteks uuemat profiili, jälgitavate loendit või releede loendit.',
    self: 'See dekrüpteerib andmeid, mille oled endale krüpteerinud, näiteks privaatseid loendeid, mustandeid või rahakotti. Selleks antakse luba eraldi, teistega vahetatud sõnumitest lahus.',
    own: 'sinu enda andmed',
  },
  fa: {
    future:
      'تاریخ این رویداد $1 است، یعنی در آینده. تا آن زمان می‌تواند جای به‌روزرسانی‌های بعدی از همین نوع را بگیرد، مانند نمایه، فهرست دنبال‌شده‌ها یا فهرست رله‌های جدیدتر.',
    self: 'این کار داده‌هایی را رمزگشایی می‌کند که برای خودتان رمزگذاری کرده‌اید، مانند فهرست‌های خصوصی، پیش‌نویس‌ها یا کیف پول. این مجوز جدا از پیام‌ها با دیگران داده می‌شود.',
    own: 'داده‌های خودتان',
  },
  fi: {
    future:
      'Tämän tapahtuman päiväys on $1, eli tulevaisuudessa. Siihen asti se voi syrjäyttää saman tyypin myöhemmät päivitykset, kuten uudemman profiilin, seurattujen listan tai releelistan.',
    self: 'Tämä purkaa salauksen tiedoista, jotka olet salannut itsellesi, kuten yksityisistä listoista, luonnoksista tai lompakosta. Se hyväksytään erikseen, erillään muiden kanssa vaihdetuista viesteistä.',
    own: 'omat tietosi',
  },
  fr: {
    future:
      "Cet événement est daté du $1, dans le futur. D'ici là, il peut remplacer les mises à jour ultérieures du même type, comme un profil, une liste d'abonnements ou une liste de relais plus récents.",
    self: "Ceci déchiffre des données que vous avez chiffrées pour vous-même, comme des listes privées, des brouillons ou un portefeuille. Cela s'approuve séparément des messages échangés avec d'autres.",
    own: 'vos propres données',
  },
  he: {
    future:
      'האירוע הזה מתוארך ל-$1, בעתיד. עד אז הוא עלול לדחוק עדכונים מאוחרים יותר מאותו סוג, כמו פרופיל, רשימת נעקבים או רשימת ממסרים חדשים יותר.',
    self: 'פעולה זו מפענחת נתונים שהצפנת לעצמך, כמו רשימות פרטיות, טיוטות או ארנק. האישור לכך ניתן בנפרד מהודעות עם אחרים.',
    own: 'הנתונים שלך',
  },
  hi: {
    future:
      'इस इवेंट की तारीख $1 है, जो भविष्य में है। तब तक यह उसी प्रकार के बाद के अपडेट की जगह ले सकता है, जैसे नई प्रोफ़ाइल, फ़ॉलो सूची या रिले सूची।',
    self: 'यह उस डेटा को डिक्रिप्ट करता है जिसे आपने अपने लिए एन्क्रिप्ट किया है, जैसे निजी सूचियाँ, ड्राफ़्ट या वॉलेट। इसकी मंज़ूरी दूसरों के साथ संदेशों से अलग दी जाती है।',
    own: 'आपका अपना डेटा',
  },
  hr: {
    future:
      'Ovaj događaj ima datum $1, u budućnosti. Do tada može istisnuti kasnije promjene iste vrste, poput novijeg profila, popisa praćenih ili popisa releja.',
    self: 'Time se dešifriraju podaci koje ste šifrirali za sebe, poput privatnih popisa, skica ili novčanika. To se odobrava zasebno, odvojeno od poruka s drugima.',
    own: 'vaši vlastiti podaci',
  },
  hu: {
    future:
      'Ennek az eseménynek a dátuma $1, vagyis a jövőben van. Addig kiszoríthatja az azonos típusú későbbi frissítéseket, például egy újabb profilt, követettlistát vagy relélistát.',
    self: 'Ez olyan adatokat fejt vissza, amelyeket saját magának titkosított, például privát listákat, piszkozatokat vagy pénztárcát. Ezt a másokkal folytatott üzenetektől külön kell jóváhagyni.',
    own: 'saját adatai',
  },
  id: {
    future:
      'Peristiwa ini bertanggal $1, di masa depan. Sampai saat itu peristiwa ini dapat menggantikan pembaruan berikutnya dari jenis yang sama, seperti profil, daftar ikuti, atau daftar relay yang lebih baru.',
    self: 'Ini mendekripsi data yang Anda enkripsi untuk diri sendiri, seperti daftar pribadi, draf, atau dompet. Persetujuannya terpisah dari pesan dengan orang lain.',
    own: 'data Anda sendiri',
  },
  is: {
    future:
      'Þessi atburður er dagsettur $1, í framtíðinni. Þangað til getur hann ýtt út síðari uppfærslum af sömu tegund, svo sem nýrri prófíl, lista yfir þá sem þú fylgir eða endurvarpalista.',
    self: 'Þetta afkóðar gögn sem þú dulkóðaðir fyrir sjálfan þig, svo sem einkalista, drög eða veski. Þetta er samþykkt sérstaklega, aðskilið frá skilaboðum við aðra.',
    own: 'þín eigin gögn',
  },
  it: {
    future:
      'Questo evento è datato $1, nel futuro. Fino ad allora può sostituire aggiornamenti successivi dello stesso tipo, come un profilo, un elenco di seguiti o un elenco di relay più recenti.',
    self: 'Questo decifra dati che hai cifrato per te stesso, come elenchi privati, bozze o un portafoglio. Si approva separatamente dai messaggi con altre persone.',
    own: 'i tuoi dati',
  },
  ja: {
    future:
      'このイベントの日付は $1 で、未来の日時です。その日まで、新しいプロフィール、フォローリスト、リレーリストなど、同じ種類の後の更新に優先する可能性があります。',
    self: 'これは、プライベートリスト、下書き、ウォレットなど、自分自身のために暗号化したデータを復号します。他の人とのメッセージとは別に承認されます。',
    own: '自分のデータ',
  },
  ko: {
    future:
      '이 이벤트의 날짜는 $1(미래)입니다. 그때까지 최신 프로필, 팔로우 목록, 릴레이 목록 등 같은 종류의 이후 업데이트보다 우선할 수 있습니다.',
    self: '비공개 목록, 초안, 지갑처럼 자신을 위해 암호화한 데이터를 복호화합니다. 다른 사람과의 메시지와는 별도로 승인됩니다.',
    own: '내 데이터',
  },
  lt: {
    future:
      'Šio įvykio data – $1, ateityje. Iki tol jis gali nustumti vėlesnius to paties tipo atnaujinimus, pvz., naujesnį profilį, sekamų sąrašą ar retransliatorių sąrašą.',
    self: 'Taip iššifruojami duomenys, kuriuos užšifravote sau, pvz., privatūs sąrašai, juodraščiai ar piniginė. Tam pritariama atskirai nuo žinučių su kitais.',
    own: 'jūsų pačių duomenys',
  },
  lv: {
    future:
      'Šī notikuma datums ir $1, nākotnē. Līdz tam tas var izspiest vēlākus tā paša veida atjauninājumus, piemēram, jaunāku profilu, sekoto sarakstu vai releju sarakstu.',
    self: 'Tādējādi tiek atšifrēti dati, ko esat šifrējis sev, piemēram, privāti saraksti, melnraksti vai maks. Tam piekrīt atsevišķi no ziņām ar citiem.',
    own: 'jūsu pašu dati',
  },
  mr: {
    future:
      'या इव्हेंटची तारीख $1 आहे, जी भविष्यात आहे. तोपर्यंत ते त्याच प्रकारच्या नंतरच्या अपडेट्सची जागा घेऊ शकते, जसे की नवीन प्रोफाइल, फॉलो यादी किंवा रिले यादी.',
    self: 'हे तुम्ही स्वतःसाठी एन्क्रिप्ट केलेला डेटा डिक्रिप्ट करते, जसे की खाजगी याद्या, मसुदे किंवा वॉलेट. याला इतरांसोबतच्या संदेशांपासून वेगळी मंजुरी दिली जाते.',
    own: 'तुमचा स्वतःचा डेटा',
  },
  nl: {
    future:
      'Dit event is gedateerd op $1, in de toekomst. Tot die datum kan het latere wijzigingen van hetzelfde type verdringen, zoals een nieuwer profiel, een nieuwere volglijst of relaylijst.',
    self: 'Hiermee ontsleutelt u gegevens die u voor uzelf hebt versleuteld, zoals privélijsten, concepten of een wallet. Hiervoor geeft u apart toestemming, los van berichten met anderen.',
    own: 'uw eigen gegevens',
  },
  no: {
    future:
      'Denne hendelsen er datert $1, altså i fremtiden. Inntil da kan den fortrenge senere oppdateringer av samme type, for eksempel en nyere profil, følgeliste eller reléliste.',
    self: 'Dette dekrypterer data du har kryptert for deg selv, for eksempel private lister, utkast eller en lommebok. Det godkjennes separat fra meldinger med andre.',
    own: 'dine egne data',
  },
  pl: {
    future:
      'To zdarzenie ma datę $1, czyli w przyszłości. Do tego czasu może wypierać późniejsze aktualizacje tego samego typu, np. nowszy profil, listę obserwowanych lub listę przekaźników.',
    self: 'To odszyfrowuje dane zaszyfrowane przez ciebie dla siebie, np. listy prywatne, szkice lub portfel. Zgoda na to jest udzielana osobno, niezależnie od wiadomości z innymi.',
    own: 'twoje własne dane',
  },
  pt: {
    future:
      'Este evento tem a data de $1, no futuro. Até lá pode substituir atualizações posteriores do mesmo tipo, como um perfil, uma lista de seguidos ou uma lista de relays mais recentes.',
    self: 'Isto desencripta dados que encriptou para si próprio, como listas privadas, rascunhos ou uma carteira. É aprovado separadamente das mensagens com outras pessoas.',
    own: 'os seus próprios dados',
  },
  ro: {
    future:
      'Acest eveniment are data $1, în viitor. Până atunci poate înlocui actualizări ulterioare de același tip, cum ar fi un profil, o listă de persoane urmărite sau o listă de relee mai noi.',
    self: 'Aceasta decriptează date pe care le-ați criptat pentru dvs., cum ar fi liste private, ciorne sau un portofel. Se aprobă separat de mesajele cu alte persoane.',
    own: 'datele dvs. proprii',
  },
  ru: {
    future:
      'Это событие датировано $1, то есть будущим. До этой даты оно может вытеснять более поздние обновления того же типа, например более новый профиль, список подписок или список реле.',
    self: 'Это расшифровывает данные, которые вы зашифровали для себя, например личные списки, черновики или кошелёк. Разрешение на это даётся отдельно от сообщений с другими.',
    own: 'ваши собственные данные',
  },
  sk: {
    future:
      'Táto udalosť má dátum $1, teda v budúcnosti. Dovtedy môže vytlačiť neskoršie zmeny rovnakého typu, napríklad novší profil, zoznam sledovaných alebo zoznam relé.',
    self: 'Tým sa dešifrujú údaje, ktoré ste zašifrovali sami pre seba, napríklad súkromné zoznamy, koncepty alebo peňaženka. Schvaľuje sa to samostatne, oddelene od správ s ostatnými.',
    own: 'vaše vlastné údaje',
  },
  sl: {
    future:
      'Ta dogodek ima datum $1, v prihodnosti. Do takrat lahko izpodrine poznejše posodobitve iste vrste, na primer novejši profil, seznam sledenih ali seznam relejev.',
    self: 'S tem se dešifrirajo podatki, ki ste jih šifrirali zase, na primer zasebni seznami, osnutki ali denarnica. To se odobri posebej, ločeno od sporočil z drugimi.',
    own: 'vaši lastni podatki',
  },
  sv: {
    future:
      'Den här händelsen är daterad $1, alltså i framtiden. Fram till dess kan den tränga undan senare uppdateringar av samma typ, till exempel en nyare profil, följlista eller relälista.',
    self: 'Det här dekrypterar data som du har krypterat åt dig själv, till exempel privata listor, utkast eller en plånbok. Det godkänns separat från meddelanden med andra.',
    own: 'dina egna data',
  },
  sw: {
    future:
      'Tukio hili lina tarehe $1, siku zijazo. Hadi wakati huo linaweza kuchukua nafasi ya masasisho ya baadaye ya aina hiyo hiyo, kama wasifu, orodha ya unaowafuata au orodha ya relay mpya zaidi.',
    self: 'Hii inasimbua data uliyosimba kwa ajili yako mwenyewe, kama orodha za faragha, rasimu au pochi. Inaidhinishwa kando na ujumbe na watu wengine.',
    own: 'data yako mwenyewe',
  },
  ta: {
    future:
      'இந்த நிகழ்வின் தேதி $1, அது எதிர்காலத்தில் உள்ளது. அதுவரை இது அதே வகையின் பிந்தைய புதுப்பிப்புகளுக்குப் பதிலாக இருக்கக்கூடும், எடுத்துக்காட்டாக புதிய சுயவிவரம், நீங்கள் பின்தொடர்பவர்கள் பட்டியல் அல்லது ரிலே பட்டியல்.',
    self: 'இது நீங்களே உங்களுக்காக என்க்ரிப்ட் செய்த தரவை டீக்ரிப்ட் செய்கிறது, எடுத்துக்காட்டாக தனிப்பட்ட பட்டியல்கள், வரைவுகள் அல்லது வாலெட். இதற்கான ஒப்புதல் மற்றவர்களுடனான செய்திகளிலிருந்து தனியாக வழங்கப்படுகிறது.',
    own: 'உங்கள் சொந்த தரவு',
  },
  te: {
    future:
      'ఈ ఈవెంట్ తేదీ $1, అంటే భవిష్యత్తులో ఉంది. అప్పటివరకు ఇది అదే రకానికి చెందిన తర్వాతి అప్‌డేట్‌ల స్థానాన్ని ఆక్రమించగలదు, ఉదాహరణకు కొత్త ప్రొఫైల్, మీరు ఫాలో చేసేవారి జాబితా లేదా రిలే జాబితా.',
    self: 'ఇది మీరు మీ కోసం ఎన్‌క్రిప్ట్ చేసిన డేటాను డీక్రిప్ట్ చేస్తుంది, ఉదాహరణకు ప్రైవేట్ జాబితాలు, డ్రాఫ్ట్‌లు లేదా వాలెట్. దీనికి ఆమోదం ఇతరులతో సందేశాల నుండి విడిగా ఇవ్వబడుతుంది.',
    own: 'మీ స్వంత డేటా',
  },
  th: {
    future:
      'เหตุการณ์นี้ลงวันที่ $1 ซึ่งเป็นอนาคต จนถึงวันนั้นเหตุการณ์นี้อาจแทนที่การอัปเดตภายหลังประเภทเดียวกัน เช่น โปรไฟล์ รายชื่อที่ติดตาม หรือรายการรีเลย์ที่ใหม่กว่า',
    self: 'การดำเนินการนี้ถอดรหัสข้อมูลที่คุณเข้ารหัสไว้สำหรับตัวเอง เช่น รายการส่วนตัว ฉบับร่าง หรือวอลเล็ต การอนุมัติแยกจากข้อความที่ส่งกับผู้อื่น',
    own: 'ข้อมูลของคุณเอง',
  },
  tr: {
    future:
      'Bu olayın tarihi $1, yani gelecekte. O zamana kadar aynı türdeki sonraki güncellemelerin yerini alabilir; örneğin daha yeni bir profil, takip listesi veya röle listesi.',
    self: 'Bu, kendiniz için şifrelediğiniz verilerin şifresini çözer; örneğin özel listeler, taslaklar veya bir cüzdan. Buna başkalarıyla olan mesajlardan ayrı olarak onay verilir.',
    own: 'kendi verileriniz',
  },
  uk: {
    future:
      'Цю подію датовано $1, тобто майбутнім. До цієї дати вона може витісняти пізніші оновлення того самого типу, наприклад новіший профіль, список підписок або список реле.',
    self: 'Це розшифровує дані, які ви зашифрували для себе, наприклад приватні списки, чернетки або гаманець. Дозвіл на це надається окремо від повідомлень з іншими.',
    own: 'ваші власні дані',
  },
  ur: {
    future:
      'اس ایونٹ کی تاریخ $1 ہے، جو مستقبل میں ہے۔ تب تک یہ اسی قسم کی بعد کی اپ ڈیٹس کی جگہ لے سکتا ہے، جیسے نئی پروفائل، فالو فہرست یا ریلے فہرست۔',
    self: 'یہ اس ڈیٹا کو ڈکرپٹ کرتا ہے جو آپ نے اپنے لیے انکرپٹ کیا ہے، جیسے نجی فہرستیں، مسودے یا والیٹ۔ اس کی منظوری دوسروں کے ساتھ پیغامات سے الگ دی جاتی ہے۔',
    own: 'آپ کا اپنا ڈیٹا',
  },
  vi: {
    future:
      'Sự kiện này được ghi ngày $1, tức là trong tương lai. Cho đến lúc đó, nó có thể thay thế các cập nhật sau này cùng loại, chẳng hạn hồ sơ, danh sách theo dõi hoặc danh sách relay mới hơn.',
    self: 'Thao tác này giải mã dữ liệu bạn đã mã hóa cho chính mình, chẳng hạn danh sách riêng tư, bản nháp hoặc ví. Quyền này được cấp riêng, tách biệt với tin nhắn với người khác.',
    own: 'dữ liệu của chính bạn',
  },
  zh_CN: {
    future:
      '此事件的日期为 $1，属于未来时间。在此之前，它可能会取代同类的后续更新，例如更新的个人资料、关注列表或中继列表。',
    self: '此操作会解密您为自己加密的数据，例如私人列表、草稿或钱包。它与和他人的消息分开授权。',
    own: '您自己的数据',
  },
  zh_TW: {
    future:
      '此事件的日期為 $1，屬於未來時間。在那之前，它可能會取代同類的後續更新，例如較新的個人檔案、追蹤清單或中繼站清單。',
    self: '此操作會解密您為自己加密的資料，例如私人清單、草稿或錢包。它與和他人的訊息分開授權。',
    own: '您自己的資料',
  },
};

/** CJK locales take full-width brackets without a space. */
const FULL_WIDTH = new Set(['ja', 'zh_CN', 'zh_TW']);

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
  const t = T[dir];
  if (!t) {
    problems.push(`no strings for ${dir}`);
    continue;
  }
  if (!t.future.includes('$1')) problems.push(`${dir}: future warning lacks $1`);
  let j = JSON.parse(fs.readFileSync(f, 'utf8'));
  const label = (key) => {
    const base = j[key]?.message ?? key;
    return FULL_WIDTH.has(dir) ? `${base}（${t.own}）` : `${base} (${t.own})`;
  };
  j = withInsertedAfter(j, 'promptKindWarningEverywhere', {
    promptFutureDatedWarning: { message: t.future },
    promptDecryptSelfWarning: { message: t.self },
  });
  j = withInsertedAfter(j, 'method_nip44_decrypt', {
    method_nip04_decrypt_self: { message: label('method_nip04_decrypt') },
    method_nip44_decrypt_self: { message: label('method_nip44_decrypt') },
  });
  fs.writeFileSync(f, JSON.stringify(j, null, 2) + '\n', 'utf8');
}
if (problems.length) {
  console.error(problems.join('\n'));
  process.exitCode = 1;
} else {
  console.log('Updated scope warning strings in all locale files.');
}
