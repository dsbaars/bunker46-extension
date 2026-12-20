/**
 * One-off / maintenance: merge the "permissions cleared after an identity change" toast
 * (#13) into all locale files.
 * Run: node scripts/sync-identity-permissions-i18n.mjs
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const localesRoot = path.join(__dirname, '../public/_locales');

/** Insert the new key right after this existing key so the permission toasts stay together. */
const ANCHOR_KEY = 'toastPermissionRemoveFailed';
const KEY = 'toastPermissionsClearedNewIdentity';

/**
 * Each locale keeps its existing words for "permissions" (tabPermissions) and "profile"
 * (removeProfile). The sentence addresses no one, so no form of address is involved.
 * @type {Record<string, string>}
 */
const T = {
  en: 'Permissions cleared: this profile is now connected to a different identity.',
  ar: 'تم مسح الأذونات: هذا الملف الشخصي متصل الآن بهوية مختلفة.',
  bg: 'Разрешенията са изчистени: този профил вече е свързан с друга самоличност.',
  bn: 'অনুমতি মুছে ফেলা হয়েছে: এই প্রোফাইল এখন একটি ভিন্ন পরিচয়ের সাথে সংযুক্ত।',
  cs: 'Oprávnění vymazána: tento profil je nyní připojen k jiné identitě.',
  da: 'Tilladelser ryddet: denne profil er nu forbundet med en anden identitet.',
  de: 'Berechtigungen gelöscht: Dieses Profil ist jetzt mit einer anderen Identität verbunden.',
  el: 'Οι άδειες διαγράφηκαν: αυτό το προφίλ είναι πλέον συνδεδεμένο με διαφορετική ταυτότητα.',
  es: 'Permisos borrados: este perfil ahora está conectado a otra identidad.',
  et: 'Load kustutatud: see profiil on nüüd ühendatud teise identiteediga.',
  fa: 'مجوزها پاک شدند: این پروفایل اکنون به هویت دیگری متصل است.',
  fi: 'Luvat tyhjennetty: tämä profiili on nyt yhdistetty eri identiteettiin.',
  fr: 'Permissions effacées : ce profil est désormais connecté à une autre identité.',
  he: 'ההרשאות נמחקו: פרופיל זה מחובר כעת לזהות אחרת.',
  hi: 'अनुमतियाँ साफ़ की गईं: यह प्रोफ़ाइल अब किसी दूसरी पहचान से जुड़ी है।',
  hr: 'Dozvole su obrisane: ovaj je profil sada povezan s drugim identitetom.',
  hu: 'Engedélyek törölve: ez a profil most egy másik identitáshoz kapcsolódik.',
  id: 'Izin dihapus: profil ini sekarang terhubung ke identitas lain.',
  is: 'Heimildir hreinsaðar: þessi prófíll er nú tengdur öðru auðkenni.',
  it: "Permessi cancellati: questo profilo è ora collegato a un'identità diversa.",
  ja: '許可を消去しました：このプロフィールは別のアイデンティティに接続されています。',
  ko: '권한이 초기화되었습니다: 이 프로필은 이제 다른 신원에 연결되어 있습니다.',
  lt: 'Leidimai išvalyti: šis profilis dabar prijungtas prie kitos tapatybės.',
  lv: 'Atļaujas notīrītas: šis profils tagad ir savienots ar citu identitāti.',
  mr: 'परवानग्या साफ केल्या: हे प्रोफाइल आता वेगळ्या ओळखीशी जोडलेले आहे.',
  nl: 'Machtigingen gewist: dit profiel is nu verbonden met een andere identiteit.',
  no: 'Tillatelser fjernet: denne profilen er nå koblet til en annen identitet.',
  pl: 'Uprawnienia wyczyszczone: ten profil jest teraz połączony z inną tożsamością.',
  pt: 'Permissões apagadas: este perfil agora está conectado a outra identidade.',
  ro: 'Permisiunile au fost șterse: acest profil este acum conectat la o altă identitate.',
  ru: 'Разрешения сброшены: этот профиль теперь подключён к другой идентичности.',
  sk: 'Oprávnenia vymazané: tento profil je teraz pripojený k inej identite.',
  sl: 'Dovoljenja počiščena: ta profil je zdaj povezan z drugo identiteto.',
  sv: 'Behörigheter rensade: den här profilen är nu ansluten till en annan identitet.',
  sw: 'Ruhusa zimefutwa: wasifu huu sasa umeunganishwa na utambulisho mwingine.',
  ta: 'அனுமதிகள் அழிக்கப்பட்டன: இந்த சுயவிவரம் இப்போது வேறொரு அடையாளத்துடன் இணைக்கப்பட்டுள்ளது.',
  te: 'అనుమతులు తొలగించబడ్డాయి: ఈ ప్రొఫైల్ ఇప్పుడు వేరే గుర్తింపుకు కనెక్ట్ అయింది.',
  th: 'ล้างสิทธิ์แล้ว: โปรไฟล์นี้เชื่อมต่อกับตัวตนอื่นแล้ว',
  tr: 'İzinler temizlendi: bu profil artık farklı bir kimliğe bağlı.',
  uk: 'Дозволи скинуто: цей профіль тепер підключено до іншої ідентичності.',
  ur: 'اجازتیں صاف کر دی گئیں: یہ پروفائل اب کسی دوسری شناخت سے منسلک ہے۔',
  vi: 'Đã xóa quyền hạn: hồ sơ này hiện được kết nối với một danh tính khác.',
  zh_CN: '权限已清除：此配置文件现已连接到另一个身份。',
  zh_TW: '權限已清除：此設定檔現已連線到另一個身分。',
};

/** Insert the entry right after ANCHOR_KEY, preserving the order of everything else. */
function withInsertedKey(json, key, value) {
  const out = {};
  for (const [k, v] of Object.entries(json)) {
    if (k === key) continue; // re-inserted at the anchor below
    out[k] = v;
    if (k === ANCHOR_KEY) out[key] = value;
  }
  // Anchor missing (shouldn't happen): fall back to appending.
  if (!(key in out)) out[key] = value;
  return out;
}

const missing = [];
for (const dir of fs.readdirSync(localesRoot)) {
  const f = path.join(localesRoot, dir, 'messages.json');
  if (!fs.statSync(path.join(localesRoot, dir)).isDirectory() || !fs.existsSync(f)) continue;
  if (!T[dir]) missing.push(dir);
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));
  const entry = { message: T[dir] ?? T.en };
  fs.writeFileSync(f, JSON.stringify(withInsertedKey(j, KEY, entry), null, 2) + '\n', 'utf8');
}

if (missing.length) console.warn(`No translation for: ${missing.join(', ')} (English used).`);
console.log(`Updated ${KEY} in all locale files.`);
