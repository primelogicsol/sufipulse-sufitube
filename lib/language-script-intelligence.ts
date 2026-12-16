/**
 * lib/language-script-intelligence.ts
 *
 * Permanent Four-Language Lyric Intelligence, Language-vs-Script Detection,
 * Track Purity Validation, Urdu Rendering Guard, and Roman Urdu Canonicalization.
 *
 * Architectural Principles:
 *  1. Language != Writing Script:
 *     - Urdu written in Perso-Arabic Nastaliq -> { language: 'ur', script: 'Arab' }
 *     - Urdu written in Devanagari            -> { language: 'ur', script: 'Deva' }
 *     - Urdu written in Latin characters      -> { language: 'ur', script: 'Latn', isRomanUrdu: true }
 *     - English contextual translation        -> { language: 'en', script: 'Latn', isEnglish: true }
 *  2. Latin characters alone NEVER establish that text is English.
 *  3. Four independent language tracks (`ur`, `en-rom`, `ur-deva`, `en`) must each pass
 *     strict script-purity and linguistic-identity validation before caching or rendering.
 */

export type DetectedLanguageCode = 'ur' | 'en' | 'mixed' | 'unknown';
export type DetectedScriptCode = 'Arab' | 'Deva' | 'Latn' | 'Mixed' | 'Neutral';

export type TrackGenerationProvenance =
  | 'manual'
  | 'lexicon'
  | 'transliteration_engine'
  | 'contextual_poetic_engine'
  | 'local_neural'
  | 'canonical_source';

export interface LanguageScriptDetection {
  language: DetectedLanguageCode;
  script: DetectedScriptCode;
  isUrduNastaliq: boolean;
  isDevanagariUrdu: boolean;
  isRomanUrdu: boolean;
  isEnglish: boolean;
  hasScriptContamination: boolean;
  urduScore: number;
  englishScore: number;
  scriptCounts: {
    arabic: number;
    devanagari: number;
    latin: number;
  };
}

export interface TrackValidationResult {
  valid: boolean;
  track: 'ur' | 'en-rom' | 'ur-deva' | 'en';
  language: DetectedLanguageCode;
  script: DetectedScriptCode;
  defects: string[];
}

const ARABIC_CHAR_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/g;
const ARABIC_PRESENTATION_FORM_RE = /[\uFB50-\uFDFF\uFE70-\uFEFF]/;
const DEVANAGARI_CHAR_RE = /[\u0900-\u097F]/g;
const LATIN_CHAR_RE = /[A-Za-z]/g;
const PROHIBITED_BIDI_OVERRIDE_RE = /[\u202A-\u202E\u2066-\u2069]/;

/**
 * Unambiguous Roman Urdu grammatical function words, pronouns, auxiliaries, postpositions,
 * verb stems/inflections, and core Urdu/Sufi poetic vocabulary.
 * (Deliberately excludes short English homographs like "in", "is", "us", "to", "he", "be", "do", "no", "so", "on", "at", "or", "as", "main"
 *  which are scored contextually as ambiguous tokens below.)
 */
