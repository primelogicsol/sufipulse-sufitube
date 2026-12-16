/**
 * lib/hybrid-studio-integrity.ts
 *
 * Single Authoritative Synchronization, Multilingual Completeness, and Artifact Readiness Validator
 * for SufiPulse Hybrid Studio V1.0 (Subsystems HS-05, HS-06, HS-08, HS-12, HS-14, HS-15).
 *
 * Pure TypeScript module (zero Node `fs` imports) so identical validation rules govern:
 *  - Server production runner (`production-runner.ts`)
 *  - Auto-alignment cache & gate (`auto-align-runner.ts`)
 *  - Video master renderer (`master-video-service.ts`)
 *  - Subtitle & draft API routes (`subtitles/route.ts`, `drafts/[draftId]/route.ts`, `approve-final/route.ts`)
 *  - Client Production Cockpit UI (`app/admin/pipeline/[draftId]/page.tsx`, `ProgressiveCaptionPreview.tsx`)
 */

import { hasProhibitedTrailingPunctuation } from '@/lib/transliteration';
import {
  computeMultilingualLinesFingerprint,
  validateDevanagariTrack,
  validateEnglishTrack,
  validateFourTrackSemanticAndPhoneticFidelity,
  validateRomanUrduTrack,
  validateUrduTrack,
} from '@/lib/language-script-intelligence';
import { computeDraftDependencyFingerprints } from './hybrid-studio-dependencies';
import type {
  TimestampStructuralDefect,
  TimestampStructuralIntegrityReport,
} from '@/server/types/pipeline-draft';

export const MASTER_FORMAT_KEYS = [
  'lyric_master_landscape',
  'clean_cinematic_landscape',
  'lyric_master_portrait',
  'clean_cinematic_portrait',
] as const;

export type MasterFormatKey = (typeof MASTER_FORMAT_KEYS)[number];

export type MasterFormatBadgeStatus =
  | 'READY'
  | 'CAPTION UPDATE'
  | 'SYNC INCOMPLETE'
  | 'STALE REVISION'
  | 'UNVERIFIED'
  | 'NOT RENDERED';

export interface VocalSynchronizationValidation {
  /** True only when EVERY vocal line has valid word-level timestamps, SHA matches master audio, and all 4 languages are complete. */
  valid: boolean;
  /** True only when 100% of non-direction vocal lines have valid, monotonic word-level timestamps within line & audio bounds. */
  wordSyncComplete: boolean;
  /** True when alignedToMasterSha256 matches masterAudio.sha256 (or no SHA recorded yet on legacy timeline). */
  shaMatchesAudio: boolean;
  /** True when 100% of vocal lines have non-empty Urdu Nastaliq, Roman Urdu, Devanagari, and English tracks. */
  multilingualComplete: boolean;
  /** True when zero vocal tracks end with prohibited trailing caption punctuation. */
  punctuationClean: boolean;
  totalVocalLines: number;
  alignedLineCount: number;
  totalWords: number;
  missingWordLineIndices: number[];
  invalidTimingLineIndices: number[];
  /** Mandatory 4th Synchronization Gate (Section 16): Timestamp Structural Integrity report */
  structuralIntegrity: TimestampStructuralIntegrityReport;
  missingLanguageCounts: {
    urdu: number;
    roman: number;
    devanagari: number;
    english: number;
  };
  trailingPunctuationCount: number;
  code:
    | 'OK'
    | 'NO_MASTER_AUDIO'
    | 'TIMELINE_EMPTY'
    | 'AUDIO_SHA_MISMATCH'
    | 'PARTIAL_OR_MISSING_WORD_SYNC'
    | 'INVALID_TIMING_BOUNDS'
    | 'INCOMPLETE_MULTILINGUAL_TRACKS';
  reason: string | null;
}

export interface MasterFormatDiskFact {
  exists: boolean;
  sizeBytes: number;
  sha256Matches?: boolean;
  captionValidationPassed?: boolean;
  requiredSubtitlesExist?: boolean;
}

export interface MasterFormatReadiness {
  formatKey: MasterFormatKey;
  ready: boolean;
  status: MasterFormatBadgeStatus;
  reasons: string[];
}

export interface DraftIntegritySummary {
  evaluatedAt: string;
  storageRevision: number;
  sync: VocalSynchronizationValidation;
  formats: Record<MasterFormatKey, MasterFormatReadiness>;
  allFourMastersReady: boolean;
}

