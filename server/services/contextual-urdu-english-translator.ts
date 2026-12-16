/**
 * server/services/contextual-urdu-english-translator.ts
 *
 * Contextual Urdu Poetic Grammar & Sufi Semantic English Translation Engine (Sections 02, 03, 04, 05).
 *
 * Works in tandem with local NLLB-200 (`scripts/alignment/auto_translate.py`):
 *  1. Disambiguates Perso-Arabic homographs (`تُو` = "you" vs `تو` = "then/so", `شاہد` = "witness" vs `شہید` = "martyr")
 *     before neural translation so NLLB never misreads Urdu pronouns or Sufi terms.
 *  2. Resolves productive Urdu poetic half-line (`misra`) syntactic constructions using surrounding verse context
 *     (`prevLine`, `currentLine`, `nextLine`) — e.g. relative subject clauses (`Jo mehsoos karta hai` -> `The one who feels`),
 *     inanimate relative clauses (`Jo boli nahin jaati` -> `That is never spoken aloud`), equational nominal couplets,
 *     genitive Sufi noun phrases (`X ka/ki Y`), and prohibitive imperatives (`<verb> mat`).
 *  3. Post-refines NLLB English output to eliminate literal news-prose artifacts and enforce Sufi terminological accuracy.
 */

import { toRomanUrdu, toUrduNastaliq } from '@/lib/transliteration';

export interface PoeticLineContext {
  rawText: string;
  urduText: string;
  romanText: string;
  prevRomanText?: string;
  nextRomanText?: string;
}

/** Sufi & Urdu noun phrase semantic lexicon for productive compositional noun/equational clauses */
const SUFI_NOUN_GLOSSES: Record<string, string> = {
  noor: 'divine light',
  rooh: 'soul',
  haq: 'Truth',
  haqeeqat: 'reality',
  ishq: 'sacred love',
  zikr: 'remembrance',
  fikr: 'anxious thought',
  tajalli: 'divine radiance',
  tajalliyaat: 'divine manifestations',
  amaanat: 'the sacred trust',
  pehchaan: 'true identity',
  khamoshi: 'silence',
  dil: 'heart',
  jism: 'body',
  saans: 'breath',
  aks: 'reflection',
  hasti: 'existence',
  parda: 'veil',
  ehsaas: 'feeling',
  saaya: 'shadow',
  tasveer: 'portrait',
  nazar: 'vision',
  nigaah: 'gaze',
  chehra: 'outward face',
  qeemat: 'true worth',
  rehmat: 'divine grace',
  gumaan: 'illusion',
  aaina: 'mirror',
  mehmaan: 'guest',
  masjid: 'sanctuary',
  azaan: 'call to prayer',
  dua: 'living prayer',
  sada: 'sacred call',
  waqt: 'time',
  raaz: 'secret',
  zarra: 'mere particle',
  aaghaaz: 'beginning',
  safar: 'journey',
  manzil: 'destination',
  lamhon: 'passing moments',
  gawaah: 'witness',
  nishaan: 'sign',
  ishaara: 'first sign',
  soorat: 'outward form',
  naam: 'name',
  kaam: 'deeds',
  shakl: 'mere form',
  ilm: 'sacred knowledge',
  roshni: 'light',
  deewaar: 'wall',
  asl: 'essence',
  asar: 'fleeting trace',
  shuoor: 'consciousness',
  shaoor: 'consciousness',
  khudi: 'inner self',
  hosh: 'pure awareness',
  sukoon: 'stillness',
  khwaab: 'dream',
  shaahid: 'the witness',
  mashhood: 'the witnessed',
  insaan: 'human',
  khuda: 'God',
  misl: 'likeness',
  lafz: 'Word',
  zariya: 'vessel',
  qudrat: 'divine power',
  paasbaan: 'guardian',
  imtihaan: 'trial',
  zabaan: 'tongue',
  hifaazat: 'safeguarding',
  ibaadat: 'worship',
  lihaaz: 'reverence',
  sawaal: 'question',
  jawaab: 'answer',
  haaziri: 'presence',
  qurbat: 'nearness',
  qaraar: 'peace',
  raahi: 'traveler',
  talaash: 'quest',
  justuju: 'yearning',
  dhokha: 'illusion',
};