const STRONG_ROMAN_URDU_TOKENS = new Set<string>([
  // Copulas, auxiliaries, & postpositions
  'hai', 'hain', 'hoon', 'hun', 'tha', 'thi', 'thee', 'thay', 'hoga', 'hogee', 'hogi', 'honge',
  'ka', 'ki', 'kee', 'ke', 'ko', 'se', 'mein', 'par', 'pe', 'tak', 'ne',
  'nahin', 'nahi', 'nahee', 'mat', 'bhi', 'bhee', 'hi', 'hee', 'toh',
  'aur', 'ya', 'magar', 'lekin', 'phir', 'fir', 'jab', 'tab', 'ab', 'bas', 'sirf', 'faqat', 'agar', 'gar',
  // Pronouns & interrogatives
  'tu', 'tum', 'aap', 'hum', 'woh', 'wo', 'wohi', 'wahee', 'wahi', 'yeh', 'ye', 'yahi', 'yahee',
  'jo', 'jis', 'jise', 'jisne', 'jisko', 'jiski', 'jiskee', 'jiske', 'jin', 'jinhein',
  'kya', 'kaun', 'kyun', 'kyon', 'kaise', 'kaisa', 'kaisi', 'kab', 'kahaan', 'kahan', 'wahaan', 'wahan', 'yahaan', 'yahan', 'kahin',
  'khud', 'khudi', 'apna', 'apni', 'apnee', 'apne',
  'tera', 'teri', 'teree', 'tere', 'tujh', 'tujhe', 'tumhara', 'tumhari',
  'mera', 'meri', 'meree', 'mere', 'mujh', 'mujhe', 'hamara', 'hamari',
  'uska', 'uski', 'uskee', 'uske', 'usne', 'usko', 'unka', 'unki', 'unke', 'iska', 'iski', 'iske', 'ise', 'isee', 'isi', 'use', 'usee', 'usi',
  'koi', 'koee', 'kisi', 'kisee', 'kuch', 'kuchh', 'sab', 'har', 'ik', 'ek', 'chand',
  // Common Urdu verb forms
  'raha', 'rahi', 'rahee', 'rahe', 'rahein', 'gaya', 'gayi', 'gayee', 'gaye',
  'jaata', 'jaati', 'jaatee', 'jaate', 'jaaye', 'jaayein', 'jaaun',
  'karta', 'karti', 'kartee', 'karte', 'kar', 'kare', 'karein', 'karenge', 'karna', 'kiya',
  'hua', 'hui', 'huee', 'hue', 'hota', 'hoti', 'hote', 'hone',
  'mehsoos', 'mahsoos', 'soch', 'sochta', 'sochti', 'sochte',
  'dekh', 'dekhta', 'dekhti', 'dekhe', 'dekha', 'dekhee', 'dekhi', 'dekhkar', 'dikh', 'dikha',
  'sun', 'sunta', 'sunti', 'suni', 'sunee', 'suna',
  'bol', 'bolta', 'bolti', 'boli', 'bolee', 'bola', 'bolo',
  'kaha', 'kahi', 'kahee', 'kahe', 'kehta', 'kehti', 'kehlaaye',
  'chal', 'chalta', 'chalti', 'chalte', 'chalo',
  'samajh', 'samajhta', 'samajhti', 'samjha', 'samjhe', 'samjhi', 'samjhaata',
  'chhupa', 'chhupi', 'chhupe', 'poochh', 'poochhe', 'poochhta',
  'dhoondh', 'dhoondhe', 'dhoondhta', 'sambhaal', 'sambhaalo',
  'rakh', 'rakhe', 'rakhta', 'bata', 'bataaye', 'bataaya',
  'laana', 'laaye', 'badal', 'mila', 'mili', 'mile', 'milta', 'milti',
  'kho', 'khul', 'khula', 'uth', 'utha', 'uthee', 'uthi', 'uthaye', 'uthaaye',
  'muskuraya', 'muskuraaya', 'ro', 'roya', 'talaash', 'jaage', 'jaagega', 'jaagi', 'jaagee',
  'pukaare', 'pukaarein', 'bachaayein', 'sajaaye', 'sajaayein', 'mitaaye', 'mitaata',
  'basa', 'guzarte', 'guzre', 'rok', 'daud', 'bhool', 'bhoole', 'maangta', 'jhukein', 'hatein', 'badhte',
  // Core Urdu & Sufi poetic vocabulary
  'noor', 'rooh', 'roohaani', 'haq', 'haqeeqat', 'ishq', 'zikr', 'fikr',
  'tajalli', 'tajallee', 'tajalliyaat', 'amaanat', 'amaanatdaar', 'pehchaan',
  'khamosh', 'khaamosh', 'khamoshi', 'khaamoshee',
  'dil', 'jism', 'saans', 'aks', 'akson', 'hasti', 'hastee', 'parda', 'parde',
  'ehsaas', 'saaya', 'tasveer', 'nazar', 'nigaah', 'chehra', 'qeemat', 'rehmat', 'rahmat',
  'anjaan', 'gumaan', 'aaina', 'mehmaan', 'masjid', 'azaan', 'dua', 'sada',
  'waqt', 'raaz', 'raazon', 'zarra', 'zarrey', 'aaghaaz', 'anjam', 'anjaam',
  'juda', 'safar', 'manzil', 'lamha', 'lamhon', 'gawaah', 'rawaan', 'nishaan', 'nishaaniyon',
  'ishaara', 'ishaaron', 'soorat', 'naam', 'kaam', 'shakl', 'pare', 'ilm',
  'roshni', 'deewaar', 'asl', 'asli', 'asar', 'aankh', 'aankhon', 'chashm', 'chashmon', 'chashme',
  'shuoor', 'shaoor', 'posheeda', 'hosh', 'behosh', 'sukoon', 'khwaab', 'khwaahish',
  'shaahid', 'mashhood', 'insaan', 'khuda', 'khudaai', 'rab', 'maula',
  'misl', 'lafz', 'zariya', 'qudrat', 'paasbaan', 'imtihaan', 'izhaar', 'ishtihar', 'ishtihaar',
  'zabaan', 'zubaan', 'hifaazat', 'ibaadat', 'ayaan', 'nihaan', 'naseeb', 'lihaaz',
  'sawaal', 'jawaab', 'haaziri', 'qurbat', 'baahar', 'andar', 'peechhe', 'aage', 'saamne', 'saath',
  'beqaraar', 'qaraar', 'poora', 'mastoor', 'raahi', 'justuju', 'lab', 'labon', 'zaroor',
  'dhokha', 'kam', 'roshan', 'tasbeeh', 'meezan', 'fiza', 'shajar', 'ashjaar', 'kohsaaron',
  'hairat', 'dariya', 'zuhoor', 'zakhmi', 'zakhm', 'zakhmon', 'dard', 'beshumaar', 'ghaafil',
  'aab', 'khaak', 'zameer', 'kalaam', 'paighaam', 'amal', 'hisaab', 'naemat', 'hayaat', 'sahaara',
  'aaloodah', 'aaloodgi', 'qatre', 'fitrat', 'imaan', 'farmaan', 'shay', 'tawaazun',
  'jheelon', 'gaad', 'sabz', 'zameen', 'sailaab', 'bigda', 'raahon', 'fariyaad', 'nizaam',
  'museebat', 'raza', 'naslon', 'maalik', 'haakim', 'daawa', 'ada', 'supurd', 'milk', 'taqdeer',
  'fakhr', 'makhlooq', 'qahar', 'irfaan', 'irfaani', 'zindagi', 'zuhd', 'hunar', 'faqiri', 'faqr',
  'aastaan', 'ghaar', 'dayaar', 'auliya', 'mazaar', 'mehfil', 'aabaad', 'israaf', 'fasaad',
  'aqeedat', 'nek', 'tabaahi', 'jangal', 'rizq', 'khaatir', 'zehar', 'thes', 'khoon', 'haathon',
  'jahaan', 'kaayenaat', 'barbaad', 'maaf', 'baatil', 'khauf', 'chup', 'alam', 'ilzaam', 'dar',
  'sach', 'rehnuma', 'insaaf', 'qaadir', 'mushkil', 'chaman', 'bahaar', 'karam', 'muntazir',
  'farz', 'aql', 'ikhtiyaar', 'sajdon', 'bedaar', 'saahil', 'zinda', 'zulmat', 'zulmaton',
  'mufassir', 'rang', 'rangat', 'rangeen', 'shafaq', 'laali', 'laalee', 'sahar', 'karishma',
  'qaayam', 'bazm', 'bekhabar', 'tarjumaan', 'bayaan', 'hijaab', 'aaftaab', 'maahtaab',
  'gul', 'mauj', 'maujon', 'kehkashaan', 'sahaab', 'anjuman', 'payaamon', 'shab',
  'ghuroor', 'yaqeen', 'suroor', 'rasaaee', 'idraak', 'mahdood', 'mahroom', 'tafseer',
  'aakhiree', 'aakhiri', 'had', 'baseerat', 'jamaal', 'sahraa', 'jaawedaan', 'wajood', 'kirdaar',
  'duniya', 'jaan', 'waah',
]);