function isPlaceholderTranslation(text: string): boolean {
  const t = text.trim();
  if (!t) return true;
  return /\(translating|\bpending translation\b/i.test(t);
}

/**
 * Section 16 — Mandatory Fourth Synchronization Gate: TIMESTAMP STRUCTURAL INTEGRITY.
 *
 * Validates EVERY lyric line and EVERY word timestamp across all 11 structural invariants:
 *  1. Valid start & end timestamps
 *  2. Positive duration
 *  3. Chronological ordering
 *  4. Master duration boundaries
 *  5. Correct line containment
 *  6. Monotonic word sequence
 *  7. Valid source-to-master mapping
 *  8. Absence of unintended cue overlaps
 *  9. Correct handling of instrumental intervals (intentional silence gaps)
 * 10. Correct handling of removed audio regions
 * 11. Correct handling of crossfade boundaries
 *
 * Never silently clamps invalid timestamps to declare synchronization successful.
 */
export function validateTimestampStructuralIntegrity(draft: any): TimestampStructuralIntegrityReport {
  const rawLines: any[] = Array.isArray(draft?.masterTimeline?.lines) ? draft.masterTimeline.lines : [];
  const vocalLines = rawLines.filter(
    (l) => l && !l.isProductionDirection && String(l.text || '').trim().length > 0
  );
  const audioDur = Number(
    draft?.masterAudio?.durationSeconds || draft?.masterTimeline?.durationSeconds || 0
  );
  const variants: Record<string, any> = draft?.variants || {};
  const enabledSegments: any[] = (draft?.assembly?.segments || []).filter((s: any) => s && s.enabled);
  const removedRegions: any[] = draft?.assembly?.removedRegions || [];

  // Build intentional-silence intervals & crossfade zones on the master timeline from enabled EDL segments
  const silenceWindows: Array<{ start: number; end: number }> = [];
  const crossfadeZones: Array<{ start: number; end: number }> = [];
  const hardBoundaryPoints: number[] = [];

  for (let sIdx = 0; sIdx < enabledSegments.length; sIdx++) {
    const seg = enabledSegments[sIdx];
    const v = variants[seg.sourceVariantId];
    const segLen = Math.max(0, Number(seg.sourceOutSeconds || v?.durationSeconds || 0) - Number(seg.sourceInSeconds || 0));
    const segStart = Number(seg.destinationStartSeconds || 0);
    const segEnd = segStart + segLen;

    if (sIdx > 0) {
      const prevSeg = enabledSegments[sIdx - 1];
      const prevV = variants[prevSeg.sourceVariantId];
      const prevEnd =
        Number(prevSeg.destinationStartSeconds || 0) +
        Math.max(0, Number(prevSeg.sourceOutSeconds || prevV?.durationSeconds || 0) - Number(prevSeg.sourceInSeconds || 0));

      if (seg.transition?.type === 'intentional_silence' && segStart > prevEnd + 0.04) {
        silenceWindows.push({ start: prevEnd + 0.02, end: segStart - 0.02 });
      } else if (seg.transition?.type === 'crossfade') {
        const xf = Number(seg.transition?.durationSeconds || 0.5);
        crossfadeZones.push({ start: segStart, end: segStart + xf });
      } else {
        hardBoundaryPoints.push(segStart);
      }
    }

    const silAfter = Number(seg.intentionalSilenceAfterSeconds || 0);
    if (silAfter >= 0.05) {
      silenceWindows.push({ start: segEnd + 0.02, end: segEnd + silAfter - 0.02 });
    }
  }

  // Include explicit Vocal Onset Instrumental Introduction (`[0 .. firstVocalOnsetSeconds]`)
  // and any administrator-overridden Instrumental Bridges / Endings in Gate 04 silenceWindows!
  const onsetCfg = draft?.vocalOnsetConfig || draft?.masterTimeline?.vocalOnsetConfig;
  if (onsetCfg && Number(onsetCfg.firstVocalOnsetSeconds || 0) >= 0.15) {
    silenceWindows.push({
      start: 0,
      end: Number(onsetCfg.firstVocalOnsetSeconds) - 0.03,
    });
  }
  if (Array.isArray(onsetCfg?.instrumentalIntervals)) {
    for (const iv of onsetCfg.instrumentalIntervals) {
      if (
        iv &&
        iv.source === 'admin_override' &&
        (iv.kind === 'bridge' || iv.kind === 'ending') &&
        Number(iv.endSeconds) > Number(iv.startSeconds) + 0.15
      ) {
        silenceWindows.push({
          start: Number(iv.startSeconds) + 0.03,
          end: Number(iv.endSeconds) - 0.03,
        });
      }
    }
  }

  const defects: TimestampStructuralDefect[] = [];
  const invalidLineSet = new Set<number>();
  let checkedWordCount = 0;
  let invalidWordCount = 0;
  let overlapCount = 0;
  let outOfBoundsCount = 0;
  let nonMonotonicCount = 0;
  let removedRegionClashCount = 0;
  let crossfadeClashCount = 0;

  let prevLineStart = -1;
  let prevLineEnd = -1;

  for (let i = 0; i < vocalLines.length; i++) {
    const l = vocalLines[i];
    const lineNum = Number(l.vocalIndex || i + 1);
    const lStart = Number(l.startSeconds);
    const lEnd = Number(l.endSeconds);
    const words: any[] = Array.isArray(l.words) ? l.words : [];

    const recordDefect = (defect: TimestampStructuralDefect) => {
      invalidLineSet.add(lineNum);
      if (defects.length < 160) {
        defects.push(defect);
      }
    };

    // 1. Valid start & end timestamps
    if (!Number.isFinite(lStart) || !Number.isFinite(lEnd) || lStart < 0) {
      recordDefect({
        lineNumber: lineNum,
        code: 'INVALID_START_END',
        message: `Line #${lineNum} has invalid start/end timestamps (${l.startSeconds}..${l.endSeconds}).`,
        startSeconds: lStart,
        endSeconds: lEnd,
      });
      continue;
    }

    // 2. Positive & physically realizable vocal line duration (rejects collapsed 20-80ms multi-word tail interpolations!)
    const minPhysicalLineSpan = words.length >= 3 ? Math.max(0.11, words.length * 0.022) : 0.02;
    if (lEnd <= lStart + minPhysicalLineSpan) {
      recordDefect({
        lineNumber: lineNum,
        code: 'NON_POSITIVE_DURATION',
        message: `Line #${lineNum} has collapsed/non-positive duration (${(lEnd - lStart).toFixed(3)}s for ${Math.max(1, words.length)} words; ${lStart.toFixed(3)}s..${lEnd.toFixed(3)}s).`,
        startSeconds: lStart,
        endSeconds: lEnd,
      });
    }

    // 3. Chronological ordering
    if (prevLineStart >= 0 && lStart < prevLineStart - 0.03) {
      nonMonotonicCount++;
      recordDefect({
        lineNumber: lineNum,
        code: 'NON_CHRONOLOGICAL_LINE_ORDER',
        message: `Line #${lineNum} starts at ${lStart.toFixed(3)}s before previous line start (${prevLineStart.toFixed(3)}s).`,
        startSeconds: lStart,
        endSeconds: lEnd,
      });
    }

    // 4. Master duration boundaries
    if (audioDur > 0 && lEnd > audioDur + 0.25) {
      outOfBoundsCount++;
      recordDefect({
        lineNumber: lineNum,
        code: 'EXCEEDS_MASTER_DURATION',
        message: `Line #${lineNum} end (${lEnd.toFixed(3)}s) exceeds master audio duration (${audioDur.toFixed(3)}s).`,
        startSeconds: lStart,
        endSeconds: lEnd,
      });
    }

    // 8. Absence of unintended cue overlaps (allow minor 160ms legato breath overlap or deliberate crossfade seam <= 0.85s)
    if (prevLineEnd >= 0 && lStart < prevLineEnd - 0.16) {
      const inCrossfadeZone = crossfadeZones.some(
        (z) => lStart >= z.start - 0.15 && lStart <= z.end + 0.15 && prevLineEnd - lStart <= 0.85
      );
      if (!inCrossfadeZone) {
        overlapCount++;
        recordDefect({
          lineNumber: lineNum,
          code: 'UNINTENDED_CUE_OVERLAP',
          message: `Line #${lineNum} (${lStart.toFixed(3)}s) overlaps previous cue end (${prevLineEnd.toFixed(3)}s) by ${(prevLineEnd - lStart).toFixed(3)}s.`,
          startSeconds: lStart,
          endSeconds: lEnd,
        });
      }
    }

    // 9. Instrumental / intentional-silence interval intrusion
    for (const sw of silenceWindows) {
      const ov = Math.min(lEnd, sw.end) - Math.max(lStart, sw.start);
      if (ov > 0.12 && (ov >= (lEnd - lStart) * 0.5 || (sw.start === 0 && lStart < sw.end))) {
        recordDefect({
          lineNumber: lineNum,
          code: 'INSTRUMENTAL_INTERVAL_INTRUSION',
          message: `Line #${lineNum} falls inside an intentional silence / instrumental gap (${sw.start.toFixed(2)}s..${sw.end.toFixed(2)}s).`,
          startSeconds: lStart,
          endSeconds: lEnd,
        });
      }
    }

    // 7 & 10. Source-to-master mapping & removed audio region check
    if (l.sourceVariantId && Object.keys(variants).length > 0 && l.sourceVariantId !== 'primary') {
      const srcVar = variants[l.sourceVariantId];
      if (!srcVar) {
        recordDefect({
          lineNumber: lineNum,
          code: 'INVALID_SOURCE_TO_MASTER_MAPPING',
          message: `Line #${lineNum} references non-existent sourceVariantId "${l.sourceVariantId}".`,
          startSeconds: lStart,
          endSeconds: lEnd,
        });
      } else if (removedRegions.length > 0 && words.length > 0) {
        const srcStart = Number(words[0]?.sourceStartSeconds);
        const srcEnd = Number(words[words.length - 1]?.sourceEndSeconds);
        if (Number.isFinite(srcStart) && Number.isFinite(srcEnd) && srcEnd > srcStart) {
          // Verify line's source span is actually retained in at least one enabled segment for this variant!
          const retainedByEnabledSeg = enabledSegments.some((s: any) => {
            if (s.sourceVariantId !== l.sourceVariantId) return false;
            const sIn = Number(s.sourceInSeconds || 0);
            const sOut = Number(s.sourceOutSeconds || srcVar.durationSeconds || 0);
            const ov = Math.min(srcEnd, sOut) - Math.max(srcStart, sIn);
            return ov >= (srcEnd - srcStart) * 0.45;
          });
          const insideRemovedRegion = removedRegions.some((r: any) => {
            if (r.sourceVariantId !== l.sourceVariantId) return false;
            const ov = Math.min(srcEnd, Number(r.sourceOutSeconds)) - Math.max(srcStart, Number(r.sourceInSeconds));
            return ov >= (srcEnd - srcStart) * 0.55;
          });
          if (insideRemovedRegion && !retainedByEnabledSeg) {
            removedRegionClashCount++;
            recordDefect({
              lineNumber: lineNum,
              code: 'REMOVED_AUDIO_REGION_INTRUSION',
              message: `Line #${lineNum} maps to removed source region [${srcStart.toFixed(2)}s..${srcEnd.toFixed(2)}s] of "${srcVar.label}".`,
              startSeconds: lStart,
              endSeconds: lEnd,
            });
          }
        }
      }
    }

    // 5, 6, 11. Word-level checks
    if (words.length === 0) {
      recordDefect({
        lineNumber: lineNum,
        code: 'MISSING_WORD_TIMESTAMPS',
        message: `Line #${lineNum} lacks word-level timestamps.`,
        startSeconds: lStart,
        endSeconds: lEnd,
      });
    } else {
      let prevWordStart = -1;
      let prevWordEnd = -1;
      for (let wIdx = 0; wIdx < words.length; wIdx++) {
        checkedWordCount++;
        const w = words[wIdx];
        const ws = Number(w?.startSeconds);
        const we = Number(w?.endSeconds);

        if (!w || !String(w.text || '').trim() || !Number.isFinite(ws) || !Number.isFinite(we) || ws < 0) {
          invalidWordCount++;
          recordDefect({
            lineNumber: lineNum,
            wordIndex: wIdx,
            code: 'INVALID_START_END',
            message: `Line #${lineNum} word #${wIdx + 1} has invalid start/end timestamps.`,
            startSeconds: ws,
            endSeconds: we,
          });
          break;
        }
        if (we <= ws + 0.004) {
          invalidWordCount++;
          recordDefect({
            lineNumber: lineNum,
            wordIndex: wIdx,
            code: 'NON_POSITIVE_DURATION',
            message: `Line #${lineNum} word #${wIdx + 1} ("${w.text}") has collapsed/non-positive duration (${ws.toFixed(3)}s..${we.toFixed(3)}s).`,
            startSeconds: ws,
            endSeconds: we,
          });
          break;
        }
        if (ws < lStart - 0.15 || we > lEnd + 0.25) {
          invalidWordCount++;
          outOfBoundsCount++;
          recordDefect({
            lineNumber: lineNum,
            wordIndex: wIdx,
            code: 'WORD_OUTSIDE_LINE_BOUNDS',
            message: `Line #${lineNum} word #${wIdx + 1} ("${w.text}", ${ws.toFixed(2)}s..${we.toFixed(2)}s) falls outside line bounds (${lStart.toFixed(2)}s..${lEnd.toFixed(2)}s).`,
            startSeconds: ws,
            endSeconds: we,
          });
          break;
        }
        if (audioDur > 0 && we > audioDur + 0.25) {
          invalidWordCount++;
          outOfBoundsCount++;
          recordDefect({
            lineNumber: lineNum,
            wordIndex: wIdx,
            code: 'EXCEEDS_MASTER_DURATION',
            message: `Line #${lineNum} word #${wIdx + 1} ("${w.text}", end ${we.toFixed(2)}s) exceeds master duration (${audioDur.toFixed(2)}s).`,
            startSeconds: ws,
            endSeconds: we,
          });
          break;
        }
        // Allow 100ms compound-word onset jitter ONLY when word end advances strictly monotonically (`we > prevWordEnd + 0.02`)
        const compoundJitterOk = ws >= prevWordStart - 0.11 && we > prevWordEnd + 0.02;
        if (!compoundJitterOk && ((prevWordStart >= 0 && ws < prevWordStart - 0.015) || (prevWordEnd >= 0 && ws < prevWordEnd - 0.08))) {
          invalidWordCount++;
          nonMonotonicCount++;
          recordDefect({
            lineNumber: lineNum,
            wordIndex: wIdx,
            code: 'NON_MONOTONIC_WORD_SEQUENCE',
            message: `Line #${lineNum} word #${wIdx + 1} ("${w.text}") violates monotonic word sequence (${ws.toFixed(3)}s after ${prevWordEnd.toFixed(3)}s).`,
            startSeconds: ws,
            endSeconds: we,
          });
          break;
        }

        // 11. Hard segment splice cutting directly through a single word (>40ms on both sides of a non-crossfade seam)
        const cutMidWord = hardBoundaryPoints.some((bp) => ws < bp - 0.04 && we > bp + 0.04);
        if (cutMidWord && enabledSegments.length > 1) {
          // Only flag if line actually claims different source mapping across boundary without split
          const srcVar = w.sourceVariantId ? variants[w.sourceVariantId] : null;
          if (srcVar && Number(w.sourceEndSeconds) > srcVar.durationSeconds + 0.2) {
            crossfadeClashCount++;
            invalidWordCount++;
            recordDefect({
              lineNumber: lineNum,
              wordIndex: wIdx,
              code: 'CROSSFADE_BOUNDARY_CONFLICT',
              message: `Line #${lineNum} word #${wIdx + 1} ("${w.text}") crosses segment boundary with invalid source mapping.`,
              startSeconds: ws,
              endSeconds: we,
            });
            break;
          }
        }

        prevWordStart = ws;
        prevWordEnd = we;
      }
    }

    prevLineStart = lStart;
    prevLineEnd = lEnd;
  }

  // Check if alignment telemetry or live canonicalLyrics report unaligned trailing canonical lines
  // (Always prefer the live `draft.canonicalLyrics.text` vocal line count when present so operator edits
  // in Canonical Lyrics Reconciliation are never blocked by a stale `qualityGates.expectedLineCount`!)
  const canonicalRawText = String(draft?.canonicalLyrics?.text || '').trim();
  const liveCanonicalCount = canonicalRawText
    ? canonicalRawText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(
          (t) =>
            Boolean(t) &&
            !t.startsWith('#') &&
            !/^\[.*\]$/.test(t) &&
            !/^\*\*\[(.*)\]\*\*$/.test(t) &&
            !/^\*\*(.*):\*\*$/.test(t) &&
            !/^(?:\*\*)?\(\s*(?:intro|outro|verse|chorus|pre-chorus|hook|bridge|interlude|refrain|solo|instrumental|आग़ाज़|आगाज़|तराना|मुखड़ा|अंतरा|बंद|उरूज|दरमियान|अहद|इख़्तिताम|इख्तिताम|आख़िरी|आखिरी|पुल|آغاز|ترانہ|مکھڑا|بند|عروج|درمیان|عہد|اختتام|آخری)(?:\s+[^)]*)?\s*\)(?:\*\*)?$/i.test(
              t
            )
        ).length
    : 0;
  const hasQualityGates = Boolean(draft?.alignmentStatus?.qualityGates);
  const expectedFromGates =
    hasQualityGates && liveCanonicalCount > 0
      ? liveCanonicalCount
      : Number(draft?.alignmentStatus?.qualityGates?.expectedLineCount || 0);
  const excludedSet = new Set<number>(draft?.excludedCanonicalVocalIndices || []);
  const effectiveExpectedCount = Math.max(0, expectedFromGates - excludedSet.size);
  if (effectiveExpectedCount > vocalLines.length && vocalLines.length > 0) {
    for (let missingNum = vocalLines.length + 1; missingNum <= effectiveExpectedCount; missingNum++) {
      invalidLineSet.add(missingNum);
      if (defects.length < 160) {
        defects.push({
          lineNumber: missingNum,
          code: 'MISSING_WORD_TIMESTAMPS',
          message: `Canonical vocal line #${missingNum} has no synchronized audio timestamps in the current recording (unperformed / missing part).`,
        });
      }
    }
  }

  const invalidLineNumbers = Array.from(invalidLineSet).sort((a, b) => a - b);
  const totalCheckedLines = Math.max(vocalLines.length, effectiveExpectedCount);
  const validLineCount = Math.max(0, totalCheckedLines - invalidLineNumbers.length);

  return {
    passed: totalCheckedLines > 0 && invalidLineNumbers.length === 0,
    checkedLineCount: totalCheckedLines,
    validLineCount,
    invalidLineCount: invalidLineNumbers.length,
    checkedWordCount,
    invalidWordCount,
    overlapCount,
    outOfBoundsCount,
    nonMonotonicCount,
    removedRegionClashCount,
    crossfadeClashCount,
    firstInvalidLineNumber: invalidLineNumbers.length > 0 ? invalidLineNumbers[0] : null,
    invalidLineNumbers,
    defects,
  };
}
/**
 * Authoritative vocal & word-level synchronization validator (Critical 02 — HS-05 / HS-06 & Section 16 Gate 04).
 * Rejects partial word-level sync and enforces 11-point Timestamp Structural Integrity.
 */