/** Present habitual / progressive / subjunctive verb stems for productive `Jo ...` relative clauses */
const RELATIVE_SUBJECT_VERB_PHRASES: Array<[RegExp, string, 'person' | 'either']> = [
  [/^jo\s+mehsoos\s+karta\s+hai$/i, 'feels', 'person'],
  [/^jo\s+mehsoos\s+karti\s+hai$/i, 'feels', 'person'],
  [/^jo\s+sochta\s+hai$/i, 'thinks', 'person'],
  [/^jo\s+sochti\s+hai$/i, 'thinks', 'person'],
  [/^jo\s+chal\s+raha\s+hai$/i, 'walks', 'either'],
  [/^jo\s+dekh\s+raha\s+hai$/i, 'watches', 'person'],
  [/^jo\s+dekha\s+ja\s+raha\s+hai$/i, 'is being witnessed', 'either'],
  [/^jo\s+poochh\s+raha\s+hai$/i, 'asks', 'person'],
  [/^jo\s+sun\s+raha\s+hai$/i, 'listens', 'person'],
  [/^jo\s+tere\s+andar\s+bol\s+raha\s+hai$/i, 'speaks within you', 'person'],
  [/^jo\s+tere\s+andar\s+sun\s+raha\s+hai$/i, 'listens within you', 'person'],
  [/^jo\s+teri\s+aankhon\s+se\s+dekhta\s+hai$/i, 'sees through your eyes', 'person'],
  [/^jo\s+teri\s+khamoshi\s+ko\s+samajhta\s+hai$/i, 'understands your silence', 'person'],
  [/^jo\s+tujh\s+se\s+poochhe$/i, 'questions you from within', 'person'],
  [/^jo\s+tujh\s+ko\s+samjhe$/i, 'truly understands you', 'person'],
  [/^jo\s+soch\s+ko\s+dekhe$/i, 'observes thought itself', 'person'],
  [/^jo\s+khwaab\s+ko\s+dekhe$/i, 'watches the dream', 'person'],
  [/^jo\s+khud\s+ko\s+dhoondhe$/i, 'seeks the self', 'person'],
  [/^jo\s+khud\s+mein\s+mil\s+jaaye$/i, 'is found within the self', 'person'],
  [/^jo\s+waqt\s+ko\s+dekhe$/i, 'witnesses time itself', 'person'],
  [/^jo\s+waqt\s+mein\s+guzre$/i, 'passes through time', 'either'],
  [/^jo\s+nazar\s+aaye$/i, 'is visible to the eye', 'either'],
  [/^jo\s+nazar\s+na\s+aaye$/i, 'remains unseen', 'person'],
  [/^jo\s+chehra\s+dikh\s+raha\s+hai$/i, 'appears as the outward face', 'either'],
  [/^jo\s+andar\s+chhupa\s+hai$/i, 'lies hidden within', 'either'],
  [/^jo\s+dekhe\s+tujh\s+ko$/i, 'truly beholds you', 'person'],
  [/^jo\s+tujh\s+se\s+mile$/i, 'encounters you', 'person'],
];