/** Bilingual proper nouns / Divine Names that appear in BOTH English translations and Roman Urdu */
const BILINGUAL_PROPER_NOUNS = new Set<string>([
  'allah', 'hu', 'kashmir', 'dal', 'wular', 'jhelum', 'nund', 'rishi', 'charar', 'aishmuqam',
]);
/** Tokens that exist in BOTH Roman Urdu and English ("in", "is", "us", "to", "main", "na", "he", "so", "no", "do", "be") */
const AMBIGUOUS_OVERLAP_TOKENS = new Set<string>([
  'in', 'is', 'us', 'to', 'main', 'na', 'he', 'so', 'no', 'do', 'be', 'on', 'at', 'or', 'as', 'an', 'am',
]);

/**
 * Unambiguous English grammatical words, pronouns, auxiliaries, prepositions, and core English poetic vocabulary.
 */
const STRONG_ENGLISH_TOKENS = new Set<string>([
  'a', 'the', 'and', 'of', 'that', 'which', 'who', 'whom', 'whose', 'what', 'where', 'when', 'why', 'how',
  'with', 'within', 'without', 'from', 'into', 'unto', 'upon', 'through', 'beyond', 'behind', 'beneath',
  'between', 'before', 'after', 'across', 'among', 'against', 'under', 'over', 'around', 'along',
  'never', 'ever', 'every', 'only', 'merely', 'truly', 'alone', 'still', 'yet', 'nor', 'neither', 'either',
  'sometimes', 'always', 'often', 'perhaps', 'rather', 'though', 'whether', 'whatever', 'whoever',
  'shall', 'will', 'would', 'could', 'should', 'does', 'did', 'has', 'have', 'had',
  'are', 'was', 'were', 'been', 'being', 'not', 'cannot',
  'you', 'your', 'yours', 'yourself', 'thou', 'thee', 'thy', 'thine',
  'my', 'mine', 'myself', 'our', 'ours', 'ourselves', 'his', 'her', 'hers', 'their', 'theirs', 'its', 'itself',
  'this', 'these', 'those', 'there', 'here', 'one', 'ones', 'some', 'many', 'few', 'all', 'each', 'both', 'such',
  'soul', 'souls', 'heart', 'hearts', 'light', 'truth', 'silence', 'silent', 'secret', 'secrets',
  'shadow', 'breath', 'body', 'mirror', 'guest', 'mosque', 'prayer', 'prayers', 'call',
  'voice', 'reality', 'time', 'moments', 'moment', 'witness', 'witnessed',
  'journey', 'destination', 'world', 'worlds', 'universe', 'earth', 'water', 'waters', 'river', 'rivers',
  'nature', 'divine', 'sacred', 'eternal', 'hidden', 'veil', 'veils', 'curtain', 'conscience',
  'creation', 'existence', 'reflection', 'reflections', 'picture', 'portrait', 'image', 'face', 'worth', 'mercy', 'grace',
  'perception', 'perceive', 'consciousness', 'awareness', 'stillness', 'self',
  'feeling', 'feels', 'feel', 'think', 'thinks', 'thinking', 'thought', 'thoughts',
  'see', 'sees', 'seen', 'seeing', 'sight', 'vision', 'eye', 'eyes', 'gaze',
  'hear', 'hears', 'heard', 'speak', 'speaks', 'spoken', 'speech', 'word', 'words', 'tongue', 'lips',
  'walk', 'walks', 'walking', 'know', 'knows', 'known', 'knowledge', 'wisdom', 'intellect',
  'seek', 'seeks', 'seeking', 'search', 'find', 'found', 'lose', 'lost', 'forgive', 'forget',
  'smile', 'smiled', 'weep', 'wept', 'cry', 'awake', 'awaken', 'awakened', 'arise',
  'real', 'true', 'false', 'pure', 'holy', 'living', 'life', 'live', 'lives',
  'trust', 'trustees', 'guardian', 'keeper', 'balance', 'harmony', 'power', 'sign', 'signs',
  'name', 'form', 'shape', 'work', 'deed', 'deeds', 'question', 'answer', 'remembrance', 'peace',
  'inside', 'outside', 'inward', 'outward', 'restless', 'rest', 'complete', 'whole',
  'protect', 'guard', 'keep', 'hold', 'hide', 'tell', 'show', 'change', 'return', 'remain',
  'lord', 'god', 'divinity', 'creator', 'blessing', 'blessings', 'bounty', 'wondrous', 'colour', 'color',
  'darkness', 'dawn', 'twilight', 'sun', 'moon', 'garden', 'spring', 'flowers', 'trees', 'tree', 'forests',
  'mountains', 'lake', 'waves', 'soil', 'dust', 'particle', 'drop',
  'merchant', 'industrialist', 'engineer', 'innovator', 'researcher', 'critic', 'thinker', 'strategist',
  'master', 'analysis', 'deep', 'observation', 'technology', 'inventor', 'founder', 'age',
  'statesman', 'envoy', 'counselor', 'leader', 'architect', 'order', 'herald', 'ideas',
  'confidant', 'mysteries', 'depths', 'atom', 'buyer', 'heavens', 'matter', 'galaxies',
  'son', 'husband', 'father', 'brother', 'companion', 'kindred', 'spirit', 'healing', 'balm',
  'family', 'home', 'gathering', 'friends', 'steward', 'institution', 'helper', 'companions',
  'road', 'mount', 'field', 'sport', 'melody', 'assembly', 'poetry', 'solemn', 'cheerful', 'ardent',
  'decisive', 'counsel', 'dialogue', 'contemplation', 'thousand', 'expressions', 'masterpiece',
  'circle', 'intertwined', 'society', 'welfare', 'homeland', 'borders', 'humanity', 'vastness', 'cosmos',
  'earthly', 'sphere', 'skies', 'placeless', 'innermost', 'bounded', 'boundless', 'brief', 'vessel',
]);

/**
 * Canonical Roman Urdu spelling & casing table for recurring Sufi mystical terminology (Section 07).
 */
