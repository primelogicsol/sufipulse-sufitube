/**
 * server/services/multilingual-pipeline.ts
 *
 * Multilingual Processing Engine for SufiPulse New-Release Pipeline.
 * 
 * Provides:
 *  1. Original Urdu in Nastaliq script.
 *  2. Grammatically natural English translation preserving Sufi mystical and theological meaning.
 *  3. Phonetic Roman Urdu transliteration.
 *  4. Urdu rendered phonetically in Devanagari WITHOUT substituting Hindi vocabulary.
 *  5. Optional language extensions (Kashmiri, Arabic, Persian, Punjabi, Turkish).
 */

import fs from 'node:fs';
import path from 'node:path';
import type {
  ReconciledMasterTimeline,
  VocalOnsetAndInstrumentalConfig,
} from '@/server/types/pipeline-draft';
import {
  parseCanonicalPoemDocument,
  alignVocalPhrasesToTimeline,
  FLAGSHIP_KAB_TAK_KHAMOSH_LEXICON,
} from './lyric-parser';
import { FOOTPRINTS_BEHIND_LEXICON } from './footprints-behind-lexicon';
import {
  devanagariToRoman,
  devanagariToUrdu,
  detectLanguageAndScript,
  normalizeRenderedCaptionLine,
  sanitizeLyricLine,
  toDevanagariUrdu,
  toRomanUrdu,
  toUrduNastaliq,
  urduToRomanUrdu as translitUrduToRomanUrdu,
} from '@/lib/transliteration';
import {
  areUrduScriptsPhoneticallyAligned,
  type TrackGenerationProvenance,
  validateDevanagariTrack,
  validateEnglishTrack,
  validateRomanUrduTrack,
  validateUrduTrack,
} from '@/lib/language-script-intelligence';
import { translatePoeticUrduClauseContextually } from './contextual-urdu-english-translator';

export {
  devanagariToRoman,
  devanagariToUrdu,
  normalizeRenderedCaptionLine,
  sanitizeLyricLine,
  toDevanagariUrdu,
  toRomanUrdu,
  toUrduNastaliq,
};

function getPersistentLexiconPath(): string {
  if (process.env.SUFIPULSE_LEXICON_CACHE_FILE) {
    return path.resolve(process.env.SUFIPULSE_LEXICON_CACHE_FILE);
  }
  return path.join(process.cwd(), '.data', 'multilingual-lexicon-cache.json');
}
let cachedDiskLexiconPath = '';
let cachedDiskLexicon: Record<string, any> = {};
let cachedDiskLexiconMtime = 0;

function getPersistentLexicon(): Record<string, any> {
  try {
    const lexPath = getPersistentLexiconPath();
    if (!fs.existsSync(lexPath)) return cachedDiskLexiconPath === lexPath ? cachedDiskLexicon : {};
    const st = fs.statSync(lexPath);
    if (st.mtimeMs !== cachedDiskLexiconMtime || cachedDiskLexiconPath !== lexPath) {
      cachedDiskLexicon = JSON.parse(fs.readFileSync(lexPath, 'utf8')) || {};
      cachedDiskLexiconMtime = st.mtimeMs;
      cachedDiskLexiconPath = lexPath;
    }
  } catch {}
  return cachedDiskLexicon;
}

export interface MultilingualLineEntry {
  lineIndex: number;
  vocalIndex?: number;
  startSeconds: number;
  endSeconds: number;
  originalText: string;
  urduNastaliq?: string;
  englishTranslation: string;
  romanUrdu: string;
  devanagariUrdu: string;
  speaker?: string;
  section?: string;
  alignmentMode?: string;
  confidence?: number;
  additionalLanguages?: Record<string, string>;
  isProductionDirection: boolean;
  sourceLanguage?: 'ur' | 'en' | 'mixed' | 'unknown';
  sourceScript?: 'Arab' | 'Deva' | 'Latn' | 'Mixed' | 'Neutral';
  trackProvenance?: {
    ur: TrackGenerationProvenance;
    'en-rom': TrackGenerationProvenance;
    'ur-deva': TrackGenerationProvenance;
    en: TrackGenerationProvenance;
  };
  words?: Array<{
    text: string;
    startSeconds: number;
    endSeconds: number;
  }>;
}

