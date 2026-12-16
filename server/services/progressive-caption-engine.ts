/**
 * server/services/progressive-caption-engine.ts
 *
 * SufiPulse Signature Vocal Sync Caption Engine (SCRS v1.5):
 * Full-Sentence Visibility with Exclusive Roman Urdu Word-Level Highlighting.
 *
 * Permanent Architectural Rules:
 *  1. Display the complete poetic sentence simultaneously in all four languages from the start of each vocal cue:
 *       - Urdu Nastaliq  (Complete sentence • Static White #FFFFFF • Visual Hero)
 *       - Roman Urdu     (Complete sentence • White #FFFFFF with ONLY the currently sung word in Gold #FFC83D)
 *       - Devanagari     (Complete sentence • Static White #FFFFFF)
 *       - English        (Complete sentence • Static White #FFFFFF)
 *  2. Highlight ONLY the currently sung Roman Urdu word in golden colour (#FFC83D / ASS &H003DC8FF&),
 *     strictly driven by genuine, verified word-level vocal timestamps.
 *  3. When the singer advances to the next word, return the previous word to White (#FFFFFF) and
 *     highlight ONLY the active word in Gold (#FFC83D).
 *  4. During vocal pauses within a sentence (or after the final word finishes), maintain the complete
 *     sentence in all four languages in static White without highlighting any inactive word.
 *  5. Never progressively reveal, truncate, fabricate word timings, or hide words in any language.
 *  6. If verified word-level timing is unavailable, display all four tracks in static White and report
 *     the synchronization deficiency explicitly.
 *  7. Guarantee identical coordinates, typography, wrapping, and highlighting across Live Interactive
 *     Preview, Landscape Lyric Master, Portrait Lyric Master, and styled subtitle exports.
 */

import type { MultilingualPackage } from './multilingual-pipeline';
import {
  buildInstrumentalMapFromTimeline,
  isLineVerifiedForGoldWordHighlighting,
} from '@/lib/vocal-onset-instrumental';
import { hexColorToAssBgr, type CaptionStyleOverrides } from '@/lib/hybrid-studio-dependencies';
import {
  devanagariToRoman,
  hasProhibitedTrailingPunctuation,
  PROHIBITED_TRAILING_CAPTION_PUNCT_RE,
  toRomanUrdu,
} from '@/lib/transliteration';
import {
  validateDevanagariTrack,
  validateEnglishTrack,
  validateRomanUrduTrack,
  validateUrduTrack,
} from '@/lib/language-script-intelligence';
import {
  measureAllPhrasesWithLibass,
  solveProtectedZonesFromPixels,
  runPixelCollisionAudit,
  type SCRSPixelPreflightReport,
  type SCRSPhraseProbeInput,
} from './scrs-preflight';

export type { SCRSPixelPreflightReport };

export type CaptionRenderMode =
  | 'progressive_word'
  | 'active_word_highlight'
  | 'vocal_phrase';

export interface SafeContainerSpec {
  playResX: number;
  playResY: number;
  marginH: number;
  safeWidth: number;
  safeTop: number;
  safeBottom: number;
  safeHeight: number;
  xCenter: number;
  yCenter: number;
}

export interface PerformedWordTiming {
  text: string;
  startSeconds: number;
  endSeconds: number;
}

export interface ScheduledPhraseBlock {
  phraseIndex: number;
  sourceLineIndex: number;
  startSeconds: number;
  endSeconds: number;
  holdEndSeconds: number;
  romanWords: string[];
  urduWords: string[];
  hindiWords: string[];
  englishClause: string;
  wordTimings: PerformedWordTiming[];
  hasVerifiedWordTimings: boolean;
  confidence: number;
}

export interface CaptionStepFrame {
  phraseIndex: number;
  stepIndex: number;
  startSeconds: number;
  endSeconds: number;
  /** 1-based index of the currently sung Roman Urdu word, or `null` during vocal pauses / unverified timings */
  activeRomanWordIndex: number | null;
  revealedWordCount: number;
  totalPhraseWords: number;
  romanText: string;
  urduText: string;
  hindiText: string;
  englishText: string;
  fullRomanText: string;
  fullUrduText: string;
  fullHindiText: string;
  revealedUrduCount: number;
  revealedHindiCount: number;
  activeRomanWord?: string;
  activeUrduWord?: string;
  activeHindiWord?: string;
}

export interface UnreadableFitDiagnostic {
  phraseIndex: number;
  script: 'urdu' | 'roman' | 'hindi' | 'english';
  requiredFontSizePx: number;
  minimumReadableFontSizePx: number;
  measuredWidthPx: number;
  safeWidthPx: number;
  previewText: string;
}

export interface CaptionIntegrityReport {
  passed: boolean;
  orientation: 'landscape' | 'portrait';
  mode: CaptionRenderMode;
  totalPhrases: number;
  totalSteps: number;
  performedWordCount: number;
  validatedWordStates: number;
  unverifiedWordTimingPhrases?: number;
  wordSyncDeficiency?: string | null;
  unreadableFitCount?: number;
  unreadableFitPhrases?: UnreadableFitDiagnostic[];
  prematureWords: number;
  overflowCount: number;
  verticalOverlapCount: number;
  temporalOverlapCount: number;
  scriptLeakCount: number;
  strayQuoteCount: number;
  trailingPunctuationCount?: number;
  multilineBreakCount?: number;
  lowConfidencePhrases: number;
  crushedPhrases: number;
  maxWidthUsagePct: number;
  maxHeightUsagePct: number;
  instrumentalAutoClear: boolean;
  pixelPreflight?: SCRSPixelPreflightReport;
  issues: string[];
}

/** Authoritative SufiPulse Signature Caption Style consumed identically by Cockpit Preview and FFmpeg Export. */
export const SIGNATURE_CAPTION_STYLE = {
  version: 'SCRS v1.5',
  order: ['urdu', 'roman', 'hindi', 'english'] as const,
  defaultMode: 'progressive_word' as CaptionRenderMode,
  highlightPalette: {
    // Exclusive Roman Urdu active word colour (#FFC83D -> ASS BGR &H003DC8FF&)
    activeGoldHex: '#FFC83D',
    activeGoldAss: '&H003DC8FF&',
    // All inactive Roman Urdu words and all static Urdu/Devanagari/English sentences remain Pure White (#FFFFFF)
    upcomingHex: '#FFFFFF',
    upcomingAss: '&H00FFFFFF&',
    staticWhiteHex: '#FFFFFF',
    staticWhiteAss: '&H00FFFFFF&',
  },
  fonts: {
    urdu: { assName: 'Noto Nastaliq Urdu', cssFamily: '"Noto Nastaliq Urdu", serif', weight: 700, assBold: -1, italic: false, colorHex: '#FFFFFF', assColor: '&H00FFFFFF' },
    roman: { assName: 'Segoe UI', cssFamily: '"Segoe UI", system-ui, -apple-system, sans-serif', weight: 600, assBold: 0, italic: false, colorHex: '#FFFFFF', assColor: '&H00FFFFFF' },
    hindi: { assName: 'Nirmala UI', cssFamily: '"Nirmala UI", "Noto Sans Devanagari", sans-serif', weight: 400, assBold: 0, italic: false, colorHex: '#FFFFFF', assColor: '&H00FFFFFF' },
    english: { assName: 'Segoe UI', cssFamily: '"Segoe UI", system-ui, -apple-system, sans-serif', weight: 400, assBold: 0, italic: false, colorHex: '#FFFFFF', assColor: '&H00FFFFFF' },
  },
  baseSizes: {
    landscape: { urdu: 82, roman: 50, hindi: 50, english: 42 },
    portrait: { urdu: 74, roman: 46, hindi: 46, english: 38 },
  },
  minSizes: {
    landscape: { urdu: 52, roman: 32, hindi: 32, english: 26 },
    portrait: { urdu: 46, roman: 28, hindi: 28, english: 24 },
  },
  /** Permanent single-line caption standard (High 04 — HS-08 / HS-09): every track stays 1 single horizontal line. */
  maxLinesPerTrack: 1 as const,
  responsiveFloorSizes: {
    landscape: { urdu: 20, roman: 13, hindi: 13, english: 12 },
    portrait: { urdu: 18, roman: 11, hindi: 11, english: 11 },
  },
  /** Minimum readable font-size floor (WP07): sentences requiring smaller sizes are explicitly flagged rather than silently rendered unreadable. */
  minimumReadableSizes: {
    landscape: { urdu: 20, roman: 13, hindi: 13, english: 12 },
    portrait: { urdu: 18, roman: 11, hindi: 11, english: 11 },
  },
} as const;

export interface AuthoritativePhraseLayoutSpec {
  phraseIndex: number;
  x: Record<'urdu' | 'roman' | 'hindi' | 'english', number>;
  y: Record<'urdu' | 'roman' | 'hindi' | 'english', number>;
  fs: Record<'urdu' | 'roman' | 'hindi' | 'english', number>;
  bounds?: Partial<Record<'urdu' | 'roman' | 'hindi' | 'english', { top: number; bottom: number; height: number }>>;
  wrappedFull: Record<'urdu' | 'roman' | 'hindi' | 'english', string[]>;
}

export interface AuthoritativeLayoutBundle {
  version: string;
  orientation: 'landscape' | 'portrait';
  mode: CaptionRenderMode;
  safeBox: SafeContainerSpec;
  style: typeof SIGNATURE_CAPTION_STYLE;
  phrases: AuthoritativePhraseLayoutSpec[];
}

export function getSafeContainer(orientation: 'landscape' | 'portrait'): SafeContainerSpec {
  const isPortrait = orientation === 'portrait';
  if (isPortrait) {
    const playResX = 1080;
    const playResY = 1920;
    const marginH = 84;
    const safeTop = 610;
    const safeBottom = 1350;
    return {
      playResX,
      playResY,
      marginH,
      safeWidth: playResX - marginH * 2, // 912px
      safeTop,
      safeBottom,
      safeHeight: safeBottom - safeTop, // 740px
      xCenter: 540,
      yCenter: Math.round((safeTop + safeBottom) / 2), // 980px
    };
  }
  const playResX = 1920;
  const playResY = 1080;
  // Golden decorative border measured at x=[276..1642] (true center = 959), y=[322..1026] with waveform >= 885.
  // safeTop=365..safeBottom=885 centers the caption block inside the calm lyric frame (yCenter=625)
  // with generous upper padding for tall Urdu Nastaliq calligraphic ascenders.
  const marginH = 315;
  const safeTop = 365;
  const safeBottom = 885;
  return {
    playResX,
    playResY,
    marginH,
    safeWidth: playResX - marginH * 2, // 1290px
    safeTop,
    safeBottom,
    safeHeight: safeBottom - safeTop, // 520px
    xCenter: 959,
    yCenter: Math.round((safeTop + safeBottom) / 2), // 625px
  };
}

export function formatAssTime(seconds: number): string {
  const totalMs = Math.max(0, Math.round(seconds * 1000));
  const h = Math.floor(totalMs / 3600000);
  const mm = Math.floor((totalMs % 3600000) / 60000);
  const ss = Math.floor((totalMs % 60000) / 1000);
  const cs = Math.floor((totalMs % 1000) / 10);
  return `${h}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

/** Normalize caption text without breaking apostrophes inside words (e.g. "nature's", "wus'at"). */
export function sanitizeCaptionText(value: string): string {
  let text = String(value || '')
    .replace(/\\N|\r?\n/g, ' ')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  const doubleCount = (text.match(/"/g) || []).length;
  if (doubleCount % 2 !== 0) {
    text = text.startsWith('"') ? `${text}"` : text.endsWith('"') ? `"${text}` : text.replace(/"/g, '');
  }
  return text;
}

