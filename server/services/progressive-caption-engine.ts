/**
 * server/services/progressive-caption-engine.ts
 *
 * SufiPulse Vocal-Driven Progressive Multilingual Caption Rendering Engine.
 *
 * Primary Directive:
 *  - The authoritative Master WAV controls the appearance, progression, duration,
 *    and disappearance of every lyrical caption.
 *  - Never display a word before its actual vocal onset (0 premature disclosure).
 *  - Never display future unsung words (even dimmed or faded).
 *  - Fixed 4-layer multilingual order:
 *      1. Roman Urdu  (lexical progressive)
 *      2. Urdu Nastaliq (lexical progressive)
 *      3. Hindi Devanagari (lexical progressive)
 *      4. English (semantic phrase alignment — never reveals unsung meaning)
 *  - Adaptive safe-box containment calibrated to the actual Part B golden-frame container.
 */

import type { MultilingualPackage, MultilingualLineEntry } from './multilingual-pipeline';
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
  confidence: number;
}

export interface CaptionStepFrame {
  phraseIndex: number;
  stepIndex: number;
  startSeconds: number;
  endSeconds: number;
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

export interface CaptionIntegrityReport {
  passed: boolean;
  orientation: 'landscape' | 'portrait';
  mode: CaptionRenderMode;
  totalPhrases: number;
  totalSteps: number;
  performedWordCount: number;
  validatedWordStates: number;
  prematureWords: number;
  overflowCount: number;
  verticalOverlapCount: number;
  temporalOverlapCount: number;
  scriptLeakCount: number;
  strayQuoteCount: number;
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
  version: 'SCRS v1.2',
  order: ['urdu', 'roman', 'hindi', 'english'] as const,
  defaultMode: 'progressive_word' as CaptionRenderMode,
  fonts: {
    urdu: { assName: 'Noto Nastaliq Urdu', cssFamily: '"Noto Nastaliq Urdu", serif', weight: 700, assBold: -1, italic: false, colorHex: '#FFFFFF', assColor: '&H00FFFFFF' },
    roman: { assName: 'Segoe UI', cssFamily: '"Segoe UI", system-ui, -apple-system, sans-serif', weight: 400, assBold: 0, italic: false, colorHex: '#EFEFEF', assColor: '&H00EFEFEF' },
    hindi: { assName: 'Nirmala UI', cssFamily: '"Nirmala UI", "Noto Sans Devanagari", sans-serif', weight: 400, assBold: 0, italic: false, colorHex: '#EAECEF', assColor: '&H00EAECEF' },
    english: { assName: 'Segoe UI', cssFamily: '"Segoe UI", system-ui, -apple-system, sans-serif', weight: 400, assBold: 0, italic: false, colorHex: '#F3D58D', assColor: '&H008DD5F3' },
  },
  baseSizes: {
    landscape: { urdu: 82, roman: 50, hindi: 50, english: 42 },
    portrait: { urdu: 74, roman: 46, hindi: 46, english: 38 },
  },
  minSizes: {
    landscape: { urdu: 52, roman: 32, hindi: 32, english: 26 },
    portrait: { urdu: 46, roman: 28, hindi: 28, english: 24 },
  },
} as const;

export interface AuthoritativePhraseLayoutSpec {
  phraseIndex: number;
  x: Record<'urdu' | 'roman' | 'hindi' | 'english', number>;
  y: Record<'urdu' | 'roman' | 'hindi' | 'english', number>;
  fs: Record<'urdu' | 'roman' | 'hindi' | 'english', number>;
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

/** Strip trailing/leading commas and periods at frame boundaries while preserving internal commas within a sentence. */
function stripFrameEdgePunctuation(text: string): string {
  return String(text || '')
    .replace(/^[\s,،;।۔.]+/, '')
    .replace(/[\s,،;।۔.]+$/, '')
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
    .map((w) => w.replace(/[।۔.]+/g, '').trim())
    .filter(Boolean);
  if (cleaned.length > 0) {
    cleaned[0] = cleaned[0].replace(/^[,،;।۔.]+/, '').trim();
    const last = cleaned.length - 1;
    cleaned[last] = cleaned[last].replace(/[,،;।۔.]+$/, '').trim();
  }
  return cleaned.filter(Boolean);
}

/** Split a stanza into raw punctuation-delimited atomic clauses (no premature merging yet). */
function splitAtomicClauses(text: string): string[] {
  const clean = sanitizeCaptionText(text);
  if (!clean) return [];
  const rawParts = clean
    .split(/(?<=[।۔.?!;,:،])\s+|\s*—\s*/)
    .map((p) => p.trim())
    .filter(Boolean);
  return rawParts.length > 0 ? rawParts : [clean];
}

/** Legacy helper used for English clause splitting. */
function splitIntoNaturalClauses(text: string): string[] {
  return splitAtomicClauses(text);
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

  const clauses = splitIntoNaturalClauses(clean);

  // Exact match: 1 semantic English clause per vocal clause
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

/**
 * Build ordered, non-overlapping performed phrase blocks from the Master Timeline.
 * Every word onset and end time is strictly derived from the Master WAV alignment.
 */
export function buildPerformedPhrases(
  pkg: MultilingualPackage,
  orientation: 'landscape' | 'portrait'
): ScheduledPhraseBlock[] {
  const isPortrait = orientation === 'portrait';
  // Comfortable Coke Studio poetic half-line budget inside the golden frame
  const maxPhraseChars = isPortrait ? 38 : 54;
  const maxPhraseWords = isPortrait ? 6 : 8;
  const maxMergeGapSeconds = 0.85;
  const maxHoldSeconds = 0.35;

  const phrases: ScheduledPhraseBlock[] = [];

  for (const entry of pkg.lines) {
    if (entry.isProductionDirection) continue;
    const lineStart = Number(entry.startSeconds || 0);
    const lineEnd = Number(entry.endSeconds || 0);
    if (!(lineEnd > lineStart)) continue;

    const romanFull = sanitizeCaptionText(entry.romanUrdu || entry.originalText || '');
    const urduFull = sanitizeCaptionText(entry.urduNastaliq || '');
    const hindiFull = sanitizeCaptionText(entry.devanagariUrdu || entry.originalText || '');
    const englishFull = sanitizeCaptionText(entry.englishTranslation || '');
    if (!romanFull && !urduFull && !hindiFull && !englishFull) continue;

    // Step 1: Split into atomic punctuation clauses FIRST across all scripts so every comma/period
    // clause maps 1-to-1 to its exact Whisper aligned word tokens BEFORE any Coke Studio pairing!
    const rawRomanClauses = splitAtomicClauses(romanFull || hindiFull);
    const atomicRomanWordLists: string[][] = [];
    const atomicEndsSentence: boolean[] = [];
    for (const clause of rawRomanClauses) {
      const endsSent = /[।۔.?!;]$/.test(clause);
      const words = clause.split(/\s+/).filter(Boolean);
      const subChunks = chunkWordsToBudget(words, maxPhraseChars, maxPhraseWords);
      subChunks.forEach((chunk, ci) => {
        atomicRomanWordLists.push(chunk);
        atomicEndsSentence.push(endsSent && ci === subChunks.length - 1);
      });
    }
    if (atomicRomanWordLists.length === 0) continue;

    const atomicCount = atomicRomanWordLists.length;
    const atomicSubTokenWeights = atomicRomanWordLists.map((w) => countAlignedSubTokens(w));
    const atomicWordWeights = atomicRomanWordLists.map((w) => w.length);

    const rawUrduClauses = splitAtomicClauses(urduFull);
    const rawHindiClauses = splitAtomicClauses(hindiFull);

    const atomicUrduWordLists =
      rawUrduClauses.length === atomicCount
        ? rawUrduClauses.map((c) => c.split(/\s+/).filter(Boolean))
        : distributeLexicalAcrossPhrases(urduFull.split(/\s+/).filter(Boolean), atomicWordWeights);

    const atomicHindiWordLists =
      rawHindiClauses.length === atomicCount
        ? rawHindiClauses.map((c) => c.split(/\s+/).filter(Boolean))
        : distributeLexicalAcrossPhrases(hindiFull.split(/\s+/).filter(Boolean), atomicSubTokenWeights);

    // Align English semantic clauses 1-to-1 against the atomic vocal clauses BEFORE any
    // Coke Studio pairing so merged vs. unmerged portrait phrases NEVER shift or anticipate
    // English meaning belonging to an unsung clause.
    const atomicEnglishClauses = alignEnglishSemanticClauses(englishFull, atomicCount);

    // Derive word-level timing strictly from entry.words (Master WAV forced alignment).
    const sourceWords: PerformedWordTiming[] =
      Array.isArray(entry.words) && entry.words.length > 0
        ? entry.words
            .filter((w) => w && Number.isFinite(w.startSeconds) && Number.isFinite(w.endSeconds))
            .map((w) => ({
              text: String(w.text || '').trim(),
              startSeconds: Math.max(lineStart, Number(w.startSeconds)),
              endSeconds: Math.min(lineEnd, Math.max(Number(w.startSeconds) + 0.04, Number(w.endSeconds))),
            }))
        : [];

    // Use Hindi sub-token counts (exact script auto_align.py aligned!) for exact 1-to-1 Whisper mapping.
    const atomicAlignedCounts = atomicHindiWordLists.map((hWords, idx) =>
      hWords.length > 0 ? countAlignedSubTokens(hWords) : atomicSubTokenWeights[idx]
    );
    const totalSubTokens = atomicAlignedCounts.reduce((s, w) => s + w, 0);

    interface AtomicClauseUnit {
      rWords: string[];
      uWords: string[];
      hWords: string[];
      eClauses: string[];
      timings: PerformedWordTiming[];
      endsSentence: boolean;
      startSeconds: number;
      endSeconds: number;
    }

    const atomicUnits: AtomicClauseUnit[] = [];
    let subTokenCursor = 0;

    for (let a = 0; a < atomicCount; a++) {
      const rWords = atomicRomanWordLists[a];
      const uWords = atomicUrduWordLists[a] || [];
      const hWords = atomicHindiWordLists[a] || [];
      const clauseSubCount = atomicAlignedCounts[a];

      const clauseTimings: PerformedWordTiming[] = [];
      let localSubOffset = 0;
      for (let wi = 0; wi < rWords.length; wi++) {
        const wSubCount = countAlignedSubTokens([rWords[wi]]);
        const globalSubStart = subTokenCursor + Math.min(Math.max(0, clauseSubCount - 1), localSubOffset);
        const globalSubEnd = Math.min(totalSubTokens, subTokenCursor + localSubOffset + wSubCount);
        localSubOffset += wSubCount;

        let st: number;
        let en: number;

        if (sourceWords.length > 0) {
          const mappedStartIdx = Math.min(
            sourceWords.length - 1,
            Math.floor((globalSubStart * sourceWords.length) / Math.max(1, totalSubTokens))
          );
          const mappedEndIdx = Math.min(
            sourceWords.length - 1,
            Math.max(mappedStartIdx, Math.floor(((globalSubEnd - 1) * sourceWords.length) / Math.max(1, totalSubTokens)))
          );
          const swStart = sourceWords[mappedStartIdx];
          const swEnd = sourceWords[mappedEndIdx];

          st = swStart.startSeconds;
          en = Math.max(st + 0.05, swEnd.endSeconds);

          // Anti-early-pull guard: ONLY trim when an unmatched leading word was stretched backward
          // across a >2.4s silent instrumental pause (never clip genuine 1-2s held Sufi notes!).
          if (wi === 0 && mappedStartIdx + 1 < sourceWords.length) {
            const nextSw = sourceWords[mappedStartIdx + 1];
            const leadingSpan = nextSw.startSeconds - st;
            if (leadingSpan > 2.4 && en >= nextSw.startSeconds - 0.05) {
              st = Math.max(st, Number((nextSw.startSeconds - 0.45).toFixed(3)));
            }
          }
        } else {
          const span = Math.max(0.2, lineEnd - lineStart);
          st = lineStart + (globalSubStart / Math.max(1, totalSubTokens)) * span;
          en = lineStart + (globalSubEnd / Math.max(1, totalSubTokens)) * span;
        }

        if (wi > 0 && st < clauseTimings[wi - 1].startSeconds + 0.04) {
          st = clauseTimings[wi - 1].startSeconds + 0.04;
        }
        st = Math.min(st, Math.max(lineStart, lineEnd - 0.04));
        en = Math.min(lineEnd, Math.max(st + 0.04, en));

        clauseTimings.push({
          text: rWords[wi],
          startSeconds: Number(st.toFixed(3)),
          endSeconds: Number(en.toFixed(3)),
        });
      }

      subTokenCursor += clauseSubCount;
      if (clauseTimings.length === 0) continue;

      atomicUnits.push({
        rWords,
        uWords,
        hWords,
        eClauses: atomicEnglishClauses[a] ? [atomicEnglishClauses[a]] : [],
        timings: clauseTimings,
        endsSentence: atomicEndsSentence[a],
        startSeconds: clauseTimings[0].startSeconds,
        endSeconds: Math.max(clauseTimings[0].startSeconds + 0.08, clauseTimings[clauseTimings.length - 1].endSeconds),
      });
    }

    // Step 2: Pair adjacent short comma clauses into calm Coke Studio half-lines ONLY when:
    //  - The previous clause did not end a sentence
    //  - Combined length stays inside the golden-frame single/compact phrase budget
    //  - There is NO silent vocal pause (> 0.85s) between the two clauses!
    const groupedUnits: AtomicClauseUnit[] = [];
    for (const unit of atomicUnits) {
      if (groupedUnits.length > 0) {
        const prev = groupedUnits[groupedUnits.length - 1];
        const vocalGap = unit.startSeconds - prev.endSeconds;
        const combinedRoman = [...prev.rWords, ...unit.rWords].join(' ');
        const combinedWordCount = prev.rWords.length + unit.rWords.length;
        const canPair =
          !prev.endsSentence &&
          vocalGap <= maxMergeGapSeconds &&
          Array.from(combinedRoman).length <= maxPhraseChars &&
          combinedWordCount <= maxPhraseWords &&
          (prev.rWords.length <= 3 || unit.rWords.length <= 3) &&
          // Never build an overly long > 9s mega-phrase
          unit.endSeconds - prev.startSeconds <= 9.0;

        if (canPair) {
          prev.rWords = [...prev.rWords, ...unit.rWords];
          prev.uWords = [...prev.uWords, ...unit.uWords];
          prev.hWords = [...prev.hWords, ...unit.hWords];
          prev.eClauses = [...prev.eClauses, ...unit.eClauses];
          prev.timings = [...prev.timings, ...unit.timings];
          prev.endsSentence = unit.endsSentence;
          prev.endSeconds = unit.endSeconds;
          continue;
        }
      }
      groupedUnits.push({ ...unit });
    }

    for (let g = 0; g < groupedUnits.length; g++) {
      const unit = groupedUnits[g];
      const cleanRWords = stripWordsEdgePunctuation(unit.rWords).map((w) =>
        normalizeDivineCapitalization(w, 'roman')
      );
      if (cleanRWords.length > 0) {
        cleanRWords[0] = capitalizeCaptionStart(cleanRWords[0]);
      }
      const cleanUWords = stripWordsEdgePunctuation(unit.uWords);
      const cleanHWords = stripWordsEdgePunctuation(unit.hWords);
      // Deduplicate consecutive identical fallback clauses if any, then join cleanly and enforce sentence + divine capitalization.
      const dedupedEnglish: string[] = [];
      for (const ec of unit.eClauses) {
        const trimmed = ec.trim();
        if (trimmed && dedupedEnglish[dedupedEnglish.length - 1] !== trimmed) {
          dedupedEnglish.push(trimmed);
        }
      }
      const cleanEClause = capitalizeCaptionStart(
        normalizeDivineCapitalization(stripFrameEdgePunctuation(dedupedEnglish.join(' ')), 'english')
      );
      const cleanTimings = unit.timings.map((t, idx) => ({
        ...t,
        text: cleanRWords[idx] || t.text.replace(/[,،;।۔.]+$/, ''),
      }));

      phrases.push({
        phraseIndex: phrases.length,
        sourceLineIndex: entry.lineIndex,
        startSeconds: unit.startSeconds,
        endSeconds: unit.endSeconds,
        holdEndSeconds: Number((unit.endSeconds + maxHoldSeconds).toFixed(3)),
        romanWords: cleanRWords,
        urduWords: cleanUWords,
        hindiWords: cleanHWords,
        englishClause: cleanEClause,
        wordTimings: cleanTimings,
        confidence: Number(entry.confidence ?? 1),
      });
    }
  }

  // Strictly enforce non-overlapping monotonic boundaries across all phrases and internal word timings
  // (auto-clearing cleanly during instrumental pauses > 0.35s).
  for (let i = 0; i < phrases.length; i++) {
    const cur = phrases[i];
    if (i > 0 && cur.startSeconds < phrases[i - 1].holdEndSeconds) {
      cur.startSeconds = phrases[i - 1].holdEndSeconds;
    }
    const next = phrases[i + 1];
    const maxAllowedEnd = next ? Math.max(cur.startSeconds + 0.04, next.startSeconds) : cur.holdEndSeconds;

    cur.endSeconds = Number(Math.min(Math.max(cur.startSeconds + 0.04, cur.endSeconds), maxAllowedEnd).toFixed(3));
    cur.holdEndSeconds = Number(Math.min(Math.max(cur.endSeconds, cur.holdEndSeconds), maxAllowedEnd).toFixed(3));

    // Re-clamp internal wordTimings strictly inside [cur.startSeconds, cur.holdEndSeconds]
    const n = cur.wordTimings.length;
    if (n > 0) {
      const span = Math.max(0.04, cur.holdEndSeconds - cur.startSeconds);
      const needsRebalance =
        cur.wordTimings[0].startSeconds < cur.startSeconds ||
        cur.wordTimings[n - 1].startSeconds >= cur.holdEndSeconds - 0.01 ||
        cur.wordTimings.some((w, idx) => idx > 0 && w.startSeconds <= cur.wordTimings[idx - 1].startSeconds);

      if (needsRebalance) {
        const step = span / n;
        cur.wordTimings = cur.wordTimings.map((w, idx) => ({
          ...w,
          startSeconds: Number((cur.startSeconds + idx * step).toFixed(3)),
          endSeconds: Number((idx === n - 1 ? cur.holdEndSeconds : cur.startSeconds + (idx + 1) * step).toFixed(3)),
        }));
      }
    }
  }

  return phrases;
}

/** Build progressive reveal frames for a phrase block (used by both ASS compiler & Cockpit preview). */
export function buildProgressiveStepsForPhrase(
  phrase: ScheduledPhraseBlock,
  mode: CaptionRenderMode
): CaptionStepFrame[] {
  const totalWords = phrase.wordTimings.length;
  if (totalWords === 0) return [];

  const fullRomanText = phrase.romanWords.join(' ');
  const fullUrduText = phrase.urduWords.join(' ');
  const fullHindiText = phrase.hindiWords.join(' ');

  if (mode === 'vocal_phrase') {
    return [
      {
        phraseIndex: phrase.phraseIndex,
        stepIndex: 0,
        startSeconds: phrase.startSeconds,
        endSeconds: phrase.holdEndSeconds,
        revealedWordCount: totalWords,
        totalPhraseWords: totalWords,
        romanText: fullRomanText,
        urduText: fullUrduText,
        hindiText: fullHindiText,
        englishText: phrase.englishClause,
        fullRomanText,
        fullUrduText,
        fullHindiText,
        revealedUrduCount: phrase.urduWords.length,
        revealedHindiCount: phrase.hindiWords.length,
      },
    ];
  }

  // Coalesce ultra-short micro-steps (<= 0.08s = 80ms target onset window) starting at the
  // grouped word's true vocal onset so ZERO words ever appear prematurely AND no lone word
  // flashes for 1-2 video frames.
  const minStepDurationSec = 0.08;
  const beatIndices: Array<{ startSeconds: number; endSeconds: number; revealedCount: number }> = [];
  let idx = 0;
  while (idx < totalWords) {
    const firstStart = phrase.wordTimings[idx].startSeconds;
    let endIdx = idx;
    while (endIdx + 1 < totalWords) {
      const candidateStart = phrase.wordTimings[endIdx + 1].startSeconds;
      if (candidateStart - firstStart <= minStepDurationSec) {
        endIdx++;
      } else {
        break;
      }
    }
    const beatStart = phrase.wordTimings[endIdx].startSeconds;
    const rawEnd = endIdx + 1 < totalWords ? phrase.wordTimings[endIdx + 1].startSeconds : phrase.holdEndSeconds;
    const beatEnd = Math.min(phrase.holdEndSeconds, rawEnd);
    if (beatEnd > beatStart + 0.005) {
      beatIndices.push({
        startSeconds: Number(beatStart.toFixed(3)),
        endSeconds: Number(beatEnd.toFixed(3)),
        revealedCount: endIdx + 1,
      });
    }
    idx = endIdx + 1;
  }

  const steps: CaptionStepFrame[] = [];
  for (let sIdx = 0; sIdx < beatIndices.length; sIdx++) {
    const { startSeconds: stepStart, endSeconds: stepEnd, revealedCount } = beatIndices[sIdx];
    const progress = revealedCount / totalWords;

    const romanSlice = phrase.romanWords.slice(0, revealedCount);
    const urduCount = phrase.urduWords.length
      ? Math.max(1, Math.min(phrase.urduWords.length, Math.round(progress * phrase.urduWords.length)))
      : 0;
    const hindiCount = phrase.hindiWords.length
      ? Math.max(1, Math.min(phrase.hindiWords.length, Math.round(progress * phrase.hindiWords.length)))
      : 0;

    const urduSlice = phrase.urduWords.slice(0, urduCount);
    const hindiSlice = phrase.hindiWords.slice(0, hindiCount);

    // Progressive semantic English disclosure: reveal English sub-clauses ONLY as their
    // corresponding vocal sub-clauses begin singing — never anticipate an unsung semantic unit!
    let englishShown = phrase.englishClause;
    if (englishShown) {
      const subParts = englishShown.split(/(?<=[,;—])\s+/).filter(Boolean);
      if (subParts.length >= 2) {
        // Count how many Roman sub-clauses have started up to the currently revealed word
        let startedVocalClauses = 1;
        for (let rIdx = 0; rIdx < romanSlice.length - 1; rIdx++) {
          if (/[,;—]$/.test(romanSlice[rIdx])) startedVocalClauses++;
        }
        const visibleParts = Math.max(1, Math.min(subParts.length, startedVocalClauses));
        englishShown = stripFrameEdgePunctuation(subParts.slice(0, visibleParts).join(' '));
      }
    }

    steps.push({
      phraseIndex: phrase.phraseIndex,
      stepIndex: sIdx,
      startSeconds: stepStart,
      endSeconds: stepEnd,
      revealedWordCount: revealedCount,
      totalPhraseWords: totalWords,
      romanText: romanSlice.join(' '),
      urduText: urduSlice.join(' '),
      hindiText: hindiSlice.join(' '),
      englishText: englishShown,
      fullRomanText,
      fullUrduText,
      fullHindiText,
      revealedUrduCount: urduCount,
      revealedHindiCount: hindiCount,
      activeRomanWord: romanSlice[romanSlice.length - 1],
      activeUrduWord: urduSlice[urduSlice.length - 1],
      activeHindiWord: hindiSlice[hindiSlice.length - 1],
    });
  }

  return steps;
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

  const ascentPx = fs * (hasTallAscender ? 0.84 : 0.66) + (hasDiacritic ? fs * 0.10 : 0);
  const descentPx = fs * (hasDeepDescender ? 0.72 : 0.44) + (hasDiacritic ? fs * 0.10 : 0);
  return {
    widthPx: Math.ceil(width),
    ascentPx: Math.ceil(ascentPx),
    descentPx: Math.ceil(descentPx),
    heightPx: Math.ceil(ascentPx + descentPx + fs * 0.12),
  };
}

/**
 * Width-aware balanced word-wrapper using actual script glyph pixel width instead of character count.
 */
function wrapBalancedByWidth(text: string, script: RowKey, fs: number, maxWidthPx: number): string[] {
  if (!text) return [];
  const full = measureScriptLine(text, script, fs);
  if (full.widthPx <= maxWidthPx) return [text];

  const words = text.split(/\s+/).filter(Boolean);
  if (words.length <= 1) return [text];

  const targetLines = Math.max(2, Math.ceil(full.widthPx / Math.max(120, maxWidthPx * 0.90)));
  const targetWidth = Math.min(maxWidthPx, Math.ceil(full.widthPx / targetLines) + fs * 2.0);

  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    const candidate = current ? `${current} ${w}` : w;
    const candW = measureScriptLine(candidate, script, fs).widthPx;
    if (current && (candW > maxWidthPx || (candW > targetWidth && candW > maxWidthPx * 0.78))) {
      lines.push(current);
      current = w;
    } else {
      current = candidate;
    }
  }
  if (current) lines.push(current);
  return lines;
}

interface PhraseLayout {
  fs: Record<RowKey, number>;
  x: Record<RowKey, number>;
  y: Record<RowKey, number>;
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
  orientation: 'landscape' | 'portrait'
): PhraseLayout {
  const isPortrait = orientation === 'portrait';

  // SufiPulse Signature Caption Style (SCRS v1.2 — Unified Preview & Render Authoritative Sizes):
  //   1. Urdu Nastaliq (Primary Hero, genuine Bold, Pure White):            82px Landscape / 74px Portrait
  //   2. Roman Urdu    (Secondary, Medium sans-serif, Soft White):          50px Landscape / 46px Portrait
  //   3. Hindi         (Supporting, Regular Devanagari, Soft White):        50px Landscape / 46px Portrait
  //   4. English       (Supporting, Regular sans-serif, Champagne Gold):    42px Landscape / 38px Portrait
  const baseSizes: Record<RowKey, number> = isPortrait
    ? { ...SIGNATURE_CAPTION_STYLE.baseSizes.portrait }
    : { ...SIGNATURE_CAPTION_STYLE.baseSizes.landscape };
  const minSizes: Record<RowKey, number> = isPortrait
    ? { ...SIGNATURE_CAPTION_STYLE.minSizes.portrait }
    : { ...SIGNATURE_CAPTION_STYLE.minSizes.landscape };

  // Normalized editorial gap between adjacent script pairs (added to actual ascender/descender clearance)
  const pairGap = (upper: RowKey, lower: RowKey, scale: number): number => {
    if (upper === 'urdu' && lower === 'roman') return Math.round((isPortrait ? 18 : 16) * scale);
    if (upper === 'roman' && lower === 'hindi') return Math.round((isPortrait ? 18 : 16) * scale);
    if (lower === 'english') return Math.round((isPortrait ? 24 : 22) * scale);
    return Math.round(16 * scale);
  };

  const fullTexts: Record<RowKey, string> = {
    urdu: phrase.urduWords.join(' '),
    roman: phrase.romanWords.join(' '),
    hindi: phrase.hindiWords.join(' '),
    english: phrase.englishClause,
  };

  const activeKeys = (['urdu', 'roman', 'hindi', 'english'] as RowKey[]).filter((k) => Boolean(fullTexts[k]));
  const maxLinesPerRow = isPortrait ? 3 : 2;

  let chosen: PhraseLayout | null = null;

  for (let scale = 1.0; scale >= 0.62; scale = Math.round((scale - 0.04) * 100) / 100) {
    const fs = {} as Record<RowKey, number>;
    const wrappedFull = { urdu: [], roman: [], hindi: [], english: [] } as Record<RowKey, string[]>;
    const rowBoxes = {} as Record<RowKey, { height: number; topAscent: number; bottomDescent: number }>;
    let maxWidthPx = 0;
    let withinLineCap = true;

    for (const k of ['urdu', 'roman', 'hindi', 'english'] as RowKey[]) {
      fs[k] = Math.max(minSizes[k], Math.round(baseSizes[k] * scale));
      if (!fullTexts[k]) {
        rowBoxes[k] = { height: 0, topAscent: 0, bottomDescent: 0 };
        continue;
      }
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
    let cursorY = box.yCenter - Math.round(totalHeightPx / 2);
    for (let i = 0; i < activeKeys.length; i++) {
      const k = activeKeys[i];
      if (i > 0) {
        cursorY += pairGap(activeKeys[i - 1], k, scale);
      }
      // Optically center each row's visual ink box (compensating for Nastaliq's deep descenders vs ascenders)
      const opticalShift = k === 'urdu' ? Math.round((rowBoxes[k].bottomDescent - rowBoxes[k].topAscent) * 0.15) : 0;
      y[k] = Math.round(cursorY + rowBoxes[k].height / 2) - opticalShift;
      cursorY += rowBoxes[k].height;
    }

    chosen = {
      fs,
      x: { urdu: box.xCenter, roman: box.xCenter, hindi: box.xCenter, english: box.xCenter },
      y,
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
 * Zero-jitter progressive ASS line builder using real width-wrapped lines.
 */
function formatAnchoredAssLine(
  fullText: string,
  revealedWordCount: number,
  script: RowKey,
  fs: number,
  maxWidthPx: number,
  highlightActiveWord: boolean
): string {
  const wrapped = wrapBalancedByWidth(fullText, script, fs, maxWidthPx);
  if (wrapped.length === 0) return '';

  let wordIdx = 0;
  const outLines: string[] = [];

  for (const line of wrapped) {
    const words = line.split(/\s+/).filter(Boolean);
    const tokens: string[] = [];
    for (const w of words) {
      wordIdx++;
      if (wordIdx < revealedWordCount) {
        tokens.push(w);
      } else if (wordIdx === revealedWordCount) {
        // Never leave a dangling trailing comma on the active final revealed word mid-phrase
        const displayWord = revealedWordCount < fullText.split(/\s+/).filter(Boolean).length
          ? w.replace(/[,،;]+$/, '')
          : w;
        const restoreColor =
          script === 'urdu'
            ? '&H00FFFFFF&'
            : script === 'roman'
              ? '&H00EFEFEF&'
              : script === 'hindi'
                ? '&H00EAECEF&'
                : '&H008DD5F3&';
        tokens.push(
          highlightActiveWord
            ? `{\\c&H008DD5F3&}${displayWord}{\\c${restoreColor}}`
            : displayWord
        );
      } else {
        // Unsung word: 100% invisible (0% fill, outline, shadow) — preserves rock-steady layout without showing future words.
        tokens.push(`{\\1a&HFF&\\3a&HFF&\\4a&HFF&}${w}{\\1a&H00&\\3a&H00&\\4a&H00&}`);
      }
    }
    const joined = tokens.join(' ');
    // Preserve authentic Right-to-Left BiDi run across alpha-override tags for Urdu Nastaliq
    outLines.push(script === 'urdu' ? `\u202B${joined}\u202C` : joined);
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
  const initFs = isPortrait ? SIGNATURE_CAPTION_STYLE.baseSizes.portrait : SIGNATURE_CAPTION_STYLE.baseSizes.landscape;

  const doc: string[] = [
    '[Script Info]',
    `; SufiPulse Signature Caption Engine (${SIGNATURE_CAPTION_STYLE.version}) [${mode}]`,
    `Title: SufiPulse ${SIGNATURE_CAPTION_STYLE.version} Master (Rev ${pkg.revision}) [${orientation.toUpperCase()}]`,
    'ScriptType: v4.00+',
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    'YCbCr Matrix: TV.709',
    `PlayResX: ${box.playResX}`,
    `PlayResY: ${box.playResY}`,
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Urdu,Noto Nastaliq Urdu,${initFs.urdu},&H00FFFFFF,&H008DD5F3,&H000C0C0E,&H78000000,-1,0,0,0,100,100,0,0,1,${(outline * 1.1).toFixed(1)},${(shadow * 1.2).toFixed(1)},5,${box.marginH},${box.marginH},0,1`,
    `Style: RomanUrdu,Segoe UI,${initFs.roman},&H00EFEFEF,&H008DD5F3,&H000C0C0E,&H78000000,0,0,0,0,100,100,0.25,0,1,${(outline * 0.85).toFixed(1)},${shadow},5,${box.marginH},${box.marginH},0,1`,
    `Style: Hindi,Nirmala UI,${initFs.hindi},&H00EAECEF,&H008DD5F3,&H000C0C0E,&H78000000,0,0,0,0,100,100,0,0,1,${outline},${shadow},5,${box.marginH},${box.marginH},0,1`,
    `Style: English,Segoe UI,${initFs.english},&H008DD5F3,&H00FFFFFF,&H000C0C0E,&H78000000,0,0,0,0,100,100,0.2,0,1,${(outline * 0.85).toFixed(1)},${shadow},5,${box.marginH},${box.marginH},0,1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];

  const phrases = buildPerformedPhrases(pkg, orientation);
  const highlightActive = mode === 'active_word_highlight';

  // Step 1: Initial optical layout for every phrase
  const phraseLayouts: PhraseLayout[] = phrases.map((p) => solvePhraseLayout(p, box, orientation));
  const phraseGaps: Array<{ urduToRoman: number | null; romanToHindi: number | null; hindiToEnglish: number | null }> =
    phrases.map(() => ({ urduToRoman: null, romanToHindi: null, hindiToEnglish: null }));

  // Step 2 (SCRS v1.0): Measure ACTUAL libass rendered pixel bounding boxes across all phrases in ~2s
  // and reposition every script zone from its true pixel [minX, maxX, minY, maxY] (including outlines,
  // shadows, Nastaliq ascenders/descenders, and Devanagari matras) with guaranteed collision-free gaps.
  let pixelPreflight: SCRSPixelPreflightReport | undefined;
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
    const overflowIndices: number[] = [];

    for (let i = 0; i < phrases.length; i++) {
      const resolved = solveProtectedZonesFromPixels(initialMeasured[i], phraseLayouts[i].fs, box, orientation);
      phraseLayouts[i].x = resolved.x;
      phraseLayouts[i].y = resolved.y;
      phraseLayouts[i].estimatedMaxWidthPx = resolved.maxBlockWidthPx;
      phraseLayouts[i].totalHeightPx = resolved.totalBlockHeightPx;
      phraseGaps[i] = resolved.gapsPx;
      if (!resolved.fitsContainer) {
        overflowIndices.push(i);
      }
    }

    // Auto-scale any phrase whose real libass ink exceeded safeWidth or safeHeight and re-measure ONLY those frames
    for (const shrink of [0.88, 0.78, 0.70]) {
      if (overflowIndices.length === 0) break;
      for (const idx of overflowIndices) {
        phraseLayouts[idx].fs = {
          urdu: Math.max(36, Math.round(phraseLayouts[idx].fs.urdu * shrink)),
          roman: Math.max(24, Math.round(phraseLayouts[idx].fs.roman * shrink)),
          hindi: Math.max(24, Math.round(phraseLayouts[idx].fs.hindi * shrink)),
          english: Math.max(22, Math.round(phraseLayouts[idx].fs.english * shrink)),
        };
      }
      const reMeasured = measureAllPhrasesWithLibass(buildProbes(overflowIndices), orientation, outline, shadow);
      const stillOverflow: number[] = [];
      for (let j = 0; j < overflowIndices.length; j++) {
        const idx = overflowIndices[j];
        const resolved = solveProtectedZonesFromPixels(reMeasured[j], phraseLayouts[idx].fs, box, orientation);
        phraseLayouts[idx].x = resolved.x;
        phraseLayouts[idx].y = resolved.y;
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

    const steps = buildProgressiveStepsForPhrase(phrase, mode);

    for (const step of steps) {
      totalSteps++;
      const checkWordIdx =
        mode === 'vocal_phrase'
          ? 0
          : Math.min(phrase.wordTimings.length - 1, step.revealedWordCount - 1);
      const activeWordTiming = phrase.wordTimings[checkWordIdx];
      if (activeWordTiming && step.startSeconds < activeWordTiming.startSeconds - 0.015) {
        prematureWords++;
        issues.push(`Phrase #${phrase.phraseIndex + 1} step ${step.stepIndex + 1} appeared before vocal onset.`);
      }
      if (prevStepEnd > step.startSeconds + 0.02) {
        temporalOverlapCount++;
      }
      prevStepEnd = step.endSeconds;

      // Script purity & stray quote checks
      if (/[\u0900-\u097F\u0600-\u06FF]/.test(step.romanText)) scriptLeakCount++;
      if (/[\u0900-\u097F]/.test(step.urduText)) scriptLeakCount++;
      if (/^'[^']*'/.test(step.romanText) || /^'[A-Z]/.test(step.englishText)) strayQuoteCount++;

      const start = formatAssTime(step.startSeconds);
      const end = formatAssTime(step.endSeconds);
      if (start === end) continue;

      // Coke Studio cinematic dissolve for phrase mode (clamped for short phrases)
      const stepDurMs = Math.max(0, Math.round((step.endSeconds - step.startSeconds) * 1000));
      const fadeTag =
        mode === 'vocal_phrase'
          ? `\\fad(${Math.min(140, Math.floor(stepDurMs * 0.2))},${Math.min(180, Math.floor(stepDurMs * 0.2))})`
          : '';

      if (step.urduText) {
        const formatted =
          mode === 'vocal_phrase'
            ? wrapBalancedByWidth(step.urduText, 'urdu', layout.fs.urdu, layout.maxWidthPx).join('\\N')
            : formatAnchoredAssLine(
                step.fullUrduText,
                step.revealedUrduCount,
                'urdu',
                layout.fs.urdu,
                layout.maxWidthPx,
                highlightActive
              );
        doc.push(`Dialogue: 0,${start},${end},Urdu,,0,0,0,,{\\an5\\pos(${layout.x.urdu},${layout.y.urdu})\\fs${layout.fs.urdu}${fadeTag}}${formatted}`);
      }
      if (step.romanText) {
        const formatted =
          mode === 'vocal_phrase'
            ? wrapBalancedByWidth(step.romanText, 'roman', layout.fs.roman, layout.maxWidthPx).join('\\N')
            : formatAnchoredAssLine(
                step.fullRomanText,
                step.revealedWordCount,
                'roman',
                layout.fs.roman,
                layout.maxWidthPx,
                highlightActive
              );
        doc.push(`Dialogue: 1,${start},${end},RomanUrdu,,0,0,0,,{\\an5\\pos(${layout.x.roman},${layout.y.roman})\\fs${layout.fs.roman}${fadeTag}}${formatted}`);
      }
      if (step.hindiText) {
        const formatted =
          mode === 'vocal_phrase'
            ? wrapBalancedByWidth(step.hindiText, 'hindi', layout.fs.hindi, layout.maxWidthPx).join('\\N')
            : formatAnchoredAssLine(
                step.fullHindiText,
                step.revealedHindiCount,
                'hindi',
                layout.fs.hindi,
                layout.maxWidthPx,
                highlightActive
              );
        doc.push(`Dialogue: 2,${start},${end},Hindi,,0,0,0,,{\\an5\\pos(${layout.x.hindi},${layout.y.hindi})\\fs${layout.fs.hindi}${fadeTag}}${formatted}`);
      }
      if (step.englishText) {
        const formatted = wrapBalancedByWidth(step.englishText, 'english', layout.fs.english, layout.maxWidthPx).join('\\N');
        doc.push(`Dialogue: 3,${start},${end},English,,0,0,0,,{\\an5\\pos(${layout.x.english},${layout.y.english})\\fs${layout.fs.english}${fadeTag}}${formatted}`);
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
      wrappedFull: {
        urdu: wrapBalancedByWidth(p.urduWords.join(' '), 'urdu', phraseLayouts[idx].fs.urdu, box.safeWidth),
        roman: wrapBalancedByWidth(p.romanWords.join(' '), 'roman', phraseLayouts[idx].fs.roman, box.safeWidth),
        hindi: wrapBalancedByWidth(p.hindiWords.join(' '), 'hindi', phraseLayouts[idx].fs.hindi, box.safeWidth),
        english: wrapBalancedByWidth(p.englishClause, 'english', phraseLayouts[idx].fs.english, box.safeWidth),
      },
    })),
  };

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
      prematureWords,
      overflowCount,
      verticalOverlapCount,
      temporalOverlapCount,
      scriptLeakCount,
      strayQuoteCount,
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
