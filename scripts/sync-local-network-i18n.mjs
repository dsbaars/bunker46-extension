/**
 * One-off / maintenance: the setting that allows unencrypted connections (http://, ws://) to the
 * user's own network, for a Bunker46 instance or relay there without TLS (lib/local-network.ts),
 * and the Bunker URL error shown while it is on.
 * Run: node scripts/sync-local-network-i18n.mjs
 *
 * Inserts `settingsAllowLocalCleartext` and `settingsAllowLocalCleartextHint` after
 * `settingsNostrConnectRelaysHint`, and `toastBunkerUrlInvalidLocal` after `toastBunkerUrlInvalid`.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const localesRoot = path.join(__dirname, '../public/_locales');

/** @type {Record<string, [label: string, hint: string, toast: string]>} */
const T = {
  en: [
    'Unencrypted connections on my local network',
    'Allows http:// and ws:// to your own network (such as 192.168.x.x or a .local name), for a Bunker46 or relay there without TLS. Anyone on that network can read and change this traffic, so turn it on only on a network you trust.',
    'Enter an https:// URL (http:// only for this computer or your local network).',
  ],
  ar: [
    'اتصالات غير مشفّرة على شبكتي المحلية',
    'يسمح بـ http:// وws:// إلى شبكتك الخاصة (مثل 192.168.x.x أو اسم ‎.local)، لخادم Bunker46 أو ترحيل هناك بدون TLS. يستطيع أي شخص على تلك الشبكة قراءة هذه البيانات وتغييرها، فلا تفعّله إلا على شبكة تثق بها.',
    'أدخل عنوان URL يبدأ بـ https://‎ (‏http://‎ فقط لهذا الكمبيوتر أو لشبكتك المحلية).',
  ],
  bg: [
    'Некриптирани връзки в локалната ми мрежа',
    'Разрешава http:// и ws:// към вашата собствена мрежа (например 192.168.x.x или име .local) за Bunker46 или релей там без TLS. Всеки в тази мрежа може да чете и променя този трафик, затова го включвайте само в мрежа, на която имате доверие.',
    'Въведете https:// адрес (http:// само за този компютър или локалната ви мрежа).',
  ],
  bn: [
    'আমার লোকাল নেটওয়ার্কে এনক্রিপশনহীন সংযোগ',
    'আপনার নিজের নেটওয়ার্কে (যেমন 192.168.x.x বা একটি .local নাম) http:// ও ws:// অনুমতি দেয়, সেখানে TLS ছাড়া চলা Bunker46 বা রিলের জন্য। সেই নেটওয়ার্কের যে কেউ এই ট্রাফিক পড়তে ও বদলাতে পারে, তাই কেবল বিশ্বস্ত নেটওয়ার্কে এটি চালু করুন।',
    'একটি https:// URL দিন (http:// কেবল এই কম্পিউটার বা আপনার লোকাল নেটওয়ার্কের জন্য)।',
  ],
  cs: [
    'Nešifrovaná připojení v mé místní síti',
    'Povolí http:// a ws:// do vaší vlastní sítě (například 192.168.x.x nebo název .local) pro Bunker46 nebo relay bez TLS. Kdokoli v té síti může tento provoz číst a měnit, proto to zapínejte jen v síti, které důvěřujete.',
    'Zadejte adresu https:// (http:// jen pro tento počítač nebo vaši místní síť).',
  ],
  da: [
    'Ukrypterede forbindelser på mit lokale netværk',
    'Tillader http:// og ws:// til dit eget netværk (f.eks. 192.168.x.x eller et .local-navn) til en Bunker46 eller et relæ uden TLS. Alle på netværket kan læse og ændre denne trafik, så slå det kun til på et netværk, du stoler på.',
    'Angiv en https://-adresse (http:// kun til denne computer eller dit lokale netværk).',
  ],
  de: [
    'Unverschlüsselte Verbindungen in meinem lokalen Netzwerk',
    'Erlaubt http:// und ws:// in Ihr eigenes Netzwerk (etwa 192.168.x.x oder einen .local-Namen), für ein Bunker46 oder Relay dort ohne TLS. Jeder in diesem Netzwerk kann diesen Verkehr mitlesen und verändern; schalten Sie es nur in einem Netzwerk ein, dem Sie vertrauen.',
    'Geben Sie eine https://-URL ein (http:// nur für diesen Computer oder Ihr lokales Netzwerk).',
  ],
  el: [
    'Μη κρυπτογραφημένες συνδέσεις στο τοπικό μου δίκτυο',
    'Επιτρέπει http:// και ws:// προς το δικό σας δίκτυο (π.χ. 192.168.x.x ή όνομα .local), για ένα Bunker46 ή relay εκεί χωρίς TLS. Οποιοσδήποτε σε αυτό το δίκτυο μπορεί να διαβάσει και να αλλάξει αυτή την κίνηση, γι’ αυτό ενεργοποιήστε το μόνο σε δίκτυο που εμπιστεύεστε.',
    'Εισαγάγετε διεύθυνση https:// (http:// μόνο για αυτόν τον υπολογιστή ή το τοπικό σας δίκτυο).',
  ],
  es: [
    'Conexiones sin cifrar en mi red local',
    'Permite http:// y ws:// hacia tu propia red (como 192.168.x.x o un nombre .local), para un Bunker46 o relay allí sin TLS. Cualquiera en esa red puede leer y modificar este tráfico, así que actívalo solo en una red de confianza.',
    'Introduce una URL https:// (http:// solo para este equipo o tu red local).',
  ],
  et: [
    'Krüpteerimata ühendused minu kohtvõrgus',
    'Lubab http:// ja ws:// ühendused sinu enda võrku (näiteks 192.168.x.x või .local nimi) seal ilma TLS-ita töötava Bunker46 või relee jaoks. Igaüks selles võrgus saab seda liiklust lugeda ja muuta, seega lülita see sisse ainult võrgus, mida usaldad.',
    'Sisesta https:// URL (http:// ainult selle arvuti või sinu kohtvõrgu jaoks).',
  ],
  fa: [
    'اتصال‌های رمزنگاری‌نشده در شبکهٔ محلی من',
    'اجازهٔ http:// و ws:// به شبکهٔ خودتان را می‌دهد (مثل 192.168.x.x یا یک نام ‎.local)، برای Bunker46 یا رله‌ای که آنجا بدون TLS کار می‌کند. هر کسی در آن شبکه می‌تواند این ترافیک را بخواند و تغییر دهد، پس فقط در شبکه‌ای که به آن اعتماد دارید روشنش کنید.',
    'یک نشانی https://‎ وارد کنید (‏http://‎ فقط برای این رایانه یا شبکهٔ محلی‌تان).',
  ],
  fi: [
    'Salaamattomat yhteydet lähiverkossani',
    'Sallii http://- ja ws://-yhteydet omaan verkkoosi (esimerkiksi 192.168.x.x tai .local-nimi) siellä ilman TLS:ää toimivaan Bunker46:een tai välittimeen. Kuka tahansa siinä verkossa voi lukea ja muuttaa tätä liikennettä, joten ota se käyttöön vain verkossa, johon luotat.',
    'Anna https://-osoite (http:// vain tälle tietokoneelle tai lähiverkkoosi).',
  ],
  fr: [
    'Connexions non chiffrées sur mon réseau local',
    "Autorise http:// et ws:// vers votre propre réseau (par exemple 192.168.x.x ou un nom .local), pour un Bunker46 ou un relais sans TLS. Toute personne sur ce réseau peut lire et modifier ce trafic : ne l'activez que sur un réseau de confiance.",
    'Saisissez une URL https:// (http:// seulement pour cet ordinateur ou votre réseau local).',
  ],
  he: [
    'חיבורים לא מוצפנים ברשת המקומית שלי',
    'מאפשר http:// ו-ws:// לרשת שלך (למשל 192.168.x.x או שם ‎.local), עבור Bunker46 או ממסר שם ללא TLS. כל מי שנמצא ברשת הזו יכול לקרוא ולשנות את התעבורה הזו, לכן הפעל זאת רק ברשת שאתה סומך עליה.',
    'הזן כתובת https://‎ (‏http://‎ רק למחשב הזה או לרשת המקומית שלך).',
  ],
  hi: [
    'मेरे लोकल नेटवर्क पर बिना एन्क्रिप्शन वाले कनेक्शन',
    'आपके अपने नेटवर्क (जैसे 192.168.x.x या कोई .local नाम) पर http:// और ws:// की अनुमति देता है, वहाँ बिना TLS के चल रहे Bunker46 या रिले के लिए। उस नेटवर्क पर कोई भी यह ट्रैफ़िक पढ़ और बदल सकता है, इसलिए इसे सिर्फ़ भरोसेमंद नेटवर्क पर चालू करें।',
    'एक https:// URL डालें (http:// केवल इस कंप्यूटर या आपके लोकल नेटवर्क के लिए)।',
  ],
  hr: [
    'Nešifrirane veze u mojoj lokalnoj mreži',
    'Dopušta http:// i ws:// prema vašoj vlastitoj mreži (npr. 192.168.x.x ili naziv .local) za Bunker46 ili relej bez TLS-a. Svatko u toj mreži može čitati i mijenjati taj promet, pa to uključite samo u mreži kojoj vjerujete.',
    'Unesite https:// adresu (http:// samo za ovo računalo ili vašu lokalnu mrežu).',
  ],
  hu: [
    'Titkosítatlan kapcsolatok a helyi hálózatomon',
    'Engedélyezi a http:// és ws:// kapcsolatokat a saját hálózatára (például 192.168.x.x vagy egy .local név) egy ott TLS nélkül futó Bunker46-hoz vagy reléhez. A hálózaton bárki olvashatja és módosíthatja ezt a forgalmat, ezért csak megbízható hálózaton kapcsolja be.',
    'Adjon meg egy https:// címet (http:// csak erre a számítógépre vagy a helyi hálózatára).',
  ],
  id: [
    'Koneksi tanpa enkripsi di jaringan lokal saya',
    'Mengizinkan http:// dan ws:// ke jaringan Anda sendiri (seperti 192.168.x.x atau nama .local), untuk Bunker46 atau relay di sana tanpa TLS. Siapa pun di jaringan itu dapat membaca dan mengubah lalu lintas ini, jadi aktifkan hanya di jaringan yang Anda percayai.',
    'Masukkan URL https:// (http:// hanya untuk komputer ini atau jaringan lokal Anda).',
  ],
  is: [
    'Ódulkóðaðar tengingar á staðarnetinu mínu',
    'Leyfir http:// og ws:// inn á þitt eigið net (t.d. 192.168.x.x eða .local-nafn) fyrir Bunker46 eða endurvarpa þar án TLS. Hver sem er á því neti getur lesið og breytt þessari umferð, svo kveiktu aðeins á þessu á neti sem þú treystir.',
    'Sláðu inn https://-slóð (http:// aðeins fyrir þessa tölvu eða staðarnetið þitt).',
  ],
  it: [
    'Connessioni non cifrate nella mia rete locale',
    'Consente http:// e ws:// verso la tua rete (ad esempio 192.168.x.x o un nome .local), per un Bunker46 o un relay senza TLS. Chiunque su quella rete può leggere e modificare questo traffico, quindi attivalo solo su una rete di cui ti fidi.',
    'Inserisci un URL https:// (http:// solo per questo computer o la tua rete locale).',
  ],
  ja: [
    'ローカルネットワークでの暗号化されていない接続',
    '自分のネットワーク(192.168.x.x や .local の名前など)への http:// と ws:// を許可します。TLS なしで動く Bunker46 やリレー向けです。そのネットワーク上の誰でもこの通信を読み取り・改ざんできるため、信頼できるネットワークでのみ有効にしてください。',
    'https:// の URL を入力してください(http:// はこのコンピューターかローカルネットワークのみ)。',
  ],
  ko: [
    '내 로컬 네트워크의 암호화되지 않은 연결',
    '내 네트워크(예: 192.168.x.x 또는 .local 이름)로의 http:// 및 ws://를 허용합니다. TLS 없이 실행되는 Bunker46 또는 릴레이용입니다. 해당 네트워크의 누구나 이 트래픽을 읽고 바꿀 수 있으니 신뢰하는 네트워크에서만 켜세요.',
    'https:// URL을 입력하세요(http://는 이 컴퓨터나 로컬 네트워크만 가능).',
  ],
  lt: [
    'Nešifruoti ryšiai mano vietiniame tinkle',
    'Leidžia http:// ir ws:// į jūsų pačių tinklą (pvz., 192.168.x.x arba .local pavadinimą) ten be TLS veikiančiam Bunker46 ar relei. Bet kas tame tinkle gali skaityti ir keisti šį srautą, todėl įjunkite tai tik tinkle, kuriuo pasitikite.',
    'Įveskite https:// adresą (http:// tik šiam kompiuteriui arba jūsų vietiniam tinklui).',
  ],
  lv: [
    'Nešifrēti savienojumi manā lokālajā tīklā',
    'Atļauj http:// un ws:// uz jūsu pašu tīklu (piemēram, 192.168.x.x vai .local nosaukumu) Bunker46 vai relejam, kas tur darbojas bez TLS. Ikviens šajā tīklā var lasīt un mainīt šo datplūsmu, tāpēc ieslēdziet to tikai tīklā, kuram uzticaties.',
    'Ievadiet https:// adresi (http:// tikai šim datoram vai jūsu lokālajam tīklam).',
  ],
  mr: [
    'माझ्या लोकल नेटवर्कवर एन्क्रिप्शन नसलेली कनेक्शन्स',
    'तुमच्या स्वतःच्या नेटवर्कवर (उदा. 192.168.x.x किंवा .local नाव) http:// आणि ws:// ला परवानगी देते, तिथे TLS शिवाय चालणाऱ्या Bunker46 किंवा रिलेसाठी. त्या नेटवर्कवरील कोणीही हा ट्रॅफिक वाचू आणि बदलू शकतो, म्हणून फक्त विश्वासू नेटवर्कवरच हे चालू करा.',
    'https:// URL टाका (http:// फक्त या संगणकासाठी किंवा तुमच्या लोकल नेटवर्कसाठी).',
  ],
  nl: [
    'Onversleutelde verbindingen in mijn lokale netwerk',
    'Staat http:// en ws:// toe naar je eigen netwerk (zoals 192.168.x.x of een .local-naam), voor een Bunker46 of relay daar zonder TLS. Iedereen op dat netwerk kan dit verkeer lezen en wijzigen, dus zet dit alleen aan op een netwerk dat je vertrouwt.',
    'Voer een https://-URL in (http:// alleen voor deze computer of je lokale netwerk).',
  ],
  no: [
    'Ukrypterte tilkoblinger på mitt lokale nettverk',
    'Tillater http:// og ws:// til ditt eget nettverk (for eksempel 192.168.x.x eller et .local-navn) for en Bunker46 eller et relé der uten TLS. Alle på det nettverket kan lese og endre denne trafikken, så slå det bare på i et nettverk du stoler på.',
    'Skriv inn en https://-adresse (http:// bare for denne datamaskinen eller ditt lokale nettverk).',
  ],
  pl: [
    'Nieszyfrowane połączenia w mojej sieci lokalnej',
    'Zezwala na http:// i ws:// do Twojej własnej sieci (np. 192.168.x.x lub nazwa .local) dla Bunker46 lub przekaźnika bez TLS. Każdy w tej sieci może odczytać i zmienić ten ruch, więc włączaj to tylko w zaufanej sieci.',
    'Wpisz adres https:// (http:// tylko dla tego komputera lub Twojej sieci lokalnej).',
  ],
  pt: [
    'Ligações não cifradas na minha rede local',
    'Permite http:// e ws:// para a sua própria rede (como 192.168.x.x ou um nome .local), para um Bunker46 ou relay aí sem TLS. Qualquer pessoa nessa rede pode ler e alterar este tráfego, por isso ative-o apenas numa rede em que confia.',
    'Introduza um URL https:// (http:// apenas para este computador ou a sua rede local).',
  ],
  ro: [
    'Conexiuni necriptate în rețeaua mea locală',
    'Permite http:// și ws:// către propria rețea (de exemplu 192.168.x.x sau un nume .local), pentru un Bunker46 sau un releu de acolo fără TLS. Oricine din acea rețea poate citi și modifica acest trafic, așa că activați-l doar într-o rețea în care aveți încredere.',
    'Introduceți un URL https:// (http:// doar pentru acest computer sau rețeaua dvs. locală).',
  ],
  ru: [
    'Незашифрованные подключения в моей локальной сети',
    'Разрешает http:// и ws:// к вашей собственной сети (например, 192.168.x.x или имя .local) для Bunker46 или релея без TLS. Любой в этой сети может читать и изменять этот трафик, поэтому включайте это только в сети, которой доверяете.',
    'Введите адрес https:// (http:// только для этого компьютера или вашей локальной сети).',
  ],
  sk: [
    'Nešifrované pripojenia v mojej lokálnej sieti',
    'Povolí http:// a ws:// do vašej vlastnej siete (napríklad 192.168.x.x alebo názov .local) pre Bunker46 alebo relay bez TLS. Ktokoľvek v tej sieti môže tento prenos čítať a meniť, preto to zapínajte len v sieti, ktorej dôverujete.',
    'Zadajte adresu https:// (http:// len pre tento počítač alebo vašu lokálnu sieť).',
  ],
  sl: [
    'Nešifrirane povezave v mojem lokalnem omrežju',
    'Dovoli http:// in ws:// v vaše lastno omrežje (na primer 192.168.x.x ali ime .local) za Bunker46 ali rele brez TLS. Vsakdo v tem omrežju lahko ta promet bere in spreminja, zato to vklopite le v omrežju, ki mu zaupate.',
    'Vnesite naslov https:// (http:// samo za ta računalnik ali vaše lokalno omrežje).',
  ],
  sv: [
    'Okrypterade anslutningar i mitt lokala nätverk',
    'Tillåter http:// och ws:// till ditt eget nätverk (till exempel 192.168.x.x eller ett .local-namn) för en Bunker46 eller ett relä där utan TLS. Alla i det nätverket kan läsa och ändra trafiken, så slå bara på det i ett nätverk du litar på.',
    'Ange en https://-adress (http:// bara för den här datorn eller ditt lokala nätverk).',
  ],
  sw: [
    'Miunganisho isiyosimbwa kwenye mtandao wangu wa ndani',
    'Inaruhusu http:// na ws:// kwenda mtandao wako mwenyewe (kama 192.168.x.x au jina la .local), kwa Bunker46 au relay iliyoko huko bila TLS. Mtu yeyote kwenye mtandao huo anaweza kusoma na kubadilisha trafiki hii, kwa hivyo iwashe tu kwenye mtandao unaouamini.',
    'Weka URL ya https:// (http:// kwa kompyuta hii au mtandao wako wa ndani tu).',
  ],
  ta: [
    'என் உள்ளூர் நெட்வொர்க்கில் என்க்ரிப்ட் செய்யப்படாத இணைப்புகள்',
    'உங்கள் சொந்த நெட்வொர்க்கிற்கு (எ.கா. 192.168.x.x அல்லது .local பெயர்) http:// மற்றும் ws:// இணைப்புகளை அனுமதிக்கிறது, அங்கு TLS இல்லாமல் இயங்கும் Bunker46 அல்லது ரிலேவுக்காக. அந்த நெட்வொர்க்கில் உள்ள யார் வேண்டுமானாலும் இந்தப் போக்குவரத்தைப் படிக்கவும் மாற்றவும் முடியும், எனவே நம்பகமான நெட்வொர்க்கில் மட்டும் இதை இயக்கவும்.',
    'https:// URL ஐ உள்ளிடவும் (http:// இந்தக் கணினி அல்லது உங்கள் உள்ளூர் நெட்வொர்க்கிற்கு மட்டும்).',
  ],
  te: [
    'నా లోకల్ నెట్‌వర్క్‌లో ఎన్‌క్రిప్ట్ కాని కనెక్షన్‌లు',
    'మీ స్వంత నెట్‌వర్క్‌కు (ఉదా. 192.168.x.x లేదా .local పేరు) http:// మరియు ws:// ను అనుమతిస్తుంది, అక్కడ TLS లేకుండా నడిచే Bunker46 లేదా రిలే కోసం. ఆ నెట్‌వర్క్‌లోని ఎవరైనా ఈ ట్రాఫిక్‌ను చదవగలరు, మార్చగలరు, కాబట్టి మీరు నమ్మే నెట్‌వర్క్‌లో మాత్రమే దీన్ని ఆన్ చేయండి.',
    'https:// URL ను నమోదు చేయండి (http:// ఈ కంప్యూటర్ లేదా మీ లోకల్ నెట్‌వర్క్‌కు మాత్రమే).',
  ],
  th: [
    'การเชื่อมต่อที่ไม่เข้ารหัสในเครือข่ายภายในของฉัน',
    'อนุญาต http:// และ ws:// ไปยังเครือข่ายของคุณเอง (เช่น 192.168.x.x หรือชื่อ .local) สำหรับ Bunker46 หรือรีเลย์ที่นั่นซึ่งไม่มี TLS ทุกคนในเครือข่ายนั้นอ่านและแก้ไขการรับส่งข้อมูลนี้ได้ จึงควรเปิดเฉพาะในเครือข่ายที่คุณเชื่อถือ',
    'ป้อน URL แบบ https:// (http:// ได้เฉพาะคอมพิวเตอร์เครื่องนี้หรือเครือข่ายภายในของคุณ)',
  ],
  tr: [
    'Yerel ağımda şifrelenmemiş bağlantılar',
    'Kendi ağınıza (ör. 192.168.x.x veya bir .local adı) http:// ve ws:// bağlantılarına izin verir; orada TLS olmadan çalışan bir Bunker46 veya röle için. O ağdaki herkes bu trafiği okuyabilir ve değiştirebilir, bu yüzden yalnızca güvendiğiniz bir ağda açın.',
    'Bir https:// URL girin (http:// yalnızca bu bilgisayar veya yerel ağınız için).',
  ],
  uk: [
    'Незашифровані підключення в моїй локальній мережі',
    'Дозволяє http:// і ws:// до вашої власної мережі (наприклад, 192.168.x.x або ім’я .local) для Bunker46 або релея без TLS. Будь-хто в цій мережі може читати й змінювати цей трафік, тож вмикайте це лише в мережі, якій довіряєте.',
    'Введіть адресу https:// (http:// лише для цього комп’ютера або вашої локальної мережі).',
  ],
  ur: [
    'میرے مقامی نیٹ ورک پر غیر خفیہ کنکشن',
    'آپ کے اپنے نیٹ ورک (جیسے 192.168.x.x یا کوئی ‎.local نام) پر http:// اور ws:// کی اجازت دیتا ہے، وہاں TLS کے بغیر چلنے والے Bunker46 یا ریلے کے لیے۔ اس نیٹ ورک پر کوئی بھی یہ ٹریفک پڑھ اور بدل سکتا ہے، اس لیے اسے صرف قابلِ اعتماد نیٹ ورک پر آن کریں۔',
    'https://‎ والا URL درج کریں (‏http://‎ صرف اس کمپیوٹر یا آپ کے مقامی نیٹ ورک کے لیے)۔',
  ],
  vi: [
    'Kết nối không mã hóa trong mạng nội bộ của tôi',
    'Cho phép http:// và ws:// tới mạng của riêng bạn (như 192.168.x.x hoặc tên .local), dành cho Bunker46 hoặc relay ở đó không có TLS. Bất kỳ ai trong mạng đó đều có thể đọc và thay đổi lưu lượng này, vì vậy chỉ bật trên mạng bạn tin cậy.',
    'Nhập URL https:// (http:// chỉ cho máy tính này hoặc mạng nội bộ của bạn).',
  ],
  zh_CN: [
    '在我的本地网络中使用未加密连接',
    '允许通过 http:// 和 ws:// 连接到你自己的网络(如 192.168.x.x 或 .local 名称),用于那里未启用 TLS 的 Bunker46 或中继。该网络中的任何人都能读取和篡改这些流量,因此只应在你信任的网络中开启。',
    '请输入 https:// 网址(http:// 仅限本机或你的本地网络)。',
  ],
  zh_TW: [
    '在我的區域網路中使用未加密連線',
    '允許透過 http:// 和 ws:// 連線到你自己的網路(如 192.168.x.x 或 .local 名稱),用於那裡未啟用 TLS 的 Bunker46 或中繼。該網路中的任何人都能讀取並竄改這些流量,因此只應在你信任的網路中開啟。',
    '請輸入 https:// 網址(http:// 僅限本機或你的區域網路)。',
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
  const [label, hint, toast] = texts;
  let j = JSON.parse(fs.readFileSync(f, 'utf8'));
  j = withInsertedAfter(j, 'settingsNostrConnectRelaysHint', {
    settingsAllowLocalCleartext: { message: label },
    settingsAllowLocalCleartextHint: { message: hint },
  });
  j = withInsertedAfter(j, 'toastBunkerUrlInvalid', {
    toastBunkerUrlInvalidLocal: { message: toast },
  });
  fs.writeFileSync(f, JSON.stringify(j, null, 2) + '\n', 'utf8');
}
if (problems.length) {
  console.error(problems.join('\n'));
  process.exitCode = 1;
} else {
  console.log('Updated the local-network strings in all locale files.');
}
