/**
 * lib/transliteration.ts
 *
 * Universal Transliteration & Script Normalization Engine for SufiPulse.
 * Converts between Urdu (Perso-Arabic Nastaliq), Devanagari (Urdu/Hindi), and Roman Urdu.
 *
 * Guarantees:
 *  - Strips Markdown escape artifacts (trailing `\`, `**bold**` wrappers) from Suno/scraped lyrics.
 *  - Position-aware Urdu Nastaliq orthography (medial `ی` vs final `ے`, medial `ن` vs final `ں`,
 *    geminate consonant shadda collapse, Persian Izafat `-ए-` / `-ओ-` handling, and rich Sufi lexicon).
 *  - Authentic phonetic Roman Urdu with natural schwa deletion and divine title capitalization.
 */

import {
  detectLanguageAndScript,
  normalizeCanonicalRomanUrdu,
  normalizeUrduNastaliqText,
} from './language-script-intelligence';
import {
  romanUrduToDevanagari,
  romanUrduToUrdu,
  urduNastaliqToDevanagari,
} from './urdu-script-intelligence';

export {
  detectLanguageAndScript,
  normalizeCanonicalRomanUrdu,
  normalizeUrduNastaliqText,
  romanUrduToDevanagari,
  romanUrduToUrdu,
  urduNastaliqToDevanagari,
};