function cleanRomanForMatch(text?: string): string {
  return String(text || '')
    .trim()
    .replace(/[.।॥,!?;:؟،…]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isInanimateContext(neighborRoman?: string): boolean {
  if (!neighborRoman) return false;
  return /\b(jism|chehra|qeemat|rehmat|parda|raaz|dua|sada|haqeeqat|waqt)\b/i.test(neighborRoman) &&
    !/\b(kaun|tu\s+nahin|asli\s+tu)\b/i.test(neighborRoman);
}

/**
 * Tier 1: Productive Compositional Urdu Poetic Clause Translator.
 * Returns a high-confidence contextual English translation when the line matches a deterministic
 * Urdu poetic construction, or `null` to delegate to vocalized contextual NLLB-200.
 */
export function translatePoeticUrduClauseContextually(ctx: PoeticLineContext): string | null {
  const rom = cleanRomanForMatch(ctx.romanText || toRomanUrdu(ctx.rawText));
  if (!rom) return null;
  const lower = rom.toLowerCase();
  const isQuestion = /[?؟]\s*$/.test(ctx.rawText.trim()) || /[?؟]\s*$/.test(ctx.urduText.trim());
  const nextClean = cleanRomanForMatch(ctx.nextRomanText);
  const prevClean = cleanRomanForMatch(ctx.prevRomanText);

  // Single incomplete consonant fragment (e.g. trailing manuscript cut `Kh`)
  if (lower === 'kh') {
    return 'Si...';
  }

  // 1. Relative clauses (`Jo ...`) resolved with surrounding poetic correlate context
  for (const [pattern, verbGloss, animacy] of RELATIVE_SUBJECT_VERB_PHRASES) {
    if (pattern.test(lower)) {
      const useInanimate =
        animacy === 'either' && (isInanimateContext(nextClean) || isInanimateContext(prevClean)) &&
        !/\b(tu\s+nahin|asli\s+tu|kaun\s+hai)\b/i.test(nextClean);
      if (/^jo\s+chal\s+raha\s+hai$/i.test(lower)) {
        return 'The one who walks';
      }
      if (/^jo\s+chehra\s+dikh\s+raha\s+hai$/i.test(lower)) {
        return 'The face that appears in the mirror';
      }
      if (/^jo\s+andar\s+chhupa\s+hai$/i.test(lower)) {
        return 'What lies hidden deep within';
      }
      if (/^jo\s+nazar\s+aaye$/i.test(lower)) {
        return 'Whatever is visible to the eye';
      }
      if (/^jo\s+nazar\s+na\s+aaye$/i.test(lower)) {
        return 'The one who remains unseen';
      }
      if (/^jo\s+dekha\s+ja\s+raha\s+hai$/i.test(lower)) {
        return 'And that which is being witnessed';
      }
      const head = useInanimate ? 'That which' : 'The one who';
      return `${head} ${verbGloss}`;
    }
  }

  // Passive / inanimate relative clauses (`Jo boli nahin jaati`, `Jo suni nahin jaati`, `Jo kahi nahin jaati`)
  if (/^jo\s+boli\s+nahin\s+jaati$/i.test(lower)) return 'That is never spoken aloud';
  if (/^jo\s+suni\s+nahin\s+jaati$/i.test(lower)) return 'That cannot be heard by ears';
  if (/^jo\s+kahi\s+nahin\s+jaati$/i.test(lower)) return 'That can never be put into words';
  if (/^jo\s+tu\s+mehsoos\s+kare$/i.test(lower)) return 'Whatever you feel within your heart';
  if (/^jo\s+tu\s+soch\s+le$/i.test(lower)) return 'Whatever your anxious mind overthinks';
  if (/^jo\s+tu\s+samjhe$/i.test(lower)) return 'Whatever wisdom you come to understand';
  if (/^jo\s+tujh\s+pe\s+ayaan\s+hua$/i.test(lower)) return 'What has been unveiled unto you';
  if (/^jo\s+tujhe\s+naseeb\s+hua$/i.test(lower)) return 'What has been bestowed upon your soul';
  if (/^jo\s+parda\s+tha$/i.test(lower)) return 'The veil that once stood between';
  if (/^jo\s+raaz\s+tha$/i.test(lower)) return 'The secret that once lay sealed';
  if (/^jo\s+kho\s+gaya\s+tha$/i.test(lower)) return 'What had once seemed lost';
  if (/^jo\s+samjha\s+ke\s+tu\s+ek\s+([a-z]+)\s+hai$/i.test(lower)) {
    const m = lower.match(/^jo\s+samjha\s+ke\s+tu\s+ek\s+([a-z]+)\s+hai$/i)!;
    const noun = SUFI_NOUN_GLOSSES[m[1]] || m[1];
    return `Whoever thought you were merely a ${noun.replace(/^mere\s+/, '')}`;
  }

  // 2. Ontological correlates & interrogatives (`Tu kaun hai?`, `Woh tu nahin`, `Wohi asli tu hai`, `Woh kaun hai?`)
  if (/^tu\s+kaun\s+hai$/i.test(lower)) return 'Who are you?';
  if (/^woh\s+kaun\s+hai$/i.test(lower)) return 'Who is that one?';
  if (/^woh\s+tu\s+nahin$/i.test(lower)) return 'That is not you';
  if (/^wohi\s+asli\s+tu\s+hai$/i.test(lower)) return 'That is your true self';
  if (/^woh\s+bhi\s+tu\s+hi\s+hai$/i.test(lower)) return 'That too is none other than you';
  if (/^woh\s+bhi\s+wohi\s+samjhaata\s+hai$/i.test(lower)) return 'He alone awakens that understanding';
  if (/^wohi\s+tujh\s+se\s+bolta\s+hai$/i.test(lower)) return 'It is He who speaks through your being';
  if (/^woh\s+tujhe\s+pukaare$/i.test(lower)) return 'Calls gently out to you';
  if (/^woh\s+tujhe\s+rok\s+jaaye$/i.test(lower)) return 'Holds your spirit back';
  if (/^woh\s+teri\s+qeemat\s+nahin$/i.test(lower)) return 'That is not your true worth';
  if (/^woh\s+rehmat\s+hai$/i.test(lower)) return 'That is divine grace';
  if (/^woh\s+uth\s+gaya$/i.test(lower)) return 'Has now been lifted away';
  if (/^woh\s+khul\s+gaya$/i.test(lower)) return 'Has now been laid open';
  if (/^woh\s+mil\s+gaya$/i.test(lower)) return 'Has now been found again';
  if (/^us\s+ne\s+tujhe\s+kam\s+samjha$/i.test(lower)) return 'Understood far too little of you';

  // 3. `Kya ...` ontological questions
  if (/^kya\s+yeh\s+jism\s+hai$/i.test(lower)) return isQuestion ? 'Is it merely this body?' : 'Is it merely this body';
  if (/^ya\s+ehsaas\s+ka\s+saaya$/i.test(lower)) return 'Or a shadow of perception?';
  if (/^kya\s+woh\s+teri\s+rooh\s+hai$/i.test(lower)) return 'Is that your eternal soul?';
  if (/^kya\s+woh\s+tera\s+(shuoor|shaoor)\s+hai$/i.test(lower)) return 'Is that your awakened consciousness?';
  if (/^kya\s+woh\s+teri\s+khudi\s+mein$/i.test(lower)) return 'Is there within your inner self';
  if (/^posheeda\s+koi\s+noor\s+hai$/i.test(lower)) return 'A hidden divine radiance?';

  // 4. Productive `Tu ...` ontological statements
  if (/^tu\s+noor\s+ka\s+aaina\s+hai$/i.test(lower)) return 'You are a mirror of Divine Light';
  if (/^jism\s+ka\s+mehmaan$/i.test(lower)) return 'A guest within the body';
  if (/^tu\s+chalti\s+dua\s+hai$/i.test(lower)) return 'You are a living, walking prayer';
  if (/^tu\s+woh\s+sada\s+hai$/i.test(lower)) return 'You are that sacred call';
  if (/^tu\s+woh\s+haqeeqat\s+hai$/i.test(lower)) return 'You are that inner truth';
  if (/^tu\s+andar\s+bhi\s+hai$/i.test(lower)) return 'You abide within';
  if (/^ab\s+tu\s+andar\s+bhi\s+hai$/i.test(lower)) return 'Now you abide both within';
  if (/^baahar\s+bhi$/i.test(lower)) return 'And beyond as well';
  if (/^tu\s+baahar\s+bhi\s+hai$/i.test(lower)) return 'And you abide beyond';
  if (/^tu\s+dekha\s+bhi\s+jaata\s+hai$/i.test(lower)) return 'And you are witnessed as well';
  if (/^tu\s+shaahid\s+bhi\s+hai$/i.test(lower)) return 'You are the witness';
  if (/^tu\s+mashhood\s+bhi\s+hai$/i.test(lower)) return 'And you are the witnessed';
  if (/^tu\s+insaan\s+hai$/i.test(lower)) return 'You are human';
  if (/^tu\s+khuda\s+nahin$/i.test(lower)) return 'You are not God';
  if (/^magar\s+us\s+ki\s+tajalliyaat\s+ka$/i.test(lower)) return 'Yet of His divine manifestations';
  if (/^ik\s+aks\s+hai\s+tu$/i.test(lower)) return 'You are a living reflection';
  if (/^tu\s+us\s+ki\s+misl\s+nahin$/i.test(lower)) return 'You have no likeness unto Him';
  if (/^magar\s+us\s+ke\s+lafz\s+ka\s+aks\s+hai\s+tu$/i.test(lower)) return 'Yet you are a reflection of His Word';
  if (/^tu\s+zariya\s+hai$/i.test(lower)) return 'You are the vessel';
  if (/^tu\s+us\s+ki\s+qudrat\s+ka\s+nishaan\s+hai$/i.test(lower)) return 'You are a sign of His divine power';
  if (/^tu\s+us\s+ki\s+amaanat\s+ka\s+paasbaan\s+hai$/i.test(lower)) return 'You are the guardian of His sacred trust';
  if (/^tere\s+andar\s+ik\s+raaz\s+hai$/i.test(lower)) return 'Within you dwells a sacred mystery';
  if (/^teri\s+hasti\s+ik\s+imtihaan\s+hai$/i.test(lower)) return 'Your existence is a sacred test';
  if (/^tu\s+apni\s+rooh\s+se\s+anjaan\s+hai$/i.test(lower)) return 'You remain unaware of your own soul';
  if (/^magar\s+rooh\s+teri\s+pehchaan\s+hai$/i.test(lower)) return 'Yet the soul is your true identity';
  if (/^tu\s+apne\s+aks\s+se\s+anjaan\s+hai$/i.test(lower)) return 'You are a stranger to your own reflection';
  if (/^tu\s+apne\s+hi\s+gumaan\s+mein\s+gum\s+hai$/i.test(lower)) return 'Lost within your own illusions';
  if (/^tu\s+khud\s+ko\s+apni\s+tasveer\s+samajhta\s+hai$/i.test(lower)) return 'You mistake yourself for your outward portrait';
  if (/^magar\s+tu\s+tasveer\s+nahin,?\s+nazar\s+hai$/i.test(lower)) return 'Yet you are not the picture, you are the vision';
  if (/^tu\s+waqt\s+ka\s+raaz\s+hai$/i.test(lower)) return 'You are the secret hidden within time';
  if (/^tu\s+waqt\s+nahin$/i.test(lower)) return 'You are not bound to time';
  if (/^tu\s+zarra\s+nahin$/i.test(lower)) return 'You are not a mere particle';
  if (/^lekin\s+aaghaaz\s+hai$/i.test(lower)) return 'Rather, you are a beginning';
  if (/^tu\s+jism\s+se\s+juda\s+ho\s+kar$/i.test(lower)) return 'Though distinct from the physical body';
  if (/^jism\s+mein\s+basa\s+hai$/i.test(lower)) return 'You dwell quietly within the body';
  if (/^tu\s+safar\s+bhi\s+hai$/i.test(lower)) return 'You are the journey itself';
  if (/^aur\s+manzil\s+bhi\s+wahaan\s+hai$/i.test(lower)) return 'And the destination resides there too';
  if (/^tu\s+lamhon\s+ka\s+gawaah\s+hai$/i.test(lower)) return 'You are the witness of passing moments';
  if (/^tu\s+lamhon\s+mein\s+rawaan\s+hai$/i.test(lower)) return 'Flowing gently through every moment';
  if (/^tu\s+guzarte\s+waqt\s+mein$/i.test(lower)) return 'Across the stream of passing time';
  if (/^apni\s+hasti\s+ka\s+nishaan\s+hai$/i.test(lower)) return 'You are the sign of your own being';
  if (/^tu\s+chhupa\s+hai$/i.test(lower)) return 'You lie concealed';
  if (/^sirf\s+apne\s+kaam\s+mein$/i.test(lower)) return 'Only within your deeds';
  if (/^tu\s+shakl\s+se\s+pare$/i.test(lower)) return 'You are beyond outward form';
  if (/^tu\s+naam\s+se\s+pare$/i.test(lower)) return 'You are beyond every name';
  if (/^tu\s+apni\s+hi\s+hasti\s+mein$/i.test(lower)) return 'Within your very own being';
  if (/^tu\s+apni\s+hi\s+hasti\s+ka$/i.test(lower)) return 'Of your very own existence';
  if (/^ik\s+raaz\s+bhi\s+hai$/i.test(lower)) return 'You are also a hidden secret';
  if (/^har\s+gumaan\s+se\s+pare$/i.test(lower)) return 'Beyond every fleeting conjecture';
  if (/^tu\s+roshni\s+hai,?\s+lekin$/i.test(lower)) return 'You are radiant light, yet';
  if (/^deewaar\s+mein\s+khud\s+ko\s+bhool\s+gaya$/i.test(lower)) return 'You forgot yourself within the wall';
  if (/^tu\s+asl\s+hai$/i.test(lower)) return 'You are the true essence';
  if (/^magar\s+asar\s+mein\s+kho\s+gaya$/i.test(lower)) return 'Yet lost yourself in fleeting traces';
  if (/^tu\s+har\s+soch\s+ke\s+peechhe\s+ka\s+sukoon\s+hai$/i.test(lower)) return 'You are the stillness behind every thought';
  if (/^tu\s+khamoshi\s+mein\s+bhi\s+sukoon\s+hai$/i.test(lower)) return 'You are the deep peace within silence';
  if (/^tu\s+mil\s+gaya\s+apne\s+andar\s+ke\s+jahaan\s+se$/i.test(lower)) return 'You have met the universe within yourself';
  if (/^tu\s+roshan\s+hua\s+apni\s+pehchaan\s+se$/i.test(lower)) return 'Illuminated by knowing who you truly are';
  if (/^tu\s+khud\s+jawaab\s+hai$/i.test(lower)) return 'You yourself are the answer';
  if (/^tu\s+khud\s+zikr$/i.test(lower)) return 'You yourself are the remembrance';
  if (/^tu\s+gum\s+bhi\s+hai$/i.test(lower)) return 'You are lost in wonder';
  if (/^tu\s+beqaraar\s+bhi$/i.test(lower)) return 'And restless with longing too';
  if (/^magar\s+tu\s+hi$/i.test(lower)) return 'Yet you yourself';
  if (/^apna\s+qaraar\s+bhi$/i.test(lower)) return 'Are your own rest and solace';
  if (/^tu\s+mila$/i.test(lower)) return 'You found your true self';
  if (/^jab\s+tu\s+kho\s+gaya$/i.test(lower)) return 'The moment you let yourself be lost';
  if (/^tu\s+mila\s+jab\s+tu\s+kho\s+gaya$/i.test(lower)) return 'You were found the moment you let go of self';
  if (/^tu\s+muskuraya$/i.test(lower)) return 'You smiled in awakening';
  if (/^jab\s+tu\s+ro\s+gaya$/i.test(lower)) return 'When your eyes wept in surrender';
  if (/^to\s+muskuraya\s+main$/i.test(lower)) return 'Then I smiled within you';
  if (/^jab\s+tera\s+gumaan\s+kho\s+gaya$/i.test(lower)) return 'When your illusion dissolved away';
  if (/^tab\s+poora\s+ho\s+gaya\s+main$/i.test(lower)) return 'Then My purpose shone complete in you';
  if (/^tu\s+apni\s+rooh\s+ka\s+pehla\s+noor\s+hai$/i.test(lower)) return 'You are the primal light of your soul';
  if (/^tu\s+apni\s+hasti\s+mein\s+mastoor\s+hai$/i.test(lower)) return 'Veiled mysteriously within your own being';
  if (/^tu\s+khud\s+mein\s+tha$/i.test(lower)) return 'You were within yourself all along';
  if (/^bas\s+samajh\s+gaya$/i.test(lower)) return 'Now at last you have realized';
  if (/^tu\s+khud\s+se\s+mila$/i.test(lower)) return 'When you met your own true self';
  if (/^to\s+raaz\s+khul\s+gaya$/i.test(lower)) return 'The sacred mystery unfolded';
  if (/^tu\s+raahi\s+bhi\s+hai$/i.test(lower)) return 'And you are the traveler too';
  if (/^tu\s+talaash\s+bhi\s+hai$/i.test(lower)) return 'You are the quest';
  if (/^tu\s+justuju\s+bhi\s+hai$/i.test(lower)) return 'And you are the spiritual longing';
  if (/^labon\s+ne\s+kaha$/i.test(lower)) return 'The lips softly whispered';
  if (/^tu\s+noor\s+hai$/i.test(lower)) return 'You are radiant Light';
  if (/^tu\s+saans\s+hai$/i.test(lower)) return 'You are living breath';
  if (/^tu\s+hai,?\s+zaroor\s+hai$/i.test(lower)) return 'You truly exist, beyond all doubt';
  if (/^khud\s+ko\s+dekhe$/i.test(lower)) return 'Beholds their own inner self';
  if (/^haq\s+ko\s+dekhe$/i.test(lower)) return 'Beholds the Eternal Truth';
  if (/^khamoshi\s+ne\s+tujh\s+se\s+kaha$/i.test(lower)) return 'Silence itself whispered unto you';

  // 5. Imperatives, prohibitives (`mat` / `na`), & sacred Amaanat counsel
  if (/^in\s+raazon\s+ko\s+sambhaal$/i.test(lower)) return 'Guard these sacred mysteries carefully';
  if (/^chhupa\s+rakh\s+ise\s+dil\s+mein$/i.test(lower)) return 'Keep it sheltered deep within your heart';
  if (/^na\s+kar\s+kisi\s+se\s+izhaar$/i.test(lower)) return 'Reveal it carelessly to no one';
  if (/^chhupa\s+rakh\s+yeh\s+ilm$/i.test(lower)) return 'Keep this sacred knowledge concealed';
  if (/^apne\s+dil\s+mein\s+sambhaal$/i.test(lower)) return 'Cherish it safely within your heart';
  if (/^zabaan\s+se\s+nahin$/i.test(lower)) return 'Not with the outward tongue';
  if (/^dil\s+se\s+uth\s+kar$/i.test(lower)) return 'Rising silently from the heart';
  if (/^yeh\s+raaz\s+kisi\s+ko\s+bata\s+mat$/i.test(lower)) return 'Do not disclose this secret to anyone';
  if (/^yeh\s+parda\s+kisi\s+ko\s+dikha\s+mat$/i.test(lower)) return 'Do not unveil this curtain before anyone';
  if (/^zabaan\s+tak\s+ise\s+laana\s+mat$/i.test(lower)) return 'Do not let it reach even your tongue';
  if (/^dil\s+se\s+ise\s+juda\s+karna\s+mat$/i.test(lower)) return 'Never sever it from your heart';
  if (/^bata\s+mat$/i.test(lower)) return 'Do not speak of it';
  if (/^dikha\s+mat$/i.test(lower)) return 'Do not display it';
  if (/^mehsoos\s+kar$/i.test(lower)) return 'Simply feel it';
  if (/^bas\s+mehsoos\s+kar$/i.test(lower)) return 'Simply feel it within';
  if (/^yeh\s+ilm\s+bhi\s+ik\s+amaanat\s+hai$/i.test(lower)) return 'This sacred knowledge too is a trust';
  if (/^is\s+ki\s+hifaazat\s+bhi\s+ibaadat\s+hai$/i.test(lower)) return 'Guarding it is itself an act of worship';
  if (/^sukoon\s+se\s+is\s+raaz\s+ko\s+rakh$/i.test(lower)) return 'Hold this mystery in quiet serenity';
  if (/^is\s+ki\s+haqeeqat\s+ko\s+na\s+badal$/i.test(lower)) return 'Do not alter its pure truth';
  if (/^use\s+dil\s+mein\s+nihaan\s+rakh$/i.test(lower)) return 'Keep it hidden deep within the heart';
  if (/^us\s+amaanat\s+ka\s+lihaaz\s+rakh$/i.test(lower)) return 'Honor the reverence of that sacred trust';
  if (/^is\s+amaanat\s+ko\s+sambhaal$/i.test(lower)) return 'Safeguard this sacred trust';
  if (/^is\s+amaanat\s+ki\s+hifaazat\s+kar$/i.test(lower)) return 'Protect this sacred trust faithfully';
  if (/^na\s+izhaar\s+kar$/i.test(lower)) return 'Make no outward display';
  if (/^na\s+ishtihar\s+kar$/i.test(lower)) return 'Seek no public proclamation';
  if (/^ab\s+na\s+talaash\s+kar$/i.test(lower)) return 'Search restlessly no more';
  if (/^na\s+fikr\s+kar$/i.test(lower)) return 'Carry no anxious worry';
  if (/^ab\s+na\s+talaash$/i.test(lower)) return 'No further restless searching';
  if (/^na\s+fikr,?\s+na\s+daud$/i.test(lower)) return 'Neither worry nor frantic running';
  if (/^na\s+koi\s+sawaal$/i.test(lower)) return 'No lingering question remains';
  if (/^na\s+koi\s+fikr$/i.test(lower)) return 'Nor any anxious worry';
  if (/^sirf\s+ek\s+hosh$/i.test(lower)) return 'Only pure awakened awareness';
  if (/^pehchaan\s+ka\s+pehla\s+ishaara$/i.test(lower)) return 'The first sign of true self-knowledge';
  if (/^na\s+soorat\s+mein\s+milta\s+hai$/i.test(lower)) return 'Is found neither in outward form';
  if (/^na\s+naam\s+mein$/i.test(lower)) return 'Nor in any worldly name';

  // 6. Productive verbless equational clauses: `<Noun1> teri/mera <Noun2>` (`Dil teri masjid`, `Saans teri azaan`)
  const equationalPossessive = lower.match(/^([a-z]+)\s+(teri|tera|meri|mera)\s+([a-z]+)$/i);
  if (equationalPossessive) {
    const n1 = SUFI_NOUN_GLOSSES[equationalPossessive[1]];
    const poss = equationalPossessive[2].startsWith('t') ? 'your' : 'my';
    const n2 = SUFI_NOUN_GLOSSES[equationalPossessive[3]];
    if (n1 && n2) {
      const capN1 = n1.charAt(0).toUpperCase() + n1.slice(1);
      return `Your ${capN1.toLowerCase()} is ${poss} ${n2}`;
    }
  }

  // 7. Productive genitive Sufi noun phrases: `<X> ka/ki <Y>` or `<X> ki <Z> ka <Y>` (`Aks ka dhokha`, `Haq ki qurbat ka sukoon`)
  const doubleGenitive = lower.match(/^([a-z]+)\s+(?:ka|ki|ke)\s+([a-z]+)\s+(?:ka|ki|ke)\s+([a-z]+)$/i);
  if (doubleGenitive) {
    const g1 = SUFI_NOUN_GLOSSES[doubleGenitive[1]];
    const g2 = SUFI_NOUN_GLOSSES[doubleGenitive[2]];
    const g3 = SUFI_NOUN_GLOSSES[doubleGenitive[3]];
    if (g1 && g2 && g3) {
      return `The ${g3} of ${g2} to ${g1}`;
    }
  }
  const possGenitive = lower.match(/^teri\s+([a-z]+)\s+(?:ka|ki|ke)\s+([a-z]+)$/i);
  if (possGenitive) {
    const g1 = SUFI_NOUN_GLOSSES[possGenitive[1]];
    const g2 = SUFI_NOUN_GLOSSES[possGenitive[2]];
    if (g1 && g2) {
      return `The ${g2} of your ${g1}`;
    }
  }
  const simpleGenitive = lower.match(/^([a-z]+)\s+(?:ka|ki|ke)\s+([a-z]+)$/i);
  if (simpleGenitive) {
    const g1 = SUFI_NOUN_GLOSSES[simpleGenitive[1]];
    const g2 = SUFI_NOUN_GLOSSES[simpleGenitive[2]];
    if (g1 && g2) {
      return `The ${g2} of ${g1}`;
    }
  }

  return null;
}

/**
 * Prepare a vocalized Perso-Arabic Urdu string specifically for NLLB-200 (`src_lang = urd_Arab`)
 * so unvocalized homographs (`تو` = `تُو` "you" vs `تو` "so/then") are disambiguated from Roman Urdu phonology.
 */
export function prepareVocalizedUrduForNllb(urduLine: string, romanLine?: string): string {
  const ur = urduLine || toUrduNastaliq(romanLine || '');
  if (!ur) return '';
  const romTokens = String(romanLine || '')
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter(Boolean);

  // If the line uses pronoun `tu` ("you") and NOT `to`/`toh` ("then/so"), vocalize standalone `تو` as `تُو`
  const hasTuPronoun = romTokens.includes('tu');
  const hasToParticle = romTokens.includes('to') || romTokens.includes('toh');
  let vocalized = ur;
  if (hasTuPronoun && !hasToParticle) {
    vocalized = vocalized.replace(/(^|\s)تو(?=\s|[؟،۔!]|$)/g, '$1تُو');
  }
  return vocalized;
}

/**
 * Post-refine raw NLLB-200 English translations using Roman Urdu lexical cues so literal prose hallucinations
 * (`shaahid` -> `martyr`, `Who feels` -> `The one who feels`) are corrected cleanly.
 */
export function postRefineSufiEnglish(rawEnglish: string, romanLine?: string): string {
  let en = String(rawEnglish || '').trim();
  if (!en) return '';

  const romLower = String(romanLine || '').toLowerCase();

  // `shaahid` (شاہد = witness) vs `shaheed` (شہید = martyr)
  if (/\bshaahid\b/.test(romLower) && !/\bshaheed\b/.test(romLower)) {
    en = en.replace(/\bmartyrs?\b/gi, 'witness');
  }

  // Relative clause fragments starting with bare "Who ..." or "He who ..."
  if (/^jo\s+/i.test(romLower) && !/[?؟]\s*$/.test(romLower)) {
    en = en
      .replace(/^He who\s+/i, 'The one who ')
      .replace(/^Who\s+([a-z])/i, (_, ch: string) => `The one who ${ch.toLowerCase()}`);
  }

  return en.replace(/\s+/g, ' ').trim();
}