export interface IndependentLanguageTrackDescriptor {
  code: string;
  label: string;
  languageIdentity: 'ur' | 'en';
  scriptIdentity: 'Arab' | 'Latn' | 'Deva';
  direction: 'rtl' | 'ltr';
  isOriginal: boolean;
  validated: boolean;
  status: 'approved' | 'draft';
}

export interface MultilingualPackage {
  revision: number;
  masterDurationSeconds: number;
  primaryLanguage: string;
  vocalOnsetConfig?: VocalOnsetAndInstrumentalConfig;
  languages: {
    ur: IndependentLanguageTrackDescriptor & { code: 'ur'; label: 'Urdu (Nastaliq)' };
    en: IndependentLanguageTrackDescriptor & { code: 'en'; label: 'English (Sufi Translation)' };
    'en-rom': IndependentLanguageTrackDescriptor & { code: 'en-rom'; label: 'Roman Urdu' };
    'ur-deva': IndependentLanguageTrackDescriptor & { code: 'ur-deva'; label: 'Urdu (Devanagari)' };
    [key: string]: { code: string; label: string; isOriginal: boolean; status: 'approved' | 'draft'; [k: string]: any };
  };
  lines: MultilingualLineEntry[];
  generatedAt: string;
}

const URDU_TO_DEVANAGARI_CHAR_MAP: Record<string, string> = {
  'ا': 'अ', 'آ': 'आ', 'ب': 'ब', 'پ': 'प', 'ت': 'त', 'ٹ': 'ट', 'ث': 'स',
  'ج': 'ज', 'چ': 'च', 'ح': 'ह', 'خ': 'ख़', 'د': 'द', 'ڈ': 'ड', 'ذ': 'ज़',
  'ر': 'र', 'ڑ': 'ड़', 'ز': 'ज़', 'ژ': 'झ़', 'س': 'स', 'ش': 'श', 'ص': 'स',
  'ض': 'ज़', 'ط': 'त', 'ظ': 'ज़', 'ع': 'अ', 'غ': 'ग़', 'ف': 'फ़', 'ق': 'क़',
  'ک': 'क', 'گ': 'ग', 'ل': 'ल', 'م': 'म', 'ن': 'न', 'ں': 'ँ', 'و': 'व',
  'ہ': 'ह', 'ھ': 'ह', 'ء': '', 'ی': 'य', 'ے': 'े',
};