/** Strip Markdown hard-break backslashes (`\`), stray bold wrappers, and control characters from a lyric line. */
export function sanitizeLyricLine(raw?: string | null): string {
  if (!raw) return '';
  return String(raw)
    .replace(/\r/g, '')
    .replace(/\\+$/g, '')
    .replace(/\\(?=\s*$)/g, '')
    .replace(/^\*\*(.+)\*\*$/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Global SufiPulse Signature Caption Formatting Standard:
 * Prohibited line-ending characters on all rendered captions, live previews, and SRT/VTT/ASS exports:
 *   `/` (forward slash), `\` (backslash), `,` or `،` (comma), `.` or `۔` (full stop),
 *   `|`? No — `।` or `॥` (Devanagari danda), `;` or `؛` (semicolon), `:` (colon).
 * Internal hyphens (e.g. `jamaal-e-mutlaq`, `जमाल-ए-मुतलक़`) and mid-line commas remain untouched.
 */
export const PROHIBITED_TRAILING_CAPTION_PUNCT_RE = /[\s/\\,،.۔।॥;:؛]+$/u;

export function hasProhibitedTrailingPunctuation(text?: string | null): boolean {
  if (!text) return false;
  const trimmed = String(text).trim();
  if (!trimmed) return false;
  return /[\/\\,،.۔।॥;:؛]$/u.test(trimmed);
}

export function normalizeRenderedCaptionLine(raw?: string | null): string {
  const clean = sanitizeLyricLine(raw);
  if (!clean) return '';
  return clean
    .replace(/\\N/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(PROHIBITED_TRAILING_CAPTION_PUNCT_RE, '')
    .trim();
}

export const COMMON_DEVANAGARI_URDU_LEXICON: Record<string, string> = {
  // Common grammatical particles, verbs, pronouns & contractions
  'कोई': 'koi', 'नाम': 'naam', 'की': 'ki', 'ख़ातिर': 'khaatir', 'खातिर': 'khaatir',
  'जीता': 'jeeta', 'जीते': 'jeete', 'जीती': 'jeeti', 'है': 'hai', 'हैं': 'hain',
  'काम': 'kaam', 'से': 'se', 'पहचाना': 'pehchaana', 'जाता': 'jaata', 'जाते': 'jaate',
  'जाती': 'jaati', 'दुनिया': 'duniya', 'में': 'mein', 'आकर': 'aakar', 'गुज़रता': 'guzarta',
  'गुजरता': 'guzarta', 'गुज़रे': 'guzre', 'गुज़री': 'guzri', 'गुज़र': 'guzar',
  'को': 'ko', 'कुछ': 'kuchh', 'दे': 'de', 'देता': 'deta', 'देते': 'dete',
  'वो': 'woh', 'ये': 'yeh', 'यह': 'yeh', 'वह': 'woh',
  'उसको': 'usko', 'उसने': 'usne', 'उसकी': 'uski', 'उसके': 'uske', 'उसका': 'uska',
  'उसमें': 'usmein', 'उससे': 'usse', 'उसी': 'usi', 'उसे': 'use',
  'जिसने': 'jisne', 'जिसकी': 'jiski', 'जिसके': 'jiske', 'जिसका': 'jiska', 'जिसको': 'jisko', 'जिसे': 'jise',
  'किसने': 'kisne', 'किसकी': 'kiski', 'किसके': 'kiske', 'किसका': 'kiska', 'किसी': 'kisi',
  'तुझे': 'tujhe', 'मुझको': 'mujhko', 'मुझे': 'mujhe', 'तुझको': 'tujhko', 'हमको': 'humko', 'हमें': 'humein',
  'उनको': 'unko', 'उनकी': 'unki', 'उनके': 'unke', 'उनका': 'unka', 'इनको': 'inko',
  'अपना': 'apna', 'अपने': 'apne', 'अपनी': 'apni', 'अपनों': 'apnon',
  'तेरा': 'tera', 'तेरी': 'teri', 'तेरे': 'tere', 'मेरा': 'mera', 'मेरी': 'meri', 'मेरे': 'mere',
  'हमारा': 'hamaara', 'हमारी': 'hamaari', 'हमारे': 'hamaare',
  'फ़िर': 'phir', 'फिर': 'phir', 'मगर': 'magar', 'अगर': 'agar', 'फ़क़त': 'faqat',
  'ऊँचे': 'oonche', 'ऊंचे': 'oonche', 'पहाड़ों': 'pahaadon', 'पहाड़': 'pahaad',
  'राहों': 'raahon', 'राह': 'raah', 'का': 'ka', 'के': 'ke', 'राही': 'raahi',
  'कभी': 'kabhi', 'ख़ामोश': 'khamosh', 'खामोश': 'khamosh', 'वादी': 'vaadi',
  'बर्फ़': 'barf', 'बर्फ': 'barf', 'गवाही': 'gawaahi', 'सब्ज़': 'sabz', 'सब्ज': 'sabz',
  'ढलानों': 'dhalaanon', 'पे': 'pe', 'पर': 'par', 'तन्हा': 'tanha',
  'सफ़र': 'safar', 'सफर': 'safar', 'मुसाफ़िर': 'musafir', 'मुसाफिर': 'musafir',
  'बादलों': 'baadlon', 'बादल': 'baadal', 'पार': 'paar', 'नज़र': 'nazar', 'नजर': 'nazar',
  'निगाहों': 'nigaahon', 'निगाह': 'nigaah', 'न': 'na', 'ना': 'na', 'नहीं': 'nahin',
  'मंज़िल': 'manzil', 'मंजिल': 'manzil', 'जल्दी': 'jaldi', 'शोहरत': 'shohrat',
  'ख़याल': 'khayaal', 'ख्याल': 'khayaal', 'हर': 'har', 'मोड़': 'mod',
  'क़ुदरत': 'qudrat', 'कुदरत': 'qudrat', 'करता': 'karta', 'करते': 'karte', 'करती': 'karti', 'कर': 'kar',
  'सवाल': 'sawaal', 'चश्मों': 'chashmon', 'चश्मा': 'chashma', 'चश्म': 'chashm',
  'धुन': 'dhun', 'राज़': 'raaz', 'राज': 'raaz', 'मिला': 'mila', 'मिले': 'mile', 'मिली': 'mili',
  'चोटी': 'choti', 'ख़ुद': 'khud', 'खुद': 'khud', 'ख़ुदी': 'khudi',
  'नया': 'naya', 'नयी': 'nayi', 'नई': 'nayi', 'नए': 'naye',
  'राब्ता': 'raabta', 'राहें': 'raahein', 'भी': 'bhi', 'ही': 'hi',
  'पहचानें': 'pehchaanein', 'हवाएँ': 'hawaayein', 'हवा': 'hawa', 'जानें': 'jaanein',
  'लोग': 'log', 'लोगों': 'logon', 'इबादत': 'ibaadat', 'मानें': 'maanein', 'माना': 'maana',
  'निशाँ': 'nishaan', 'निशान': 'nishaan', 'छोड़': 'chhod', 'छोड़ा': 'chhoda',
  'ख़ामोशियाँ': 'khamoshiyaan', 'सुना': 'suna', 'सुनाने': 'sunaane',
  'ताज': 'taaj', 'ख़्वाहिश': 'khwaahish', 'ख्वाहिश': 'khwaahish', 'तख़्त': 'takht', 'तख्त': 'takht',
  'गुमाँ': 'gumaan', 'गुमान': 'gumaan', 'वह्म': 'wahm', 'बस': 'bas',
  'दिलों': 'dilon', 'दिल': 'dil', 'मकाँ': 'makaan', 'मकान': 'makaan',
  'बुझते': 'bujhte', 'चराग़': 'charaagh', 'चिराग़': 'charaagh', 'चिराग': 'charaagh',
  'चराग़ों': 'charaaghon', 'जला': 'jala', 'जलाएँ': 'jalaayein',
  'लिए': 'liye', 'तो': 'toh', 'सभी': 'sabhi', 'सब': 'sab',
  'औरत': 'aurat', 'औरों': 'auron', 'और': 'aur', 'जी': 'jee',
  'देखा': 'dekha', 'देखी': 'dekhi', 'देखकर': 'dekhkar', 'बुनकर': 'bunkar',
  'आँखों': 'aankhon', 'आंखों': 'aankhon', 'आँखें': 'aankhein', 'सदियों': 'sadiyon',
  'अरमान': 'armaan', 'सोज़नी': 'sozni', 'टाँकों': 'taankon', 'टांकों': 'taankon',
  'दर्द': 'dard', 'धागों': 'dhaagon', 'रंग': 'rang', 'रंगत': 'rangat', 'रंगों': 'rangon', 'रंगीन': 'rangeen',
  'ख़्वाब': 'khwaab', 'ख्वाब': 'khwaab', 'ख़्वाबों': 'khwaabon', 'उम्मीद': 'ummeed',
  'हँसता': 'hansta', 'हँसी': 'hansi', 'रोता': 'rota',
  'शायर': 'Shayar', 'रब': 'Rab', 'नौजवान': 'Naujawan', 'कोरस': 'Chorus',
  'इश्क़': 'Ishq', 'इश्क': 'Ishq', 'फ़ना': 'Fana', 'फना': 'Fana', 'बक़ा': 'Baqa',
  'ज़िक्र': 'Zikr', 'जिक्र': 'Zikr', 'हक़': 'Haq', 'हक': 'Haq', 'नूर': 'Noor',
  'तस्बीह': 'Tasbeeh', 'तसबीह': 'Tasbeeh', 'अशजार': 'ashjaar', 'पुकारें': 'pukaarein',
  'बोलो': 'bolo', 'ज़मीर': 'zameer', 'जमीर': 'zameer', 'पर्दे': 'parde', 'पर्दा': 'parda', 'खोलो': 'kholo',
  'कब': 'kab', 'तक': 'tak', 'जागेगा': 'jaagega', 'सोया': 'soya',
  'होश': 'hosh', 'या': 'ya', 'कश्मीर': 'Kashmir', 'फ़िज़ा': 'fiza', 'फ़िज़ाओं': 'fizaon',
  'फ़ितरत': 'fitrat', 'हिफ़ाज़त': 'hifaazat', 'ईमान': 'imaan', 'फ़िक्र': 'fikr',
  // Classical Urdu & Sufi philosophical vocabulary (ensuring natural schwa deletion)
  'तर्जुमाँ': 'tarjumaan', 'तरजुमाँ': 'tarjumaan', 'अक्स': 'aks', 'अक्सों': 'akson',
  'महदूद': 'mahdood', 'लामहदूद': 'laa-mahdood', 'दावा': 'daawa', 'इद्राक': 'idraak',
  'पैग़ाम': 'paighaam', 'मग़्ज़': 'maghz', 'इक': 'ik', 'एक': 'ek', 'अंजाम': 'anjaam',
  'ज़ुल्मत': 'zulmat', 'ज़ुल्मतों': 'zulmaton', 'बैठा': 'baitha', 'हुआ': 'hua',
  'मुफ़स्सिर': 'mufassir', 'लिया': 'liya', 'दिया': 'diya', 'शफ़क़': 'shafaq', 'लाली': 'laali',
  'सहर': 'sahar', 'तजल्ली': 'tajalli', 'अजब': 'ajab', 'करिश्मा': 'karishma',
  'क़ायम': 'qaayam', 'बज़्म': 'bazm', 'हस्ती': 'hasti', 'बेख़बर': 'bekhabar',
  'वही': 'wahi', 'निहाँ': 'nihaan', 'बयाँ': 'bayaan', 'हिजाब': 'hijaab', 'हिजाबात': 'hijaabaat',
  'हक़ीक़त': 'haqeeqat', 'उठ': 'uth', 'उठा': 'utha', 'ऐ': 'ae', 'आगे': 'aage',
  'जहाँ': 'jahaan', 'तलाश': 'talaash',
  'आफ़्ताब': 'aaftaab', 'माहताब': 'maahtaab', 'गुल': 'gul', 'मौज': 'mauj', 'दरिया': 'dariya',
  'कहकशाँ': 'kehkashaan', 'सहाब': 'sahaab', 'इशारों': 'ishaaron', 'अंजुमन': 'anjuman',
  'पयामों': 'payaamon', 'चमन': 'chaman', 'शब': 'shab', 'अयाँ': 'ayaan',
  'काएनात': 'kaainaat', 'कायनात': 'kaainaat', 'अक़्ल': 'aql', 'ग़ुरूर': 'ghuroor',
  'कैसा': 'kaisa', 'कैसी': 'kaisi', 'कैसे': 'kaise', 'क्या': 'kya', 'क्यों': 'kyon', 'क्यूँ': 'kyoon', 'कहाँ': 'kahaan',
  'यक़ीं': 'yaqeen', 'यक़ीन': 'yaqeen', 'सुरूर': 'suroor', 'रसाई': 'rasaai', 'चंद': 'chand',
  'शऊर': 'shaoor', 'समझा': 'samjha', 'समझे': 'samjhe', 'कुल': 'kul', 'सूरत': 'soorat',
  'अभी': 'abhi', 'बाक़ी': 'baaqi', 'सद': 'sad', 'बसीरत': 'baseerat', 'बसीरतों': 'baseeraton',
  'बसारत': 'basaarat', 'बसारतों': 'basaaraton', 'हदों': 'hadon', 'हद': 'had',
  'उतर': 'utar', 'जा': 'ja', 'तिलिस्म': 'tilism', 'बू': 'boo', 'निकल': 'nikal',
  'बातिन': 'baatin', 'जानिब': 'jaanib', 'जमाल': 'jamaal', 'मुतलक़': 'mutlaq', 'कमाल': 'kamaal',
  'किताब': 'kitaab', 'आयात': 'aayaat', 'शिकस्त': 'shikast', 'फ़रेब': 'fareb',
  'परवाज़': 'parwaaz', 'रूह': 'rooh', 'जगा': 'jaga', 'इम्तिहाँ': 'imtihaan',
  'हज़ार': 'hazaar', 'आलम': 'aalam', 'ज़ाइर': 'zaair', 'मारिफ़त': 'maarifat',
  'तालिब': 'taalib', 'हयात': 'hayaat', 'महरूम': 'mahroom', 'तफ़्सीर': 'tafseer', 'आख़िरी': 'aakhiri',
  'ख़ुदा': 'Khuda', 'ख़ुदाई': 'Khudaai', 'मौला': 'Maula', 'अल्लाह': 'Allah',
  'ज़मीं': 'zameen', 'ज़मीन': 'zameen', 'सज्दा': 'sajda', 'वतन': 'watan', 'प्यार': 'pyaar',
  'आसरा': 'aasra', 'घर': 'ghar', 'सहारा': 'sahaara', 'बचपन': 'bachpan', 'बहार': 'bahaar',
  'माँ': 'maan', 'सदा': 'sada', 'बच्चों': 'bachchon', 'बच्चे': 'bachche', 'क़रार': 'qaraar',
  'इब्तिदा': 'ibtida', 'रिज़्क़': 'rizq', 'इल्म': 'ilm', 'अम्न': 'amn', 'छाँव': 'chhaon',
  'पनाह': 'panaah', 'वफ़ा': 'wafa', 'ज़ुबाँ': 'zubaan', 'लिबास': 'libaas', 'एहसास': 'ehsaas',
  'फ़र्क़': 'farq', 'दीवार': 'deewaar', 'ख़ुशी': 'khushi', 'ग़म': 'gham', 'ईद': 'Eid',
  'दीप': 'deep', 'दीन': 'deen', 'हाथ': 'haath', 'फ़र्ज़': 'farz', 'अता': 'ata',
  'रहमत': 'rehmat', 'ख़ल्क़': 'khalq', 'अहद': 'ahad', 'ख़ैर': 'khair', 'इंसाफ़': 'insaaf', 'इन्साफ़': 'insaaf',
};

const VOWELS: Record<string, string> = {
  'अ': 'a', 'आ': 'aa', 'इ': 'i', 'ई': 'ee', 'उ': 'u', 'ऊ': 'oo',
  'ऋ': 'ri', 'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au',
};

const MATRAS: Record<string, string> = {
  'ा': 'aa', 'ि': 'i', 'ी': 'ee', 'ु': 'u', 'ू': 'oo',
  'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au',
};

const CONSONANTS: Record<string, string> = {
  'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'ङ': 'ng',
  'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh', 'ञ': 'ny',
  'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh', 'ण': 'n',
  'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n',
  'प': 'p', 'फ': 'ph', 'ब': 'b', 'भ': 'bh', 'म': 'm',
  'य': 'y', 'र': 'r', 'ल': 'l', 'व': 'w', 'श': 'sh',
  'ष': 'sh', 'स': 's', 'ह': 'h', 'क्ष': 'ksh', 'त्र': 'tr', 'ज्ञ': 'gy',
};

function devanagariCoreToRoman(rawCore: string): string {
  if (COMMON_DEVANAGARI_URDU_LEXICON[rawCore]) {
    return COMMON_DEVANAGARI_URDU_LEXICON[rawCore];
  }

  let res = '';
  const len = rawCore.length;
  for (let i = 0; i < len; i++) {
    const ch = rawCore[i];
    const nextIdx = i + 1;
    let hasNukta = false;

    let consonantSound = '';
    if (ch === '\u0958') consonantSound = 'q';
    else if (ch === '\u0959') consonantSound = 'kh';
    else if (ch === '\u095A') consonantSound = 'gh';
    else if (ch === '\u095B') consonantSound = 'z';
    else if (ch === '\u095C') consonantSound = 'r';
    else if (ch === '\u095D') consonantSound = 'rh';
    else if (ch === '\u095E') consonantSound = 'f';
    else if (nextIdx < len && rawCore[nextIdx] === '\u093C') {
      hasNukta = true;
      if (ch === 'क') consonantSound = 'q';
      else if (ch === 'ख') consonantSound = 'kh';
      else if (ch === 'ग') consonantSound = 'gh';
      else if (ch === 'ज') consonantSound = 'z';
      else if (ch === 'ड') consonantSound = 'r';
      else if (ch === 'ढ') consonantSound = 'rh';
      else if (ch === 'फ') consonantSound = 'f';
      else if (ch === 'झ') consonantSound = 'zh';
      else if (CONSONANTS[ch]) consonantSound = CONSONANTS[ch];
    } else if (CONSONANTS[ch]) {
      consonantSound = CONSONANTS[ch];
    }

    if (consonantSound) {
      if (hasNukta) i++;
      const after = i + 1 < len ? rawCore[i + 1] : '';

      if (after === '\u094D') {
        res += consonantSound;
        i++;
      } else if (MATRAS[after]) {
        res += consonantSound + MATRAS[after];
        i++;
      } else if (after === 'ं' || after === 'ँ') {
        res += consonantSound + 'an';
        i++;
      } else {
        const isEnd = i === len - 1;
        // Medial schwa deletion heuristic: in 3+ consonant stems where the next consonant has a long vowel matra
        // (e.g., समझ+ा -> samjha, निकल -> nikal, गुज़र -> guzar), suppress weak medial schwa after 2nd consonant
        const nextNext = i + 2 < len ? rawCore[i + 2] : '';
        const dropMedialSchwa =
          !isEnd &&
          i >= 1 &&
          Boolean(CONSONANTS[after] || PRECOMPOSED_NUKTA_TO_URDU[after]) &&
          Boolean(MATRAS[nextNext]);
        res += consonantSound + (isEnd || dropMedialSchwa ? '' : 'a');
      }
      continue;
    }

    if (VOWELS[ch]) {
      res += VOWELS[ch];
      continue;
    }

    if (MATRAS[ch]) {
      res += MATRAS[ch];
    } else if (ch === 'ं' || ch === 'ँ') {
      res += 'n';
    } else if (ch === 'ः') {
      res += 'h';
    } else if (ch === 'ॉ' || ch === 'ऑ') {
      res += 'o';
    } else if (ch === 'ॅ' || ch === 'ऍ') {
      res += 'e';
    } else if (ch !== '\u094D' && ch !== '\u093C' && !/[\u0900-\u097F]/.test(ch)) {
      res += ch;
    }
  }

  return res;
}

export function devanagariWordToRoman(rawWord: string): string {
  if (!rawWord || !/[\u0900-\u097F]/.test(rawWord)) return rawWord;

  return rawWord
    .replace(/[\u0900-\u0963\u0966-\u097F]+/g, (segment) => devanagariCoreToRoman(segment))
    .replace(/[।॥]/g, '.');
}

export function devanagariToRoman(text: string): string {
  const clean = sanitizeLyricLine(text);
  if (!clean) return '';
  const parts = clean.split(/(\s+)/);
  const out = parts
    .map(devanagariWordToRoman)
    .join('')
    .replace(/।/g, '.')
    .replace(/\\+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (out.length === 0) return '';
  return out.charAt(0).toUpperCase() + out.slice(1);
}

const URDU_WORD_TO_ROMAN: Record<string, string> = {
  'یہ': 'yeh', 'وہ': 'woh', 'ہے': 'hai', 'ہیں': 'hain', 'کا': 'ka', 'کی': 'ki', 'کے': 'ke',
  'کو': 'ko', 'سے': 'se', 'میں': 'mein', 'پر': 'par', 'پہ': 'pe', 'نہ': 'na', 'نہیں': 'nahin',
  'اور': 'aur', 'تو': 'toh', 'تُو': 'tu', 'بھی': 'bhi', 'ہی': 'hi', 'کیا': 'kya', 'کیوں': 'kyon',
  'کہاں': 'kahaan', 'کب': 'kab', 'کیسا': 'kaisa', 'کیسی': 'kaisi', 'کیسے': 'kaise',
  'دل': 'dil', 'عشق': 'Ishq', 'نور': 'Noor', 'حق': 'Haq', 'خدا': 'Khuda', 'رب': 'Rab',
  'مولا': 'Maula', 'اللہ': 'Allah', 'روح': 'rooh', 'خودی': 'khudi', 'خود': 'khud',
  'جہاں': 'jahaan', 'کائنات': 'kaainaat', 'حقیقت': 'haqeeqat', 'معرفت': 'maarifat',
  'بصیرت': 'baseerat', 'بصارت': 'basaarat', 'حجاب': 'hijaab', 'تجلی': 'tajalli',
  'ظلمت': 'zulmat', 'ظلمتوں': 'zulmaton', 'شعور': 'shaoor', 'عقل': 'aql', 'ادراک': 'idraak',
  'نگاہ': 'nigaah', 'چشم': 'chashm', 'ترجماں': 'tarjumaan', 'بےخبر': 'bekhabar',
};

export function urduToRomanUrdu(text: string): string {
  const trimmed = sanitizeLyricLine(text);
  if (!trimmed) return '';

  const charRomanMap: Record<string, string> = {
    'ا': 'a', 'آ': 'aa', 'أ': 'a', 'إ': 'i', 'ب': 'b', 'پ': 'p', 'ت': 't', 'ٹ': 't', 'ث': 's',
    'ج': 'j', 'چ': 'ch', 'ح': 'h', 'خ': 'kh', 'د': 'd', 'ڈ': 'd', 'ذ': 'z',
    'ر': 'r', 'ڑ': 'r', 'ز': 'z', 'ژ': 'zh', 'س': 's', 'ش': 'sh', 'ص': 's',
    'ض': 'z', 'ط': 't', 'ظ': 'z', 'ع': 'a', 'غ': 'gh', 'ف': 'f', 'ق': 'q',
    'ک': 'k', 'ك': 'k', 'گ': 'g', 'ل': 'l', 'م': 'm', 'ن': 'n', 'ں': 'n', 'و': 'o',
    'ؤ': 'o', 'ہ': 'h', 'ۃ': 'h', 'ھ': 'h', 'ء': '', 'ئ': 'i', 'ی': 'i', 'ے': 'e', 'ٰ': 'a',
    'ِ': '-e-', 'ُ': 'u', 'َ': 'a', 'ّ': '', '؟': '?', '،': ',', '۔': '.',
  };

  const tokens = trimmed.split(/(\s+)/);
  const converted = tokens.map((tok) => {
    if (!/[\u0600-\u06FF]/.test(tok)) return tok;
    const punctPrefix = tok.match(/^[،۔؟!.,'"()]+/)?.[0] || '';
    const punctSuffix = tok.match(/[،۔؟!.,'"()]+$/)?.[0] || '';
    const core = tok.slice(punctPrefix.length, tok.length - punctSuffix.length);
    const mapped = URDU_WORD_TO_ROMAN[core];
    const mapPunct = (p: string) => p.replace(/؟/g, '?').replace(/،/g, ',').replace(/۔/g, '.');
    if (mapped) return mapPunct(punctPrefix) + mapped + mapPunct(punctSuffix);

    let out = '';
    for (let i = 0; i < core.length; i++) {
      const ch = core[i];
      if (charRomanMap[ch] !== undefined) out += charRomanMap[ch];
      else out += ch;
    }
    return mapPunct(punctPrefix) + out + mapPunct(punctSuffix);
  });

  const res = converted.join('').replace(/\s+-\s*/g, '-').replace(/\s+/g, ' ').trim();
  if (res.length === 0) return '';
  return res.charAt(0).toUpperCase() + res.slice(1);
}

export const DEVANAGARI_TO_URDU_CHAR_MAP: Record<string, string> = {
  'अ': 'ا', 'आ': 'آ', 'इ': 'ا', 'ई': 'ای', 'उ': 'ا', 'ऊ': 'او', 'ए': 'اے', 'ऐ': 'اے', 'ओ': 'او', 'औ': 'او',
  'ा': 'ا', 'ि': '', 'ी': 'ی', 'ु': '', 'ू': 'و', 'े': 'ے', 'ै': 'ے', 'ो': 'و', 'ौ': 'و',
  'ं': 'ں', 'ँ': 'ں', 'ः': 'ہ',
  'क': 'ک', 'ख': 'کھ', 'ग': 'گ', 'घ': 'گھ', 'ङ': 'نگ',
  'च': 'چ', 'छ': 'چھ', 'ज': 'ج', 'झ': 'جھ', 'ञ': 'نج',
  'ट': 'ٹ', 'ठ': 'ٹھ', 'ड': 'ڈ', 'ढ': 'ڈھ', 'ण': 'ن',
  'त': 'ت', 'थ': 'تھ', 'द': 'د', 'ध': 'دھ', 'न': 'ن',
  'प': 'پ', 'फ': 'پھ', 'ब': 'ب', 'भ': 'بھ', 'म': 'م',
  'य': 'ی', 'र': 'ر', 'ल': 'ل', 'व': 'و', 'श': 'ش',
  'ष': 'ش', 'स': 'س', 'ह': 'ہ',
  'क़': 'ق', 'ख़': 'خ', 'ग़': 'غ', 'ज़': 'ز', 'फ़': 'ف',
  'ड़': 'ڑ', 'ढ़': 'ڑھ', 'झ़': 'ژ',
};

export const COMMON_DEVANAGARI_TO_URDU_WORDS: Record<string, string> = {
  // Core Urdu pronouns, particles, postpositions & verbs
  'ये': 'یہ', 'यह': 'یہ', 'वो': 'وہ', 'वह': 'وہ', 'वही': 'وہی', 'यही': 'یہی', 'यहीं': 'یہیں', 'वहीं': 'وہیں',
  'क्या': 'کیا', 'क्यों': 'کیوں', 'क्यूँ': 'کیوں', 'कहाँ': 'کہاں', 'कब': 'کب',
  'कैसा': 'کیسا', 'कैसी': 'کیسی', 'कैसे': 'کیسے', 'कितना': 'کتنا', 'कितनी': 'کتنی', 'कितने': 'کتنے',
  'कोई': 'کوئی', 'कुछ': 'کچھ', 'कौन': 'کون', 'सब': 'سب', 'सभी': 'سبھی',
  'है': 'ہے', 'हैं': 'ہیں', 'था': 'تھا', 'थी': 'تھی', 'थे': 'تھے', 'थीं': 'تھیں', 'हो': 'ہو', 'हूँ': 'ہوں',
  'का': 'کا', 'की': 'کی', 'के': 'کے', 'को': 'کو', 'से': 'سے', 'में': 'میں', 'पर': 'پر', 'पे': 'پہ', 'तक': 'تک',
  'न': 'نہ', 'ना': 'نہ', 'नहीं': 'نہیں', 'मत': 'مت', 'भी': 'بھی', 'ही': 'ہی', 'तो': 'تو',
  'और': 'اور', 'या': 'یا', 'मगर': 'مگر', 'अगर': 'اگر', 'फ़िर': 'پھر', 'फिर': 'پھر', 'फ़क़त': 'فقط',
  'इक': 'اک', 'एक': 'ایک', 'दो': 'دو', 'सौ': 'سو', 'सद': 'صد', 'हज़ार': 'ہزار', 'हज़ारों': 'ہزاروں', 'चंद': 'چند', 'कुल': 'کل',
  'मैं': 'میں', 'मैंने': 'میں نے', 'मुझ': 'مجھ', 'मुझे': 'مجھے', 'मुझको': 'مجھ کو', 'मेरा': 'میرا', 'मेरी': 'میری', 'मेरे': 'میرے',
  'तू': 'تو', 'तूने': 'تو نے', 'तुझ': 'تجھ', 'तुझे': 'تجھے', 'तेरा': 'تیرا', 'तेरी': 'تیری', 'तेरे': 'تیرے',
  'हम': 'ہم', 'हमने': 'ہم نے', 'हमें': 'ہمیں', 'हमको': 'ہم کو', 'हमारा': 'ہمارا', 'हमारी': 'ہماری', 'हमारे': 'ہمارے',
  'उस': 'اس', 'उसे': 'اسے', 'उसी': 'اسی', 'उसको': 'اس کو', 'उसने': 'اس نے', 'उसका': 'اس کا', 'उसकी': 'اس کی', 'उसके': 'اس کے', 'उसमें': 'اس میں', 'उससे': 'اس سے',
  'इस': 'اس', 'इसे': 'اسے', 'इसी': 'اسی', 'इसको': 'اس کو', 'इसने': 'اس نے', 'इसका': 'اس کا', 'इसकी': 'اس کی', 'इसके': 'اس کے', 'इसमें': 'اس میں',
  'जिस': 'جس', 'जिसे': 'جسے', 'जिसको': 'جس کو', 'जिसने': 'جس نے', 'जिसका': 'جس کا', 'जिसकी': 'جس کی', 'जिसके': 'جس کے',
  'किस': 'کس', 'किसे': 'کسے', 'किसी': 'کسی', 'किसको': 'کس کو', 'किसने': 'کس نے', 'किसका': 'کس کا', 'किसकी': 'کس کی', 'किसके': 'کس کے',
  'उन': 'ان', 'उनको': 'ان کو', 'उनकी': 'ان کی', 'उनके': 'ان کے', 'उनका': 'ان کا',
  'अपना': 'اپنا', 'अपने': 'اپنے', 'अपनी': 'اپنی', 'अपनों': 'اپنوں', 'ख़ुद': 'خود', 'खुद': 'خود', 'ख़ुदी': 'خودی',
  'हुआ': 'ہوا', 'हुई': 'ہوئی', 'हुए': 'ہوئے', 'लिया': 'لیا', 'दिया': 'دیا', 'किया': 'کیا', 'गया': 'گیا', 'गई': 'گئی', 'गए': 'گئے',
  'दे': 'دے', 'ले': 'لے', 'जा': 'جا', 'आ': 'آ', 'कर': 'کر', 'करता': 'کرتا', 'करते': 'کرتے', 'करती': 'کرتی', 'करें': 'کریں',
  'देखा': 'دیکھا', 'देखी': 'دیکھی', 'देखे': 'دیکھے', 'देखकर': 'دیکھ کر', 'समझा': 'سمجھا', 'समझे': 'سمجھے',
  'बैठा': 'بیٹھا', 'उठ': 'اٹھ', 'उठा': 'اٹھا', 'उठे': 'اٹھے', 'उतर': 'اتر', 'निकल': 'نکل', 'गुज़र': 'گزر',
  'गुज़रता': 'گزرتا', 'गुजरता': 'گزرتا', 'जगा': 'جگا', 'जागे': 'جاگے', 'बनाया': 'بنایا', 'बताया': 'بتایا',
  'मिला': 'ملا', 'मिले': 'ملے', 'मिली': 'ملی', 'चला': 'چلا', 'चले': 'چلے', 'चलें': 'چلیں',
  'रहा': 'رہا', 'रही': 'رہی', 'रहे': 'رہے', 'रहें': 'رہیں', 'आया': 'آیا', 'आए': 'آئے', 'आएँ': 'آئیں',
  // Classical Sufi, Persian & Arabic vocabulary (exact Perso-Arabic Nastaliq spelling)
  'ऐ': 'اے', 'अल्लाह': 'اللہ', 'ख़ुदा': 'خدا', 'ख़ुदाई': 'خدائی', 'रब': 'رب', 'मौला': 'مولا', 'ख़ालिक़': 'خالق', 'क़ादिर': 'قادر', 'बेनियाज़': 'بےنیاز',
  'नूर': 'نور', 'तर्जुमाँ': 'ترجماں', 'तरजुमाँ': 'ترجماں', 'रंग': 'رنگ', 'रंगत': 'رنگت', 'रंगों': 'رنگوں', 'रंगीन': 'رنگین',
  'अक्स': 'عکس', 'अक्सों': 'عکسوں', 'राज़': 'راز', 'राज़दाँ': 'رازداں', 'असरार': 'اسرار',
  'निगाह': 'نگاہ', 'निगाहों': 'نگاہوں', 'नज़र': 'نظر', 'नजर': 'نظر', 'चश्म': 'چشم', 'चश्मों': 'چشموں', 'चश्मे': 'چشمے',
  'महदूद': 'محدود', 'लामहदूद': 'لامحدود', 'हद': 'حد', 'हदों': 'حدوں', 'हुदूद': 'حدود', 'बेकराँ': 'بےکراں',
  'दावा': 'دعویٰ', 'इद्राक': 'ادراک', 'शऊर': 'شعور', 'अक़्ल': 'عقل', 'फ़िक्र': 'فکر', 'ख़याल': 'خیال', 'ख्याल': 'خیال',
  'पैग़ाम': 'پیغام', 'पैग़ामबर': 'پیغامبر', 'पयाम': 'پیام', 'पयामों': 'پیاموں',
  'मग़्ज़': 'مغز', 'ज़ेहन': 'ذہن', 'अंजाम': 'انجام', 'आग़ाज़': 'آغاز', 'इब्तिदा': 'ابتدا', 'इख़्तिताम': 'اختتام',
  'ज़ुल्मत': 'ظلمت', 'ज़ुल्मतों': 'ظلمتوں', 'शब': 'شب', 'सहर': 'سحر', 'शफ़क़': 'شفق', 'लाली': 'لالی',
  'मुफ़स्सिर': 'مفسر', 'तफ़्सीर': 'تفسیر', 'मुहक़्क़िक़': 'محقق', 'तहक़ीक़': 'تحقیق', 'मुफ़क्किर': 'مفکر',
  'तजल्ली': 'تجلی', 'तजल्लियात': 'تجلیات', 'ज़ुहूर': 'ظہور', 'इज़हार': 'اظہار', 'अयाँ': 'عیاں', 'निहाँ': 'نہاں', 'पोशीदा': 'پوشیدہ',
  'अजब': 'عجب', 'फ़ितरत': 'فطرت', 'क़ुदरत': 'قدرت', 'कुदरत': 'قدرت', 'करिश्मा': 'کرشمہ', 'निज़ाम': 'نظام',
  'क़ायम': 'قائم', 'बज़्म': 'بزم', 'महफ़िल': 'محفل', 'अंजुमन': 'انجمن', 'हस्ती': 'ہستی', 'वजूद': 'وجود', 'ज़ात': 'ذات',
  'बेख़बर': 'بےخبر', 'ख़बर': 'خبر', 'बयाँ': 'بیاں', 'बयान': 'بیان', 'कलाम': 'کلام', 'सुख़न': 'سخن',
  'हिजाब': 'حجاب', 'हिजाबात': 'حجابات', 'पर्दा': 'پردہ', 'पर्दे': 'پردے', 'नक़ाब': 'نقاب',
  'हक़ीक़त': 'حقیقت', 'हक़': 'حق', 'हक': 'حق', 'बातिल': 'باطل', 'सच': 'سچ', 'ख़्वाब': 'خواب', 'ख्वाब': 'خواب', 'ख़्वाबों': 'خوابوں',
  'आगे': 'آگے', 'पीछे': 'پیچھے', 'जहाँ': 'جہاں', 'जहान': 'جہان', 'दुनिया': 'دنیا', 'आलम': 'عالم', 'काएनात': 'کائنات', 'कायनात': 'کائنات',
  'तलाश': 'تلاش', 'जुस्तजू': 'جستجو', 'तलबगार': 'طلبگار', 'तालिब': 'طالب', 'ज़ाइर': 'زائر', 'मुसाफ़िर': 'مسافر', 'मुसाफिर': 'مسافر',
  'आफ़्ताब': 'آفتاب', 'माहताब': 'ماہتاب', 'कहकशाँ': 'کہکشاں', 'अफ़लाक': 'افلاک', 'सहाब': 'سحاب', 'बादल': 'بادل', 'बादलों': 'بادلوں',
  'गुल': 'گل', 'फूल': 'پھول', 'चमन': 'چمن', 'बहार': 'بہار', 'शजर': 'شجر', 'अशजार': 'اشجار', 'जंगल': 'جنگل',
  'मौज': 'موج', 'मौजों': 'موجوں', 'दरिया': 'دریا', 'आब': 'آب', 'हवा': 'ہوا', 'ख़ाक': 'خاک',
  'इशारा': 'اشارہ', 'इशारों': 'اشاروں', 'निशाँ': 'نشاں', 'निशान': 'نشان', 'निशानियों': 'نشانیوں', 'आयात': 'آیات', 'किताब': 'کتاب',
  'ग़ुरूर': 'غرور', 'सुरूर': 'سرور', 'यक़ीं': 'یقیں', 'यक़ीन': 'یقین', 'ईमान': 'ایمان', 'अक़ीदत': 'عقیدت',
  'रसाई': 'رسائی', 'सूरत': 'صورت', 'सीरत': 'سیرت', 'अभी': 'ابھی', 'बाक़ी': 'باقی', 'मंज़िल': 'منزل', 'मंजिल': 'منزل',
  'बसीरत': 'بصیرت', 'बसीरतों': 'بصیرتوں', 'बसारत': 'بصارت', 'बसारतों': 'بصارتوں',
  'तिलिस्म': 'طلسم', 'बू': 'بو', 'बातिन': 'باطن', 'ज़ाहिर': 'ظاہر', 'जानिब': 'جانب', 'सफ़र': 'سفر', 'सफर': 'سفر',
  'जमाल': 'جمال', 'जलाल': 'جلال', 'कमाल': 'کمال', 'मुतलक़': 'مطلق',
  'शिकस्त': 'شکست', 'वह्म': 'وہم', 'गुमाँ': 'گماں', 'गुमान': 'گمان', 'फ़रेब': 'فریب',
  'परवाज़': 'پرواز', 'रूह': 'روح', 'रूहानी': 'روحانی', 'दिल': 'دل', 'दिलों': 'دلوں', 'जान': 'جان', 'जिस्म': 'جسم',
  'इम्तिहाँ': 'امتحاں', 'इम्तिहान': 'امتحان', 'मारिफ़त': 'معرفت', 'इरफ़ान': 'عرفان', 'इरफ़ानी': 'عرفانی',
  'हयात': 'حیات', 'ज़िंदगी': 'زندگی', 'महरूम': 'محروم', 'आख़िरी': 'آخری', 'अव्वल': 'اول', 'दोम': 'دوم', 'सोम': 'سوم', 'चहारुम': 'چہارم',
  'तराना': 'ترانہ', 'उरूज': 'عروج', 'मुखड़ा': 'مکھڑا', 'बंद': 'بند',
  'शायर': 'شاعر', 'नौजवान': 'نوجوان', 'कोरस': 'کورس',
  'इश्क़': 'عشق', 'इश्क': 'عشق', 'फ़ना': 'فنا', 'बक़ा': 'بقا', 'ज़िक्र': 'ذکر', 'तस्बीह': 'تسبیح',
  'ख़ामोश': 'خاموش', 'खामोश': 'خاموش', 'ख़ामोशी': 'خاموشی', 'सुकूत': 'سکوت',
  'मीज़ान': 'میزان', 'तवाज़ुन': 'توازن', 'अमानत': 'امانت', 'अमानतदार': 'امانت دار', 'ख़लीफ़ा': 'خلیفہ',
  'इंसान': 'انسان', 'इंसाँ': 'انساں', 'मख़लूक़': 'مخلوق', 'ख़ल्क़': 'خلق', 'आलमगीर': 'عالمگیر',
  'नेमत': 'نعمت', 'रहमत': 'رحمت', 'करम': 'کرم', 'अता': 'عطا', 'रज़ा': 'رضا', 'दुआ': 'دعا', 'सज्दा': 'سجدہ', 'सज्दों': 'سجدوں', 'इबादत': 'عبادت',
  'इल्म': 'علم', 'हुनर': 'ہنر', 'अमल': 'عمل', 'हिसाब': 'حساب', 'इंसाफ़': 'انصاف', 'इन्साफ़': 'انصاف', 'क़ानून': 'قانون',
  'एहतराम': 'احترام', 'इज़्ज़त': 'عزت', 'फ़र्ज़': 'فرض', 'अहद': 'عہد', 'वादा': 'وعدہ', 'वफ़ा': 'وفا',
  'अम्न': 'امن', 'ख़ैर': 'خیر', 'पनाह': 'پناہ', 'आसरा': 'آسرا', 'सहारा': 'سہارا', 'मकाँ': 'مکاں', 'मकान': 'مکان',
  'ज़मीं': 'زمیں', 'ज़मीन': 'زمین', 'वतन': 'وطن', 'कश्मीर': 'کشمیر', 'चराग़': 'چراغ', 'चिराग़': 'چراغ',
  'राह': 'راہ', 'राहों': 'راہوں', 'राहबर': 'راہبر', 'रहनुमा': 'رہنما',
  'रिज़्क़': 'رزق', 'लिबास': 'لباس', 'ज़ुबाँ': 'زباں', 'एहसास': 'احساس', 'फ़र्क़': 'فرق',
  'ख़ौफ़': 'خوف', 'ग़म': 'غم', 'ख़ुशी': 'خوشی', 'दर्द': 'درد', 'ज़ख़्म': 'زخم', 'ज़ख़्मों': 'زخموں', 'मरहम': 'مرہم',
  'औलिया': 'اولیاء', 'फ़क़्र': 'فقر', 'फ़क़ीरी': 'فقیری', 'ज़मीर': 'ضمیر', 'होश': 'ہوش', 'बेहोश': 'بےہوش', 'बेदार': 'بیدار',
};

const PRECOMPOSED_NUKTA_TO_URDU: Record<string, string> = {
  '\u0958': 'ق', // क़
  '\u0959': 'خ', // ख़
  '\u095A': 'غ', // ग़
  '\u095B': 'ز', // ज़
  '\u095C': 'ڑ', // ड़
  '\u095D': 'ڑھ', // ढ़
  '\u095E': 'ف', // फ़
};

function devanagariCoreToUrdu(rawCore: string): string {
  if (COMMON_DEVANAGARI_TO_URDU_WORDS[rawCore]) {
    return COMMON_DEVANAGARI_TO_URDU_WORDS[rawCore];
  }

  // Collapse geminate consonants (C + halant + identical C -> single C, since Urdu uses tashdeed/single letter)
  const collapsed = rawCore.replace(/([\u0915-\u0939\u0958-\u095F]\u093C?)\u094D\1/g, '$1');
  if (COMMON_DEVANAGARI_TO_URDU_WORDS[collapsed]) {
    return COMMON_DEVANAGARI_TO_URDU_WORDS[collapsed];
  }

  let out = '';
  const len = collapsed.length;
  for (let i = 0; i < len; i++) {
    const ch = collapsed[i];
    const nextIdx = i + 1;
    const isFinal = i === len - 1;

    if (PRECOMPOSED_NUKTA_TO_URDU[ch] !== undefined) {
      out += PRECOMPOSED_NUKTA_TO_URDU[ch];
      continue;
    }
    if (nextIdx < len && collapsed[nextIdx] === '\u093C') {
      const pair = ch + '\u093C';
      if (DEVANAGARI_TO_URDU_CHAR_MAP[pair] !== undefined) {
        out += DEVANAGARI_TO_URDU_CHAR_MAP[pair];
        i++;
        continue;
      }
    }

    // Position-aware Urdu cursive letters:
    // 1. Medial े / ै MUST use Choti Ye (ی) so it joins cursively; Bari Ye (ے) is strictly word-final!
    if (ch === 'े' || ch === 'ै') {
      out += isFinal ? 'ے' : 'ی';
      continue;
    }
    // 2. Medial ं / ँ MUST use Noon (ن) so it joins cursively; Noon Ghunna (ں) is strictly word-final!
    if (ch === 'ं' || ch === 'ँ') {
      out += isFinal ? 'ں' : 'ن';
      continue;
    }

    if (DEVANAGARI_TO_URDU_CHAR_MAP[ch] !== undefined) {
      out += DEVANAGARI_TO_URDU_CHAR_MAP[ch];
    } else if (ch === 'ॉ' || ch === 'ऑ') {
      out += 'و';
    } else if (ch === 'ॅ' || ch === 'ऍ') {
      out += isFinal ? 'ے' : 'ی';
    } else if (ch === 'ृ') {
      out += 'ر';
    } else if (ch !== '\u094D' && ch !== '\u093C' && !/[\u0900-\u097F]/.test(ch)) {
      out += ch;
    }
  }
  return out;
}

export function devanagariToUrdu(text: string): string {
  const clean = sanitizeLyricLine(text);
  if (!clean) return '';

  // 1. Resolve Persian/Urdu compound connectors BEFORE generic hyphen conversion:
  //    X-ओ-Y  ->  X و Y   (e.g., रंग-ओ-नूर -> رنگ و نور, वह्म-ओ-गुमाँ -> وہم و گماں)
  //    X-ए-Y  ->  Izafat  (e.g., दावा-ए-इद्राक -> دعوائے ادراک, पर्दा-ए-शब -> پردۂ شب, बज़्म-ए-हस्ती -> بزمِ ہستی)
  let processed = clean.replace(
    /([\u0900-\u097F]+)-ओ-([\u0900-\u097F]+)/g,
    (_, left: string, right: string) => `${devanagariCoreToUrdu(left)} و ${right}`
  );

  // Repeat Izafat resolution left-to-right so chained Izafats (ज़ाइर-ए-राह-ए-मारिफ़त) convert cleanly
  let prev = '';
  while (processed !== prev && /([\u0900-\u097F\u0600-\u06FF]+)-ए-([\u0900-\u097F]+)/.test(processed)) {
    prev = processed;
    processed = processed.replace(
      /([\u0900-\u097F\u0600-\u06FF]+)-ए-([\u0900-\u097F]+)/,
      (_, leftRaw: string, rightRaw: string) => {
        const leftUrdu = /[\u0600-\u06FF]/.test(leftRaw) ? leftRaw : devanagariCoreToUrdu(leftRaw);
        const rightUrdu = devanagariCoreToUrdu(rightRaw);
        if (leftUrdu.endsWith('ٰ')) {
          // e.g. دعویٰ -> دعوائے
          return `${leftUrdu.slice(0, -1).replace(/ی$/, '')}ائے ${rightUrdu}`;
        }
        if (leftUrdu.endsWith('ا') || leftUrdu.endsWith('و')) {
          return `${leftUrdu}ئے ${rightUrdu}`;
        }
        if (leftUrdu.endsWith('ہ')) {
          return `${leftUrdu.slice(0, -1)}ۂ ${rightUrdu}`;
        }
        if (leftUrdu.endsWith('ی') || leftUrdu.endsWith('ے')) {
          return `${leftUrdu}ٔ ${rightUrdu}`;
        }
        return `${leftUrdu}ِ ${rightUrdu}`;
      }
    );
  }

  return processed
    .replace(/[\u0900-\u0963\u0966-\u097F]+/g, (segment) => devanagariCoreToUrdu(segment))
    .replace(/[।॥]/g, '۔')
    .replace(/,/g, '،')
    .replace(/\?/g, '؟')
    .replace(/\\+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * High-reliability Roman Urdu resolver:
 * Guarantees that any text provided (Devanagari, Urdu script, or Roman Urdu)
 * is safely resolved to clean Roman Urdu characters, NEVER leaving raw Devanagari/Urdu or Markdown `\`.
 */
export function toRomanUrdu(text?: string | null): string {
  const clean = sanitizeLyricLine(text);
  if (!clean) return '';
  let out = clean;

  if (/[\u0900-\u097F]/.test(out)) {
    out = devanagariToRoman(out);
  }
  if (/[\u0600-\u06FF]/.test(out)) {
    out = urduToRomanUrdu(out);
  }

  return normalizeCanonicalRomanUrdu(out.replace(/\\+$/g, '').trim());
}

/**
 * Authoritative Any-Script (Urdu, Devanagari, Roman Urdu, or Mixed) -> Pure Urdu Nastaliq resolver.
 * Guarantees 100% pure Perso-Arabic script output with zero Latin or Devanagari contamination.
 */
export function toUrduNastaliq(text?: string | null): string {
  const clean = sanitizeLyricLine(text);
  if (!clean) return '';
  let out = clean;

  if (/[\u0900-\u097F]/.test(out)) {
    out = devanagariToUrdu(out);
  }
  if (/[A-Za-z]/.test(out)) {
    out = romanUrduToUrdu(out);
  }

  return normalizeUrduNastaliqText(out);
}

/**
 * Authoritative Any-Script (Urdu, Devanagari, Roman Urdu, or Mixed) -> Pure Urdu-Preserving Devanagari resolver.
 * Preserves original Urdu vocabulary & nukta phonology without substituting Hindi/Sanskrit synonyms.
 */
export function toDevanagariUrdu(text?: string | null): string {
  const clean = sanitizeLyricLine(text);
  if (!clean) return '';
  let out = clean;

  if (/[A-Za-z]/.test(out)) {
    out = romanUrduToDevanagari(out);
  }
  if (/[\u0600-\u06FF]/.test(out)) {
    out = urduNastaliqToDevanagari(out);
  }

  return out.replace(/\\+$/g, '').replace(/\s+/g, ' ').trim();
}
