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
import { computeDraftDependencyFingerprints } from './hybrid-studio-dependencies';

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
 * Authoritative vocal & word-level synchronization validator (Critical 02 — HS-05 / HS-06).
 * Rejects partial word-level sync: EVERY performed vocal line must carry verified word timestamps.
 */
export function validateDraftVocalSynchronization(draft: any): VocalSynchronizationValidation {
  const emptyCounts = { urdu: 0, roman: 0, devanagari: 0, english: 0 };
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

    // 3. 4-Language completeness check
    const ur = String(l.urduNastaliq || '').trim();
    const rom = String(l.romanUrdu || '').trim();
    const rawText = String(l.text || '').trim();
    const deva = String(l.devanagariUrdu || (/[\u0900-\u097F]/.test(rawText) ? rawText : '')).trim();
    const en = String(l.englishTranslation || '').trim();

    if (!ur || !/[\u0600-\u06FF]/.test(ur)) missingLanguageCounts.urdu++;
    if (!rom || !/[A-Za-z]/.test(rom)) missingLanguageCounts.roman++;
    if (!deva || !/[\u0900-\u097F]/.test(deva)) missingLanguageCounts.devanagari++;
    if (isPlaceholderTranslation(en) || !/[A-Za-z]/.test(en)) missingLanguageCounts.english++;

    for (const trackVal of [ur, rom, deva, en]) {
      if (trackVal && hasProhibitedTrailingPunctuation(trackVal)) {
        trailingPunctuationCount++;
      }
    }
  }

  const wordSyncComplete =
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
    missingLanguageCounts,
    trailingPunctuationCount,
    code,
    reason,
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