export function validateDraftVocalSynchronization(draft: any): VocalSynchronizationValidation {
  const emptyCounts = { urdu: 0, roman: 0, devanagari: 0, english: 0 };
  const emptyStructural = validateTimestampStructuralIntegrity(draft);
  if (!draft?.masterAudio?.filePath) {
    return {
      valid: false,
      wordSyncComplete: false,
      shaMatchesAudio: false,
      multilingualComplete: false,
      punctuationClean: true,
      totalVocalLines: 0,
      alignedLineCount: 0,
      totalWords: 0,
      missingWordLineIndices: [],
      invalidTimingLineIndices: [],
      structuralIntegrity: emptyStructural,
      missingLanguageCounts: emptyCounts,
      trailingPunctuationCount: 0,
      code: 'NO_MASTER_AUDIO',
      reason: 'Master WAV audio is missing.',
    };
  }

  const rawLines: any[] = Array.isArray(draft?.masterTimeline?.lines) ? draft.masterTimeline.lines : [];
  const vocalLines = rawLines.filter((l) => l && !l.isProductionDirection && String(l.text || '').trim().length > 0);

  if (vocalLines.length === 0) {
    return {
      valid: false,
      wordSyncComplete: false,
      shaMatchesAudio: true,
      multilingualComplete: false,
      punctuationClean: true,
      totalVocalLines: 0,
      alignedLineCount: 0,
      totalWords: 0,
      missingWordLineIndices: [],
      invalidTimingLineIndices: [],
      structuralIntegrity: emptyStructural,
      missingLanguageCounts: emptyCounts,
      trailingPunctuationCount: 0,
      code: 'TIMELINE_EMPTY',
      reason: 'Master timeline contains zero vocal lyric lines.',
    };
  }

  const alignedSha = draft?.masterTimeline?.alignedToMasterSha256;
  const masterSha = draft?.masterAudio?.sha256;
  const shaMatchesAudio = Boolean(!alignedSha || !masterSha || alignedSha === masterSha);

  const audioDur = Number(draft?.masterAudio?.durationSeconds || 0);
  const missingWordLineIndices: number[] = [];
  const invalidTimingLineIndices: number[] = [];
  const missingLanguageCounts = { urdu: 0, roman: 0, devanagari: 0, english: 0 };
  let alignedLineCount = 0;
  let totalWords = 0;
  let trailingPunctuationCount = 0;
  let prevLineStart = -1;

  for (let i = 0; i < vocalLines.length; i++) {
    const l = vocalLines[i];
    const vocalNum = Number(l.vocalIndex || i + 1);
    const lStart = Number(l.startSeconds);
    const lEnd = Number(l.endSeconds);
    const words: any[] = Array.isArray(l.words) ? l.words : [];

    // 1. Line timing bounds & monotonicity
    const lineBoundsValid =
      Number.isFinite(lStart) &&
      Number.isFinite(lEnd) &&
      lStart >= 0 &&
      lEnd > lStart &&
      lStart >= prevLineStart - 0.05 &&
      (audioDur <= 0 || lEnd <= audioDur + 1.0);
    if (Number.isFinite(lStart)) prevLineStart = lStart;

    // 2. Complete word-level timestamp verification for this line (matches approve-final boundary invariants)
    if (words.length === 0) {
      missingWordLineIndices.push(vocalNum);
    } else {
      let wordsValid = true;
      for (const w of words) {
        const ws = Number(w?.startSeconds);
        const we = Number(w?.endSeconds);
        if (
          !w ||
          !String(w.text || '').trim() ||
          !Number.isFinite(ws) ||
          !Number.isFinite(we) ||
          we <= ws ||
          ws < lStart - 0.15 ||
          we > lEnd + 0.25
        ) {
          wordsValid = false;
          break;
        }
      }
      if (!lineBoundsValid || !wordsValid) {
        invalidTimingLineIndices.push(vocalNum);
      } else {
        alignedLineCount++;
        totalWords += words.length;
      }
    }

    if (!lineBoundsValid && words.length === 0) {
      invalidTimingLineIndices.push(vocalNum);
    }

    // 3. 4-Language completeness, script-purity, cross-script phonetic fidelity & semantic-anchor check
    // STRICT NO-FALLBACK INVARIANT: Never substitute `l.text` for any missing track field!
    const ur = String(l.urduNastaliq || '').trim();
    const rom = String(l.romanUrdu || '').trim();
    const rawText = String(l.text || '').trim();
    const deva = String(l.devanagariUrdu || '').trim();
    const en = String(l.englishTranslation || '').trim();

    if (!validateUrduTrack(ur).valid) missingLanguageCounts.urdu++;
    if (!validateRomanUrduTrack(rom).valid) missingLanguageCounts.roman++;
    if (!validateDevanagariTrack(deva).valid) missingLanguageCounts.devanagari++;
    if (isPlaceholderTranslation(en) || !validateEnglishTrack(en, rom).valid) missingLanguageCounts.english++;

    // Beyond script purity: reject grammatically pure Urdu/Devanagari/English lines with unrelated meanings!
    if (ur && rom && deva && en) {
      const fidelity = validateFourTrackSemanticAndPhoneticFidelity({
        sourceText: rawText,
        urduNastaliq: ur,
        romanUrdu: rom,
        devanagariUrdu: deva,
        englishTranslation: en,
      });
      if (!fidelity.phoneticallyAligned) {
        if (missingLanguageCounts.urdu === 0) missingLanguageCounts.urdu++;
        if (missingLanguageCounts.devanagari === 0) missingLanguageCounts.devanagari++;
      }
      if (!fidelity.semanticallyAligned && missingLanguageCounts.english === 0) {
        missingLanguageCounts.english++;
      }
    }

    for (const trackVal of [ur, rom, deva, en]) {
      if (trackVal && hasProhibitedTrailingPunctuation(trackVal)) {
        trailingPunctuationCount++;
      }
    }
  }

  // Merge 11-point Gate 04 Timestamp Structural Integrity invalid lines so zero structural defects can slip past!
  for (const badLineNum of emptyStructural.invalidLineNumbers) {
    if (!missingWordLineIndices.includes(badLineNum) && !invalidTimingLineIndices.includes(badLineNum)) {
      invalidTimingLineIndices.push(badLineNum);
    }
  }
  invalidTimingLineIndices.sort((a, b) => a - b);
  alignedLineCount = Math.max(
    0,
    vocalLines.length - new Set([...missingWordLineIndices, ...invalidTimingLineIndices]).size
  );

  const wordSyncComplete =
    emptyStructural.passed &&
    alignedLineCount === vocalLines.length &&
    missingWordLineIndices.length === 0 &&
    invalidTimingLineIndices.length === 0 &&
    totalWords >= vocalLines.length;

  const multilingualComplete =
    missingLanguageCounts.urdu === 0 &&
    missingLanguageCounts.roman === 0 &&
    missingLanguageCounts.devanagari === 0 &&
    missingLanguageCounts.english === 0;

  let code: VocalSynchronizationValidation['code'] = 'OK';
  let reason: string | null = null;

  if (!shaMatchesAudio) {
    code = 'AUDIO_SHA_MISMATCH';
    reason = 'Timeline alignment SHA-256 does not match the current Master WAV.';
  } else if (missingWordLineIndices.length > 0) {
    code = 'PARTIAL_OR_MISSING_WORD_SYNC';
    reason = `${missingWordLineIndices.length}/${vocalLines.length} vocal line(s) lack verified word timestamps (first missing: line #${missingWordLineIndices[0]}).`;
  } else if (invalidTimingLineIndices.length > 0) {
    code = 'INVALID_TIMING_BOUNDS';
    reason = `${invalidTimingLineIndices.length} vocal line(s) have out-of-bounds or non-monotonic word timestamps (first invalid: line #${invalidTimingLineIndices[0]}).`;
  } else if (!multilingualComplete) {
    code = 'INCOMPLETE_MULTILINGUAL_TRACKS';
    reason = `Incomplete language tracks (missing — Urdu: ${missingLanguageCounts.urdu}, Roman: ${missingLanguageCounts.roman}, Devanagari: ${missingLanguageCounts.devanagari}, English: ${missingLanguageCounts.english}).`;
  }

  const valid = wordSyncComplete && shaMatchesAudio && multilingualComplete;

  return {
    valid,
    wordSyncComplete,
    shaMatchesAudio,
    multilingualComplete,
    punctuationClean: trailingPunctuationCount === 0,
    totalVocalLines: vocalLines.length,
    alignedLineCount,
    totalWords,
    missingWordLineIndices,
    invalidTimingLineIndices,
    structuralIntegrity: emptyStructural,
    missingLanguageCounts,
    trailingPunctuationCount,
    code,
    reason,
  };
}