// Known high-frequency Sufi vocabulary dictionary
const SUFI_VOCABULARY_LEXICON: Record<string, { roman: string; deva: string; en: string }> = {
  'عشق': { roman: 'Ishq', deva: 'इश्क़', en: 'Divine Love' },
  'فنا': { roman: 'Fana', deva: 'फ़ना', en: 'annihilation of self' },
  'بقا': { roman: 'Baqa', deva: 'बक़ा', en: 'abiding in Presence' },
  'ذکر': { roman: 'Zikr', deva: 'ज़िक्र', en: 'Sacred Remembrance' },
  'حق': { roman: 'Haq', deva: 'हक़', en: 'the Divine Truth' },
  'نور': { roman: 'Noor', deva: 'नूर', en: 'Divine Radiance' },
  'خاموشی': { roman: 'Khamoshi', deva: 'ख़ामोशी', en: 'sacred silence' },
  'دل': { roman: 'Dil', deva: 'दिल', en: 'the heart' },
  'بےقرار': { roman: 'Be-qarar', deva: 'बे-क़रार', en: 'restless for the Beloved' },
  'بے قرار': { roman: 'Be-qarar', deva: 'बे-क़रार', en: 'restless for the Beloved' },
  'با یاد حق': { roman: 'ba-yaad-e-Haq', deva: 'ब-याद-ए-हक़', en: 'in remembrance of the Divine' },
  'با یاد': { roman: 'ba-yaad', deva: 'ब-याद', en: 'in remembrance' },
  'یاد': { roman: 'Yaad', deva: 'याद', en: 'remembrance' },
  'ہر دم': { roman: 'Har dam', deva: 'हर दम', en: 'With every breath' },
  'موجود': { roman: 'Maujood', deva: 'मौजूद', en: 'ever-present' },
  'صدا': { roman: 'Sada', deva: 'सदा', en: 'everlasting' },
  'سفر': { roman: 'Safar', deva: 'सफ़र', en: 'the spiritual journey' },
  'مسافر': { roman: 'Musafir', deva: 'मुसाफ़िर', en: 'the seeker' },
  'کون': { roman: 'Kaun', deva: 'कौन', en: 'who' },
  'رہ گیا': { roman: 'Reh gaya', deva: 'रह गया', en: 'remained' },
  'تو اور میں': { roman: 'Tu Aur Main', deva: 'तू और मैं', en: 'You and I' },
  'وجد': { roman: 'Wajd', deva: 'वज्द', en: 'spiritual ecstasy' },
  'تجلی': { roman: 'Tajalli', deva: 'तजल्ली', en: 'Divine epiphany' },
  'اور': { roman: 'aur', deva: 'और', en: 'and' },
  'میں': { roman: 'mein', deva: 'में', en: 'in' },
  'ہے': { roman: 'hai', deva: 'है', en: 'is' },
  'ہیں': { roman: 'hain', deva: 'हैं', en: 'are' },
  'کا': { roman: 'ka', deva: 'का', en: 'of' },
  'کی': { roman: 'ki', deva: 'की', en: 'of' },
  'کے': { roman: 'ke', deva: 'के', en: 'of' },
  'کو': { roman: 'ko', deva: 'को', en: 'to' },
  'سے': { roman: 'se', deva: 'से', en: 'from' },
  'پر': { roman: 'par', deva: 'पर', en: 'upon' },
};

// Poetic contextual translations for common verse templates
const POETIC_VERSE_TRANSLATIONS: Record<string, string> = {
  'عشق اور فنا میں خاموشی کا نور ہے': 'In Divine Love and self-annihilation shines the radiance of sacred silence',
  'ہر دم با یاد حق دل بے قرار ہے': 'With every breath in Divine remembrance, the heart longs for the Beloved',
  'حق موجود صدا موجود': 'The Divine Truth is ever-present, everlasting and near',
  'سفر میں مسافر کون رہ گیا': 'Upon this sacred journey, who remains but the seeker and the Beloved',
  'تو اور میں': 'The duality of You and I melts into oneness',
  // Rab Ki Tasbeeh / Kashmiri Sufi-Rishi Dialogue
  'रब की तस्बीह में अशजार पुकारें!': 'In the Divine Tasbeeh, the sacred trees call out!',
  'رَب کی تسبیح میں اشجار پکاریں!': 'In the Divine Tasbeeh, the sacred trees call out!',
  'رب کی تسبیح میں اشجار پکاریں!': 'In the Divine Tasbeeh, the sacred trees call out!',
  'बोलो... बोलो... अब तो बोलो!': 'Speak now... speak! Awake and speak!',
  'بولو... بولو... اب تو بولو!': 'Speak now... speak! Awake and speak!',
  'اپنے زمیر کے پردے کھولو!': 'Unveil the sacred curtains of your conscience!',
  'اپنے ضمیر کے پردے کھولو!': 'Unveil the sacred curtains of your conscience!',
  'اپنے زمیر کے پردے کھولو': 'Unveil the sacred curtains of your conscience!',
  'اپنے ضمیر کے پردے کھولو': 'Unveil the sacred curtains of your conscience!',
  'अपने ज़मीर के पर्दे खोलो!': 'Unveil the sacred curtains of your conscience!',
  'कब तक ख़ामोश... कब तक ख़ामोश?': 'How long in silence... how long will you remain silent?',
  'کب تک خاموش... کب تک خاموش؟': 'How long in silence... how long will you remain silent?',
  'कब जागेगा तेरा सोया होश?': 'When will your slumbering spirit awaken to Truth?',
  'کب جاگے گا تیرا سویا ہوش؟': 'When will your slumbering spirit awaken to Truth?',
  'یا رب، کیا شجر تیرا ذکر کریں؟': 'O Lord, do the trees chant Your Sacred Remembrance?',
  'کیا دریا بھی تیری تسبیح پڑھیں؟': 'Do the flowing rivers also recite Your sacred praise?',
  'کیا چشموں میں کوئی پوشیدہ کلام؟': 'Is there a hidden word whispering through the fresh springs?',
  'کیا بادِ صبا میں تیرا پیغام؟': 'Does the morning breeze carry Your divine message?',
  'تو ان کی تسبیح کا راز پوچھے': 'You seek the mystery behind their sacred praise',
  'اپنے عمل کا حساب کیوں بھولے؟': 'Why then do you forget to account for your own deeds?',
  'ہر شجر کی تسبیح، ہر قطرے کا ذکر': 'Every tree praises Him, every droplet chants His name',
  'فطرت کی حفاظت، ایمان کی فکر!': 'Protecting nature is safeguarding faith itself',
  // Additional classical refrains
  'رَبّ... میری راہ کھول دے': 'O Lord, open the spiritual pathway for my soul',
  'میری راہ کھول دے': 'Open the pathway for my longing soul',
  'دِل تھک گیا، سانس گراں ہے': 'The weary heart tires, and every breath feels heavy',
  'تُو اپنی نگاہ کھول دے': 'Cast upon me the gaze of Your Divine Grace',
};