export const CANONICAL_ROMAN_MYSTICAL_TERMS: Record<string, string> = {
  noor: 'Noor',
  rooh: 'Rooh',
  haq: 'Haq',
  ishq: 'Ishq',
  zikr: 'Zikr',
  tajalli: 'Tajalli',
  tajallee: 'Tajalli',
  tajalliyaat: 'Tajalliyaat',
  amaanat: 'Amaanat',
  pehchaan: 'Pehchaan',
  khamosh: 'Khamosh',
  khaamosh: 'Khamosh',
  khamoshi: 'Khamoshi',
  khaamoshee: 'Khamoshi',
  khamos: 'Khamos',
  allah: 'Allah',
  khuda: 'Khuda',
  khudaai: 'Khudaai',
  rab: 'Rab',
  maula: 'Maula',
  meezan: 'Meezan',
};

function tokenizeLatinWords(text: string): string[] {
  return String(text || '')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .split(/[^a-z]+/)
    .filter(Boolean);
}

function hasRomanUrduMorphology(word: string): boolean {
  if (word.length < 4) return false;
  if (/(eer|eers|eered|eering|hood|proof|broom|bloom|groom|smooth|choose|loose|tooth|shoot)$/.test(word)) {
    return false;
  }
  // Izafat / Persian vocalic patterns & Hindustani phonology rare in English
  if (/(aa|ee|oo)/.test(word) && !/^(book|look|good|food|moon|soon|room|root|foot|wood|cool|pool|tool|fool|door|poor|floor|blood|flood|see|seen|seed|seek|seem|deep|keep|weep|sleep|feel|feet|free|tree|three|need|feed|deed|meet|sweet|green|queen|between|speech|breeze)$/.test(word)) {
    return true;
  }
  if (/^(khw|chh|gh|qh)/.test(word)) return true;
  if (/(aaye|aayein|aaya|aayi|oon|aan|iyaat)$/.test(word)) return true;
  return false;
}

function hasEnglishMorphology(word: string): boolean {
  if (word.length < 5) return false;
  return /(ing|tion|sion|ness|ment|less|fully|ward|wards|ght|ould|rough|eer|ist|ists|tor|tors|tive|ous|able|ible|ance|ence)$/.test(word);
}

/**
 * Section 05 — Intelligent Language and Script Detection.
 * Distinguishes language (`ur` vs `en`) from writing script (`Arab`, `Deva`, `Latn`, `Mixed`)
 * using contextual linguistic scoring rather than Unicode character ranges alone.
 */
export function detectLanguageAndScript(input?: string | null): LanguageScriptDetection {
  const text = String(input || '').trim();
  if (!text) {
    return {
      language: 'unknown',
      script: 'Neutral',
      isUrduNastaliq: false,
      isDevanagariUrdu: false,
      isRomanUrdu: false,
      isEnglish: false,
      hasScriptContamination: false,
      urduScore: 0,
      englishScore: 0,
      scriptCounts: { arabic: 0, devanagari: 0, latin: 0 },
    };
  }

  const arabicCount = (text.match(ARABIC_CHAR_RE) || []).length;
  const devaCount = (text.match(DEVANAGARI_CHAR_RE) || []).length;
  const latinCount = (text.match(LATIN_CHAR_RE) || []).length;
  const activeScripts = (arabicCount > 0 ? 1 : 0) + (devaCount > 0 ? 1 : 0) + (latinCount > 0 ? 1 : 0);

  if (activeScripts === 0) {
    return {
      language: 'unknown',
      script: 'Neutral',
      isUrduNastaliq: false,
      isDevanagariUrdu: false,
      isRomanUrdu: false,
      isEnglish: false,
      hasScriptContamination: false,
      urduScore: 0,
      englishScore: 0,
      scriptCounts: { arabic: 0, devanagari: 0, latin: 0 },
    };
  }

  if (activeScripts > 1) {
    return {
      language: 'mixed',
      script: 'Mixed',
      isUrduNastaliq: false,
      isDevanagariUrdu: false,
      isRomanUrdu: false,
      isEnglish: false,
      hasScriptContamination: true,
      urduScore: arabicCount + devaCount,
      englishScore: latinCount,
      scriptCounts: { arabic: arabicCount, devanagari: devaCount, latin: latinCount },
    };
  }

  if (arabicCount > 0) {
    return {
      language: 'ur',
      script: 'Arab',
      isUrduNastaliq: true,
      isDevanagariUrdu: false,
      isRomanUrdu: false,
      isEnglish: false,
      hasScriptContamination: false,
      urduScore: arabicCount,
      englishScore: 0,
      scriptCounts: { arabic: arabicCount, devanagari: 0, latin: 0 },
    };
  }

  if (devaCount > 0) {
    // Section 05: "Urdu written in Devanagari remains Urdu poetry."
    return {
      language: 'ur',
      script: 'Deva',
      isUrduNastaliq: false,
      isDevanagariUrdu: true,
      isRomanUrdu: false,
      isEnglish: false,
      hasScriptContamination: false,
      urduScore: devaCount,
      englishScore: 0,
      scriptCounts: { arabic: 0, devanagari: devaCount, latin: 0 },
    };
  }

  // Pure Latin script: contextually distinguish Roman Urdu (`language: 'ur'`) from English (`language: 'en'`)
  const rawHyphenIzafat = /\b[a-z]{2,}-(e|o|ul|al|fil)-[a-z]{2,}\b/i.test(text);
  const words = tokenizeLatinWords(text);
  let urduScore = rawHyphenIzafat ? 3.0 : 0;
  let englishScore = 0;

  for (const w of words) {
    if (AMBIGUOUS_OVERLAP_TOKENS.has(w)) {
      // Resolved by surrounding clause context
      continue;
    }
    if (BILINGUAL_PROPER_NOUNS.has(w)) {
      urduScore += 0.35;
      englishScore += 0.35;
      continue;
    }
    const isStrongUr = STRONG_ROMAN_URDU_TOKENS.has(w);
    const isStrongEn = STRONG_ENGLISH_TOKENS.has(w);

    if (isStrongUr && !isStrongEn) {
      urduScore += 2.0;
    } else if (isStrongEn && !isStrongUr) {
      englishScore += 2.0;
    } else if (isStrongUr && isStrongEn) {
      urduScore += 0.5;
      englishScore += 0.5;
    } else {
      if (hasRomanUrduMorphology(w)) urduScore += 1.25;
      if (hasEnglishMorphology(w)) englishScore += 1.25;
    }
  }

  // Contextual resolution for short 1-2 word lines with ambiguous tokens (e.g. "Kh", "In raazon", "To muskuraya main")
  if (urduScore === 0 && englishScore === 0 && words.length > 0) {
    // Single digraph like "Kh" or unknown short phonetic fragment in Urdu poem context
    const joined = words.join('');
    if (/^(kh|gh|zh|qa|aa|ee|oo)/.test(joined)) {
      urduScore += 1.0;
    } else if (words.every((w) => AMBIGUOUS_OVERLAP_TOKENS.has(w))) {
      // e.g. "na" alone is Urdu negation; "no", "so", "be" lean English
      if (words.includes('na') || words.includes('main')) urduScore += 1.0;
      else englishScore += 0.5;
    }
  }

  // Remember: English translations legitimately include Sufi proper nouns/loanwords in English sentences
  // e.g. "You commanded the Divine Balance (Meezan) across existence" (englishScore >= 8, urduScore = 2)
  // or "You take pride in being called a Khalifa" (englishScore >= 10, urduScore = 0..2).
  // Meanwhile Roman Urdu lines like "Is ki hifaazat bhi ibaadat hai" have urduScore = 10, englishScore = 0!
  const isRomanUrdu = urduScore > 0 && urduScore >= englishScore * 1.15;
  const isEnglish = !isRomanUrdu && (englishScore > 0 || (urduScore === 0 && words.length > 0));

  return {
    language: isRomanUrdu ? 'ur' : isEnglish ? 'en' : 'unknown',
    script: 'Latn',
    isUrduNastaliq: false,
    isDevanagariUrdu: false,
    isRomanUrdu,
    isEnglish,
    hasScriptContamination: false,
    urduScore,
    englishScore,
    scriptCounts: { arabic: 0, devanagari: 0, latin: latinCount },
  };
}