/**
 * Verify whether the complete 4-language lyric package has current human editorial approval
 * matching the exact text of all vocal lines (or is a locked pre-existing completed 4/4 master draft).
 */
export function evaluateMultilingualEditorialApproval(draft: any): {
  approved: boolean;
  currentFingerprint: string;
  approvedFingerprint: string | null;
  status: 'approved' | 'pending' | 'stale_after_edit' | 'historical_locked';
  reason: string | null;
} {
  const lines = draft?.masterTimeline?.lines || [];
  const currentFingerprint = computeMultilingualLinesFingerprint(lines);
  const rec = draft?.multilingualApproval;

  if (rec?.status === 'approved' && rec.approvedLinesFingerprint === currentFingerprint) {
    return {
      approved: true,
      currentFingerprint,
      approvedFingerprint: rec.approvedLinesFingerprint,
      status: 'approved',
      reason: null,
    };
  }

  // Preserve historical pre-gate drafts that already have all 4 verified video masters rendered without stale captions
  const fmts = draft?.video?.formats || {};
  const hasAllFourHistoricalMasters =
    !rec &&
    MASTER_FORMAT_KEYS.every((k) => Boolean(fmts[k]?.outputPath && fmts[k]?.verified && !fmts[k]?.subtitlesStale));
  if (hasAllFourHistoricalMasters) {
    return {
      approved: true,
      currentFingerprint,
      approvedFingerprint: currentFingerprint,
      status: 'historical_locked',
      reason: null,
    };
  }

  if (rec?.status === 'approved' && rec.approvedLinesFingerprint && rec.approvedLinesFingerprint !== currentFingerprint) {
    return {
      approved: false,
      currentFingerprint,
      approvedFingerprint: rec.approvedLinesFingerprint,
      status: 'stale_after_edit',
      reason: 'Multilingual lyrics changed after editorial sign-off. Re-inspect and approve the updated 4-language package before video rendering.',
    };
  }

  return {
    approved: false,
    currentFingerprint,
    approvedFingerprint: rec?.approvedLinesFingerprint || null,
    status: 'pending',
    reason: 'Mandatory human editorial approval of the complete 4-language lyric package is required before video rendering.',
  };
}