export function urduToDevanagari(text: string): string {
  if (!text) return '';
  return toDevanagariUrdu(text);
}

export function urduToRomanUrdu(text: string): string {
  if (!text) return '';
  return toRomanUrdu(translitUrduToRomanUrdu(text));
}

export function translateSufiEnglish(
  text: string,
  context?: { prevRomanText?: string; nextRomanText?: string }
): string {
  if (!text) return '';
  const trimmed = text.trim();

  if (trimmed.startsWith('[') && trimmed.endsWith(']')) return trimmed;
  if (trimmed.startsWith('(') && trimmed.endsWith(')')) return trimmed;

  // Section 05: Latin script alone NEVER proves English — only pass through verified English text!
  const detected = detectLanguageAndScript(trimmed);
  if (detected.script === 'Latn' && detected.isEnglish && !detected.isRomanUrdu) {
    return trimmed;
  }

  // 1. Check poetic verse full matches
  if (POETIC_VERSE_TRANSLATIONS[trimmed]) {
    return POETIC_VERSE_TRANSLATIONS[trimmed];
  }

  // 2. Check lexicon exact terms
  if (SUFI_VOCABULARY_LEXICON[trimmed]) {
    return SUFI_VOCABULARY_LEXICON[trimmed].en;
  }

  // 3. Contextual Urdu poetic clause grammar resolver (considers surrounding poetic lines)
  const urduForm = detected.script === 'Arab' ? trimmed : toUrduNastaliq(trimmed);
  const romanForm = detected.script === 'Latn' ? trimmed : toRomanUrdu(trimmed);
  const contextual = translatePoeticUrduClauseContextually({
    rawText: trimmed,
    urduText: urduForm,
    romanText: romanForm,
    prevRomanText: context?.prevRomanText,
    nextRomanText: context?.nextRomanText,
  });
  if (contextual && validateEnglishTrack(contextual, romanForm).valid) {
    return contextual;
  }

  // Never reproduce Roman Urdu as English or invent mixed Roman+English filler.
  // Lines requiring neural translation stay empty here and are hydrated by vocalized NLLB-200 (`urd_Arab -> eng_Latn`).
  return '';
}