/** Strip prohibited trailing/leading punctuation (/, \, ,, ،, ., ۔, ।, ॥, ;, ؛, :) at frame boundaries while preserving internal commas and hyphens within a line. */
function stripFrameEdgePunctuation(text: string): string {
  return String(text || '')
    .replace(/^[\s/\\,،;؛:।॥۔.]+/u, '')
    .replace(PROHIBITED_TRAILING_CAPTION_PUNCT_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Ensure consistent sentence capitalization on the first Latin character of a standalone caption frame. */
function capitalizeCaptionStart(text: string): string {
  if (!text) return text;
  return text.replace(/^([^A-Za-z]*)([a-z])/, (_, prefix: string, ch: string) => `${prefix}${ch.toUpperCase()}`);
}

/**
 * Normalize unambiguous divine names & titles in Roman Urdu and English without altering
 * sentence case, secular pronouns (e.g. "his own mount"), or Urdu/Devanagari scripts.
 */
function normalizeDivineCapitalization(text: string, script: 'roman' | 'english'): string {
  if (!text) return text;
  const pattern =
    script === 'roman'
      ? /\b(khuda|khudai|khudaai|khudayi|khaaliq|khaliq|rabb|allah|maula|mawla|rehman|rahman|raheem|rahim|subhan|parwardigar|parwardigaar|yazdan|yazdaan)\b/g
      : /\b(allah|khuda|rabb|god|creator|almighty|divinity)\b/g;
  return text.replace(pattern, (m) => m.charAt(0).toUpperCase() + m.slice(1));
}

function stripWordsEdgePunctuation(words: string[]): string[] {
  const cleaned = words
    .map((w) => w.replace(/[\\{}]+/gu, '').trim())
    .filter(Boolean);
  while (cleaned.length > 0) {
    cleaned[0] = cleaned[0].replace(/^[\s/\\,،;؛:।॥۔.]+/u, '').trim();
    if (!cleaned[0]) cleaned.shift();
    else break;
  }
  while (cleaned.length > 0) {
    const last = cleaned.length - 1;
    cleaned[last] = cleaned[last].replace(PROHIBITED_TRAILING_CAPTION_PUNCT_RE, '').trim();
    if (!cleaned[last]) cleaned.pop();
    else break;
  }
  return cleaned;
}

/**
 * Split a legacy multi-sentence stanza block ONLY on complete sentence terminators (।, ۔, ., ?, !),
 * NEVER on mid-line commas, colons, semicolons, or hyphens.
 */
function splitCompleteSentences(text: string): string[] {
  const clean = sanitizeCaptionText(text);
  if (!clean) return [];
  const rawParts = clean
    .split(/(?<=[।۔.?!؟])\s+/u)
    .map((p) => p.trim())
    .filter(Boolean);
  return rawParts.length > 0 ? rawParts : [clean];
}

/** Count sub-tokens matching auto_align.py's tokenizer (splits hyphenated compounds like "aab-o-hawa" -> 3). */
function countAlignedSubTokens(words: string[]): number {
  let total = 0;
  for (const w of words) {
    const cleaned = w
      .replace(/[\[\]{}()<>*_#~|:;,.!?؟،…"'"''\/\\]+/g, ' ')
      .replace(/[-–—]+/g, ' ')
      .trim();
    const parts = cleaned ? cleaned.split(/\s+/).filter(Boolean) : [];
    total += Math.max(1, parts.length);
  }
  return total;
}

/**
 * Split a long single clause into natural sub-phrases so no phrase block ever exceeds
 * the container's comfortable word/character budget.
 */
function chunkWordsToBudget(words: string[], maxChars: number, maxWords: number): string[][] {
  if (words.length === 0) return [];
  const chunks: string[][] = [];
  let cur: string[] = [];
  let curLen = 0;

  for (const w of words) {
    const wLen = Array.from(w).length;
    const nextLen = cur.length > 0 ? curLen + 1 + wLen : wLen;
    if (cur.length > 0 && (nextLen > maxChars || cur.length >= maxWords)) {
      chunks.push(cur);
      cur = [w];
      curLen = wLen;
    } else {
      cur.push(w);
      curLen = nextLen;
    }
  }
  if (cur.length > 0) chunks.push(cur);
  return chunks;
}

/** Map an array of words proportionally into N target phrase buckets (preserving lexical order). */
function distributeLexicalAcrossPhrases(allWords: string[], phraseWordWeights: number[]): string[][] {
  const k = phraseWordWeights.length;
  if (k === 0) return [];
  if (allWords.length === 0) return Array.from({ length: k }, () => []);
  if (k === 1) return [allWords];

  const totalWeight = phraseWordWeights.reduce((s, w) => s + Math.max(1, w), 0);
  const buckets: string[][] = [];
  let cursor = 0;

  for (let i = 0; i < k; i++) {
    if (i === k - 1) {
      buckets.push(allWords.slice(cursor));
    } else {
      const remainingBuckets = k - i;
      const remainingWords = allWords.length - cursor;
      const ideal = Math.round((allWords.length * Math.max(1, phraseWordWeights[i])) / totalWeight);
      const count = Math.max(
        remainingWords >= remainingBuckets ? 1 : 0,
        Math.min(remainingWords - (remainingBuckets - 1), ideal)
      );
      buckets.push(allWords.slice(cursor, cursor + Math.max(0, count)));
      cursor += Math.max(0, count);
    }
  }
  return buckets;
}

/**
 * Align semantic English clauses to the K performed phrases.
 * Rule #9: Never mechanically assign English words 1-to-1 to Urdu word positions,
 * and never reveal English meaning belonging to a phrase not yet sung.
 */
function alignEnglishSemanticClauses(englishText: string, phraseCount: number): string[] {
  const clean = sanitizeCaptionText(englishText);
  if (phraseCount <= 0) return [];
  if (!clean) return Array.from({ length: phraseCount }, () => '');
  if (phraseCount === 1) return [clean];

  const clauses = splitCompleteSentences(clean);

  // Exact match: 1 complete semantic English sentence per complete vocal sentence
  if (clauses.length === phraseCount) {
    return clauses;
  }

  // More English clauses than vocal phrases: group adjacent clauses cleanly
  if (clauses.length > phraseCount) {
    const grouped: string[] = [];
    let cursor = 0;
    for (let i = 0; i < phraseCount; i++) {
      const remainingOut = phraseCount - i;
      const remainingIn = clauses.length - cursor;
      const take = i === phraseCount - 1 ? remainingIn : Math.max(1, Math.round(remainingIn / remainingOut));
      grouped.push(clauses.slice(cursor, cursor + take).join(' '));
      cursor += take;
    }
    return grouped;
  }

  // Fewer English clauses than vocal phrases (e.g., 2 English sentences for 4 vocal clauses):
  // Split longer English clauses at natural conjunctions/prepositions or assign each clause to
  // the phrase group that covers it so meaning is NEVER revealed before the vocal clause starts.
  const expanded = [...clauses];
  while (expanded.length < phraseCount) {
    // Find the longest clause and split it cleanly near midpoint on a space or conjunction
    let longestIdx = 0;
    for (let i = 1; i < expanded.length; i++) {
      if (expanded[i].length > expanded[longestIdx].length) longestIdx = i;
    }
    const target = expanded[longestIdx];
    const words = target.split(/\s+/).filter(Boolean);
    if (words.length < 4) break;
    const mid = Math.ceil(words.length / 2);
    const left = words.slice(0, mid).join(' ');
    const right = words.slice(mid).join(' ');
    expanded.splice(longestIdx, 1, left, right);
  }

  // If still fewer clauses than phrases, map each phrase to the clause whose span covers it
  if (expanded.length < phraseCount) {
    return Array.from({ length: phraseCount }, (_, i) => {
      const mappedIdx = Math.min(expanded.length - 1, Math.floor((i * expanded.length) / phraseCount));
      return expanded[mappedIdx];
    });
  }
  return expanded.slice(0, phraseCount);
}

/** Phonetic ASCII key used strictly to align Roman Urdu tokens to verified vocal tokens (never alters displayed text). */
function phoneticAlignKey(raw: string): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  let latin = s;
  if (/[\u0900-\u097F]/.test(s)) {
    latin = devanagariToRoman(s);
  } else if (/[\u0600-\u06FF]/.test(s)) {
    latin = toRomanUrdu(s);
  }
  return latin
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .replace(/aa+/g, 'a')
    .replace(/ee+/g, 'i')
    .replace(/oo+/g, 'u')
    .replace(/kh/g, 'k')
    .replace(/gh/g, 'g')
    .replace(/sh/g, 's')
    .replace(/ch/g, 'c')
    .replace(/ph/g, 'f')
    .replace(/q/g, 'k')
    .replace(/z/g, 'j')
    .replace(/w/g, 'v');
}

function phoneticTokenSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.includes(b) || b.includes(a)) {
    return Math.min(a.length, b.length) / Math.max(a.length, b.length);
  }
  const maxLen = Math.max(a.length, b.length);
  let matches = 0;
  const minLen = Math.min(a.length, b.length);
  for (let i = 0; i < minLen; i++) {
    if (a[i] === b[i]) matches++;
  }
  return matches / maxLen;
}

/**
 * Map approved Roman Urdu words strictly to genuine, verified Master WAV word timestamps.
 *
 * Rules Enforced:
 *  - Never mutates or rewrites approved Roman Urdu words.
 *  - Never fabricates or proportionally estimates word timings when `unitSourceWords` is empty.
 *  - Handles 1-to-1 matches, hyphenated Izafat compounds (e.g. `daawa-e-idraak` -> 3 verified tokens),
 *    and compound Devanagari vocal tokens (e.g. `kis` + `ne` -> `किसने`) via monotonic phonetic DP.
 */
function mapRomanWordsToVerifiedTimings(
  cleanRWords: string[],
  unitSourceWords: PerformedWordTiming[]
): { hasVerifiedWordTimings: boolean; wordTimings: PerformedWordTiming[] } {
  if (cleanRWords.length === 0 || unitSourceWords.length === 0) {
    return { hasVerifiedWordTimings: false, wordTimings: [] };
  }

  // Case 1: Direct 1-to-1 correspondence between Roman Urdu words and verified vocal words
  if (cleanRWords.length === unitSourceWords.length) {
    return {
      hasVerifiedWordTimings: true,
      wordTimings: cleanRWords.map((rw, idx) => ({
        text: rw,
        startSeconds: Number(unitSourceWords[idx].startSeconds.toFixed(3)),
        endSeconds: Number(Math.max(unitSourceWords[idx].startSeconds + 0.03, unitSourceWords[idx].endSeconds).toFixed(3)),
      })),
    };
  }

  // Expand Roman words into hyphen/apostrophe sub-tokens while tracking parent Roman word index
  const romanSubs: Array<{ romanIdx: number; key: string; weight: number }> = [];
  cleanRWords.forEach((rw, rIdx) => {
    const rawParts = rw
      .replace(/[\[\]{}()<>*_#~|:;,.!?؟،…"'"''\/\\]+/g, ' ')
      .split(/[-–—\s]+/)
      .filter(Boolean);
    if (rawParts.length === 0) {
      romanSubs.push({ romanIdx: rIdx, key: phoneticAlignKey(rw), weight: Math.max(1, rw.length) });
    } else {
      for (const p of rawParts) {
        const key = phoneticAlignKey(p);
        romanSubs.push({ romanIdx: rIdx, key, weight: Math.max(1, key.length || p.length) });
      }
    }
  });

  // Case 2: Exact sub-token count match (e.g., hyphenated Izafat compounds `daawa-e-idraak`, `rang-o-noor`)
  if (romanSubs.length === unitSourceWords.length) {
    const out: PerformedWordTiming[] = [];
    let cursor = 0;
    for (let rIdx = 0; rIdx < cleanRWords.length; rIdx++) {
      let count = 0;
      while (cursor + count < romanSubs.length && romanSubs[cursor + count].romanIdx === rIdx) {
        count++;
      }
      const firstSw = unitSourceWords[cursor];
      const lastSw = unitSourceWords[Math.min(unitSourceWords.length - 1, cursor + Math.max(1, count) - 1)];
      out.push({
        text: cleanRWords[rIdx],
        startSeconds: Number(firstSw.startSeconds.toFixed(3)),
        endSeconds: Number(Math.max(firstSw.startSeconds + 0.03, lastSw.endSeconds).toFixed(3)),
      });
      cursor += Math.max(1, count);
    }
    return { hasVerifiedWordTimings: true, wordTimings: out };
  }

  // Case 3: Monotonic phonetic DP alignment between Roman sub-tokens (S) and verified vocal tokens (V)
  const S = romanSubs.length;
  const V = unitSourceWords.length;
  const vocalKeys = unitSourceWords.map((sw) => phoneticAlignKey(sw.text));

  // Assign each Roman sub-token `s` to a monotonic vocal token index `assignedVocal[s] in [0..V-1]`
  const dp: number[][] = Array.from({ length: S }, () => Array(V).fill(-1e9));
  const back: number[][] = Array.from({ length: S }, () => Array(V).fill(0));

  for (let j = 0; j < V; j++) {
    const posPenalty = Math.abs(j / Math.max(1, V - 1) - 0) * 0.35;
    dp[0][j] = phoneticTokenSimilarity(romanSubs[0].key, vocalKeys[j]) - posPenalty;
  }

  for (let s = 1; s < S; s++) {
    const expectedPos = s / Math.max(1, S - 1);
    for (let j = 0; j < V; j++) {
      const sim = phoneticTokenSimilarity(romanSubs[s].key, vocalKeys[j]);
      const posPenalty = Math.abs(j / Math.max(1, V - 1) - expectedPos) * 0.25;
      let bestPrev = -1e9;
      let bestK = 0;
      for (let k = 0; k <= j; k++) {
        // Slight preference for advancing +1 token vs collapsing or skipping multiple tokens
        const stepCost = j === k + 1 ? 0 : j === k ? -0.12 : -0.18 * (j - k - 1);
        const cand = dp[s - 1][k] + stepCost;
        if (cand > bestPrev) {
          bestPrev = cand;
          bestK = k;
        }
      }
      dp[s][j] = bestPrev + sim - posPenalty;
      back[s][j] = bestK;
    }
  }

  let bestEndJ = V - 1;
  let bestScore = -1e9;
  for (let j = 0; j < V; j++) {
    if (dp[S - 1][j] > bestScore) {
      bestScore = dp[S - 1][j];
      bestEndJ = j;
    }
  }

  const subToVocal = new Array<number>(S);
  let curJ = bestEndJ;
  for (let s = S - 1; s >= 0; s--) {
    subToVocal[s] = curJ;
    if (s > 0) curJ = back[s][curJ];
  }

  // Group sub-token vocal spans back into parent Roman Urdu words
  const wordVocalSpans: Array<{ minJ: number; maxJ: number; weight: number }> = cleanRWords.map(() => ({
    minJ: V - 1,
    maxJ: 0,
    weight: 1,
  }));
  for (let rIdx = 0; rIdx < cleanRWords.length; rIdx++) {
    const matchingSubs = romanSubs
      .map((sub, sIdx) => ({ ...sub, vocalJ: subToVocal[sIdx] }))
      .filter((x) => x.romanIdx === rIdx);
    const minJ = Math.min(...matchingSubs.map((x) => x.vocalJ));
    const maxJ = Math.max(...matchingSubs.map((x) => x.vocalJ));
    const weight = matchingSubs.reduce((sum, x) => sum + x.weight, 0);
    wordVocalSpans[rIdx] = { minJ, maxJ, weight };
  }

  const timings: PerformedWordTiming[] = new Array(cleanRWords.length);
  let rIdx = 0;
  while (rIdx < cleanRWords.length) {
    const span = wordVocalSpans[rIdx];
    // Check if multiple adjacent single-token Roman words share the exact same compound vocal token (e.g. "kis" + "ne" -> "किसने")
    if (span.minJ === span.maxJ) {
      let groupEnd = rIdx;
      while (
        groupEnd + 1 < cleanRWords.length &&
        wordVocalSpans[groupEnd + 1].minJ === span.minJ &&
        wordVocalSpans[groupEnd + 1].maxJ === span.maxJ
      ) {
        groupEnd++;
      }
      if (groupEnd > rIdx) {
        const sw = unitSourceWords[span.minJ];
        const swDur = Math.max(0.04, sw.endSeconds - sw.startSeconds);
        const totalWeight = wordVocalSpans
          .slice(rIdx, groupEnd + 1)
          .reduce((sum, x) => sum + Math.max(1, x.weight), 0);
        let accWeight = 0;
        for (let k = rIdx; k <= groupEnd; k++) {
          const w = Math.max(1, wordVocalSpans[k].weight);
          const st = sw.startSeconds + (accWeight / totalWeight) * swDur;
          accWeight += w;
          const en = k === groupEnd ? sw.endSeconds : sw.startSeconds + (accWeight / totalWeight) * swDur;
          timings[k] = {
            text: cleanRWords[k],
            startSeconds: Number(st.toFixed(3)),
            endSeconds: Number(Math.max(st + 0.02, en).toFixed(3)),
          };
        }
        rIdx = groupEnd + 1;
        continue;
      }
    }

    const st = unitSourceWords[span.minJ].startSeconds;
    const en = Math.max(st + 0.03, unitSourceWords[span.maxJ].endSeconds);
    timings[rIdx] = {
      text: cleanRWords[rIdx],
      startSeconds: Number(st.toFixed(3)),
      endSeconds: Number(en.toFixed(3)),
    };
    rIdx++;
  }

  return { hasVerifiedWordTimings: true, wordTimings: timings };
}

/**
 * Build ordered, non-overlapping performed poetic-line blocks from the Master Timeline.
 *
 * Permanent Rules Enforced (SCRS v1.5):
 *  - Every poetic sentence is kept COMPLETE across all four languages simultaneously
 *    (Urdu Nastaliq -> Roman Urdu -> Devanagari -> English) on BOTH Landscape and Portrait.
 *  - Never split a poetic sentence at internal commas or arbitrary word-count budgets.
 *  - Legacy multi-sentence stanza blocks (> 16 words containing >= 2 sentence terminators)
 *    split strictly at complete sentence boundaries so each sentence displays all 4 tracks.
 *  - Independently approved language tracks (including Roman Urdu) are preserved verbatim.
 *  - Roman Urdu word highlight timings come EXCLUSIVELY from genuine verified vocal timestamps;
 *    if verified word timings are unavailable, `hasVerifiedWordTimings = false` and captions remain Static White.
 */
export function buildPerformedPhrases(
  pkg: MultilingualPackage,
  _orientation: 'landscape' | 'portrait'
): ScheduledPhraseBlock[] {
  const maxHoldSeconds = 0.35;
  const legacyStanzaWordThreshold = 10;

  const effectiveOnsetConfig = buildInstrumentalMapFromTimeline({
    lines: (pkg.lines || []).map((l) => ({
      startSeconds: l.startSeconds,
      endSeconds: l.endSeconds,
      alignmentMode: l.alignmentMode,
      confidence: l.confidence,
      isProductionDirection: l.isProductionDirection,
      text: l.originalText || l.romanUrdu,
    })),
    durationSeconds: Number(pkg.masterDurationSeconds || 0),
    existingConfig: pkg.vocalOnsetConfig || null,
  });
  const firstVerifiedVocalOnset = Math.max(0, Number(effectiveOnsetConfig.firstVocalOnsetSeconds || 0));
  const lockedLastVocalEnd =
    effectiveOnsetConfig.lockedLastVocalEnd && typeof effectiveOnsetConfig.lastVocalEndSeconds === 'number'
      ? Number(effectiveOnsetConfig.lastVocalEndSeconds)
      : null;
  const blockedInstrumentalIntervals = (effectiveOnsetConfig.instrumentalIntervals || []).filter(
    (iv) => iv.kind === 'introduction' || iv.source === 'admin_override'
  );

  const phrases: ScheduledPhraseBlock[] = [];

  for (const entry of pkg.lines) {
    if (entry.isProductionDirection) continue;
    // STRICT VOCAL ONSET & INSTRUMENTAL GUARD:
    // All four caption lines remain 100% invisible before `firstVerifiedVocalOnset`, after `lockedLastVocalEnd`,
    // and inside any administrator-marked instrumental region!
    const rawLineStart = Number(entry.startSeconds || 0);
    const rawLineEnd = Number(entry.endSeconds || 0);
    let lineStart = Math.max(firstVerifiedVocalOnset, rawLineStart);
    let lineEnd = lockedLastVocalEnd !== null ? Math.min(lockedLastVocalEnd, rawLineEnd) : rawLineEnd;

    let completelyInsideInstrumental = false;
    for (const iv of blockedInstrumentalIntervals) {
      if (iv.kind === 'introduction') continue;
      if (lineStart >= iv.startSeconds - 0.01 && lineEnd <= iv.endSeconds + 0.01) {
        completelyInsideInstrumental = true;
        break;
      }
      if (lineStart < iv.startSeconds && lineEnd > iv.startSeconds && lineEnd <= iv.endSeconds) {
        lineEnd = iv.startSeconds;
      } else if (lineStart >= iv.startSeconds && lineStart < iv.endSeconds && lineEnd > iv.endSeconds) {
        lineStart = iv.endSeconds;
      }
    }
    if (completelyInsideInstrumental) continue;
    if (!(lineEnd > lineStart + 0.02)) continue;
    if (pkg.masterDurationSeconds > 0 && lineStart >= pkg.masterDurationSeconds - 0.02) continue;

    const lineWordSyncVerified = isLineVerifiedForGoldWordHighlighting(entry);

    // STRICT NO-FALLBACK INVARIANT: Never substitute `entry.originalText` or another script for a missing track!
    const romanFull = sanitizeCaptionText(entry.romanUrdu || '');
    const urduFull = sanitizeCaptionText(entry.urduNastaliq || '');
    const hindiFull = sanitizeCaptionText(entry.devanagariUrdu || '');
    const englishFull = sanitizeCaptionText(entry.englishTranslation || '');
    if (!romanFull && !urduFull && !hindiFull && !englishFull) continue;

    const totalRomanWords = romanFull.split(/\s+/).filter(Boolean);
    const clauseSeed = romanFull || urduFull || hindiFull || englishFull;
    const sentenceClauses = splitCompleteSentences(clauseSeed);
    const isMultiSentenceLegacyStanza =
      totalRomanWords.length > legacyStanzaWordThreshold && sentenceClauses.length > 1;

    const romanLineLists: string[][] = isMultiSentenceLegacyStanza
      ? sentenceClauses.map((c) => c.split(/\s+/).filter(Boolean)).filter((arr) => arr.length > 0)
      : [totalRomanWords];

    const unitCount = romanLineLists.length;
    const unitSubTokenWeights = romanLineLists.map((w) => countAlignedSubTokens(w));
    const unitWordWeights = romanLineLists.map((w) => w.length);

    const urduLineLists: string[][] =
      unitCount === 1
        ? [urduFull.split(/\s+/).filter(Boolean)]
        : (() => {
            const uSents = splitCompleteSentences(urduFull);
            return uSents.length === unitCount
              ? uSents.map((c) => c.split(/\s+/).filter(Boolean))
              : distributeLexicalAcrossPhrases(urduFull.split(/\s+/).filter(Boolean), unitWordWeights);
          })();

    const hindiLineLists: string[][] =
      unitCount === 1
        ? [hindiFull.split(/\s+/).filter(Boolean)]
        : (() => {
            const hSents = splitCompleteSentences(hindiFull);
            return hSents.length === unitCount
              ? hSents.map((c) => c.split(/\s+/).filter(Boolean))
              : distributeLexicalAcrossPhrases(hindiFull.split(/\s+/).filter(Boolean), unitSubTokenWeights);
          })();

    const englishLineClauses: string[] =
      unitCount === 1 ? [englishFull] : alignEnglishSemanticClauses(englishFull, unitCount);

    // Extract genuine verified word timings strictly from entry.words (Master WAV forced alignment).
    const sourceWords: PerformedWordTiming[] =
      Array.isArray(entry.words) && entry.words.length > 0
        ? entry.words
            .filter((w) => w && Number.isFinite(w.startSeconds) && Number.isFinite(w.endSeconds))
            .map((w) => ({
              text: String(w.text || '').trim(),
              startSeconds: Math.max(lineStart, Number(w.startSeconds)),
              endSeconds: Math.min(lineEnd, Math.max(Number(w.startSeconds) + 0.03, Number(w.endSeconds))),
            }))
        : [];

    // Anti-early-pull guard on leading verified word if stretched >2.4s across pre-vocal instrumental silence
    if (sourceWords.length > 1) {
      const leadingSpan = sourceWords[1].startSeconds - sourceWords[0].startSeconds;
      if (leadingSpan > 2.4 && sourceWords[0].endSeconds >= sourceWords[1].startSeconds - 0.05) {
        sourceWords[0].startSeconds = Math.max(
          sourceWords[0].startSeconds,
          Number((sourceWords[1].startSeconds - 0.45).toFixed(3))
        );
      }
    }

    const unitAlignedCounts = hindiLineLists.map((hWords, idx) =>
      hWords.length > 0 ? countAlignedSubTokens(hWords) : unitSubTokenWeights[idx]
    );
    const totalSubTokens = Math.max(1, unitAlignedCounts.reduce((s, w) => s + w, 0));
    let sourceWordCursor = 0;

    for (let u = 0; u < unitCount; u++) {
      const cleanRWords = stripWordsEdgePunctuation(romanLineLists[u]);
      const cleanUWords = stripWordsEdgePunctuation(urduLineLists[u] || []);
      const cleanHWords = stripWordsEdgePunctuation(hindiLineLists[u] || []);
      const cleanEClause = stripFrameEdgePunctuation(englishLineClauses[u] || '');

      let unitSourceWords: PerformedWordTiming[] = [];
      if (sourceWords.length > 0) {
        if (unitCount === 1) {
          unitSourceWords = sourceWords;
        } else if (u === unitCount - 1) {
          unitSourceWords = sourceWords.slice(sourceWordCursor);
        } else {
          // Partition legacy multi-sentence verified words at sentence boundary
          const remainingUnits = unitCount - u;
          const remainingSw = sourceWords.length - sourceWordCursor;
          const idealTake = Math.round((sourceWords.length * unitAlignedCounts[u]) / totalSubTokens);
          const take = Math.max(
            remainingSw >= remainingUnits ? 1 : 0,
            Math.min(remainingSw - (remainingUnits - 1), idealTake)
          );
          unitSourceWords = sourceWords.slice(sourceWordCursor, sourceWordCursor + Math.max(0, take));
          sourceWordCursor += Math.max(0, take);
        }
      }

      const mapped = lineWordSyncVerified
        ? mapRomanWordsToVerifiedTimings(cleanRWords, unitSourceWords)
        : { hasVerifiedWordTimings: false, wordTimings: [] };

      const rawUnitStart =
        mapped.hasVerifiedWordTimings && mapped.wordTimings.length > 0
          ? unitCount === 1
            ? Math.min(lineStart, mapped.wordTimings[0].startSeconds)
            : mapped.wordTimings[0].startSeconds
          : unitCount === 1
          ? lineStart
          : lineStart + (u / unitCount) * (lineEnd - lineStart);
      const unitStart = Math.max(firstVerifiedVocalOnset, rawUnitStart);

      const unitEnd =
        mapped.hasVerifiedWordTimings && mapped.wordTimings.length > 0
          ? unitCount === 1
            ? Math.max(lineEnd, mapped.wordTimings[mapped.wordTimings.length - 1].endSeconds)
            : Math.max(
                mapped.wordTimings[0].startSeconds + 0.08,
                mapped.wordTimings[mapped.wordTimings.length - 1].endSeconds
              )
          : unitCount === 1
          ? lineEnd
          : lineStart + ((u + 1) / unitCount) * (lineEnd - lineStart);

      phrases.push({
        phraseIndex: phrases.length,
        sourceLineIndex: entry.lineIndex,
        startSeconds: Number(unitStart.toFixed(3)),
        endSeconds: Number(unitEnd.toFixed(3)),
        holdEndSeconds: Number((unitEnd + maxHoldSeconds).toFixed(3)),
        romanWords: cleanRWords,
        urduWords: cleanUWords,
        hindiWords: cleanHWords,
        englishClause: cleanEClause,
        wordTimings: mapped.wordTimings,
        hasVerifiedWordTimings: mapped.hasVerifiedWordTimings,
        confidence: Number(entry.confidence ?? (mapped.hasVerifiedWordTimings ? 1 : 0)),
      });
    }
  }

  // Strictly enforce non-overlapping monotonic phrase boundaries WITHOUT fabricating uniform word timings
  for (let i = 0; i < phrases.length; i++) {
    const cur = phrases[i];
    if (i > 0 && cur.startSeconds < phrases[i - 1].holdEndSeconds) {
      cur.startSeconds = phrases[i - 1].holdEndSeconds;
    }
    const next = phrases[i + 1];
    const maxAllowedEnd = next ? Math.max(cur.startSeconds + 0.04, next.startSeconds) : cur.holdEndSeconds;

    cur.endSeconds = Number(Math.min(Math.max(cur.startSeconds + 0.04, cur.endSeconds), maxAllowedEnd).toFixed(3));
    cur.holdEndSeconds = Number(Math.min(Math.max(cur.endSeconds, cur.holdEndSeconds), maxAllowedEnd).toFixed(3));

    // Clamp against any explicit instrumental bridge or ending interval so captions clear cleanly during instrumentals
    for (const iv of blockedInstrumentalIntervals) {
      if (iv.kind === 'introduction') {
        cur.startSeconds = Math.max(cur.startSeconds, iv.endSeconds);
      } else if (cur.startSeconds < iv.startSeconds && cur.holdEndSeconds > iv.startSeconds) {
        cur.holdEndSeconds = Number(Math.max(cur.startSeconds + 0.04, iv.startSeconds).toFixed(3));
        cur.endSeconds = Number(Math.min(cur.endSeconds, cur.holdEndSeconds).toFixed(3));
      }
    }

    // Clamp verified word timings non-destructively within [cur.startSeconds, cur.holdEndSeconds]
    if (cur.hasVerifiedWordTimings && cur.wordTimings.length > 0) {
      let floorT = cur.startSeconds;
      cur.wordTimings = cur.wordTimings.map((w) => {
        const st = Number(Math.min(Math.max(floorT, w.startSeconds), Math.max(cur.startSeconds, cur.holdEndSeconds - 0.02)).toFixed(3));
        const en = Number(Math.min(cur.holdEndSeconds, Math.max(st + 0.02, w.endSeconds)).toFixed(3));
        floorT = st;
        return { ...w, startSeconds: st, endSeconds: en };
      });
    }
  }

  return phrases;
}

/**
 * Build full-sentence vocal sync steps with EXCLUSIVE Roman Urdu active-word golden highlighting.
 *
 * Permanent Rules (SCRS v1.5):
 *  - Complete poetic sentences are displayed simultaneously across all 4 languages from `phrase.startSeconds`
 *    to `phrase.holdEndSeconds`.
 *  - Urdu Nastaliq, Devanagari, and English remain static White (#FFFFFF) throughout.
 *  - ONLY the currently sung Roman Urdu word (`activeRomanWordIndex`, 1-based) turns golden (#FFC83D).
 *  - When the singer advances to the next word, the previous word returns to White (#FFFFFF).
 *  - During intra-sentence vocal pauses (>= 80ms), pre-word lead-in, post-word hold, or when verified
 *    word timings are unavailable, `activeRomanWordIndex` is `null` (complete sentence remains static White).
 */
export function buildProgressiveStepsForPhrase(
  phrase: ScheduledPhraseBlock,
  mode: CaptionRenderMode
): CaptionStepFrame[] {
  const totalWords = phrase.romanWords.length;
  const fullRomanText = stripFrameEdgePunctuation(phrase.romanWords.join(' '));
  const fullUrduText = stripFrameEdgePunctuation(phrase.urduWords.join(' '));
  const fullHindiText = stripFrameEdgePunctuation(phrase.hindiWords.join(' '));
  const fullEnglishText = stripFrameEdgePunctuation(phrase.englishClause);

  if (!fullRomanText && !fullUrduText && !fullHindiText && !fullEnglishText) {
    return [];
  }

  const makeStep = (
    stepIndex: number,
    startSeconds: number,
    endSeconds: number,
    activeRomanWordIndex: number | null
  ): CaptionStepFrame => ({
    phraseIndex: phrase.phraseIndex,
    stepIndex,
    startSeconds: Number(startSeconds.toFixed(3)),
    endSeconds: Number(endSeconds.toFixed(3)),
    activeRomanWordIndex,
    revealedWordCount: activeRomanWordIndex ?? 0,
    totalPhraseWords: totalWords,
    romanText: fullRomanText,
    urduText: fullUrduText,
    hindiText: fullHindiText,
    englishText: fullEnglishText,
    fullRomanText,
    fullUrduText,
    fullHindiText,
    revealedUrduCount: phrase.urduWords.length,
    revealedHindiCount: phrase.hindiWords.length,
    activeRomanWord:
      activeRomanWordIndex !== null ? phrase.romanWords[activeRomanWordIndex - 1] : undefined,
  });

  // Static White fallback when in `vocal_phrase` mode OR when verified word timings are unavailable
  if (
    mode === 'vocal_phrase' ||
    !phrase.hasVerifiedWordTimings ||
    phrase.wordTimings.length === 0 ||
    totalWords === 0
  ) {
    return [makeStep(0, phrase.startSeconds, phrase.holdEndSeconds, null)];
  }

  const INTRA_PAUSE_THRESHOLD_SEC = 0.08;
  const rawIntervals: Array<{ start: number; end: number; activeIdx: number | null }> = [];
  const timings = phrase.wordTimings;
  const M = Math.min(totalWords, timings.length);

  let cursor = phrase.startSeconds;

  // Pre-vocal lead-in inside the cue (if first word starts > 30ms after phrase onset)
  if (timings[0].startSeconds > cursor + 0.03) {
    rawIntervals.push({ start: cursor, end: timings[0].startSeconds, activeIdx: null });
    cursor = timings[0].startSeconds;
  }

  for (let i = 0; i < M; i++) {
    const w = timings[i];
    const nextStart = i + 1 < M ? timings[i + 1].startSeconds : null;
    const actStart = i === 0 ? cursor : Math.max(cursor, w.startSeconds);

    // If there was a gap between cursor and actStart, emit an intra-sentence static-white vocal pause
    if (actStart > cursor + 0.02) {
      rawIntervals.push({ start: cursor, end: actStart, activeIdx: null });
    }

    let actEnd = Math.min(phrase.holdEndSeconds, Math.max(actStart + 0.015, w.endSeconds));
    if (nextStart !== null) {
      const clampedNext = Math.min(phrase.holdEndSeconds, nextStart);
      if (clampedNext < actEnd) {
        // Overlapping word boundary: hand off cleanly at next word's genuine onset
        actEnd = Math.min(phrase.holdEndSeconds, Math.max(actStart + 0.01, clampedNext));
      } else if (clampedNext - actEnd < INTRA_PAUSE_THRESHOLD_SEC) {
        // Continuous legato singing (< 80ms micro-gap): seamless word-to-word handoff
        actEnd = clampedNext;
      }
    }

    if (actEnd > actStart + 0.009) {
      rawIntervals.push({ start: actStart, end: actEnd, activeIdx: i + 1 });
      cursor = actEnd;
    }

    // Intra-sentence vocal pause (>= 80ms before next word starts): maintain complete sentence in static White!
    if (nextStart !== null) {
      const clampedNext = Math.min(phrase.holdEndSeconds, nextStart);
      if (clampedNext > cursor + 0.02) {
        rawIntervals.push({ start: cursor, end: clampedNext, activeIdx: null });
        cursor = clampedNext;
      }
    }
  }

  // Post-word hold until cue disappears: complete sentence remains static White with no active word highlighted
  if (phrase.holdEndSeconds > cursor + 0.02) {
    rawIntervals.push({ start: cursor, end: phrase.holdEndSeconds, activeIdx: null });
  } else if (rawIntervals.length > 0 && phrase.holdEndSeconds > rawIntervals[rawIntervals.length - 1].start + 0.01) {
    rawIntervals[rawIntervals.length - 1].end = phrase.holdEndSeconds;
  }

  const monotonicIntervals = rawIntervals.filter((iv) => iv.end > iv.start + 0.009);
  if (monotonicIntervals.length === 0) {
    if (phrase.holdEndSeconds <= phrase.startSeconds + 0.009) return [];
    return [makeStep(0, phrase.startSeconds, phrase.holdEndSeconds, null)];
  }

  return monotonicIntervals.map((iv, idx) => makeStep(idx, iv.start, iv.end, iv.activeIdx));
}

type RowKey = 'roman' | 'urdu' | 'hindi' | 'english';

interface OpticalLineMetrics {
  widthPx: number;
  ascentPx: number;
  descentPx: number;
  heightPx: number;
}

/**
 * Per-script actual glyph advance width, ascender, and descender measurement engine.
 * Replaces naive character counting and uniform fixed line heights with real optical
 * proportions for Roman Urdu (Segoe UI Semibold), Urdu Nastaliq (Noto Nastaliq Urdu),
 * Hindi Devanagari (Nirmala UI), and English (Georgia Italic).
 */
function measureScriptLine(text: string, script: RowKey, fs: number): OpticalLineMetrics {
  if (!text) return { widthPx: 0, ascentPx: 0, descentPx: 0, heightPx: 0 };
  const chars = Array.from(text);

  if (script === 'roman' || script === 'english') {
    // Both Roman Urdu (Segoe UI Semibold) and English (Segoe UI Regular) use modern sans-serif proportions.
    const tracking = script === 'roman' ? 0.3 : 0.2;
    let width = 0;
    let hasAscender = false;
    let hasDescender = false;

    for (const ch of chars) {
      if (ch === ' ') {
        width += fs * 0.27;
      } else if (/[iljtfrI1.,'!:;|]/.test(ch)) {
        width += fs * 0.27;
        if (/[ltfI!]/.test(ch)) hasAscender = true;
        if (ch === 'j') hasDescender = true;
      } else if (/[mwMWQG@]/.test(ch)) {
        width += fs * 0.80;
        if (/[MWQG]/.test(ch)) hasAscender = true;
      } else if (/[A-Z]/.test(ch)) {
        width += fs * 0.64;
        hasAscender = true;
      } else {
        width += fs * 0.51;
        if (/[bdhk]/.test(ch)) hasAscender = true;
        if (/[gpqy]/.test(ch)) hasDescender = true;
      }
      width += tracking;
    }

    const ascentPx = fs * (hasAscender ? 0.78 : 0.62);
    const descentPx = fs * (hasDescender ? 0.28 : 0.14);
    return {
      widthPx: Math.ceil(width),
      ascentPx: Math.ceil(ascentPx),
      descentPx: Math.ceil(descentPx),
      heightPx: Math.ceil(ascentPx + descentPx + fs * 0.14),
    };
  }

  if (script === 'hindi') {
    // Nirmala UI Devanagari: combining matras/nukta/halant have ~0 horizontal advance,
    // while top matras (ि,ी,े,ै,ो,ौ,ं,ँ) rise above the shirorekha and bottom matras (ु,ू,ृ,़) drop below.
    let width = 0;
    let hasTopMatra = false;
    let hasBottomMatra = false;

    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i];
      if (ch === ' ') {
        width += fs * 0.28;
      } else if (/[\u093C\u094D]/.test(ch)) {
        // Nukta & halant: zero advance (nukta sits below glyph)
        if (ch === '\u093C') hasBottomMatra = true;
      } else if (/[\u0941\u0942\u0943]/.test(ch)) {
        // ु, ू, ृ: zero horizontal advance, extends downward
        hasBottomMatra = true;
      } else if (/[\u0947\u0948\u0901\u0902\u0945]/.test(ch)) {
        // े, ै, ँ, ं, ॅ: zero horizontal advance, extends upward above shirorekha
        hasTopMatra = true;
      } else if (/[\u093E\u093F\u0940\u0949\u094B\u094C]/.test(ch)) {
        // Spacing vowel signs: ा, ि, ी, ॉ, ो, ौ
        width += fs * 0.30;
        if (/[\u093F\u0940\u0949\u094B\u094C]/.test(ch)) hasTopMatra = true;
      } else if (/[ा-ौ]/.test(ch)) {
        width += fs * 0.28;
      } else if (/[\u0915-\u0939]/.test(ch)) {
        // Devanagari consonant (half-form if followed by halant)
        const isHalf = i + 1 < chars.length && chars[i + 1] === '\u094D';
        width += fs * (isHalf ? 0.42 : 0.64);
      } else if (/[\u0904-\u0914]/.test(ch)) {
        // Independent vowels (अ, आ, इ, ई, उ, ऊ, ए, ऐ, ओ, औ)
        width += fs * 0.72;
        if (/[ईऐओऔ]/.test(ch)) hasTopMatra = true;
      } else {
        width += fs * 0.44;
      }
    }

    const ascentPx = fs * (hasTopMatra ? 0.92 : 0.72);
    const descentPx = fs * (hasBottomMatra ? 0.34 : 0.16);
    return {
      widthPx: Math.ceil(width),
      ascentPx: Math.ceil(ascentPx),
      descentPx: Math.ceil(descentPx),
      heightPx: Math.ceil(ascentPx + descentPx + fs * 0.12),
    };
  }

  // Urdu Nastaliq (Noto Nastaliq Urdu Bold):
  // Diagonal cascading ligatures are horizontally compact (~0.34-0.42*fs per base letter),
  // zero-width diacritics, tall vertical ascenders (ا آ ل ک گ ط ظ), and deep curved descenders (ی ے ن ں ق س ش ص ض ج چ ح خ ع غ).
  let width = 0;
  let hasTallAscender = false;
  let hasDeepDescender = false;
  let hasDiacritic = false;

  for (const ch of chars) {
    if (ch === ' ') {
      width += fs * 0.26;
    } else if (/[\u064B-\u065F\u0670]/.test(ch)) {
      hasDiacritic = true;
    } else if (/[اآلکگطظ]/.test(ch)) {
      width += fs * (ch === 'ا' || ch === 'آ' ? 0.22 : 0.36);
      hasTallAscender = true;
    } else if (/[یےنںقسشصضجچحخعغ]/.test(ch)) {
      width += fs * (ch === 'س' || ch === 'ش' || ch === 'ص' || ch === 'ض' ? 0.50 : 0.40);
      hasDeepDescender = true;
    } else if (/[رڑزژدوڈذ]/.test(ch)) {
      width += fs * 0.28;
    } else if (/[\u0600-\u06FF]/.test(ch)) {
      width += fs * 0.36;
    } else {
      width += fs * 0.34;
    }
  }

  const ascentPx = fs * (hasTallAscender ? 1.05 : 0.86) + (hasDiacritic ? fs * 0.12 : 0);
  const descentPx = fs * (hasDeepDescender ? 0.98 : 0.68) + (hasDiacritic ? fs * 0.12 : 0);
  return {
    widthPx: Math.ceil(width),
    ascentPx: Math.ceil(ascentPx),
    descentPx: Math.ceil(descentPx),
    heightPx: Math.ceil(ascentPx + descentPx + fs * 0.16),
  };
}

/**
 * Permanent single-line track normalizer (High 04 — HS-08 / HS-09).
 * Under `SIGNATURE_CAPTION_STYLE.maxLinesPerTrack === 1`, lyric tracks NEVER break across multiple lines;
 * unusually long future sentences are accommodated via per-track responsive font-size scaling inside `safeWidth`.
 */
function wrapBalancedByWidth(text: string, _script: RowKey, _fs: number, _maxWidthPx: number): string[] {
  if (!text) return [];
  const singleLine = text.replace(/\s+/g, ' ').trim();
  return singleLine ? [singleLine] : [];
}

interface PhraseLayout {
  fs: Record<RowKey, number>;
  x: Record<RowKey, number>;
  y: Record<RowKey, number>;
  bounds?: Partial<Record<RowKey, { top: number; bottom: number; height: number }>>;
  maxWidthPx: number;
  wrappedFull: Record<RowKey, string[]>;
  estimatedMaxWidthPx: number;
  totalHeightPx: number;
}

/**
 * Cinematographic Anti-Jitter Layout Solver:
 *  - Assigns optically calibrated, distinct font sizes per writing system
 *    (Urdu Nastaliq calligraphic hero > Roman Urdu > Devanagari > Georgia Italic English).
 *  - Computes exact multi-line box height from actual glyph ascenders & descenders.
 *  - Uses asymmetric editorial vertical rhythm (extra clearance below Nastaliq descenders
 *    above Devanagari shirorekha, and deliberate separation above English translation).
 *  - Locks phrase geometry before word progression so revealed words NEVER shift or jump.
 */
function solvePhraseLayout(
  phrase: ScheduledPhraseBlock,
  box: SafeContainerSpec,
  orientation: 'landscape' | 'portrait',
  baseSizeOverrides?: Partial<Record<RowKey, number>>
): PhraseLayout {
  const isPortrait = orientation === 'portrait';

  // SufiPulse Signature Caption Style (SCRS v1.2 — Unified Preview & Render Authoritative Sizes):
  //   1. Urdu Nastaliq (Primary Hero, genuine Bold, Pure White):            82px Landscape / 74px Portrait
  //   2. Roman Urdu    (Secondary, Medium sans-serif, Soft White):          50px Landscape / 46px Portrait
  //   3. Hindi         (Supporting, Regular Devanagari, Soft White):        50px Landscape / 46px Portrait
  //   4. English       (Supporting, Regular sans-serif, Champagne Gold):    42px Landscape / 38px Portrait
  const defaultBase = isPortrait
    ? SIGNATURE_CAPTION_STYLE.baseSizes.portrait
    : SIGNATURE_CAPTION_STYLE.baseSizes.landscape;
  const baseSizes: Record<RowKey, number> = {
    urdu: baseSizeOverrides?.urdu ?? defaultBase.urdu,
    roman: baseSizeOverrides?.roman ?? defaultBase.roman,
    hindi: baseSizeOverrides?.hindi ?? defaultBase.hindi,
    english: baseSizeOverrides?.english ?? defaultBase.english,
  };
  const minSizes: Record<RowKey, number> = isPortrait
    ? { ...SIGNATURE_CAPTION_STYLE.minSizes.portrait }
    : { ...SIGNATURE_CAPTION_STYLE.minSizes.landscape };
  const floorSizes: Record<RowKey, number> = isPortrait
    ? { ...SIGNATURE_CAPTION_STYLE.responsiveFloorSizes.portrait }
    : { ...SIGNATURE_CAPTION_STYLE.responsiveFloorSizes.landscape };

  // Normalized editorial gap between adjacent script pairs (added to actual ascender/descender clearance)
  const pairGap = (upper: RowKey, lower: RowKey, scale: number): number => {
    if (upper === 'urdu' && lower === 'roman') return Math.round((isPortrait ? 32 : 30) * scale);
    if (upper === 'roman' && lower === 'hindi') return Math.round((isPortrait ? 22 : 20) * scale);
    if (lower === 'english') return Math.round((isPortrait ? 28 : 26) * scale);
    return Math.round(20 * scale);
  };

  const fullTexts: Record<RowKey, string> = {
    urdu: phrase.urduWords.join(' '),
    roman: phrase.romanWords.join(' '),
    hindi: phrase.hindiWords.join(' '),
    english: phrase.englishClause,
  };

  const activeKeys = (['urdu', 'roman', 'hindi', 'english'] as RowKey[]).filter((k) => Boolean(fullTexts[k]));
  const maxLinesPerRow = SIGNATURE_CAPTION_STYLE.maxLinesPerTrack;

  let chosen: PhraseLayout | null = null;

  for (let scale = 1.0; scale >= 0.50; scale = Math.round((scale - 0.04) * 100) / 100) {
    const fs = {} as Record<RowKey, number>;
    const wrappedFull = { urdu: [], roman: [], hindi: [], english: [] } as Record<RowKey, string[]>;
    const rowBoxes = {} as Record<RowKey, { height: number; topAscent: number; bottomDescent: number }>;
    let maxWidthPx = 0;
    let withinLineCap = true;

    for (const k of ['urdu', 'roman', 'hindi', 'english'] as RowKey[]) {
      const scaledNominal = Math.max(
        scale >= 0.62 ? minSizes[k] : floorSizes[k],
        Math.round(baseSizes[k] * scale)
      );
      fs[k] = scaledNominal;
      if (!fullTexts[k]) {
        rowBoxes[k] = { height: 0, topAscent: 0, bottomDescent: 0 };
        continue;
      }
      // Responsive per-track single-line horizontal fit so an unusually long sentence in one script
      // scales down cleanly on ONE single line without forcing Urdu Nastaliq to lose visual dominance.
      const estAtNominal = measureScriptLine(fullTexts[k], k, fs[k]);
      if (estAtNominal.widthPx > box.safeWidth * 0.96) {
        const fitFs = Math.floor((fs[k] * (box.safeWidth * 0.95)) / Math.max(1, estAtNominal.widthPx));
        fs[k] = Math.max(floorSizes[k], fitFs);
      }
    }

    // Preserve Urdu Nastaliq visual dominance over Roman/Devanagari/English even on ultra-long sentences
    const maxSubordinateFs = Math.max(fs.roman || 0, fs.hindi || 0, fs.english || 0);
    if (fullTexts.urdu && fs.urdu <= maxSubordinateFs) {
      const maxAllowedSub = Math.max(floorSizes.roman, fs.urdu - 4);
      if (fs.roman > maxAllowedSub) fs.roman = maxAllowedSub;
      if (fs.hindi > maxAllowedSub) fs.hindi = maxAllowedSub;
      if (fs.english > Math.max(floorSizes.english, maxAllowedSub - 2)) {
        fs.english = Math.max(floorSizes.english, maxAllowedSub - 2);
      }
    }

    for (const k of ['urdu', 'roman', 'hindi', 'english'] as RowKey[]) {
      if (!fullTexts[k]) continue;
      const wrapped = wrapBalancedByWidth(fullTexts[k], k, fs[k], box.safeWidth);
      wrappedFull[k] = wrapped;
      if (wrapped.length > maxLinesPerRow) withinLineCap = false;

      const lineMetrics = wrapped.map((ln) => measureScriptLine(ln, k, fs[k]));
      for (const m of lineMetrics) {
        if (m.widthPx > maxWidthPx) maxWidthPx = m.widthPx;
      }
      const interLine = wrapped.length > 1 ? Math.round(fs[k] * (k === 'urdu' ? 0.14 : 0.10)) : 0;
      const totalRowHeight =
        lineMetrics.reduce((s, m) => s + m.heightPx, 0) + Math.max(0, wrapped.length - 1) * interLine;

      rowBoxes[k] = {
        height: totalRowHeight,
        topAscent: lineMetrics[0]?.ascentPx || 0,
        bottomDescent: lineMetrics[lineMetrics.length - 1]?.descentPx || 0,
      };
    }

    // Compute exact stacked height using per-pair optical spacing (never uniform fixed offsets!)
    let totalHeightPx = 0;
    for (let i = 0; i < activeKeys.length; i++) {
      const k = activeKeys[i];
      totalHeightPx += rowBoxes[k].height;
      if (i > 0) {
        const prevKey = activeKeys[i - 1];
        totalHeightPx += pairGap(prevKey, k, scale);
      }
    }

    const y = { roman: box.yCenter, urdu: box.yCenter, hindi: box.yCenter, english: box.yCenter };
    const bounds: Partial<Record<RowKey, { top: number; bottom: number; height: number }>> = {};
    let cursorY = Math.max(box.safeTop, box.yCenter - Math.round(totalHeightPx / 2));
    for (let i = 0; i < activeKeys.length; i++) {
      const k = activeKeys[i];
      if (i > 0) {
        cursorY += pairGap(activeKeys[i - 1], k, scale);
      }
      const rowH = rowBoxes[k].height;
      // Optically center each row's visual ink box (compensating for Nastaliq's deep descenders vs ascenders)
      const opticalShift = k === 'urdu' ? Math.round((rowBoxes[k].bottomDescent - rowBoxes[k].topAscent) * 0.15) : 0;
      y[k] = Math.round(cursorY + rowH / 2) - opticalShift;
      bounds[k] = {
        top: Math.round(cursorY),
        bottom: Math.round(cursorY + rowH),
        height: Math.round(rowH),
      };
      cursorY += rowH;
    }

    chosen = {
      fs,
      x: { urdu: box.xCenter, roman: box.xCenter, hindi: box.xCenter, english: box.xCenter },
      y,
      bounds,
      maxWidthPx: box.safeWidth,
      wrappedFull,
      estimatedMaxWidthPx: maxWidthPx,
      totalHeightPx,
    };
    if (totalHeightPx <= box.safeHeight && maxWidthPx <= box.safeWidth && withinLineCap) {
      break;
    }
  }

  return chosen!;
}

/**
 * Exclusive Roman Urdu active-word golden ASS formatter (SCRS v1.5).
 *
 * Rules Enforced:
 *  - Complete Roman Urdu sentence remains visible in White (&H00FFFFFF&) at all times.
 *  - ONLY the single currently sung word (`activeRomanWordIndex`, 1-based) becomes Golden (#FFC83D -> &H003DC8FF&).
 *  - When `activeRomanWordIndex === null` (vocal pause or unverified timing), all words remain pure White.
 *  - Never alters font size, positioning, spacing, or line wrapping.
 */
export function formatRomanActiveWordAss(
  fullRomanText: string,
  activeRomanWordIndex: number | null,
  fs: number,
  maxWidthPx: number,
  activeGoldAssOverride?: string
): string {
  const wrapped = wrapBalancedByWidth(fullRomanText, 'roman', fs, maxWidthPx);
  if (wrapped.length === 0) return '';
  if (activeRomanWordIndex === null || activeRomanWordIndex <= 0) {
    return wrapped.join('\\N');
  }

  const goldAss = activeGoldAssOverride || SIGNATURE_CAPTION_STYLE.highlightPalette.activeGoldAss;
  const whiteAss = SIGNATURE_CAPTION_STYLE.highlightPalette.staticWhiteAss;

  let wordIdx = 0;
  const outLines: string[] = [];

  for (const line of wrapped) {
    const words = line.split(/\s+/).filter(Boolean);
    const tokens: string[] = [];
    for (const w of words) {
      wordIdx++;
      if (wordIdx === activeRomanWordIndex) {
        tokens.push(`{\\c${goldAss}}${w}{\\c${whiteAss}}`);
      } else {
        tokens.push(w);
      }
    }
    outLines.push(tokens.join(' '));
  }

  return outLines.join('\\N');
}

/**
 * Compile the 4-layer vocal-driven progressive ASS master and run full integrity validation.
 */
export function compileProgressiveQuadAss(
  pkg: MultilingualPackage,
  options?: {
    orientation?: 'landscape' | 'portrait';
    mode?: CaptionRenderMode;
    enablePixelPreflight?: boolean;
    styleOverrides?: CaptionStyleOverrides;
  }
): {
  ass: string;
  report: CaptionIntegrityReport;
  phrases: ScheduledPhraseBlock[];
  layoutBundle: AuthoritativeLayoutBundle;
} {
  const orientation = options?.orientation || 'landscape';
  const mode: CaptionRenderMode = options?.mode || 'progressive_word';
  const enablePixelPreflight = options?.enablePixelPreflight === true;
  const isPortrait = orientation === 'portrait';
  const box = getSafeContainer(orientation);

  const outline = isPortrait ? 2.4 : 2.6;
  const shadow = isPortrait ? 0.8 : 1.0;
  const oriOverrides = isPortrait ? options?.styleOverrides?.portrait : options?.styleOverrides?.landscape;
  const defaultInitFs = isPortrait ? SIGNATURE_CAPTION_STYLE.baseSizes.portrait : SIGNATURE_CAPTION_STYLE.baseSizes.landscape;
  const initFs = {
    urdu: oriOverrides?.urdu ?? defaultInitFs.urdu,
    roman: oriOverrides?.roman ?? defaultInitFs.roman,
    hindi: oriOverrides?.hindi ?? defaultInitFs.hindi,
    english: oriOverrides?.english ?? defaultInitFs.english,
  };
  const activeGoldAss = options?.styleOverrides?.highlightGoldHex
    ? hexColorToAssBgr(options.styleOverrides.highlightGoldHex)
    : SIGNATURE_CAPTION_STYLE.highlightPalette.activeGoldAss;
  const activeGoldAssHeader = activeGoldAss.replace(/&$/, '');

  const doc: string[] = [
    '[Script Info]',
    `; SufiPulse Signature Caption Engine (${SIGNATURE_CAPTION_STYLE.version}) [${mode}]`,
    `Title: SufiPulse ${SIGNATURE_CAPTION_STYLE.version} Master (Rev ${pkg.revision}) [${orientation.toUpperCase()}]`,
    'ScriptType: v4.00+',
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    'YCbCr Matrix: TV.709',
    `PlayResX: ${box.playResX}`,
    `PlayResY: ${box.playResY}`,
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Urdu,Noto Nastaliq Urdu,${initFs.urdu},&H00FFFFFF,&H00FFFFFF,&H000C0C0E,&H78000000,-1,0,0,0,100,100,0,0,1,${(outline * 1.1).toFixed(1)},${(shadow * 1.2).toFixed(1)},5,${box.marginH},${box.marginH},0,1`,
    `Style: RomanUrdu,Segoe UI,${initFs.roman},&H00FFFFFF,${activeGoldAssHeader},&H000C0C0E,&H78000000,0,0,0,0,100,100,0.25,0,1,${(outline * 0.85).toFixed(1)},${shadow},5,${box.marginH},${box.marginH},0,1`,
    `Style: Hindi,Nirmala UI,${initFs.hindi},&H00FFFFFF,&H00FFFFFF,&H000C0C0E,&H78000000,0,0,0,0,100,100,0,0,1,${outline},${shadow},5,${box.marginH},${box.marginH},0,1`,
    `Style: English,Segoe UI,${initFs.english},&H00FFFFFF,&H00FFFFFF,&H000C0C0E,&H78000000,0,0,0,0,100,100,0.2,0,1,${(outline * 0.85).toFixed(1)},${shadow},5,${box.marginH},${box.marginH},0,1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];

  const phrases = buildPerformedPhrases(pkg, orientation);

  // Step 1: Initial optical layout for every phrase
  const phraseLayouts: PhraseLayout[] = phrases.map((p) => solvePhraseLayout(p, box, orientation, oriOverrides));
  const phraseGaps: Array<{ urduToRoman: number | null; romanToHindi: number | null; hindiToEnglish: number | null }> =
    phrases.map(() => ({ urduToRoman: null, romanToHindi: null, hindiToEnglish: null }));

  // Step 2 (SCRS v1.0): Measure ACTUAL libass rendered pixel bounding boxes across all phrases in ~2s
  // and reposition every script zone from its true pixel [minX, maxX, minY, maxY] (including outlines,
  // shadows, Nastaliq ascenders/descenders, and Devanagari matras) with guaranteed collision-free gaps.
  let pixelPreflight: SCRSPixelPreflightReport | undefined;
  const latestMeasuredByIdx = new Map<number, ReturnType<typeof measureAllPhrasesWithLibass>[number]>();
  if (enablePixelPreflight && phrases.length > 0) {
    const buildProbes = (indices: number[]): SCRSPhraseProbeInput[] =>
      indices.map((idx) => {
        const p = phrases[idx];
        const l = phraseLayouts[idx];
        return {
          phraseIndex: p.phraseIndex,
          startSeconds: p.startSeconds,
          endSeconds: p.holdEndSeconds,
          fs: { ...l.fs },
          assText: {
            roman: wrapBalancedByWidth(p.romanWords.join(' '), 'roman', l.fs.roman, box.safeWidth).join('\\N'),
            urdu: wrapBalancedByWidth(p.urduWords.join(' '), 'urdu', l.fs.urdu, box.safeWidth).join('\\N'),
            hindi: wrapBalancedByWidth(p.hindiWords.join(' '), 'hindi', l.fs.hindi, box.safeWidth).join('\\N'),
            english: wrapBalancedByWidth(p.englishClause, 'english', l.fs.english, box.safeWidth).join('\\N'),
          },
        };
      });

    const allIdx = phrases.map((_, i) => i);
    const initialMeasured = measureAllPhrasesWithLibass(buildProbes(allIdx), orientation, outline, shadow);
    const floorSizes = isPortrait
      ? SIGNATURE_CAPTION_STYLE.responsiveFloorSizes.portrait
      : SIGNATURE_CAPTION_STYLE.responsiveFloorSizes.landscape;
    const overflowIndices: number[] = [];

    for (let i = 0; i < phrases.length; i++) {
      latestMeasuredByIdx.set(i, initialMeasured[i]);
      const resolved = solveProtectedZonesFromPixels(initialMeasured[i], phraseLayouts[i].fs, box, orientation);
      phraseLayouts[i].x = resolved.x;
      phraseLayouts[i].y = resolved.y;
      phraseLayouts[i].bounds = resolved.bounds;
      phraseLayouts[i].estimatedMaxWidthPx = resolved.maxBlockWidthPx;
      phraseLayouts[i].totalHeightPx = resolved.totalBlockHeightPx;
      phraseGaps[i] = resolved.gapsPx;
      if (!resolved.fitsContainer) {
        overflowIndices.push(i);
      }
    }

    // Per-track exact single-line pixel-width & safeHeight fit loop (up to 4 refinement passes)
    for (let pass = 0; pass < 4; pass++) {
      if (overflowIndices.length === 0) break;
      for (const idx of overflowIndices) {
        const m = latestMeasuredByIdx.get(idx);
        const curFs = { ...phraseLayouts[idx].fs };
        const heightRatio =
          phraseLayouts[idx].totalHeightPx > box.safeHeight
            ? (box.safeHeight - 10) / Math.max(1, phraseLayouts[idx].totalHeightPx)
            : 1.0;

        for (const k of ['urdu', 'roman', 'hindi', 'english'] as RowKey[]) {
          const mw = m?.[k]?.widthPx || 0;
          const widthRatio = mw > box.safeWidth - 6 ? (box.safeWidth - 14) / mw : 1.0;
          const combinedRatio = Math.min(widthRatio, heightRatio, widthRatio < 1 || heightRatio < 1 ? 0.94 : 1.0);
          if (combinedRatio < 1.0) {
            curFs[k] = Math.max(floorSizes[k], Math.floor(curFs[k] * combinedRatio));
          }
        }
        // Maintain Nastaliq visual dominance when subordinate scripts are present
        const maxSub = Math.max(curFs.roman, curFs.hindi, curFs.english);
        if (phrases[idx].urduWords.length > 0 && curFs.urdu <= maxSub) {
          const cap = Math.max(floorSizes.roman, curFs.urdu - 3);
          curFs.roman = Math.min(curFs.roman, cap);
          curFs.hindi = Math.min(curFs.hindi, cap);
          curFs.english = Math.min(curFs.english, Math.max(floorSizes.english, cap - 1));
        }
        phraseLayouts[idx].fs = curFs;
      }
      const reMeasured = measureAllPhrasesWithLibass(buildProbes(overflowIndices), orientation, outline, shadow);
      const stillOverflow: number[] = [];
      for (let j = 0; j < overflowIndices.length; j++) {
        const idx = overflowIndices[j];
        latestMeasuredByIdx.set(idx, reMeasured[j]);
        const resolved = solveProtectedZonesFromPixels(reMeasured[j], phraseLayouts[idx].fs, box, orientation);
        phraseLayouts[idx].x = resolved.x;
        phraseLayouts[idx].y = resolved.y;
        phraseLayouts[idx].bounds = resolved.bounds;
        phraseLayouts[idx].estimatedMaxWidthPx = resolved.maxBlockWidthPx;
        phraseLayouts[idx].totalHeightPx = resolved.totalBlockHeightPx;
        phraseGaps[idx] = resolved.gapsPx;
        if (!resolved.fitsContainer) stillOverflow.push(idx);
      }
      overflowIndices.length = 0;
      overflowIndices.push(...stillOverflow);
    }

    // Step 3 (SCRS v1.1): Run final RGB-channel pixel collision & safe-area preflight audit across ALL phrases
    const auditInputs = phrases.map((p, idx) => {
      const l = phraseLayouts[idx];
      return {
        phraseIndex: p.phraseIndex,
        startSeconds: p.startSeconds,
        endSeconds: p.holdEndSeconds,
        x: l.x,
        y: l.y,
        fs: l.fs,
        gapsPx: phraseGaps[idx],
        assText: {
          roman: wrapBalancedByWidth(p.romanWords.join(' '), 'roman', l.fs.roman, box.safeWidth).join('\\N'),
          urdu: wrapBalancedByWidth(p.urduWords.join(' '), 'urdu', l.fs.urdu, box.safeWidth).join('\\N'),
          hindi: wrapBalancedByWidth(p.hindiWords.join(' '), 'hindi', l.fs.hindi, box.safeWidth).join('\\N'),
          english: wrapBalancedByWidth(p.englishClause, 'english', l.fs.english, box.safeWidth).join('\\N'),
        },
      };
    });
    pixelPreflight = runPixelCollisionAudit(auditInputs, box, orientation, outline, shadow);
  }

  let totalSteps = 0;
  let prematureWords = 0;
  let overflowCount = 0;
  let verticalOverlapCount = 0;
  let temporalOverlapCount = 0;
  let scriptLeakCount = 0;
  let strayQuoteCount = 0;
  let trailingPunctuationCount = 0;
  let multilineBreakCount = 0;
  let unreadableFitCount = 0;
  const unreadableFitPhrases: UnreadableFitDiagnostic[] = [];
  const minReadableSizes = isPortrait
    ? SIGNATURE_CAPTION_STYLE.minimumReadableSizes.portrait
    : SIGNATURE_CAPTION_STYLE.minimumReadableSizes.landscape;
  let lowConfidencePhrases = 0;
  let crushedPhrases = 0;
  let maxWidthUsagePct = 0;
  let maxHeightUsagePct = 0;
  const issues: string[] = [];

  let prevStepEnd = -1;

  for (let pIdx = 0; pIdx < phrases.length; pIdx++) {
    const phrase = phrases[pIdx];
    if (phrase.confidence < 0.55) lowConfidencePhrases++;
    const phraseDur = phrase.holdEndSeconds - phrase.startSeconds;
    if (phrase.romanWords.length >= 3 && phraseDur < 0.55) {
      crushedPhrases++;
      issues.push(`Phrase #${phrase.phraseIndex + 1} (${phrase.romanWords.join(' ').slice(0, 30)}) is crushed to ${phraseDur.toFixed(2)}s — inspect alignment timing.`);
    }

    const layout = phraseLayouts[pIdx];
    const widthPct = Math.round((layout.estimatedMaxWidthPx / box.safeWidth) * 100);
    const heightPct = Math.round((layout.totalHeightPx / box.safeHeight) * 100);
    if (widthPct > maxWidthUsagePct) maxWidthUsagePct = widthPct;
    if (heightPct > maxHeightUsagePct) maxHeightUsagePct = heightPct;

    if (layout.estimatedMaxWidthPx > box.safeWidth * 1.03) {
      overflowCount++;
      issues.push(`Phrase #${phrase.phraseIndex + 1} width ${layout.estimatedMaxWidthPx}px > safeWidth ${box.safeWidth}px`);
    }
    if (layout.totalHeightPx > box.safeHeight * 1.05) {
      verticalOverlapCount++;
      issues.push(`Phrase #${phrase.phraseIndex + 1} height ${layout.totalHeightPx}px > safeHeight ${box.safeHeight}px`);
    }

    // WP07 Minimum Readable Font-Size Floor Enforcement:
    // Explicitly flag any sentence that cannot fit on a single horizontal line at the minimum readable font size.
    const rawTracksForFloor: Record<RowKey, string> = {
      urdu: stripFrameEdgePunctuation(phrase.urduWords.join(' ')),
      roman: stripFrameEdgePunctuation(phrase.romanWords.join(' ')),
      hindi: stripFrameEdgePunctuation(phrase.hindiWords.join(' ')),
      english: stripFrameEdgePunctuation(phrase.englishClause),
    };
    for (const sk of ['urdu', 'roman', 'hindi', 'english'] as RowKey[]) {
      const txt = rawTracksForFloor[sk];
      if (!txt) continue;
      const minReadable = minReadableSizes[sk];
      const libassTrack = latestMeasuredByIdx.get(pIdx)?.[sk];
      const estWidthAtFloor =
        libassTrack && libassTrack.widthPx > 0 && layout.fs[sk] > 0
          ? (libassTrack.widthPx * minReadable) / layout.fs[sk]
          : measureScriptLine(txt, sk, minReadable).widthPx;
      if (estWidthAtFloor > box.safeWidth * 1.02) {
        const requiredFs = Math.max(1, Math.floor((minReadable * (box.safeWidth * 0.96)) / estWidthAtFloor));
        unreadableFitCount++;
        unreadableFitPhrases.push({
          phraseIndex: phrase.phraseIndex,
          script: sk,
          requiredFontSizePx: requiredFs,
          minimumReadableFontSizePx: minReadable,
          measuredWidthPx: Math.round(estWidthAtFloor),
          safeWidthPx: box.safeWidth,
          previewText: txt.slice(0, 60),
        });
        issues.push(
          `Phrase #${phrase.phraseIndex + 1} (${sk}) exceeds single-line safe width even at minimum readable font size ${minReadable}px (requires ~${requiredFs}px, ${Math.round(estWidthAtFloor)}px > ${box.safeWidth}px) — split into shorter lyric lines.`
        );
      }
    }

    const steps = buildProgressiveStepsForPhrase(phrase, mode);

    // Emit ONE continuous Static White Dialogue event across the entire sentence duration for
    // Urdu Nastaliq (Layer 0), Devanagari (Layer 2), and English (Layer 3) — guaranteeing 100%
    // uninterrupted Nastaliq ligatures, zero flicker, and static white stability.
    const phraseStartAss = formatAssTime(phrase.startSeconds);
    const phraseEndAss = formatAssTime(phrase.holdEndSeconds);
    const phraseDurMs = Math.max(0, Math.round((phrase.holdEndSeconds - phrase.startSeconds) * 1000));
    const phraseFadeTag =
      mode === 'vocal_phrase'
        ? `\\fad(${Math.min(140, Math.floor(phraseDurMs * 0.2))},${Math.min(180, Math.floor(phraseDurMs * 0.2))})`
        : '';

    const fullUrStr = stripFrameEdgePunctuation(phrase.urduWords.join(' '));
    const fullRomStr = stripFrameEdgePunctuation(phrase.romanWords.join(' '));
    const fullHiStr = stripFrameEdgePunctuation(phrase.hindiWords.join(' '));
    const fullEnStr = stripFrameEdgePunctuation(phrase.englishClause);

    // Phrase-level 4-Track Completeness, Purity & Rendered Nastaliq Verification (ZERO silent track omission!)
    if (!fullUrStr) {
      scriptLeakCount++;
      issues.push(`Phrase #${phrase.phraseIndex + 1} (Urdu): Missing Urdu Nastaliq track (cross-language fallback prohibited).`);
    } else {
      const urCheck = validateUrduTrack(fullUrStr);
      if (!urCheck.valid) {
        scriptLeakCount++;
        issues.push(`Phrase #${phrase.phraseIndex + 1} (Urdu): ${urCheck.defects.join('; ')}`);
      }
      const measuredUr = latestMeasuredByIdx.get(pIdx)?.urdu;
      if (enablePixelPreflight && measuredUr && measuredUr.empty) {
        scriptLeakCount++;
        issues.push(`Phrase #${phrase.phraseIndex + 1} (Urdu): Rendered Nastaliq glyph ink box is empty — verify Noto Nastaliq Urdu font.`);
      }
    }
    if (!fullRomStr) {
      scriptLeakCount++;
      issues.push(`Phrase #${phrase.phraseIndex + 1} (Roman Urdu): Missing Roman Urdu track (cross-language fallback prohibited).`);
    } else {
      const romCheck = validateRomanUrduTrack(fullRomStr);
      if (!romCheck.valid) {
        scriptLeakCount++;
        issues.push(`Phrase #${phrase.phraseIndex + 1} (Roman Urdu): ${romCheck.defects.join('; ')}`);
      }
    }
    if (!fullHiStr) {
      scriptLeakCount++;
      issues.push(`Phrase #${phrase.phraseIndex + 1} (Devanagari): Missing Devanagari track (cross-language fallback prohibited).`);
    } else {
      const hiCheck = validateDevanagariTrack(fullHiStr);
      if (!hiCheck.valid) {
        scriptLeakCount++;
        issues.push(`Phrase #${phrase.phraseIndex + 1} (Devanagari): ${hiCheck.defects.join('; ')}`);
      }
    }
    if (!fullEnStr) {
      scriptLeakCount++;
      issues.push(`Phrase #${phrase.phraseIndex + 1} (English): Missing English translation track (cross-language fallback prohibited).`);
    } else {
      const enCheck = validateEnglishTrack(fullEnStr, fullRomStr);
      if (!enCheck.valid) {
        scriptLeakCount++;
        issues.push(`Phrase #${phrase.phraseIndex + 1} (English): ${enCheck.defects.join('; ')}`);
      }
    }

    if (phrase.holdEndSeconds > phrase.startSeconds + 0.009 && phraseStartAss !== phraseEndAss) {
      if (fullUrStr) {
        const formattedUr = wrapBalancedByWidth(fullUrStr, 'urdu', layout.fs.urdu, layout.maxWidthPx).join('\\N');
        if (formattedUr.includes('\\N')) multilineBreakCount++;
        doc.push(`Dialogue: 0,${phraseStartAss},${phraseEndAss},Urdu,,0,0,0,,{\\an5\\pos(${layout.x.urdu},${layout.y.urdu})\\fs${layout.fs.urdu}${phraseFadeTag}}${formattedUr}`);
      }
      if (fullHiStr) {
        const formattedHi = wrapBalancedByWidth(fullHiStr, 'hindi', layout.fs.hindi, layout.maxWidthPx).join('\\N');
        if (formattedHi.includes('\\N')) multilineBreakCount++;
        doc.push(`Dialogue: 2,${phraseStartAss},${phraseEndAss},Hindi,,0,0,0,,{\\an5\\pos(${layout.x.hindi},${layout.y.hindi})\\fs${layout.fs.hindi}${phraseFadeTag}}${formattedHi}`);
      }
      if (fullEnStr) {
        const formattedEn = wrapBalancedByWidth(fullEnStr, 'english', layout.fs.english, layout.maxWidthPx).join('\\N');
        if (formattedEn.includes('\\N')) multilineBreakCount++;
        doc.push(`Dialogue: 3,${phraseStartAss},${phraseEndAss},English,,0,0,0,,{\\an5\\pos(${layout.x.english},${layout.y.english})\\fs${layout.fs.english}${phraseFadeTag}}${formattedEn}`);
      }
    }

    for (const step of steps) {
      totalSteps++;
      if (step.activeRomanWordIndex !== null && step.activeRomanWordIndex > 0) {
        const checkWordIdx = Math.min(phrase.wordTimings.length - 1, step.activeRomanWordIndex - 1);
        const activeWordTiming = phrase.wordTimings[checkWordIdx];
        if (activeWordTiming && step.startSeconds < activeWordTiming.startSeconds - 0.015) {
          prematureWords++;
          issues.push(`Phrase #${phrase.phraseIndex + 1} step ${step.stepIndex + 1} highlighted before vocal onset.`);
        }
      }
      if (prevStepEnd > step.startSeconds + 0.02) {
        temporalOverlapCount++;
      }
      prevStepEnd = step.endSeconds;

      // Step-level script purity, stray quote, and mandatory trailing-punctuation checks
      if (/[\u0900-\u097F\u0600-\u06FF]/.test(step.romanText)) scriptLeakCount++;
      if (/[A-Za-z\u0900-\u097F]/.test(step.urduText)) scriptLeakCount++;
      if (/[A-Za-z\u0600-\u06FF]/.test(step.hindiText)) scriptLeakCount++;
      if (/[\u0900-\u097F\u0600-\u06FF]/.test(step.englishText)) scriptLeakCount++;
      if (/^'[^']*'/.test(step.romanText) || /^'[A-Z]/.test(step.englishText)) strayQuoteCount++;
      if (
        hasProhibitedTrailingPunctuation(step.urduText) ||
        hasProhibitedTrailingPunctuation(step.romanText) ||
        hasProhibitedTrailingPunctuation(step.hindiText) ||
        hasProhibitedTrailingPunctuation(step.englishText)
      ) {
        trailingPunctuationCount++;
        issues.push(`Phrase #${phrase.phraseIndex + 1} step ${step.stepIndex + 1} ended with prohibited trailing punctuation.`);
      }

      if (step.endSeconds <= step.startSeconds + 0.009) continue;
      const start = formatAssTime(step.startSeconds);
      const end = formatAssTime(step.endSeconds);
      if (start === end) continue;

      // Layer 1 (`RomanUrdu`): Complete sentence in White, with ONLY the currently sung word in Gold (#FFC83D)
      if (step.romanText) {
        const formattedRom = formatRomanActiveWordAss(
          step.fullRomanText || step.romanText,
          mode === 'vocal_phrase' ? null : step.activeRomanWordIndex,
          layout.fs.roman,
          layout.maxWidthPx,
          activeGoldAss
        );
        if (formattedRom.includes('\\N')) multilineBreakCount++;
        const romFade = mode === 'vocal_phrase' ? phraseFadeTag : '';
        doc.push(`Dialogue: 1,${start},${end},RomanUrdu,,0,0,0,,{\\an5\\pos(${layout.x.roman},${layout.y.roman})\\fs${layout.fs.roman}${romFade}}${formattedRom}`);
      }
    }
  }

  if (pixelPreflight) {
    if (pixelPreflight.horizontalOverflowFrames > 0) overflowCount += pixelPreflight.horizontalOverflowFrames;
    if (pixelPreflight.verticalOverflowFrames > 0 || pixelPreflight.pixelCollisionFrames > 0) {
      verticalOverlapCount += pixelPreflight.verticalOverflowFrames + pixelPreflight.pixelCollisionFrames;
    }
    if (pixelPreflight.maxWidthUsagePct > maxWidthUsagePct) maxWidthUsagePct = pixelPreflight.maxWidthUsagePct;
    if (pixelPreflight.maxHeightUsagePct > maxHeightUsagePct) maxHeightUsagePct = pixelPreflight.maxHeightUsagePct;
    for (const d of pixelPreflight.defects) {
      issues.push(d.detail);
    }
  }

  const passed =
    totalSteps > 0 &&
    prematureWords === 0 &&
    overflowCount === 0 &&
    verticalOverlapCount === 0 &&
    temporalOverlapCount === 0 &&
    scriptLeakCount === 0 &&
    strayQuoteCount === 0 &&
    trailingPunctuationCount === 0 &&
    multilineBreakCount === 0 &&
    unreadableFitCount === 0 &&
    (pixelPreflight ? pixelPreflight.passed : true);

  const performedWordCount = pkg.lines
    .filter((l) => !l.isProductionDirection)
    .reduce((sum, l) => sum + (Array.isArray(l.words) ? l.words.length : 0), 0);

  const layoutBundle: AuthoritativeLayoutBundle = {
    version: SIGNATURE_CAPTION_STYLE.version,
    orientation,
    mode,
    safeBox: box,
    style: SIGNATURE_CAPTION_STYLE,
    phrases: phrases.map((p, idx) => ({
      phraseIndex: p.phraseIndex,
      x: { ...phraseLayouts[idx].x },
      y: { ...phraseLayouts[idx].y },
      fs: { ...phraseLayouts[idx].fs },
      bounds: phraseLayouts[idx].bounds ? { ...phraseLayouts[idx].bounds } : undefined,
      wrappedFull: {
        urdu: wrapBalancedByWidth(p.urduWords.join(' '), 'urdu', phraseLayouts[idx].fs.urdu, box.safeWidth),
        roman: wrapBalancedByWidth(p.romanWords.join(' '), 'roman', phraseLayouts[idx].fs.roman, box.safeWidth),
        hindi: wrapBalancedByWidth(p.hindiWords.join(' '), 'hindi', phraseLayouts[idx].fs.hindi, box.safeWidth),
        english: wrapBalancedByWidth(p.englishClause, 'english', phraseLayouts[idx].fs.english, box.safeWidth),
      },
    })),
  };

  const unverifiedWordTimingPhrases = phrases.filter((p) => !p.hasVerifiedWordTimings).length;
  const wordSyncDeficiency =
    unverifiedWordTimingPhrases > 0
      ? `${unverifiedWordTimingPhrases}/${phrases.length} sentence(s) lack verified word-level vocal timestamps — displayed in static white until Auto-Sync is completed.`
      : null;

  return {
    ass: doc.join('\n'),
    phrases,
    layoutBundle,
    report: {
      passed,
      orientation,
      mode,
      totalPhrases: phrases.length,
      totalSteps,
      performedWordCount,
      validatedWordStates: totalSteps,
      unverifiedWordTimingPhrases,
      wordSyncDeficiency,
      unreadableFitCount,
      unreadableFitPhrases,
      prematureWords,
      overflowCount,
      verticalOverlapCount,
      temporalOverlapCount,
      scriptLeakCount,
      strayQuoteCount,
      trailingPunctuationCount,
      multilineBreakCount,
      lowConfidencePhrases,
      crushedPhrases,
      maxWidthUsagePct,
      maxHeightUsagePct,
      instrumentalAutoClear: true,
      pixelPreflight,
      issues: issues.slice(0, 25),
    },
  };
}