/**
 * Authoritative Four-Format Master Readiness Evaluator (Critical 03 — HS-12 / HS-15).
 * Never declares `READY` solely from `outputPath`: requires artifact existence, revision validity,
 * file integrity (verified + SHA-256 + resolution + duration), and applicable caption/sync validity.
 */
export function evaluateMasterFormatReadiness(
  draft: any,
  formatKey: MasterFormatKey,
  diskFact?: MasterFormatDiskFact,
  precomputedSync?: VocalSynchronizationValidation
): MasterFormatReadiness {
  const reasons: string[] = [];
  const legacyKey =
    formatKey === 'lyric_master_landscape'
      ? 'lyric_master'
      : formatKey === 'clean_cinematic_landscape'
      ? 'clean_cinematic'
      : null;

  // Prefer server-computed disk-backed summary when present and no fresher local override passed
  if (!diskFact && draft?.integritySummary?.formats?.[formatKey]) {
    const serverFmt = draft.integritySummary.formats[formatKey] as MasterFormatReadiness;
    const info = draft?.video?.formats?.[formatKey] || (legacyKey ? draft?.video?.formats?.[legacyKey] : undefined);
    // Still re-check live client mutations (e.g. subtitlesStale toggled after inline edit)
    if (!info?.outputPath) {
      return { formatKey, ready: false, status: 'NOT RENDERED', reasons: ['Video master has not been rendered.'] };
    }
    if (info.dependencyStale) {
      return {
        formatKey,
        ready: false,
        status: 'STALE REVISION',
        reasons: ['Upstream media dependency changed after this master was rendered.'],
      };
    }
    if (formatKey.startsWith('lyric_master') && info.subtitlesStale) {
      return {
        formatKey,
        ready: false,
        status: 'CAPTION UPDATE',
        reasons: ['Captions or lyrics were updated after this Lyric Master was encoded.'],
      };
    }
    if (info.dependencyFingerprint) {
      const liveFp = computeDraftDependencyFingerprints(draft);
      if (info.dependencyFingerprint !== liveFp.formats[formatKey]) {
        const isLyricOnlyChange =
          formatKey === 'lyric_master_landscape'
            ? info.cleanBaseFingerprint && info.cleanBaseFingerprint === liveFp.formats.clean_cinematic_landscape
            : formatKey === 'lyric_master_portrait'
            ? info.cleanBaseFingerprint && info.cleanBaseFingerprint === liveFp.formats.clean_cinematic_portrait
            : false;
        return {
          formatKey,
          ready: false,
          status: isLyricOnlyChange ? 'CAPTION UPDATE' : 'STALE REVISION',
          reasons: [
            isLyricOnlyChange
              ? 'Caption or typography dependency changed for this orientation.'
              : 'Upstream media dependency fingerprint changed after this master was rendered.',
          ],
        };
      }
    }
    return serverFmt;
  }

  const info = draft?.video?.formats?.[formatKey] || (legacyKey ? draft?.video?.formats?.[legacyKey] : undefined);
  if (!info || !info.outputPath) {
    return {
      formatKey,
      ready: false,
      status: 'NOT RENDERED',
      reasons: ['Video master has not been rendered yet.'],
    };
  }

  if (diskFact && (!diskFact.exists || diskFact.sizeBytes < 100_000)) {
    return {
      formatKey,
      ready: false,
      status: 'NOT RENDERED',
      reasons: ['Rendered MP4 artifact is missing or incomplete on disk.'],
    };
  }

  const isPortrait = formatKey.endsWith('_portrait');
  const isLyricMaster = formatKey.startsWith('lyric_master');
  const expectedWidth = isPortrait ? 1080 : 1920;
  const expectedHeight = isPortrait ? 1920 : 1080;
  const rev = Number(draft?.currentRevision || 1);

  // 1. Revision & upstream freshness validity
  const matchesRevisionName = String(info.outputPath).includes(`_rev${rev}.mp4`);
  if (!matchesRevisionName) {
    reasons.push(`Artifact path does not match active assembly revision (rev${rev}).`);
  }
  const renderedMs = Date.parse(info.renderedAt || draft?.video?.renderedAt || '');
  const masterMs = Date.parse(draft?.masterAudio?.renderedAt || '');
  const partAMs = Date.parse(draft?.video?.partA?.uploadedAt || '');
  if (Number.isFinite(renderedMs) && Number.isFinite(masterMs) && masterMs > renderedMs + 1000) {
    reasons.push('Master WAV was re-rendered after this video master.');
  }
  if (Number.isFinite(renderedMs) && Number.isFinite(partAMs) && partAMs > renderedMs + 1000) {
    reasons.push('Part A opener/thumbnail was updated after this video master.');
  }
  if (info.dependencyStale) {
    reasons.push('Upstream media dependency changed after this video master was rendered.');
  }
  if (info.dependencyFingerprint) {
    const currentFp = computeDraftDependencyFingerprints(draft);
    if (info.dependencyFingerprint !== currentFp.formats[formatKey]) {
      const isLyricOnlyDiff =
        isLyricMaster &&
        info.cleanBaseFingerprint &&
        info.cleanBaseFingerprint ===
          (isPortrait
            ? currentFp.formats.clean_cinematic_portrait
            : currentFp.formats.clean_cinematic_landscape);
      if (isLyricOnlyDiff) {
        return {
          formatKey,
          ready: false,
          status: 'CAPTION UPDATE',
          reasons: ['Caption or typography dependency changed for this orientation after render.'],
        };
      }
      reasons.push('Dependency fingerprint no longer matches active media inputs.');
    }
  }
  if (reasons.length > 0) {
    return { formatKey, ready: false, status: 'STALE REVISION', reasons };
  }

  // 2. File integrity (verified flag, SHA-256, resolution, duration, and Clean Master caption-free invariant)
  if (!info.verified) reasons.push('Video stream integrity flag (`verified`) is false.');
  if (!info.sha256 || String(info.sha256).length < 32) reasons.push('Missing SHA-256 artifact checksum.');
  if (diskFact?.sha256Matches === false) reasons.push('On-disk MP4 SHA-256 does not match recorded signature.');
  if (!(Number(info.durationSeconds) > 0)) reasons.push('Recorded video duration is invalid.');
  if (info.width && info.width !== expectedWidth) reasons.push(`Width ${info.width} != ${expectedWidth}.`);
  if (info.height && info.height !== expectedHeight) reasons.push(`Height ${info.height} != ${expectedHeight}.`);
  if (!isLyricMaster && info.hasBurnedSubtitles) {
    reasons.push('Clean Cinematic master must remain free from burned captions.');
  }
  if (isLyricMaster && !info.hasBurnedSubtitles) {
    reasons.push('Lyric Master record lacks burned captions flag.');
  }
  if (reasons.length > 0) {
    return { formatKey, ready: false, status: 'UNVERIFIED', reasons };
  }

  // 3. Lyric Master caption & synchronization integrity
  if (isLyricMaster) {
    const sync = precomputedSync || validateDraftVocalSynchronization(draft);
    if (!sync.wordSyncComplete || !sync.shaMatchesAudio || draft?.downstreamStatus?.timestampsValid === false) {
      return {
        formatKey,
        ready: false,
        status: 'SYNC INCOMPLETE',
        reasons: [sync.reason || 'Complete word-level vocal synchronization is required.'],
      };
    }
    if (
      info.subtitlesStale === true ||
      !sync.multilingualComplete ||
      draft?.downstreamStatus?.subtitlesValid === false ||
      diskFact?.captionValidationPassed === false ||
      diskFact?.requiredSubtitlesExist === false
    ) {
      return {
        formatKey,
        ready: false,
        status: 'CAPTION UPDATE',
        reasons: [
          info.subtitlesStale
            ? 'Captions were updated after this Lyric Master was rendered.'
            : sync.reason || 'Subtitle validation or 4-language caption bundle needs refresh.',
        ],
      };
    }
  }

  return {
    formatKey,
    ready: true,
    status: 'READY',
    reasons: [],
  };
}

export function evaluateDraftProductionReadiness(
  draft: any,
  diskFacts?: Partial<Record<MasterFormatKey, MasterFormatDiskFact>>
): DraftIntegritySummary {
  const sync = validateDraftVocalSynchronization(draft);
  const formats = {} as Record<MasterFormatKey, MasterFormatReadiness>;
  for (const key of MASTER_FORMAT_KEYS) {
    formats[key] = evaluateMasterFormatReadiness(draft, key, diskFacts?.[key], sync);
  }
  const allFourMastersReady = MASTER_FORMAT_KEYS.every((k) => formats[k].ready);
  return {
    evaluatedAt: new Date().toISOString(),
    storageRevision: Number(draft?.storageRevision || 1),
    sync,
    formats,
    allFourMastersReady,
  };
}