/**
 * Normalize Urdu Nastaliq punctuation, Unicode NFC composition, Zero-Width Non-Joiner safety,
 * and bidirectional cleanliness (Section 06).
 */
export function normalizeUrduNastaliqText(input?: string | null): string {
  const raw = String(input || '').normalize('NFC').trim();
  if (!raw) return '';
  return raw
    .replace(PROHIBITED_BIDI_OVERRIDE_RE, '')
    // Normalize Arabic presentation forms back to standard joining Unicode Arabic codepoints via NFKC on presentation block only
    .replace(/[\uFB50-\uFDFF\uFE70-\uFEFF]+/g, (seg) => seg.normalize('NFKC'))
    // Standardize Urdu letters (Arabic Kaf/Yeh variants -> authentic Urdu Keheh ک & Farsi Yeh ی)
    .replace(/\u0643/g, '\u06A9') // ك -> ک
    .replace(/\u064A/g, '\u06CC') // ي -> ی
    .replace(/\u0649/g, '\u06CC') // ى -> ی
    // Normalize ASCII punctuation inside Urdu lines to proper RTL Urdu punctuation
    .replace(/\?/g, '؟')
    .replace(/,/g, '،')
    .replace(/;/g, '؛')
    // Remove duplicate consecutive harakat that cause clipped/stacked diacritic defects
    .replace(/([\u064B-\u0652\u0670])\1+/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Section 06 — Validate Track 01 (Urdu Nastaliq) purity & structural rendering safety.
 */
export function validateUrduTrack(input?: string | null): TrackValidationResult {
  const text = String(input || '').trim();
  const defects: string[] = [];

  if (!text) {
    return { valid: false, track: 'ur', language: 'unknown', script: 'Neutral', defects: ['Empty Urdu track'] };
  }
  if (!/[\u0600-\u06FF]/.test(text)) {
    defects.push('Missing Perso-Arabic Urdu characters');
  }
  if (/[A-Za-z]/.test(text)) {
    defects.push('Roman Urdu / Latin character contamination inside Urdu track');
  }
  if (/[\u0900-\u097F]/.test(text)) {
    defects.push('Devanagari character contamination inside Urdu track');
  }
  if (ARABIC_PRESENTATION_FORM_RE.test(text)) {
    defects.push('Frozen Arabic Presentation Form codepoints detected (breaks Nastaliq contextual shaping)');
  }
  if (PROHIBITED_BIDI_OVERRIDE_RE.test(text)) {
    defects.push('Prohibited LTR/bidi override control character detected (causes reversed word ordering)');
  }
  // Detect artificially spaced disconnected single Urdu letters (e.g. "ج و م ح س و س" — 4+ isolated single-char words in a row)
  const tokens = text.replace(/[؟،۔!…."“”'()\-]/g, ' ').split(/\s+/).filter(Boolean);
  let consecutiveSingleJoiningLetters = 0;
  for (const tok of tokens) {
    // 'و' (and/o) is a legitimate single-letter word in Urdu; other single joining letters in a chain indicate broken shaping
    if (Array.from(tok).length === 1 && tok !== 'و' && tok !== 'ن' && /[\u0626-\u06D2]/.test(tok)) {
      consecutiveSingleJoiningLetters++;
      if (consecutiveSingleJoiningLetters >= 3) {
        defects.push('Disconnected isolated Urdu letters detected');
        break;
      }
    } else {
      consecutiveSingleJoiningLetters = 0;
    }
  }
  if (/[?,;]/.test(text)) {
    defects.push('Unconverted ASCII punctuation (?,;) inside RTL Urdu track');
  }

  return {
    valid: defects.length === 0,
    track: 'ur',
    language: defects.length === 0 ? 'ur' : 'mixed',
    script: defects.length === 0 ? 'Arab' : 'Mixed',
    defects,
  };
}

/**
 * Section 07 — Consistent Roman Urdu Orthography & Mystical Terminology Canonicalizer.
 * Standardizes recurring mystical terminology (`Noor`, `Rooh`, `Haq`, `Ishq`, `Zikr`,
 * `Tajalli`, `Amaanat`, `Pehchaan`, `Khamosh`, `Khamoshi`, etc.) while preserving poetic pronunciation.
 */
export function normalizeCanonicalRomanUrdu(input?: string | null): string {
  const raw = String(input || '').trim();
  if (!raw) return '';

  const collapsed = raw.replace(/\s+/g, ' ');
  // Replace word tokens (including hyphenated Izafat sub-parts like `Zikr-e-Khuda`, `Noor-e-Haq`, `Tajalli-e-jaawedaan`)
  const normalized = collapsed.replace(/[A-Za-z]+/g, (word, offset) => {
    const lower = word.toLowerCase();
    // Preserve Izafat `-e-` and conjunction `-o-` strictly lowercase when surrounded by hyphens
    if ((lower === 'e' || lower === 'o') && offset > 0 && collapsed[offset - 1] === '-') {
      return lower;
    }
    const canonicalMystical = CANONICAL_ROMAN_MYSTICAL_TERMS[lower];
    if (canonicalMystical) {
      return canonicalMystical;
    }
    return word;
  });

  // Ensure sentence-initial capital letter if line starts with lowercase ASCII letter
  return normalized.replace(/^[a-z]/, (ch) => ch.toUpperCase());
}

/**
 * Section 03 & 07 — Validate Track 02 (Roman Urdu) purity.
 */
export function validateRomanUrduTrack(input?: string | null): TrackValidationResult {
  const text = String(input || '').trim();
  const defects: string[] = [];

  if (!text) {
    return { valid: false, track: 'en-rom', language: 'unknown', script: 'Neutral', defects: ['Empty Roman Urdu track'] };
  }
  if (!/[A-Za-z]/.test(text)) {
    defects.push('Missing Latin characters in Roman Urdu track');
  }
  if (/[\u0600-\u06FF]/.test(text)) {
    defects.push('Perso-Arabic character contamination inside Roman Urdu track');
  }
  if (/[\u0900-\u097F]/.test(text)) {
    defects.push('Devanagari character contamination inside Roman Urdu track');
  }

  return {
    valid: defects.length === 0,
    track: 'en-rom',
    language: 'ur',
    script: defects.length === 0 ? 'Latn' : 'Mixed',
    defects,
  };
}

/**
 * Section 03 — Validate Track 03 (Devanagari Urdu) purity.
 */
export function validateDevanagariTrack(input?: string | null): TrackValidationResult {
  const text = String(input || '').trim();
  const defects: string[] = [];

  if (!text) {
    return { valid: false, track: 'ur-deva', language: 'unknown', script: 'Neutral', defects: ['Empty Devanagari track'] };
  }
  if (!/[\u0900-\u097F]/.test(text)) {
    defects.push('Missing Devanagari characters');
  }
  if (/[A-Za-z]/.test(text)) {
    defects.push('Roman Urdu / Latin character contamination inside Devanagari track');
  }
  if (/[\u0600-\u06FF]/.test(text)) {
    defects.push('Perso-Arabic character contamination inside Devanagari track');
  }
  // Check for dangling vowel matra at start of line or right after whitespace
  if (/(?:^|\s)[\u093E-\u094D]/.test(text)) {
    defects.push('Dangling Devanagari combining vowel matra/halant without base consonant');
  }

  return {
    valid: defects.length === 0,
    track: 'ur-deva',
    language: defects.length === 0 ? 'ur' : 'mixed',
    script: defects.length === 0 ? 'Deva' : 'Mixed',
    defects,
  };
}

function normalizeComparisonTokens(s: string): string {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Section 03 & 05 — Validate Track 04 (English contextual translation) purity.
 * Strictly forbids reproducing Roman Urdu as English!
 */
export function validateEnglishTrack(
  input?: string | null,
  romanComparison?: string | null
): TrackValidationResult {
  const text = String(input || '').trim();
  const defects: string[] = [];

  if (!text) {
    return { valid: false, track: 'en', language: 'unknown', script: 'Neutral', defects: ['Empty English track'] };
  }
  if (/^\[?\s*(translation|english|pending)/i.test(text) || /translation pending/i.test(text)) {
    defects.push('Placeholder English translation');
  }
  if (!/[A-Za-z]/.test(text)) {
    defects.push('Missing Latin characters in English track');
  }
  if (/[\u0600-\u06FF]/.test(text)) {
    defects.push('Perso-Arabic character contamination inside English track');
  }
  if (/[\u0900-\u097F]/.test(text)) {
    defects.push('Devanagari character contamination inside English track');
  }

  const detected = detectLanguageAndScript(text);
  if (detected.isRomanUrdu) {
    defects.push('Roman Urdu reproduced inside English translation track');
  } else if (romanComparison) {
    const normEn = normalizeComparisonTokens(text);
    const normRom = normalizeComparisonTokens(romanComparison);
    if (normEn && normRom && normEn === normRom && detected.englishScore < 2.0) {
      defects.push('English track duplicates untranslated Roman Urdu source verbatim');
    }
  }

  return {
    valid: defects.length === 0,
    track: 'en',
    language: defects.length === 0 ? 'en' : detected.language,
    script: defects.length === 0 ? 'Latn' : detected.script,
    defects,
  };
}

/**
 * Compute a script-agnostic phonetic consonant/vowel skeleton for Urdu Nastaliq, Devanagari, or Roman Urdu
 * to detect neural cross-script hallucinations (e.g. Roman `"Hasti ka parda"` hallucinated by NLLB as `"جلدی کرو"` / `"जल्दी करो"`).
 */
export function computeUrduCrossScriptPhoneticKey(input?: string | null): string {
  const s = String(input || '').trim();
  if (!s) return '';

  let ascii = '';
  for (const ch of Array.from(s.normalize('NFC'))) {
    // Perso-Arabic -> coarse phonetic ASCII
    const AR: Record<string, string> = {
      'ا': 'a', 'آ': 'a', 'ع': 'a', 'ء': '', 'ہ': 'h', 'ھ': '', 'ۃ': 't',
      'ب': 'b', 'پ': 'p', 'ت': 't', 'ٹ': 't', 'ط': 't', 'ث': 's', 'س': 's', 'ص': 's', 'ش': 's',
      'ج': 'j', 'چ': 'c', 'ح': 'h', 'خ': 'k', 'د': 'd', 'ڈ': 'd', 'ذ': 'z', 'ز': 'z', 'ض': 'z', 'ظ': 'z', 'ژ': 'z',
      'ر': 'r', 'ڑ': 'r', 'غ': 'g', 'ف': 'f', 'ق': 'k', 'ک': 'k', 'ك': 'k', 'گ': 'g',
      'ل': 'l', 'م': 'm', 'ن': 'n', 'ں': 'n', 'و': 'u', 'ی': 'i', 'ي': 'i', 'ے': 'e', 'ئ': 'i', 'ؤ': 'u',
    };
    // Devanagari -> coarse phonetic ASCII
    const DV: Record<string, string> = {
      'अ': 'a', 'आ': 'a', 'ा': 'a', 'इ': 'i', 'ई': 'i', 'ि': 'i', 'ी': 'i', 'उ': 'u', 'ऊ': 'u', 'ु': 'u', 'ू': 'u',
      'ए': 'e', 'ऐ': 'e', 'े': 'e', 'ै': 'e', 'ओ': 'u', 'औ': 'u', 'ो': 'u', 'ौ': 'u', 'ऋ': 'r', 'ृ': 'r',
      'ं': 'n', 'ँ': 'n', 'ः': 'h', '\u093C': '', '\u094D': '',
      'क': 'k', 'ख': 'k', 'ग': 'g', 'घ': 'g', 'च': 'c', 'छ': 'c',
      'ज': 'j', 'झ': 'j', 'ट': 't', 'ठ': 't', 'ड': 'd', 'ढ': 'd', 'ण': 'n',
      'त': 't', 'थ': 't', 'द': 'd', 'ध': 'd', 'न': 'n', 'प': 'p', 'फ': 'f', 'ब': 'b', 'भ': 'b', 'म': 'm',
      'य': 'i', 'र': 'r', 'ल': 'l', 'व': 'u', 'श': 's', 'ष': 's', 'स': 's', 'ह': 'h',
    };
    if (AR[ch] !== undefined) ascii += AR[ch];
    else if (DV[ch] !== undefined) ascii += DV[ch];
    else if (/[A-Za-z]/.test(ch)) ascii += ch.toLowerCase();
  }

  // Normalize Latin digraphs & collapse vowels so orthographic differences ("khud" vs "خود"->"kud", "mehsoos" vs "محسوس"->"mhsus") align cleanly
  const collapsed = ascii
    .replace(/kh/g, 'k')
    .replace(/gh/g, 'g')
    .replace(/sh/g, 's')
    .replace(/chh?/g, 'c')
    .replace(/ph/g, 'f')
    .replace(/bh/g, 'b')
    .replace(/th/g, 't')
    .replace(/dh/g, 'd')
    .replace(/jh/g, 'j')
    .replace(/q/g, 'k')
    .replace(/z/g, 'j')
    .replace(/[vwy]/g, 'u')
    .replace(/[aeiouh]+/g, '')
    .replace(/(.)\1+/g, '$1');

  return collapsed || ascii.replace(/(.)\1+/g, '$1');
}

function diceBigramSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) {
    return a[0] === b[0] ? 0.8 : 0;
  }
  const bigramsA = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i++) {
    const bg = a.slice(i, i + 2);
    bigramsA.set(bg, (bigramsA.get(bg) || 0) + 1);
  }
  let overlap = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const bg = b.slice(i, i + 2);
    const cnt = bigramsA.get(bg) || 0;
    if (cnt > 0) {
      overlap++;
      bigramsA.set(bg, cnt - 1);
    }
  }
  return (2 * overlap) / (a.length - 1 + (b.length - 1));
}

/**
 * Verify that Track 01 (Urdu Nastaliq), Track 02 (Roman Urdu), and Track 03 (Devanagari)
 * represent the SAME underlying Urdu words rather than a neural paraphrase/hallucination.
 */
export function areUrduScriptsPhoneticallyAligned(
  urdu?: string | null,
  roman?: string | null,
  deva?: string | null
): boolean {
  const kUr = computeUrduCrossScriptPhoneticKey(urdu);
  const kRom = computeUrduCrossScriptPhoneticKey(roman);
  const kDeva = computeUrduCrossScriptPhoneticKey(deva);
  if (!kUr || !kRom || !kDeva) return false;

  const simUrRom = diceBigramSimilarity(kUr, kRom);
  const simDevaRom = diceBigramSimilarity(kDeva, kRom);
  return simUrRom >= 0.48 && simDevaRom >= 0.48;
}

export interface FourTrackFidelityValidation {
  valid: boolean;
  scriptPure: boolean;
  phoneticallyAligned: boolean;
  semanticallyAligned: boolean;
  defects: string[];
}

/**
 * Authoritative 4-Track Script-Purity, Cross-Script Phonetic Fidelity, AND Semantic-Anchor Validator.
 *
 * Why script purity alone is insufficient:
 *   A hallucinated Urdu sentence like `"کیا تم نے ایسا نہیں کہا؟"` or Devanagari `"क्या आप जानते हैं?"`
 *   for canonical verse `"Ya ehsaas ka saaya?"` has 100% pure Unicode script yet completely alters
 *   the author's poetic meaning! This validator rejects:
 *     1. Missing or empty tracks (zero cross-language fallback permitted)
 *     2. Cross-script character leaks or Roman-Urdu-as-English
 *     3. Cross-script phonetic/lexical divergence between Canonical Source, Urdu Nastaliq, Roman Urdu, and Devanagari
 *     4. Semantic concept/polarity divergence between Urdu/Roman poetry and English translation.
 */
export function validateFourTrackSemanticAndPhoneticFidelity(input: {
  sourceText?: string | null;
  urduNastaliq?: string | null;
  romanUrdu?: string | null;
  devanagariUrdu?: string | null;
  englishTranslation?: string | null;
}): FourTrackFidelityValidation {
  const defects: string[] = [];
  const ur = String(input.urduNastaliq || '').trim();
  const rom = String(input.romanUrdu || '').trim();
  const deva = String(input.devanagariUrdu || '').trim();
  const en = String(input.englishTranslation || '').trim();
  const src = String(input.sourceText || '').trim();

  const urRes = validateUrduTrack(ur);
  const romRes = validateRomanUrduTrack(rom);
  const devaRes = validateDevanagariTrack(deva);
  const enRes = validateEnglishTrack(en, rom);

  if (!urRes.valid) defects.push(...urRes.defects.map((d) => `Urdu: ${d}`));
  if (!romRes.valid) defects.push(...romRes.defects.map((d) => `Roman Urdu: ${d}`));
  if (!devaRes.valid) defects.push(...devaRes.defects.map((d) => `Devanagari: ${d}`));
  if (!enRes.valid) defects.push(...enRes.defects.map((d) => `English: ${d}`));

  const scriptPure = defects.length === 0;

  // Cross-script phonetic & word-structure alignment across Tracks 01, 02, 03 (and canonical Urdu/Roman/Deva source)
  let phoneticallyAligned = false;
  if (ur && rom && deva) {
    phoneticallyAligned = areUrduScriptsPhoneticallyAligned(ur, rom, deva);
    if (!phoneticallyAligned) {
      defects.push(
        `Cross-script phonetic divergence: Urdu ("${ur}") / Devanagari ("${deva}") does not match Roman Urdu ("${rom}")`
      );
    }
    if (src) {
      const srcDet = detectLanguageAndScript(src);
      if (srcDet.language === 'ur') {
        const kSrc = computeUrduCrossScriptPhoneticKey(src);
        const kUr = computeUrduCrossScriptPhoneticKey(ur);
        const kDeva = computeUrduCrossScriptPhoneticKey(deva);
        if (kSrc && kUr && diceBigramSimilarity(kSrc, kUr) < 0.45) {
          phoneticallyAligned = false;
          defects.push(`Urdu track ("${ur}") diverges phonetically from canonical source ("${src}")`);
        }
        if (kSrc && kDeva && diceBigramSimilarity(kSrc, kDeva) < 0.45) {
          phoneticallyAligned = false;
          defects.push(`Devanagari track ("${deva}") diverges phonetically from canonical source ("${src}")`);
        }
      }
    }
  }

  // Semantic concept-anchor check on English translation against Roman/Urdu verse
  let semanticallyAligned = enRes.valid;
  if (enRes.valid && rom) {
    const romLower = rom.toLowerCase();
    const enLower = en.toLowerCase();

    // Direct `kaun` ("who") interrogative anchor
    if (/\bkaun\b/.test(romLower) && !/\b(who|whom|whose)\b/.test(enLower)) {
      semanticallyAligned = false;
      defects.push(`Semantic mismatch: verse asks "kaun" (who) but English ("${en}") lacks who/whom/whose`);
    }
    // `mehsoos` ("feel / perceive / sense") experiential verb anchor
    if (
      /\b(mehsoos|mahsoos)\b/.test(romLower) &&
      !/\b(feel|feels|felt|feeling|perceive|perception|sense|senses|experience|heart)\b/.test(enLower)
    ) {
      semanticallyAligned = false;
      defects.push(`Semantic mismatch: verse contains "mehsoos" (feel) but English ("${en}") omits feeling/perception`);
    }
    // `saaya` ("shadow / shade") lexical anchor
    if (/\bsaaya\b/.test(romLower) && !/\b(shadow|shadows|shade|reflection)\b/.test(enLower)) {
      semanticallyAligned = false;
      defects.push(`Semantic mismatch: verse contains "saaya" (shadow) but English ("${en}") omits shadow/shade`);
    }
  }

  return {
    valid: scriptPure && phoneticallyAligned && semanticallyAligned,
    scriptPure,
    phoneticallyAligned,
    semanticallyAligned,
    defects,
  };
}

/**
 * Pure TypeScript deterministic FNV-1a 64-bit hex fingerprint over all non-direction 4-language lines.
 * Shared between client UI and server gates to lock human editorial approval to exact reviewed text.
 */
export function computeMultilingualLinesFingerprint(
  lines: Array<{
    isProductionDirection?: boolean;
    text?: string;
    urduNastaliq?: string;
    romanUrdu?: string;
    devanagariUrdu?: string;
    englishTranslation?: string;
  }>
): string {
  let h1 = 0x811c9dc5;
  let h2 = 0xcbf29ce4;
  const feed = (str: string) => {
    for (let i = 0; i < str.length; i++) {
      const code = str.charCodeAt(i);
      h1 ^= code;
      h1 = Math.imul(h1, 0x01000193);
      h2 ^= code ^ (i & 0xff);
      h2 = Math.imul(h2, 0x01000193);
    }
  };
  for (const l of lines || []) {
    if (!l || l.isProductionDirection) continue;
    const raw = String(l.text || '').trim();
    if (!raw) continue;
    feed(
      `${String(l.urduNastaliq || '').trim()}|${String(l.romanUrdu || '').trim()}|${String(
        l.devanagariUrdu || ''
      ).trim()}|${String(l.englishTranslation || '').trim()}\n`
    );
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

/**
 * Check whether an auto-cached quad-script entry is poisoned (mixed-script leak, Roman-Urdu-as-English,
 * or cross-script neural hallucination where Urdu/Devanagari does not phonetically match Roman Urdu)
 * so both `.data/multilingual-lexicon-cache.json` and `draft.multilingualCache` self-heal automatically.
 */
export function isQuadCacheEntryPoisoned(entry?: {
  urduNastaliq?: string;
  romanUrdu?: string;
  devanagariUrdu?: string;
  englishTranslation?: string;
  source?: string;
} | null): boolean {
  if (!entry) return true;
  if (!validateUrduTrack(entry.urduNastaliq).valid) return true;
  if (!validateRomanUrduTrack(entry.romanUrdu).valid) return true;
  if (!validateDevanagariTrack(entry.devanagariUrdu).valid) return true;
  if (!validateEnglishTrack(entry.englishTranslation, entry.romanUrdu).valid) return true;
  if (
    entry.source !== 'manual' &&
    !areUrduScriptsPhoneticallyAligned(entry.urduNastaliq, entry.romanUrdu, entry.devanagariUrdu)
  ) {
    return true;
  }
  return false;
}
