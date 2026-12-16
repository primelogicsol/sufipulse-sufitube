import 'server-only';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { pipelineDraftStorage, getDraftDir } from '@/server/storage/pipeline-draft-storage';
import { generateMultilingualPackage } from '@/server/services/multilingual-pipeline';
import { hydrateDraftMultilingualLines } from '@/server/services/auto-translation-service';
import { sanitizeLyricLine } from '@/lib/transliteration';
import { exportAllSubtitles } from '@/server/services/subtitle-generator';
import { getFfmpegPath } from '@/server/services/video-renderer';
import { acquireStudioWorkerLock, releaseStudioWorkerLock, studioWorkerBusy } from './studio-worker-lock';
import {
  computeAssemblyTimelineMath,
  getAssemblyApprovalBlockReason,
} from '@/lib/studio-multipart-assembly';
import { validateTimestampStructuralIntegrity } from '@/lib/hybrid-studio-integrity';
import {
  buildSurgicallyAdjustedTimelineForOnset,
  detectVocalOnsetAndInstrumentalsForDraft,
} from '@/server/services/vocal-onset-instrumental-intelligence';
import {
  applyLastVocalEndToTimeline,
  mergeHybridManualLocksIntoAlignedLines,
  resolveVocalSyncOperatingMode,
} from '@/lib/vocal-onset-instrumental';
import type {
  AlignmentQualityGateTelemetry,
  PerformedSourceLyricsRecord,
} from '@/server/types/pipeline-draft';

const run = promisify(execFile);
const running = new Set<string>();
export const CURRENT_ALIGNER_VERSION = '2.0.0-urdu-cross-script';

// Sacred Quality Gates — NEVER lower these safeguards
export const REQUIRED_ANCHOR_COVERAGE = 0.55;
export const REQUIRED_TOKEN_COVERAGE = 0.30;
export const REQUIRED_AVERAGE_CONFIDENCE = 0.45;

function alignmentLockPath(draftId: string) {
  return path.join(getDraftDir(draftId), 'alignment', '.auto-align.lock');
}

function acquireAlignmentLock(draftId: string) {
  const lockPath = alignmentLockPath(draftId);
  if (!acquireStudioWorkerLock(lockPath)) {
    throw new AutoAlignError('Auto-sync worker active or ownership requires review.', 409, 'AUTO_ALIGN_RUNNING');
  }
  return lockPath;
}

function releaseAlignmentLock(lockPath?: string) {
  if (lockPath) releaseStudioWorkerLock(lockPath);
}

export class AutoAlignError extends Error {
  constructor(
    message: string,
    public status = 500,
    public code?: string,
    public extra?: Record<string, unknown>
  ) {
    super(message);
  }
}

const PAREN_SECTION_META_RE =
  /^(?:\*\*)?\(\s*((?:intro|outro|verse|chorus|pre-chorus|hook|bridge|interlude|refrain|solo|instrumental|आग़ाज़|आगाज़|तराना|मुखड़ा|अंतरा|बंद|उरूज|दरमियान|अहद|इख़्तिताम|इख्तिताम|आख़िरी|आखिरी|पुल|آغاز|ترانہ|مکھڑا|بند|عروج|درمیان|عہد|اختتام|آخری)(?:\s+[^)]*)?)\s*\)(?:\*\*)?$/i;

export function parseLyricLineMeta(text: string): Array<{ speaker?: string; section?: string }> {
  const out: Array<{ speaker?: string; section?: string }> = [];
  let speaker: string | undefined;
  let section: string | undefined;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const t = sanitizeLyricLine(raw);
    if (!t || t.startsWith('#')) continue;
    let m = t.match(/^\*\*\[(.*)\]\*\*$/) || t.match(PAREN_SECTION_META_RE);
    if (m) {
      section = m[1].split('|')[0].trim();
      continue;
    }
    m = t.match(/^\*\*(.*):\*\*$/);
    if (m) {
      speaker = m[1].trim();
      continue;
    }
    if (/^\[.*\]$/.test(t)) continue;
    out.push({ speaker, section });
  }
  return out;
}

/**
 * Exclude canonical vocal lines (1-based vocal indices) whose corresponding audio passage
 * was cut in Precision Audio Cutting Studio (Sections 15 & 17) so deleted lyrics never
 * reappear after a re-sync!
 */
export function buildPerformedCanonicalLyricsAfterCuts(
  rawCanonicalText: string,
  excludedVocalIndices?: number[]
): string {
  if (!Array.isArray(excludedVocalIndices) || excludedVocalIndices.length === 0) {
    return rawCanonicalText;
  }
  const excludedSet = new Set<number>(excludedVocalIndices);
  let vocalCounter = 0;
  const keptLines: string[] = [];

  for (const raw of String(rawCanonicalText || '').split(/\r?\n/)) {
    const t = sanitizeLyricLine(raw);
    if (!t || t.startsWith('#')) {
      keptLines.push(raw);
      continue;
    }
    if (
      t.match(/^\*\*\[(.*)\]\*\*$/) ||
      t.match(PAREN_SECTION_META_RE) ||
      t.match(/^\*\*(.*):\*\*$/) ||
      /^\[.*\]$/.test(t)
    ) {
      keptLines.push(raw);
      continue;
    }
    vocalCounter++;
    if (!excludedSet.has(vocalCounter)) {
      keptLines.push(raw);
    }
  }
  return keptLines.join('\n');
}

export function isAutoAlignRunning(draftId: string) {
  if (running.has(draftId)) return true;
  const lockPath = alignmentLockPath(draftId);
  return studioWorkerBusy(lockPath);
}

function setStatus(draftId: string, status: Record<string, unknown>) {
  try {
    pipelineDraftStorage.mutateDraftSync(draftId, (d) => {
      const prevGates = d.alignmentStatus?.qualityGates;
      (d as any).alignmentStatus = {
        ...(prevGates && !status.qualityGates ? { qualityGates: prevGates } : {}),
        ...status,
        updatedAt: new Date().toISOString(),
      };
    });
  } catch {}
}