export function generateMultilingualPackage(
  masterTimeline: ReconciledMasterTimeline,
  canonicalLyricsText?: string,
  primaryLanguage: string = 'ur',
  draftMultilingualCache?: Record<string, any>
): MultilingualPackage {
  const lines: MultilingualLineEntry[] = [];
  const durationSec = masterTimeline.durationSeconds || (masterTimeline as any).totalDurationSeconds || 285.2;
  const persistentLexicon = getPersistentLexicon();

  // Check if timeline needs structural decomposition & natural vocal alignment
  const hasNaiveOrDirections =
    !masterTimeline.lines ||
    masterTimeline.lines.length === 0 ||
    masterTimeline.lines.some(
      (l) =>
        l.isProductionDirection ||
        l.text.startsWith('#') ||
        l.text.startsWith('**[') ||
        l.text.startsWith('[') ||
        l.text.startsWith('**शायर') ||
        l.text.startsWith('**रब') ||
        l.text.startsWith('**नौजवान')
    );

  if (hasNaiveOrDirections && canonicalLyricsText) {
    const doc = parseCanonicalPoemDocument(canonicalLyricsText);
    const alignedVocals = alignVocalPhrasesToTimeline(doc.vocalLines, durationSec);

    masterTimeline.lines = alignedVocals.map((v, idx) => ({
      lineIndex: idx,
      vocalIndex: v.vocalIndex,
      segmentId: 'seg_vocal',
      sourceVariantId: 'primary',
      sourceLineIndex: v.lineIndex,
      startSeconds: v.startSeconds || 0,
      endSeconds: v.endSeconds || 0,
      text: v.text,
      speaker: v.speaker,
      section: v.section,
      confidence: v.confidence ?? 0,
      urduNastaliq: v.urduNastaliq,
      englishTranslation: v.englishTranslation,
      romanUrdu: v.romanUrdu,
      devanagariUrdu: v.devanagariUrdu,
      isProductionDirection: false,
      words: [],
    }));
  }

  const timelineLines = masterTimeline.lines || [];
  const vocalNeighbors = timelineLines
    .filter((l) => !l.isProductionDirection && sanitizeLyricLine(l.text))
    .map((l) => ({
      lineIndex: l.lineIndex,
      roman: toRomanUrdu(l.romanUrdu || l.text),
    }));
  const neighborIndexMap = new Map<number, number>();
  vocalNeighbors.forEach((v, idx) => neighborIndexMap.set(v.lineIndex, idx));

  let allUrduValid = true;
  let allRomanValid = true;
  let allDevaValid = true;
  let allEnValid = true;

  for (const line of timelineLines) {
    if (line.isProductionDirection) continue;

    const rawOriginalLineText = String(line.text || '');
    const rawText = sanitizeLyricLine(rawOriginalLineText);
    if (!rawText) continue;

    const normalizeLookup = (value: string) =>
      sanitizeLyricLine(value)
        .normalize('NFC')
        .replace(/^[\s"'“”‘’]+|[\s"'“”‘’]+$/g, '')
        .replace(/[।۔.!?؟,،;]+$/g, '')
        .replace(/\s+/g, ' ')
        .trim();

    const normalizedRaw = normalizeLookup(rawText);
    const manualCached = [
      draftMultilingualCache?.[rawOriginalLineText],
      draftMultilingualCache?.[normalizedRaw],
      draftMultilingualCache?.[rawText],
      persistentLexicon[rawOriginalLineText],
      persistentLexicon[normalizedRaw],
      persistentLexicon[rawText],
    ].find((e) => e?.source === 'manual');
    const cached =
      manualCached ||
      draftMultilingualCache?.[normalizedRaw] ||
      draftMultilingualCache?.[rawText] ||
      persistentLexicon[normalizedRaw] ||
      persistentLexicon[rawText];
    const lex =
      FLAGSHIP_KAB_TAK_KHAMOSH_LEXICON[rawText] ||
      FLAGSHIP_KAB_TAK_KHAMOSH_LEXICON[rawText.replace(/[,\.?!।]$/, '')] ||
      Object.entries(FLAGSHIP_KAB_TAK_KHAMOSH_LEXICON).find(
        ([key]) => normalizeLookup(key) === normalizedRaw
      )?.[1] ||
      FOOTPRINTS_BEHIND_LEXICON[rawText] ||
      FOOTPRINTS_BEHIND_LEXICON[rawText.replace(/[,\.?!।]$/, '')] ||
      Object.entries(FOOTPRINTS_BEHIND_LEXICON).find(
        ([key]) => normalizeLookup(key) === normalizedRaw
      )?.[1];

    const detectedSource = detectLanguageAndScript(rawText);
    const isUrduFamilySource =
      detectedSource.language === 'ur' ||
      detectedSource.script === 'Arab' ||
      detectedSource.script === 'Deva';
    const cleanVal = (value?: string) => sanitizeLyricLine(value);

    const isPureUrdu = (value?: string) => validateUrduTrack(cleanVal(value)).valid;
    const isPureRoman = (value?: string) => validateRomanUrduTrack(cleanVal(value)).valid;
    const isPureDeva = (value?: string) => validateDevanagariTrack(cleanVal(value)).valid;
    const isPureEnglish = (value?: string, romRef?: string) =>
      validateEnglishTrack(cleanVal(value), romRef).valid;

    const isManualCached = cached?.source === 'manual';
    const nIdx = neighborIndexMap.get(line.lineIndex) ?? -1;
    const prevRomanText = nIdx > 0 ? vocalNeighbors[nIdx - 1].roman : undefined;
    const nextRomanText =
      nIdx >= 0 && nIdx + 1 < vocalNeighbors.length ? vocalNeighbors[nIdx + 1].roman : undefined;

    // Track 02: Roman Urdu
    let romProvenance: TrackGenerationProvenance = 'transliteration_engine';
    let rawRomanCandidate = '';
    if (isManualCached && isPureRoman(cached?.romanUrdu)) {
      rawRomanCandidate = cleanVal(cached.romanUrdu);
      romProvenance = 'manual';
    } else if (isPureRoman(line.romanUrdu)) {
      rawRomanCandidate = cleanVal(line.romanUrdu);
      romProvenance = cached?.source === 'manual' ? 'manual' : 'canonical_source';
    } else if (isPureRoman(cached?.romanUrdu)) {
      rawRomanCandidate = cleanVal(cached.romanUrdu);
      romProvenance = 'lexicon';
    } else if (lex?.rom) {
      rawRomanCandidate = lex.rom;
      romProvenance = 'lexicon';
    } else if (detectedSource.script === 'Deva') {
      rawRomanCandidate = devanagariToRoman(rawText);
    } else if (detectedSource.script === 'Arab') {
      rawRomanCandidate = urduToRomanUrdu(rawText);
    } else if (detectedSource.isRomanUrdu) {
      rawRomanCandidate = toRomanUrdu(rawText);
      romProvenance = 'canonical_source';
    } else {
      rawRomanCandidate = toRomanUrdu(rawText);
    }
    const roman = normalizeRenderedCaptionLine(rawRomanCandidate);

    // Track 01: Pure Urdu Nastaliq (must also phonetically match Roman Urdu unless manually locked!)
    let urProvenance: TrackGenerationProvenance = 'transliteration_engine';
    let rawUrduCandidate = '';
    const lineUrAligned =
      isPureUrdu(line.urduNastaliq) &&
      (isManualCached ||
        detectedSource.script !== 'Latn' ||
        areUrduScriptsPhoneticallyAligned(line.urduNastaliq, roman, toDevanagariUrdu(rawText)));
    const cachedUrAligned =
      isPureUrdu(cached?.urduNastaliq) &&
      (isManualCached ||
        areUrduScriptsPhoneticallyAligned(
          cached?.urduNastaliq,
          roman,
          cached?.devanagariUrdu || toDevanagariUrdu(rawText)
        ));

    if (isManualCached && isPureUrdu(cached?.urduNastaliq)) {
      rawUrduCandidate = cleanVal(cached.urduNastaliq);
      urProvenance = 'manual';
    } else if (detectedSource.isRomanUrdu) {
      // Roman Urdu source ALWAYS uses deterministic Urdu Nastaliq orthographic engine unless manually locked
      rawUrduCandidate = lex?.urdu || toUrduNastaliq(rawText);
    } else if (lineUrAligned) {
      rawUrduCandidate = cleanVal(line.urduNastaliq);
      urProvenance = detectedSource.script === 'Arab' ? 'canonical_source' : 'transliteration_engine';
    } else if (cachedUrAligned) {
      rawUrduCandidate = cleanVal(cached.urduNastaliq);
      urProvenance = 'lexicon';
    } else if (lex?.urdu) {
      rawUrduCandidate = lex.urdu;
      urProvenance = 'lexicon';
    } else if (detectedSource.script === 'Arab') {
      rawUrduCandidate = toUrduNastaliq(rawText);
      urProvenance = 'canonical_source';
    } else if (isUrduFamilySource) {
      rawUrduCandidate = toUrduNastaliq(rawText);
    }
    const urduNastaliq = normalizeRenderedCaptionLine(rawUrduCandidate);

    // Track 03: Pure Urdu-Preserving Devanagari (NEVER Hindi neural synonym translation!)
    let devaProvenance: TrackGenerationProvenance = 'transliteration_engine';
    let rawDevaCandidate = '';
    const lineDevaAligned =
      isPureDeva(line.devanagariUrdu) &&
      cached?.source !== 'neural' &&
      (isManualCached ||
        detectedSource.script === 'Deva' ||
        areUrduScriptsPhoneticallyAligned(urduNastaliq || toUrduNastaliq(rawText), roman, line.devanagariUrdu));
    const cachedDevaAligned =
      isPureDeva(cached?.devanagariUrdu) &&
      cached?.source !== 'neural' &&
      areUrduScriptsPhoneticallyAligned(urduNastaliq || toUrduNastaliq(rawText), roman, cached?.devanagariUrdu);

    if (isManualCached && isPureDeva(cached?.devanagariUrdu)) {
      rawDevaCandidate = cleanVal(cached.devanagariUrdu);
      devaProvenance = 'manual';
    } else if (detectedSource.isRomanUrdu) {
      rawDevaCandidate = lex?.deva || toDevanagariUrdu(rawText);
    } else if (lineDevaAligned) {
      rawDevaCandidate = cleanVal(line.devanagariUrdu);
      devaProvenance = detectedSource.script === 'Deva' ? 'canonical_source' : 'transliteration_engine';
    } else if (cachedDevaAligned) {
      rawDevaCandidate = cleanVal(cached.devanagariUrdu);
      devaProvenance = 'lexicon';
    } else if (lex?.deva) {
      rawDevaCandidate = lex.deva;
      devaProvenance = 'lexicon';
    } else if (detectedSource.script === 'Deva') {
      rawDevaCandidate = rawText;
      devaProvenance = 'canonical_source';
    } else if (isUrduFamilySource) {
      rawDevaCandidate = toDevanagariUrdu(rawText);
    } else if (urduNastaliq) {
      rawDevaCandidate = toDevanagariUrdu(urduNastaliq);
    }
    const deva = normalizeRenderedCaptionLine(rawDevaCandidate);

    // Track 04: Contextual English Translation (strictly rejects Roman Urdu!)
    let enProvenance: TrackGenerationProvenance = 'contextual_poetic_engine';
    let rawEnCandidate = '';
    if (isManualCached && isPureEnglish(cached?.englishTranslation, roman)) {
      rawEnCandidate = cleanVal(cached.englishTranslation);
      enProvenance = 'manual';
    } else if (isPureEnglish(line.englishTranslation, roman)) {
      rawEnCandidate = cleanVal(line.englishTranslation);
      enProvenance = cached?.source === 'neural' ? 'local_neural' : 'lexicon';
    } else if (isPureEnglish(cached?.englishTranslation, roman)) {
      rawEnCandidate = cleanVal(cached.englishTranslation);
      enProvenance = cached?.source === 'neural' ? 'local_neural' : 'lexicon';
    } else if (lex?.en && isPureEnglish(lex.en, roman)) {
      rawEnCandidate = lex.en;
      enProvenance = 'lexicon';
    } else {
      rawEnCandidate = translateSufiEnglish(rawText, { prevRomanText, nextRomanText });
    }
    const english = normalizeRenderedCaptionLine(rawEnCandidate);

    if (!validateUrduTrack(urduNastaliq).valid) allUrduValid = false;
    if (!validateRomanUrduTrack(roman).valid) allRomanValid = false;
    if (!validateDevanagariTrack(deva).valid) allDevaValid = false;
    if (!validateEnglishTrack(english, roman).valid) allEnValid = false;

    lines.push({
      lineIndex: line.lineIndex,
      vocalIndex: line.vocalIndex,
      startSeconds: line.startSeconds,
      endSeconds: line.endSeconds,
      originalText: rawText,
      urduNastaliq,
      englishTranslation: english,
      romanUrdu: roman,
      devanagariUrdu: deva,
      speaker: line.speaker || 'शायर',
      section: line.section,
      alignmentMode: line.alignmentMode,
      confidence: line.confidence ?? 0,
      isProductionDirection: false,
      sourceLanguage: detectedSource.language,
      sourceScript: detectedSource.script,
      trackProvenance: {
        ur: urProvenance,
        'en-rom': romProvenance,
        'ur-deva': devaProvenance,
        en: enProvenance,
      },
      words: line.words
        ? line.words.map((w) => ({
            text: sanitizeLyricLine(w.text),
            startSeconds: w.startSeconds,
            endSeconds: w.endSeconds,
          }))
        : undefined,
    });
  }

  return {
    revision: masterTimeline.revision,
    masterDurationSeconds: durationSec,
    primaryLanguage,
    ...(masterTimeline.vocalOnsetConfig ? { vocalOnsetConfig: masterTimeline.vocalOnsetConfig } : {}),
    languages: {
      ur: {
        code: 'ur',
        label: 'Urdu (Nastaliq)',
        languageIdentity: 'ur',
        scriptIdentity: 'Arab',
        direction: 'rtl',
        isOriginal: primaryLanguage === 'ur',
        validated: lines.length > 0 && allUrduValid,
        status: lines.length > 0 && allUrduValid ? 'approved' : 'draft',
      },
      en: {
        code: 'en',
        label: 'English (Sufi Translation)',
        languageIdentity: 'en',
        scriptIdentity: 'Latn',
        direction: 'ltr',
        isOriginal: primaryLanguage === 'en',
        validated: lines.length > 0 && allEnValid,
        status: lines.length > 0 && allEnValid ? 'approved' : 'draft',
      },
      'en-rom': {
        code: 'en-rom',
        label: 'Roman Urdu',
        languageIdentity: 'ur',
        scriptIdentity: 'Latn',
        direction: 'ltr',
        isOriginal: primaryLanguage === 'en-rom',
        validated: lines.length > 0 && allRomanValid,
        status: lines.length > 0 && allRomanValid ? 'approved' : 'draft',
      },
      'ur-deva': {
        code: 'ur-deva',
        label: 'Urdu (Devanagari)',
        languageIdentity: 'ur',
        scriptIdentity: 'Deva',
        direction: 'ltr',
        isOriginal: primaryLanguage === 'ur-deva' || primaryLanguage === 'hi',
        validated: lines.length > 0 && allDevaValid,
        status: lines.length > 0 && allDevaValid ? 'approved' : 'draft',
      },
    },
    lines,
    generatedAt: new Date().toISOString(),
  };
}