/**
 * Quarantine any `auto_alignment.json` that failed quality gates so retries NEVER
 * silently reuse a previously failed alignment result.
 */
export function invalidateFailedAlignmentCache(workDir: string, options?: { purgeAsrCache?: boolean }) {
  try {
    const outputPath = path.join(workDir, 'auto_alignment.json');
    const failedArchivePath = path.join(workDir, 'auto_alignment.failed.json');
    if (fs.existsSync(outputPath)) {
      try {
        fs.copyFileSync(outputPath, failedArchivePath);
      } catch {}
      fs.rmSync(outputPath, { force: true });
    }
    if (options?.purgeAsrCache) {
      const asrCachePath = path.join(workDir, 'auto_alignment.asr.json');
      if (fs.existsSync(asrCachePath)) {
        fs.rmSync(asrCachePath, { force: true });
      }
    }
  } catch {}
}

export async function runAutoAlignForDraft(
  draftId: string,
  options: {
    model?: string;
    language?: string | null;
    forceRealign?: boolean;
    forceTranscribe?: boolean;
    /** Preserves all locked manual line/word/onset/instrumental overrides while re-syncing unlocked lines. */
    unlockedOnly?: boolean;
    /** Explicit permission required to overwrite manual mode timestamps. */
    forceOverwriteManual?: boolean;
  } = {}
) {
  const preCheck = pipelineDraftStorage.getDraft(draftId);
  if (preCheck) {
    const mode = resolveVocalSyncOperatingMode(
      preCheck.vocalOnsetConfig || preCheck.masterTimeline?.vocalOnsetConfig
    );
    if (
      mode === 'manual' &&
      options.unlockedOnly !== true &&
      options.forceOverwriteManual !== true
    ) {
      throw new AutoAlignError(
        'Vocal synchronization is locked in Manual mode so automation will not overwrite your hand-timed cues. Click "Re-Sync Unlocked Lyrics Only" or switch to Hybrid mode to align unlocked lines safely.',
        409,
        'MANUAL_SYNC_MODE_PROTECTED'
      );
    }
  }
  if (isAutoAlignRunning(draftId)) {
    throw new AutoAlignError('Auto-sync is already running for this draft.', 409, 'AUTO_ALIGN_RUNNING');
  }
  const lockPath = acquireAlignmentLock(draftId);
  running.add(draftId);
  setStatus(draftId, {
    state: 'running',
    startedAt: new Date().toISOString(),
    message: 'Isolating vocals and aligning Urdu/multilingual lyrics…',
  });
  try {
    const result = await alignOnce(draftId, options);
    setStatus(draftId, {
      state: 'done',
      message: `Aligned ${result.alignedLineCount} lyric lines (${result.wordCount} words) — Anchors ${Math.round(
        result.qualityGates.anchorCoverage * 100
      )}%, Tokens ${Math.round(result.qualityGates.tokenCoverage * 100)}%, Confidence ${Math.round(
        result.qualityGates.averageConfidence * 100
      )}%.`,
      alignedLineCount: result.alignedLineCount,
      qualityGates: result.qualityGates,
    });
    return result;
  } catch (err: any) {
    const raw = String(err?.message || err);
    setStatus(draftId, {
      state: 'failed',
      message: raw.length > 1800 ? raw.slice(-1800) : raw,
      code: err?.code,
      ...(err?.extra?.qualityGates ? { qualityGates: err.extra.qualityGates } : {}),
    });
    throw err;
  } finally {
    running.delete(draftId);
    releaseAlignmentLock(lockPath);
  }
}

async function alignOnce(
  draftId: string,
  options: {
    model?: string;
    language?: string | null;
    forceRealign?: boolean;
    forceTranscribe?: boolean;
    unlockedOnly?: boolean;
    forceOverwriteManual?: boolean;
  }
) {
  const draft = pipelineDraftStorage.getDraft(draftId);
  if (!draft) throw new AutoAlignError('Draft not found', 404);

  // Enforce Mandatory Multi-Part Master Assembly Approval before vocal synchronization
  const assemblyBlock = getAssemblyApprovalBlockReason(draft);
  if (assemblyBlock) {
    throw new AutoAlignError(assemblyBlock, 422, 'ASSEMBLY_APPROVAL_REQUIRED');
  }

  if (!draft.masterAudio?.filePath || !fs.existsSync(draft.masterAudio.filePath)) {
    throw new AutoAlignError('Render or import the genuine master WAV before auto-sync.', 422);
  }
  if (!draft.canonicalLyrics?.text?.trim()) {
    throw new AutoAlignError('Canonical lyrics are required before auto-sync.', 422);
  }

  const effectiveCanonicalLyricsText = buildPerformedCanonicalLyricsAfterCuts(
    draft.canonicalLyrics.text,
    draft.excludedCanonicalVocalIndices
  );

  const canonicalLyricsSha256 = crypto
    .createHash('sha256')
    .update(effectiveCanonicalLyricsText, 'utf8')
    .digest('hex');

  const existingTimeline: any = draft.masterTimeline;
  const existingLines = existingTimeline?.lines || [];
  const expectedCanonicalLineCount = parseLyricLineMeta(effectiveCanonicalLyricsText).length;
  const existingConfidence = Number(existingTimeline?.validation?.confidenceScore || 0);
  const sameMaster = existingTimeline?.alignedToMasterSha256 === draft.masterAudio.sha256;
  const sameLyrics =
    !existingTimeline?.alignedCanonicalLyricsSha256 ||
    existingTimeline.alignedCanonicalLyricsSha256 === canonicalLyricsSha256;
  const sameLineCount = expectedCanonicalLineCount > 0 && existingLines.length === expectedCanonicalLineCount;
  const hasVerifiedWords =
    existingLines.length > 0 &&
    existingLines
      .filter((line: any) => !line?.isProductionDirection && String(line?.text || '').trim().length > 0)
      .every((line: any) => Array.isArray(line.words) && line.words.length > 0);
  const noBoundaryClashes =
    !Array.isArray(existingTimeline?.validation?.boundaryClashes) ||
    existingTimeline.validation.boundaryClashes.length === 0;
  const existingStructural = validateTimestampStructuralIntegrity(draft);
  const prevGatePassed =
    draft.alignmentStatus?.qualityGates?.passed !== false &&
    draft.alignmentStatus?.qualityGates?.structuralIntegrityPassed !== false &&
    existingStructural.passed;

  if (
    !options.forceRealign &&
    !options.forceTranscribe &&
    sameMaster &&
    sameLyrics &&
    sameLineCount &&
    hasVerifiedWords &&
    existingConfidence >= 45 &&
    noBoundaryClashes &&
    prevGatePassed
  ) {
    const draftDir = getDraftDir(draftId);
    await hydrateDraftMultilingualLines(draft);
    const pkg = generateMultilingualPackage(
      existingTimeline,
      draft.canonicalLyrics.text,
      draft.primaryLanguage,
      (draft as any).multilingualCache
    );

    pkg.lines.forEach((pl: any, i: number) => {
      const cue: any = existingTimeline.lines[i];
      if (!cue) return;
      cue.urduNastaliq = pl.urduNastaliq || '';
      cue.englishTranslation = pl.englishTranslation || '';
      cue.romanUrdu = pl.romanUrdu || '';
      cue.devanagariUrdu = pl.devanagariUrdu || '';
    });

    exportAllSubtitles(pkg, path.join(draftDir, 'subtitles'), { captionMode: (draft.video as any)?.captionMode });
    const hydratedCache = (draft as any).multilingualCache;
    await pipelineDraftStorage.updateDraftAtomically(draftId, (latest) => {
      latest.masterTimeline = existingTimeline;
      (latest as any).multilingualCache = hydratedCache || {};
      latest.downstreamStatus.timestampsValid = true;
      latest.downstreamStatus.subtitlesValid = true;
      latest.downstreamStatus.videoValid = false;
      if (latest.video?.formats) {
        for (const [k, fmt] of Object.entries(latest.video.formats)) {
          if (k.startsWith('lyric_master') && fmt && typeof fmt === 'object') {
            (fmt as any).subtitlesStale = true;
          }
        }
      }
    });

    const reusedGates: AlignmentQualityGateTelemetry = {
      ...(draft.alignmentStatus?.qualityGates || {
        passed: true,
        anchorCoverage: 1,
        tokenCoverage: 1,
        averageConfidence: existingConfidence / 100,
        requiredAnchorCoverage: REQUIRED_ANCHOR_COVERAGE,
        requiredTokenCoverage: REQUIRED_TOKEN_COVERAGE,
        requiredAverageConfidence: REQUIRED_AVERAGE_CONFIDENCE,
        anchoredLineCount: existingLines.length,
        expectedLineCount: expectedCanonicalLineCount,
        alignerVersion: CURRENT_ALIGNER_VERSION,
      }),
      passed: true,
      structuralIntegrityPassed: true,
      structuralIntegrity: existingStructural,
    };

    return {
      engine: 'reused_verified_timeline',
      model: 'existing',
      detectedLanguage: draft.primaryLanguage,
      alignedLineCount: existingLines.length,
      wordCount:
        existingTimeline.words?.length ||
        existingLines.reduce((n: number, l: any) => n + (l.words?.length || 0), 0),
      averageMatchConfidence: existingConfidence / 100,
      qualityGates: reusedGates,
      masterTimeline: existingTimeline,
      reusedVerifiedTimeline: true,
    };
  }

  const requestedModel = ['tiny', 'base', 'small', 'medium', 'large-v3'].includes(String(options.model))
    ? String(options.model)
    : 'medium';
  let model = requestedModel;
  const draftDir = path.join(process.cwd(), '.data', 'pipeline-drafts', draftId);
  const workDir = path.join(draftDir, 'alignment');
  fs.mkdirSync(workDir, { recursive: true });

  const lyricsPath = path.join(workDir, 'canonical_lyrics.txt');
  const outputPath = path.join(workDir, 'auto_alignment.json');

  // Strict Disk-Cache Validation (Requirement #6 — Failed Alignment Cache Invalidation):
  // NEVER reuse `auto_alignment.json` unless it passed ALL THREE quality gates, matches the
  // current alignerVersion, matches canonicalLyricsSha256, and matches audio duration/SHA.
  let reuseDiskAlignment = false;
  if (options.forceRealign || options.forceTranscribe) {
    invalidateFailedAlignmentCache(workDir, { purgeAsrCache: Boolean(options.forceTranscribe) });
  } else if (fs.existsSync(outputPath)) {
    try {
      const cachedAligned = JSON.parse(fs.readFileSync(outputPath, 'utf8'));
      const expectedLineCount = parseLyricLineMeta(effectiveCanonicalLyricsText).length;
      const durDiff = Math.abs(
        Number(cachedAligned?.durationSeconds || 0) - Number(draft.masterAudio.durationSeconds || 0)
      );
      const cachedAnchorCov = Number(cachedAligned?.anchorCoverage || 0);
      const cachedTokenCov = Number(cachedAligned?.tokenCoverage || 0);
      const cachedConf = Number(cachedAligned?.averageMatchConfidence || 0);
      const cachedPassedAllGates =
        cachedAligned?.passedQualityGates === true &&
        cachedAnchorCov >= REQUIRED_ANCHOR_COVERAGE &&
        cachedTokenCov >= REQUIRED_TOKEN_COVERAGE &&
        cachedConf >= REQUIRED_AVERAGE_CONFIDENCE;
      const versionMatches = cachedAligned?.alignerVersion === CURRENT_ALIGNER_VERSION;
      const lyricsMatch = cachedAligned?.canonicalLyricsSha256 === canonicalLyricsSha256;

      if (
        cachedPassedAllGates &&
        versionMatches &&
        lyricsMatch &&
        Array.isArray(cachedAligned?.lines) &&
        cachedAligned.lines.length === expectedLineCount &&
        expectedLineCount > 0 &&
        durDiff <= 1.0 &&
        (!existingTimeline?.alignedToMasterSha256 || sameMaster)
      ) {
        reuseDiskAlignment = true;
      } else {
        // Stale or previously failed alignment output: delete immediately so fresh run executes cleanly
        invalidateFailedAlignmentCache(workDir, { purgeAsrCache: false });
      }
    } catch {
      invalidateFailedAlignmentCache(workDir, { purgeAsrCache: false });
    }
  }

  if (!reuseDiskAlignment) {
    fs.writeFileSync(lyricsPath, effectiveCanonicalLyricsText, 'utf8');

    const python = path.join(process.cwd(), '.venv-align', 'Scripts', 'python.exe');
    const script = path.join(process.cwd(), 'scripts', 'alignment', 'auto_align.py');
    if (!fs.existsSync(python)) throw new AutoAlignError('Local alignment environment is not installed.', 503);

    const hasDevanagari = /[\u0900-\u097F]/.test(draft.canonicalLyrics.text);
    const hasUrduScript = /[\u0600-\u06FF]/.test(draft.canonicalLyrics.text);
    const primaryIsUrdu = String(draft.primaryLanguage || 'ur').toLowerCase().startsWith('ur');

    const makeArgs = (modelName: string, forceLang?: string | null, forceTranscribeFlag?: boolean) => {
      const args = [
        script,
        '--audio',
        draft.masterAudio!.filePath,
        '--lyrics',
        lyricsPath,
        '--output',
        outputPath,
        '--model',
        modelName,
      ];
      const chosenLang =
        forceLang !== undefined
          ? forceLang
          : options.language
          ? String(options.language)
          : hasDevanagari
          ? 'hi'
          : hasUrduScript || primaryIsUrdu
          ? 'ur'
          : null;
      if (chosenLang) args.push('--language', chosenLang);
      if (forceTranscribeFlag || options.forceTranscribe) args.push('--force-transcribe');
      return args;
    };

    const executeModel = async (modelName: string, forceLang?: string | null, forceTranscribeFlag?: boolean) => {
      await run(python, makeArgs(modelName, forceLang, forceTranscribeFlag), {
        cwd: process.cwd(),
        windowsHide: true,
        timeout: 45 * 60_000,
        maxBuffer: 16 * 1024 * 1024,
        env: { ...process.env, FFMPEG_BIN: getFfmpegPath() },
      });
    };

    try {
      await executeModel(model);
    } catch (err: any) {
      if (requestedModel === 'medium') {
        model = 'small';
        setStatus(draftId, {
          state: 'running',
          message:
            'Medium alignment engine stopped unexpectedly. Retrying with the stable small model under the same quality gates…',
          fallbackModel: model,
        });
        try {
          await executeModel(model);
        } catch (fallbackErr: any) {
          const stderr = String(fallbackErr?.stderr || '').trim();
          const stdout = String(fallbackErr?.stdout || '').trim();
          const detail = (stderr || stdout || String(fallbackErr?.message || fallbackErr)).slice(-5000);
          invalidateFailedAlignmentCache(workDir, { purgeAsrCache: false });
          throw new AutoAlignError(
            `Alignment engine failed after automatic fallback.\n${detail}`,
            500,
            'ALIGNMENT_ENGINE_FAILED'
          );
        }
      } else {
        const stderr = String(err?.stderr || '').trim();
        const stdout = String(err?.stdout || '').trim();
        const detail = (stderr || stdout || String(err?.message || err)).slice(-5000);
        invalidateFailedAlignmentCache(workDir, { purgeAsrCache: false });
        throw new AutoAlignError(`Alignment engine failed.\n${detail}`, 500, 'ALIGNMENT_ENGINE_FAILED');
      }
    }
  }

  if (!fs.existsSync(outputPath)) {
    throw new AutoAlignError('Alignment engine completed without producing output.');
  }
  const aligned = JSON.parse(fs.readFileSync(outputPath, 'utf8'));
  const lines = Array.isArray(aligned.lines) ? aligned.lines : [];
  if (!lines.length) {
    invalidateFailedAlignmentCache(workDir, { purgeAsrCache: false });
    throw new AutoAlignError('No lyric lines could be aligned to the recording.', 422);
  }

  const canonicalLineCount = Math.max(1, Number(aligned.canonicalLineCount || lines.length));
  const anchorCoverage = Number(aligned.anchorCoverage ?? lines.length / canonicalLineCount);
  const tokenCoverage = Number(aligned.tokenCoverage ?? 0);
  const averageConfidence = Number(aligned.averageMatchConfidence || 0);
  const unmatchedLineIndices: number[] = Array.isArray(aligned.unmatchedLineIndices)
    ? aligned.unmatchedLineIndices
    : [];
  const passedGates =
    anchorCoverage >= REQUIRED_ANCHOR_COVERAGE &&
    tokenCoverage >= REQUIRED_TOKEN_COVERAGE &&
    averageConfidence >= REQUIRED_AVERAGE_CONFIDENCE;

  const qualityGates: AlignmentQualityGateTelemetry = {
    passed: passedGates,
    anchorCoverage,
    tokenCoverage,
    averageConfidence,
    requiredAnchorCoverage: REQUIRED_ANCHOR_COVERAGE,
    requiredTokenCoverage: REQUIRED_TOKEN_COVERAGE,
    requiredAverageConfidence: REQUIRED_AVERAGE_CONFIDENCE,
    anchoredLineCount: Number(aligned.anchorLineCount || 0),
    expectedLineCount: canonicalLineCount,
    unmatchedLineIndices: unmatchedLineIndices.slice(0, 80),
    detectedLanguage: String(aligned.detectedLanguage || draft.primaryLanguage || 'ur'),
    asrTranscriptPreview: String(aligned.transcript || '').slice(0, 600),
    alignerVersion: String(aligned.alignerVersion || CURRENT_ALIGNER_VERSION),
  };

  if (!passedGates) {
    // CRITICAL: Quarantine failed `auto_alignment.json` immediately so retries never reuse it!
    invalidateFailedAlignmentCache(workDir, { purgeAsrCache: false });
    throw new AutoAlignError(
      `Auto-sync quality is below the safe threshold: ${Math.round(
        anchorCoverage * 100
      )}% direct lyric anchors (required ${Math.round(REQUIRED_ANCHOR_COVERAGE * 100)}%), ${Math.round(
        tokenCoverage * 100
      )}% token coverage (required ${Math.round(REQUIRED_TOKEN_COVERAGE * 100)}%), confidence ${Math.round(
        averageConfidence * 100
      )}% (required ${Math.round(
        REQUIRED_AVERAGE_CONFIDENCE * 100
      )}%). Failed alignment cache invalidated; captions were NOT marked valid.`,
      422,
      'AUTO_ALIGNMENT_LOW_CONFIDENCE',
      {
        anchorCoverage,
        tokenCoverage,
        averageConfidence,
        alignedLineCount: lines.length,
        canonicalLineCount,
        qualityGates,
      }
    );
  }

  const fresh = pipelineDraftStorage.getDraft(draftId);
  if (!fresh || fresh.masterAudio?.sha256 !== draft.masterAudio.sha256) {
    throw new AutoAlignError(
      'The master audio changed while aligning. Run auto-sync again for the new audio.',
      409,
      'MASTER_CHANGED'
    );
  }

  const freshEffectiveLyrics = buildPerformedCanonicalLyricsAfterCuts(
    fresh.canonicalLyrics.text,
    fresh.excludedCanonicalVocalIndices
  );
  const lineMeta = parseLyricLineMeta(freshEffectiveLyrics);
  const cleanLines = lines
    .map((l: any, idx: number) => ({
      lineIndex: idx,
      vocalIndex: idx + 1,
      segmentId: 'seg_auto_align',
      sourceVariantId: fresh.activeVariantId || 'primary',
      sourceLineIndex: Number(l.sourceLineIndex ?? idx),
      speaker: lineMeta[Number(l.sourceLineIndex ?? idx)]?.speaker,
      section: lineMeta[Number(l.sourceLineIndex ?? idx)]?.section,
      startSeconds: Number(l.startSeconds),
      endSeconds: Number(l.endSeconds),
      text: sanitizeLyricLine(l.text),
      matchedAsrText: l.matchedAsrText ? String(l.matchedAsrText) : undefined,
      alignmentMode: l.alignmentMode || 'asr_anchor',
      confidence: Number(l.confidence || 0),
      isProductionDirection: false,
      words: Array.isArray(l.words)
        ? l.words.map((w: any) => ({
            // Section 16 Invariant: Preserve raw word timestamps without silent clamping so Gate 04
            // (Timestamp Structural Integrity) catches any out-of-bounds or non-monotonic word timestamps!
            text: sanitizeLyricLine(w.text),
            startSeconds: Number(Number(w.startSeconds).toFixed(3)),
            endSeconds: Number(Number(w.endSeconds).toFixed(3)),
            sourceVariantId: fresh.activeVariantId || 'primary',
            sourceStartSeconds: Number(Number(w.startSeconds).toFixed(3)),
            sourceEndSeconds: Number(Number(w.endSeconds).toFixed(3)),
          }))
        : [],
    }))
    .filter((l: any) => l.text && l.endSeconds > l.startSeconds && l.words.length);

  function snapLinesToAcousticVocalOnsets(workDirPath: string, targetLines: any[]) {
    try {
      const vocalsDir = path.join(workDirPath, 'vocals');
      if (!fs.existsSync(vocalsDir)) return;
      const vocalFile = fs
        .readdirSync(vocalsDir)
        .find((f) => /vocals/i.test(f) && f.toLowerCase().endsWith('.wav'));
      if (!vocalFile) return;

      const sampleRate = 8000;
      const proc = spawnSync(
        getFfmpegPath(),
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-i',
          path.join(vocalsDir, vocalFile),
          '-ac',
          '1',
          '-ar',
          String(sampleRate),
          '-f',
          's16le',
          '-',
        ],
        { maxBuffer: 64 * 1024 * 1024, timeout: 30_000, windowsHide: true }
      );
      const pcm = proc.stdout;
      if (!pcm || pcm.length < 3200) return;

      const totalSamples = Math.floor(pcm.length / 2);
      const frameSamples = Math.floor(sampleRate * 0.02);
      const numFrames = Math.floor(totalSamples / frameSamples);
      const rmsDb = new Float32Array(numFrames);
      for (let f = 0; f < numFrames; f++) {
        let sumSq = 0;
        const base = f * frameSamples * 2;
        for (let i = 0; i < frameSamples; i++) {
          const s = pcm.readInt16LE(base + i * 2) / 32768;
          sumSq += s * s;
        }
        const rms = Math.sqrt(sumSq / frameSamples);
        rmsDb[f] = rms > 1e-6 ? 20 * Math.log10(rms) : -120;
      }

      const activeVals: number[] = [];
      for (let i = 0; i < numFrames; i++) if (rmsDb[i] > -45) activeVals.push(rmsDb[i]);
      if (!activeVals.length) return;
      activeVals.sort((a, b) => a - b);
      const medianDb = activeVals[Math.floor(activeVals.length * 0.5)];
      const vocalThreshDb = medianDb - 16;

      const isVocal = new Uint8Array(numFrames);
      for (let i = 0; i < numFrames; i++) isVocal[i] = rmsDb[i] >= vocalThreshDb ? 1 : 0;
      let gapStart = -1;
      for (let i = 0; i < numFrames; i++) {
        if (isVocal[i] === 0) {
          if (gapStart < 0) gapStart = i;
        } else {
          if (gapStart >= 0 && i - gapStart <= 12) {
            for (let k = gapStart; k < i; k++) isVocal[k] = 1;
          }
          gapStart = -1;
        }
      }

      const islands: Array<{ start: number; end: number }> = [];
      let st = -1;
      for (let i = 0; i < numFrames; i++) {
        if (isVocal[i] === 1 && st < 0) st = i;
        if ((isVocal[i] === 0 || i === numFrames - 1) && st >= 0) {
          const en = isVocal[i] === 1 ? i + 1 : i;
          if ((en - st) * 0.02 >= 0.25) {
            islands.push({
              start: Number((st * 0.02).toFixed(3)),
              end: Number((en * 0.02).toFixed(3)),
            });
          }
          st = -1;
        }
      }
      if (!islands.length) return;

      const binOf = (t: number) => Math.min(numFrames - 1, Math.max(0, Math.round(t / 0.02)));

      for (let li = 0; li < targetLines.length; li++) {
        const line = targetLines[li];
        const prevLineEnd = li > 0 ? targetLines[li - 1].endSeconds : 0;
        const nextLineStart =
          li + 1 < targetLines.length ? targetLines[li + 1].startSeconds : line.endSeconds + 5;
        const words = Array.isArray(line.words) ? line.words : [];

        for (let wi = 0; wi < words.length; wi++) {
          const w = words[wi];
          const prevWordEnd = wi > 0 ? words[wi - 1].endSeconds : prevLineEnd;
          const nextWordStart =
            wi + 1 < words.length ? words[wi + 1].startSeconds : Math.min(nextLineStart, line.endSeconds);
          const afterPause =
            wi === 0 || w.startSeconds - prevWordEnd >= 0.22 || isVocal[binOf(w.startSeconds)] === 0;
          if (!afterPause) continue;

          let snapped = w.startSeconds;
          const b = binOf(w.startSeconds);
          if (isVocal[b] === 0) {
            const nextIsl = islands.find(
              (isl) =>
                isl.start >= w.startSeconds - 0.04 &&
                isl.start <= Math.min(nextWordStart - 0.05, w.startSeconds + 2.5)
            );
            if (nextIsl) snapped = Math.max(prevWordEnd + (wi === 0 ? 0.05 : 0.02), nextIsl.start);
          } else {
            const containing = islands.find(
              (isl) => isl.start <= w.startSeconds && isl.end >= w.startSeconds
            );
            if (containing) {
              const lateBy = w.startSeconds - containing.start;
              if (
                lateBy >= 0.12 &&
                lateBy <= 2.0 &&
                containing.start >= prevWordEnd + (wi === 0 ? 0.05 : 0.02)
              ) {
                snapped = containing.start;
              }
            }
          }

          if (Math.abs(snapped - w.startSeconds) >= 0.08) {
            w.startSeconds = Number(snapped.toFixed(2));
            w.sourceStartSeconds = w.startSeconds;
            if (w.endSeconds <= w.startSeconds + 0.05) {
              w.endSeconds = Number(
                Math.min(line.endSeconds, Math.max(nextWordStart, w.startSeconds + 0.15)).toFixed(2)
              );
              w.sourceEndSeconds = w.endSeconds;
            }
          }
        }

        // Only adjust monotonic spacing when the line actually has sufficient span for its words (>= 50ms/word);
        // NEVER push word starts past line.endSeconds to create negative-duration timestamps!
        const lineSpan = Number(line.endSeconds) - Number(line.startSeconds);
        if (words.length > 0 && lineSpan >= words.length * 0.05) {
          for (let wi = 1; wi < words.length; wi++) {
            const maxStartAllowed = Number(line.endSeconds) - (words.length - wi) * 0.04;
            if (words[wi].startSeconds < words[wi - 1].startSeconds + 0.03 && words[wi - 1].startSeconds + 0.03 <= maxStartAllowed) {
              words[wi].startSeconds = Number((words[wi - 1].startSeconds + 0.03).toFixed(3));
              words[wi].sourceStartSeconds = words[wi].startSeconds;
            }
            if (words[wi].endSeconds <= words[wi].startSeconds + 0.02 && words[wi].startSeconds + 0.04 <= Number(line.endSeconds)) {
              words[wi].endSeconds = Number(
                Math.min(line.endSeconds, words[wi].startSeconds + 0.05).toFixed(3)
              );
              words[wi].sourceEndSeconds = words[wi].endSeconds;
            }
          }
          line.startSeconds = words[0].startSeconds;
        }
      }
    } catch (err: any) {
      console.warn('[auto-align] Acoustic vocal onset snap skipped:', err?.message || err);
    }
  }

  if (!cleanLines.length) {
    throw new AutoAlignError('Alignment did not produce valid timestamped lyric words.', 422);
  }

  snapLinesToAcousticVocalOnsets(workDir, cleanLines);

  // Per-Source Performed Lyric Identification & Segment Attribution (Section 08):
  // Map every aligned master timestamp back to the exact EDL segment and underlying VariantSource.
  const edlMath = computeAssemblyTimelineMath(
    fresh.assembly?.segments || [],
    fresh.variants || {},
    fresh.assembly?.loudnessNormalizationTargetDb
  );
  const enabledEdlSegments = edlMath.normalizedSegments.filter((s) => s.enabled);
  const perSourceLineCounts: Record<string, number> = {};
  const perSourceBuckets = new Map<
    string,
    {
      lines: PerformedSourceLyricsRecord['lines'];
      matchedIndices: Set<number>;
      wordCount: number;
      transcriptParts: string[];
    }
  >();

  if (enabledEdlSegments.length > 0) {
    for (const line of cleanLines) {
      const midT = 0.5 * (line.startSeconds + line.endSeconds);
      const matchedSeg =
        enabledEdlSegments.find((s) => {
          const v = fresh.variants?.[s.sourceVariantId];
          const len = Math.max(0, (s.sourceOutSeconds || v?.durationSeconds || 0) - s.sourceInSeconds);
          return midT >= s.destinationStartSeconds - 0.15 && midT <= s.destinationStartSeconds + len + 0.15;
        }) || enabledEdlSegments[enabledEdlSegments.length - 1];

      if (matchedSeg) {
        line.segmentId = matchedSeg.segmentId;
        line.sourceVariantId = matchedSeg.sourceVariantId;
        perSourceLineCounts[matchedSeg.sourceVariantId] =
          (perSourceLineCounts[matchedSeg.sourceVariantId] || 0) + 1;

        for (const w of line.words) {
          w.sourceVariantId = matchedSeg.sourceVariantId;
          const srcOffset = matchedSeg.sourceInSeconds - matchedSeg.destinationStartSeconds;
          w.sourceStartSeconds = Number(Math.max(0, w.startSeconds + srcOffset).toFixed(2));
          w.sourceEndSeconds = Number(Math.max(w.sourceStartSeconds + 0.04, w.endSeconds + srcOffset).toFixed(2));
        }

        const bucket =
          perSourceBuckets.get(matchedSeg.sourceVariantId) || {
            lines: [],
            matchedIndices: new Set<number>(),
            wordCount: 0,
            transcriptParts: [],
          };
        const srcOffset = matchedSeg.sourceInSeconds - matchedSeg.destinationStartSeconds;
        const srcStart = Number(Math.max(0, line.startSeconds + srcOffset).toFixed(2));
        const srcEnd = Number(Math.max(srcStart + 0.08, line.endSeconds + srcOffset).toFixed(2));
        const asrTxt = String(line.matchedAsrText || line.text || '').trim();
        bucket.lines.push({
          index: bucket.lines.length + 1,
          text: asrTxt,
          matchedCanonicalText: line.text,
          matchedCanonicalIndex: Number(line.sourceLineIndex ?? line.lineIndex) + 1,
          startSeconds: srcStart,
          endSeconds: srcEnd,
          confidence: line.confidence,
        });
        bucket.matchedIndices.add(Number(line.sourceLineIndex ?? line.lineIndex) + 1);
        bucket.wordCount += line.words.length;
        if (asrTxt) bucket.transcriptParts.push(asrTxt);
        perSourceBuckets.set(matchedSeg.sourceVariantId, bucket);
      }
    }
  }
  qualityGates.perSourceLineCounts = perSourceLineCounts;

  // Hybrid / Unlocked-Only Manual Override Protection:
  // On the same Master WAV SHA-256, NEVER overwrite locked manual lyric lines or locked word timings
  // unless `operatingMode === 'automatic'` AND `unlockedOnly !== true` AND `forceOverwriteManual === true`.
  const previousSameMasterTimeline =
    fresh.masterTimeline &&
    (!fresh.masterTimeline.alignedToMasterSha256 ||
      fresh.masterTimeline.alignedToMasterSha256 === fresh.masterAudio!.sha256)
      ? fresh.masterTimeline
      : null;
  const activeMode = resolveVocalSyncOperatingMode(
    fresh.vocalOnsetConfig || previousSameMasterTimeline?.vocalOnsetConfig
  );
  if (
    previousSameMasterTimeline &&
    (activeMode === 'hybrid' || activeMode === 'manual' || options.unlockedOnly === true) &&
    options.forceOverwriteManual !== true
  ) {
    const merged = mergeHybridManualLocksIntoAlignedLines(previousSameMasterTimeline, cleanLines);
    cleanLines.splice(0, cleanLines.length, ...merged.mergedLines);
  }

  fresh.masterTimeline = {
    revision: fresh.currentRevision,
    durationSeconds: Number(fresh.masterAudio!.durationSeconds || aligned.durationSeconds || 0),
    lines: cleanLines,
    words: cleanLines.flatMap((l: any) => l.words),
    stats: {
      lineCount: cleanLines.length,
      wordCount: cleanLines.reduce((n: number, l: any) => n + l.words.length, 0),
      overlapCount: 0,
      crossfadeBoundaryWarnings: 0,
    },
    validation: {
      isMonotonic: true,
      boundaryClashes: [],
      confidenceScore: Math.round(averageConfidence * 100),
    },
    alignedToMasterSha256: fresh.masterAudio!.sha256,
    alignedCanonicalLyricsSha256: canonicalLyricsSha256,
    alignerVersion: CURRENT_ALIGNER_VERSION,
  } as any;

  // Automatic Vocal Onset & Instrumental Recognition (Intro, Bridges, Vocal Pauses, Ending):
  // Honors any administrator-verified `firstVocalOnsetSeconds` locked to this Master SHA-256,
  // or auto-detects and clamps unanchored opening cues so captions NEVER intrude into instrumental intros.
  try {
    const detectedOnset = detectVocalOnsetAndInstrumentalsForDraft(fresh);
    const effectiveOnsetSec = detectedOnset.config.firstVocalOnsetSeconds;
    const firstVocalLine = fresh.masterTimeline!.lines.find((l: any) => !l.isProductionDirection && l.text?.trim());
    if (firstVocalLine && firstVocalLine.startSeconds < effectiveOnsetSec - 0.01) {
      const adjusted = buildSurgicallyAdjustedTimelineForOnset(
        fresh,
        effectiveOnsetSec,
        detectedOnset.config.firstVocalOnsetSource,
        detectedOnset.config.updatedBy
      );
      fresh.masterTimeline = adjusted.timeline;
      fresh.vocalOnsetConfig = adjusted.timeline.vocalOnsetConfig;
    } else {
      fresh.masterTimeline!.vocalOnsetConfig = detectedOnset.config;
      fresh.vocalOnsetConfig = detectedOnset.config;
    }
    if (
      fresh.vocalOnsetConfig?.lockedLastVocalEnd &&
      typeof fresh.vocalOnsetConfig.lastVocalEndSeconds === 'number' &&
      options.forceOverwriteManual !== true
    ) {
      fresh.masterTimeline = applyLastVocalEndToTimeline(
        fresh.masterTimeline!,
        fresh.vocalOnsetConfig.lastVocalEndSeconds,
        {
          lockLastEnd: true,
          updatedBy: fresh.vocalOnsetConfig.updatedBy,
          masterSha256: fresh.masterAudio?.sha256,
          masterRevision: fresh.currentRevision,
        }
      );
      fresh.vocalOnsetConfig = fresh.masterTimeline.vocalOnsetConfig;
    }
  } catch (err: any) {
    console.warn('[auto-align] Vocal onset & instrumental detection skipped:', err?.message || err);
  }

  // MANDATORY 4TH SYNCHRONIZATION GATE (Section 16): TIMESTAMP STRUCTURAL INTEGRITY
  // Validate every line and every word timestamp BEFORE declaring synchronization complete!
  const structuralReport = validateTimestampStructuralIntegrity(fresh);
  fresh.masterTimeline!.stats.overlapCount = structuralReport.overlapCount;
  fresh.masterTimeline!.validation.isMonotonic =
    structuralReport.nonMonotonicCount === 0 && structuralReport.overlapCount === 0;
  fresh.masterTimeline!.validation.boundaryClashes = structuralReport.defects
    .slice(0, 25)
    .map((d) => d.message);

  qualityGates.structuralIntegrityPassed = structuralReport.passed;
  qualityGates.structuralIntegrity = structuralReport;
  qualityGates.passed = passedGates && structuralReport.passed;

  if (!structuralReport.passed) {
    // Quarantine failed `auto_alignment.json` cache so retries never silently reuse structurally invalid output!
    invalidateFailedAlignmentCache(workDir, { purgeAsrCache: false });
    const inspectedTimeline = fresh.masterTimeline!;
    await pipelineDraftStorage.updateDraftAtomically(draftId, (latest) => {
      latest.masterTimeline = inspectedTimeline;
      latest.downstreamStatus.timestampsValid = false;
      latest.downstreamStatus.subtitlesValid = false;
      latest.downstreamStatus.videoValid = false;
    });

    throw new AutoAlignError(
      `Gate 04 (Timestamp Structural Integrity) failed: ${structuralReport.invalidLineCount} of ${structuralReport.checkedLineCount} vocal line(s) contain structurally invalid, out-of-bounds, overlapping, or non-monotonic timestamps (first invalid: Line #${structuralReport.firstInvalidLineNumber}). Reconcile canonical lyrics to the performed recording or import missing multi-part audio before video rendering.`,
      422,
      'TIMESTAMP_STRUCTURAL_INTEGRITY_FAILED',
      {
        qualityGates,
        structuralIntegrity: structuralReport,
      }
    );
  }

  await hydrateDraftMultilingualLines(fresh);
  const pkg = generateMultilingualPackage(
    fresh.masterTimeline!,
    fresh.canonicalLyrics.text,
    fresh.primaryLanguage,
    (fresh as any).multilingualCache
  );
  pkg.lines.forEach((pl: any, i: number) => {
    const cue: any = fresh.masterTimeline!.lines[i];
    if (!cue) return;
    cue.urduNastaliq = pl.urduNastaliq || '';
    cue.englishTranslation = pl.englishTranslation || '';
    cue.romanUrdu = pl.romanUrdu || '';
    cue.devanagariUrdu = pl.devanagariUrdu || '';
  });
  exportAllSubtitles(pkg, path.join(draftDir, 'subtitles'), { captionMode: (fresh.video as any)?.captionMode });
  const newTimeline = fresh.masterTimeline!;
  const newCache = (fresh as any).multilingualCache;

  await pipelineDraftStorage.updateDraftAtomically(draftId, (latest) => {
    latest.masterTimeline = newTimeline;
    if (newTimeline.vocalOnsetConfig) {
      latest.vocalOnsetConfig = newTimeline.vocalOnsetConfig;
    }
    // Seed original baseline timing snapshot for "Restore Original Timing" on first alignment of this master
    if (
      !latest.timingHistory ||
      latest.timingHistory.masterSha256 !== latest.masterAudio?.sha256
    ) {
      latest.timingHistory = {
        masterSha256: latest.masterAudio?.sha256,
        masterRevision: latest.currentRevision,
        originalBaseline: {
          id: `base_${Date.now()}`,
          label: `Initial synchronization baseline (Rev ${latest.currentRevision})`,
          createdAt: new Date().toISOString(),
          masterSha256: latest.masterAudio?.sha256,
          masterRevision: latest.currentRevision,
          vocalOnsetConfig: newTimeline.vocalOnsetConfig
            ? structuredClone(newTimeline.vocalOnsetConfig)
            : undefined,
          lines: structuredClone(newTimeline.lines),
        },
        undoStack: [],
        redoStack: [],
      };
    }
    for (const [vid, bucket] of perSourceBuckets.entries()) {
      if (latest.variants?.[vid]) {
        latest.variants[vid].performedLyrics = {
          identifiedAt: new Date().toISOString(),
          detectedLanguage: String(aligned.detectedLanguage || latest.primaryLanguage || 'ur'),
          transcript: bucket.transcriptParts.join(' '),
          wordCount: bucket.wordCount,
          matchedCanonicalLineIndices: Array.from(bucket.matchedIndices).sort((a, b) => a - b),
          lines: bucket.lines,
        };
      }
    }
    (latest as any).multilingualCache = newCache || {};
    latest.downstreamStatus.timestampsValid = true;
    latest.downstreamStatus.subtitlesValid = true;
    latest.downstreamStatus.videoValid = false;
    if (latest.video?.formats) {
      for (const [k, fmt] of Object.entries(latest.video.formats)) {
        if (k.startsWith('lyric_master') && fmt && typeof fmt === 'object') {
          (fmt as any).subtitlesStale = true;
        }
      }
    }
  });

  return {
    engine: aligned.engine,
    model: aligned.model,
    detectedLanguage: aligned.detectedLanguage,
    alignedLineCount: cleanLines.length,
    wordCount: fresh.masterTimeline!.words.length,
    averageMatchConfidence: aligned.averageMatchConfidence,
    qualityGates,
    masterTimeline: fresh.masterTimeline,
  };
}
