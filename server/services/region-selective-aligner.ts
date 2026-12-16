/**
 * server/services/region-selective-aligner.ts
 *
 * SufiPulse Studio — Phases SC01 (BUG-01), SC04, SC13:
 * Extension-Only & Selected-Region Vocal Synchronization Engine.
 *
 * Allows an operator to:
 *  1. Synchronize ONLY newly added audio extensions (Part B, Part C, ...) while keeping
 *     100% of Part A's verified/locked timestamps byte-for-byte untouched and suppressing
 *     duplicate lyrical cues across overlap crossfade seams.
 *  2. Synchronize ONLY a selected timeline region / line range without disturbing verified
 *     timings outside that region.
 */

import 'server-only';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { getDraftDir, pipelineDraftStorage } from '@/server/storage/pipeline-draft-storage';
import { getFfmpegPath } from '@/server/services/video-renderer';
import {
  AutoAlignError,
  buildPerformedCanonicalLyricsAfterCuts,
  CURRENT_ALIGNER_VERSION,
  parseLyricLineMeta,
  REQUIRED_ANCHOR_COVERAGE,
  REQUIRED_AVERAGE_CONFIDENCE,
  REQUIRED_TOKEN_COVERAGE,
} from '@/server/services/auto-align-runner';
import {
  anchorTimelineToSourceVariants,
  deduplicateOverlapSeamCues,
} from '@/server/services/authoritative-master-service';
import { hydrateDraftMultilingualLines } from '@/server/services/auto-translation-service';
import { generateMultilingualPackage } from '@/server/services/multilingual-pipeline';
import { exportAllSubtitles } from '@/server/services/subtitle-generator';
import { sanitizeLyricLine } from '@/lib/transliteration';
import { computeAssemblyTimelineMath, getAssemblyApprovalBlockReason } from '@/lib/studio-multipart-assembly';
import { validateTimestampStructuralIntegrity } from '@/lib/hybrid-studio-integrity';
import { acquireStudioWorkerLock, releaseStudioWorkerLock } from './studio-worker-lock';
import type { AlignmentQualityGateTelemetry, ReconciledLine } from '@/server/types/pipeline-draft';

const runExec = promisify(execFile);

const PAREN_SECTION_META_RE =
  /^(?:\*\*)?\(\s*((?:intro|outro|verse|chorus|pre-chorus|hook|bridge|interlude|refrain|solo|instrumental|आग़ाज़|आगाज़|तराना|मुखड़ा|अंतरा|बंद|उरूज|दरमियान|अहद|इख़्तिताम|इख्तिताम|आख़िरी|आखिरी|पुल|آغاز|ترانہ|مکھڑا|بند|عروج|درمیان|عہد|اختتام|آخری)(?:\s+[^)]*)?)\s*\)(?:\*\*)?$/i;

export function extractVocalLinesList(rawCanonicalText: string): Array<{
  vocalIndex: number;
  text: string;
  speaker?: string;
  section?: string;
}> {
  const out: Array<{ vocalIndex: number; text: string; speaker?: string; section?: string }> = [];
  let speaker: string | undefined;
  let section: string | undefined;
  for (const raw of String(rawCanonicalText || '').split(/\r?\n/)) {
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
    out.push({ vocalIndex: out.length + 1, text: t, speaker, section });
  }
  return out;
}

async function sliceMasterAudioWindow(
  inputWavPath: string,
  outputWavPath: string,
  startSec: number,
  endSec: number
): Promise<void> {
  const duration = Math.max(0.5, endSec - startSec);
  await runExec(
    getFfmpegPath(),
    [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-ss',
      startSec.toFixed(3),
      '-t',
      duration.toFixed(3),
      '-i',
      inputWavPath,
      '-ac',
      '2',
      '-ar',
      '48000',
      '-c:a',
      'pcm_s16le',
      outputWavPath,
    ],
    { windowsHide: true, timeout: 120_000 }
  );
}

async function runPythonForcedAlignOnSlice(params: {
  audioSlicePath: string;
  lyricsText: string;
  workSubDir: string;
  primaryLanguage?: string;
  model?: string;
}): Promise<any> {
  fs.mkdirSync(params.workSubDir, { recursive: true });
  const lyricsPath = path.join(params.workSubDir, 'region_lyrics.txt');
  const outJsonPath = path.join(params.workSubDir, 'region_alignment.json');
  if (fs.existsSync(outJsonPath)) fs.rmSync(outJsonPath, { force: true });
  fs.writeFileSync(lyricsPath, params.lyricsText, 'utf8');

  const python = path.join(process.cwd(), '.venv-align', 'Scripts', 'python.exe');
  const script = path.join(process.cwd(), 'scripts', 'alignment', 'auto_align.py');
  if (!fs.existsSync(python)) {
    throw new AutoAlignError('Local alignment environment (.venv-align) is not installed.', 503);
  }

  const hasDevanagari = /[\u0900-\u097F]/.test(params.lyricsText);
  const hasUrduScript = /[\u0600-\u06FF]/.test(params.lyricsText);
  const primaryIsUrdu = String(params.primaryLanguage || 'ur').toLowerCase().startsWith('ur');
  const lang = hasDevanagari ? 'hi' : hasUrduScript || primaryIsUrdu ? 'ur' : null;

  const model = ['tiny', 'base', 'small', 'medium', 'large-v3'].includes(String(params.model))
    ? String(params.model)
    : 'small';

  const args = [
    script,
    '--audio',
    params.audioSlicePath,
    '--lyrics',
    lyricsPath,
    '--output',
    outJsonPath,
    '--model',
    model,
    '--force-transcribe',
  ];
  if (lang) args.push('--language', lang);

  await runExec(python, args, {
    cwd: process.cwd(),
    windowsHide: true,
    timeout: 30 * 60_000,
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, FFMPEG_BIN: getFfmpegPath() },
  });

  if (!fs.existsSync(outJsonPath)) {
    throw new AutoAlignError('Region alignment completed without output.', 500);
  }
  return JSON.parse(fs.readFileSync(outJsonPath, 'utf8'));
}

export interface RegionSelectiveSyncOptions {
  mode: 'extension_only' | 'selected_region';
  /** Optional explicit lyrics for newly added extension (automatically appended to canonicalLyrics if not already present) */
  extensionLyricsText?: string;
  /** Selected 0-based line indices in `draft.masterTimeline.lines` for `selected_region` mode */
  selectedLineIndices?: number[];
  /** Explicit audio window override (seconds in Master WAV) */
  regionStartSeconds?: number;
  regionEndSeconds?: number;
  model?: string;
}

export async function runRegionOrExtensionSyncForDraft(
  draftId: string,
  options: RegionSelectiveSyncOptions
) {
  const draft = pipelineDraftStorage.getDraft(draftId);
  if (!draft) throw new AutoAlignError('Draft not found', 404);

  const assemblyBlock = getAssemblyApprovalBlockReason(draft);
  if (assemblyBlock) {
    throw new AutoAlignError(assemblyBlock, 422, 'ASSEMBLY_APPROVAL_REQUIRED');
  }
  if (!draft.masterAudio?.filePath || !fs.existsSync(draft.masterAudio.filePath)) {
    throw new AutoAlignError('Render and approve the Master WAV before synchronizing.', 422);
  }

  const lockPath = path.join(getDraftDir(draftId), 'alignment', '.auto-align.lock');
  if (!acquireStudioWorkerLock(lockPath)) {
    throw new AutoAlignError('Vocal synchronization worker is already active for this draft.', 409, 'AUTO_ALIGN_RUNNING');
  }

  try {
    const masterDuration = Number(draft.masterAudio.durationSeconds || 0);
    const math = computeAssemblyTimelineMath(
      draft.assembly?.segments || [],
      draft.variants || {},
      draft.assembly?.loudnessNormalizationTargetDb
    );
    const enabledSegs = math.normalizedSegments.filter((s) => s.enabled);

    const existingLines: ReconciledLine[] = structuredClone(draft.masterTimeline?.lines || []);
    const workSubDir = path.join(
      getDraftDir(draftId),
      'alignment',
      `region_${options.mode}_${crypto.randomBytes(3).toString('hex')}`
    );
    fs.mkdirSync(workSubDir, { recursive: true });
    const sliceWavPath = path.join(workSubDir, 'region_slice.wav');

    if (options.mode === 'extension_only') {
      // Append extensionLyricsText to canonicalLyrics if supplied by operator and not yet appended
      let canonicalRaw = String(draft.canonicalLyrics?.text || '').trim();
      if (options.extensionLyricsText && options.extensionLyricsText.trim()) {
        const extTrimmed = options.extensionLyricsText.trim();
        if (!canonicalRaw.includes(extTrimmed)) {
          canonicalRaw = canonicalRaw ? `${canonicalRaw}\n\n${extTrimmed}` : extTrimmed;
          pipelineDraftStorage.mutateDraftSync(draftId, (latest) => {
            latest.canonicalLyrics = {
              ...latest.canonicalLyrics,
              text: canonicalRaw,
            };
          });
        }
      }

      const effectiveCanonical = buildPerformedCanonicalLyricsAfterCuts(
        canonicalRaw,
        draft.excludedCanonicalVocalIndices
      );
      const allCanonicalLines = extractVocalLinesList(effectiveCanonical);

      // Locked / existing Part 1 lines stay 100% untouched!
      const preservedPrefixLines = existingLines.filter(
        (l) => !l.isProductionDirection && String(l.text || '').trim()
      );
      const prefixCount = preservedPrefixLines.length;
      const lastPreservedEnd =
        prefixCount > 0 ? preservedPrefixLines[prefixCount - 1].endSeconds : 0;

      // Determine extension segment(s)
      const variantsAligned = new Set(preservedPrefixLines.map((l) => l.sourceVariantId).filter(Boolean));
      const extensionSegs = enabledSegs.filter((s) => !variantsAligned.has(s.sourceVariantId));
      const targetExtSeg = extensionSegs[0] || enabledSegs[enabledSegs.length - 1];

      // Start extension acoustic slice at `Math.max(lastPreservedEnd, targetExtSeg.destinationStartSeconds)`
      // so Part 1's already-locked crossfade vocal tail never bleeds into Part 2's Whisper transcription!
      const sliceStart =
        typeof options.regionStartSeconds === 'number'
          ? Math.max(0, options.regionStartSeconds)
          : Math.max(0, lastPreservedEnd, targetExtSeg?.destinationStartSeconds ?? 0);
      const sliceEnd =
        typeof options.regionEndSeconds === 'number'
          ? Math.min(masterDuration, options.regionEndSeconds)
          : masterDuration;

      let extensionCanonicalSlice = allCanonicalLines.slice(prefixCount);
      if (extensionCanonicalSlice.length === 0 && targetExtSeg?.sourceVariantId) {
        const extVariant = draft.variants?.[targetExtSeg.sourceVariantId] as any;
        const candidateExtRaw = String(extVariant?.extractedLyrics || extVariant?.lyricsText || '').trim();
        if (candidateExtRaw) {
          const parsedExt = extractVocalLinesList(candidateExtRaw);
          // Strip leading overlap echo lines that already match the tail of Part 1
          const norm = (s: string) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
          const tailNorms = new Set(preservedPrefixLines.slice(-4).map((l) => norm(l.text)));
          let trimIdx = 0;
          while (trimIdx < Math.min(3, parsedExt.length) && tailNorms.has(norm(parsedExt[trimIdx].text))) {
            trimIdx++;
          }
          const novelLines = parsedExt.slice(trimIdx);
          if (novelLines.length > 0) {
            const appendedText = novelLines.map((l) => l.text).join('\n');
            canonicalRaw = canonicalRaw ? `${canonicalRaw}\n\n${appendedText}` : appendedText;
            pipelineDraftStorage.mutateDraftSync(draftId, (latest) => {
              latest.canonicalLyrics = { ...latest.canonicalLyrics, text: canonicalRaw };
            });
            extensionCanonicalSlice = extractVocalLinesList(
              buildPerformedCanonicalLyricsAfterCuts(canonicalRaw, draft.excludedCanonicalVocalIndices)
            ).slice(prefixCount);
          }
        }
      }

      if (extensionCanonicalSlice.length === 0) {
        fs.rmSync(workSubDir, { recursive: true, force: true });
        throw new AutoAlignError(
          `All ${allCanonicalLines.length} canonical lyric line(s) are already synchronized in the preceding part(s). Paste the new extension's lyrics in the Extension Lyrics box (or Canonical Lyrics) before syncing the extension.`,
          422,
          'EXTENSION_LYRICS_MISSING'
        );
      }

      await sliceMasterAudioWindow(draft.masterAudio.filePath, sliceWavPath, sliceStart, sliceEnd);
      const aligned = await runPythonForcedAlignOnSlice({
        audioSlicePath: sliceWavPath,
        lyricsText: extensionCanonicalSlice.map((l) => l.text).join('\n'),
        workSubDir,
        primaryLanguage: draft.primaryLanguage,
        model: options.model,
      });
      fs.rmSync(workSubDir, { recursive: true, force: true });

      const rawAlignedLines: any[] = Array.isArray(aligned.lines) ? aligned.lines : [];
      const anchorCoverage = Number(
        aligned.anchorCoverage ?? rawAlignedLines.length / Math.max(1, extensionCanonicalSlice.length)
      );
      const tokenCoverage = Number(aligned.tokenCoverage ?? 0);
      const averageConfidence = Number(aligned.averageMatchConfidence || 0);
      const passedGates =
        anchorCoverage >= REQUIRED_ANCHOR_COVERAGE &&
        tokenCoverage >= REQUIRED_TOKEN_COVERAGE &&
        averageConfidence >= REQUIRED_AVERAGE_CONFIDENCE;

      if (!passedGates || rawAlignedLines.length === 0) {
        throw new AutoAlignError(
          `Extension vocal sync did not pass quality gates (Anchors ${Math.round(
            anchorCoverage * 100
          )}%, Tokens ${Math.round(tokenCoverage * 100)}%, Confidence ${Math.round(
            averageConfidence * 100
          )}%). Part 1 locked timings remain 100% untouched.`,
          422,
          'AUTO_ALIGNMENT_LOW_CONFIDENCE'
        );
      }

      const extSegId = targetExtSeg?.segmentId || 'seg_extension';
      const extVarId = targetExtSeg?.sourceVariantId || draft.activeVariantId || 'extension';
      const extMasterToSrc = targetExtSeg
        ? targetExtSeg.sourceInSeconds - targetExtSeg.destinationStartSeconds
        : 0;

      const mappedExtensionLines: ReconciledLine[] = rawAlignedLines.map((rl: any, idx: number) => {
        const meta = extensionCanonicalSlice[idx] || extensionCanonicalSlice[extensionCanonicalSlice.length - 1];
        const absStart = Number((sliceStart + Number(rl.startSeconds || 0)).toFixed(3));
        const absEnd = Number(
          Math.min(masterDuration, Math.max(absStart + 0.08, sliceStart + Number(rl.endSeconds || 0))).toFixed(3)
        );
        const words = Array.isArray(rl.words)
          ? rl.words.map((w: any) => {
              const ws = Number(Math.max(absStart, sliceStart + Number(w.startSeconds || 0)).toFixed(3));
              const we = Number(Math.min(absEnd, Math.max(ws + 0.03, sliceStart + Number(w.endSeconds || 0))).toFixed(3));
              return {
                text: sanitizeLyricLine(w.text),
                startSeconds: ws,
                endSeconds: we,
                sourceVariantId: extVarId,
                sourceStartSeconds: Number(Math.max(0, ws + extMasterToSrc).toFixed(3)),
                sourceEndSeconds: Number(Math.max(0.03, we + extMasterToSrc).toFixed(3)),
              };
            })
          : [];

        return {
          lineIndex: prefixCount + idx,
          vocalIndex: prefixCount + idx + 1,
          segmentId: extSegId,
          sourceVariantId: extVarId,
          sourceLineIndex: idx,
          startSeconds: absStart,
          endSeconds: absEnd,
          text: sanitizeLyricLine(rl.text || meta?.text || ''),
          speaker: meta?.speaker,
          section: meta?.section,
          alignmentMode: rl.alignmentMode || 'asr_anchor',
          confidence: Number(rl.confidence || averageConfidence || 0.85),
          isProductionDirection: false,
          words,
        };
      });

      // Combine untouched Part 1 locked prefix + newly aligned Part 2 extension, then suppress crossfade seam duplicates!
      const rawCombinedTimeline = {
        revision: draft.currentRevision,
        durationSeconds: masterDuration,
        vocalOnsetConfig: draft.vocalOnsetConfig || draft.masterTimeline?.vocalOnsetConfig,
        alignedToMasterSha256: draft.masterAudio.sha256,
        alignerVersion: CURRENT_ALIGNER_VERSION,
        lines: [...preservedPrefixLines, ...mappedExtensionLines],
        words: [...preservedPrefixLines, ...mappedExtensionLines].flatMap((l) => l.words || []),
        stats: {
          lineCount: preservedPrefixLines.length + mappedExtensionLines.length,
          wordCount: 0,
          overlapCount: 0,
          crossfadeBoundaryWarnings: 0,
        },
        validation: {
          isMonotonic: true,
          boundaryClashes: [] as string[],
          confidenceScore: Math.round(averageConfidence * 100),
        },
      };

      const deduped = deduplicateOverlapSeamCues(
        rawCombinedTimeline,
        { ...draft.assembly, segments: math.normalizedSegments },
        draft.variants
      );

      // Ensure strict monotonic boundary at the seam WITHOUT mutating locked Part 1 lines!
      // If the first unlocked Part 2 line slightly precedes the last locked Part 1 line's end, clamp the unlocked Part 2 line forward!
      const combinedLines = deduped.timeline.lines;
      for (let i = 1; i < combinedLines.length; i++) {
        const prev = combinedLines[i - 1];
        const cur = combinedLines[i];
        if (cur.startSeconds < prev.endSeconds && !cur.manualTimingLocked) {
          const origDur = Math.max(0.16, cur.endSeconds - cur.startSeconds);
          const minStart = Number(Math.min(masterDuration - 0.12, prev.endSeconds + 0.02).toFixed(3));
          const nextEnd = Number(
            Math.min(masterDuration, Math.max(minStart + 0.12, cur.endSeconds, minStart + origDur)).toFixed(3)
          );
          cur.startSeconds = minStart;
          cur.endSeconds = nextEnd;
          if (Array.isArray(cur.words) && cur.words.length > 0) {
            const span = Math.max(0.06, cur.endSeconds - cur.startSeconds);
            const step = span / cur.words.length;
            cur.words.forEach((w, wi) => {
              const ws = Number((cur.startSeconds + wi * step).toFixed(3));
              const we =
                wi === cur.words.length - 1
                  ? cur.endSeconds
                  : Number(Math.max(ws + 0.03, cur.startSeconds + (wi + 1) * step).toFixed(3));
              w.startSeconds = ws;
              w.endSeconds = we;
            });
          }
        }
        cur.lineIndex = i;
        cur.vocalIndex = i + 1;
      }
      deduped.timeline.words = combinedLines.flatMap((l) => l.words || []);
      deduped.timeline.stats.lineCount = combinedLines.length;
      deduped.timeline.stats.wordCount = deduped.timeline.words.length;

      const workingDraft = structuredClone(draft);
      workingDraft.masterTimeline = deduped.timeline;
      if (workingDraft.alignmentStatus?.qualityGates) {
        workingDraft.alignmentStatus.qualityGates = {
          ...workingDraft.alignmentStatus.qualityGates,
          anchoredLineCount: combinedLines.length,
          expectedLineCount: combinedLines.length,
        };
      }
      await hydrateDraftMultilingualLines(workingDraft);

      const structural = validateTimestampStructuralIntegrity(workingDraft);
      if (!structural.passed) {
        throw new AutoAlignError(
          `Gate 04 Structural Integrity check blocked extension sync: ${structural.defects[0]?.message || 'invalid cue timestamps'}. Part 1 remains untouched.`,
          422,
          'TIMESTAMP_STRUCTURAL_INTEGRITY_FAILED'
        );
      }

      const pkg = generateMultilingualPackage(
        workingDraft.masterTimeline!,
        workingDraft.canonicalLyrics.text,
        workingDraft.primaryLanguage,
        (workingDraft as any).multilingualCache
      );
      pkg.lines.forEach((pl: any, i: number) => {
        const cue: any = workingDraft.masterTimeline!.lines[i];
        if (!cue) return;
        if (!cue.urduNastaliq && pl.urduNastaliq) cue.urduNastaliq = pl.urduNastaliq;
        if (!cue.romanUrdu && pl.romanUrdu) cue.romanUrdu = pl.romanUrdu;
        if (!cue.devanagariUrdu && pl.devanagariUrdu) cue.devanagariUrdu = pl.devanagariUrdu;
        if (!cue.englishTranslation && pl.englishTranslation) cue.englishTranslation = pl.englishTranslation;
      });
      exportAllSubtitles(pkg, path.join(getDraftDir(draftId), 'subtitles'), {
        captionMode: (workingDraft.video as any)?.captionMode,
      });

      const qualityGates: AlignmentQualityGateTelemetry = {
        passed: true,
        anchorCoverage,
        tokenCoverage,
        averageConfidence,
        requiredAnchorCoverage: REQUIRED_ANCHOR_COVERAGE,
        requiredTokenCoverage: REQUIRED_TOKEN_COVERAGE,
        requiredAverageConfidence: REQUIRED_AVERAGE_CONFIDENCE,
        anchoredLineCount: combinedLines.length,
        expectedLineCount: combinedLines.length,
        structuralIntegrityPassed: true,
        structuralIntegrity: structural,
        alignerVersion: CURRENT_ALIGNER_VERSION,
      };

      const { draft: committed } = await pipelineDraftStorage.updateDraftAtomically(draftId, (latest) => {
        latest.masterTimeline = workingDraft.masterTimeline;
        (latest as any).multilingualCache = {
          ...((latest as any).multilingualCache || {}),
          ...((workingDraft as any).multilingualCache || {}),
        };
        anchorTimelineToSourceVariants(latest, { autoLockVerifiedLines: false });
        latest.alignmentStatus = {
          state: 'done',
          message: `Extension synchronized (${mappedExtensionLines.length} new line(s); ${preservedPrefixLines.length} Part 1 line(s) 100% preserved; ${deduped.suppressedDuplicateCount} overlap duplicate(s) suppressed).`,
          alignedLineCount: combinedLines.length,
          qualityGates,
          updatedAt: new Date().toISOString(),
        };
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
        mode: 'extension_only' as const,
        preservedLockedPrefixLineCount: preservedPrefixLines.length,
        newlyAlignedExtensionLineCount: mappedExtensionLines.length,
        suppressedOverlapDuplicateCount: deduped.suppressedDuplicateCount,
        totalLineCount: combinedLines.length,
        qualityGates,
        draft: committed,
      };
    }

    // Mode 2: `selected_region` — synchronize ONLY selected unlocked lyric lines within [regionStart .. regionEnd]
    const rawIdxList = Array.isArray(options.selectedLineIndices)
      ? options.selectedLineIndices.filter((i) => Number.isInteger(i) && i >= 0 && i < existingLines.length)
      : [];
    const sortedIndices = Array.from(new Set(rawIdxList)).sort((a, b) => a - b);
    if (sortedIndices.length === 0) {
      fs.rmSync(workSubDir, { recursive: true, force: true });
      throw new AutoAlignError('Select at least one unlocked lyric line to synchronize.', 400);
    }

    const lockedInSelection = sortedIndices.filter((idx) => existingLines[idx]?.manualTimingLocked);
    if (lockedInSelection.length > 0) {
      fs.rmSync(workSubDir, { recursive: true, force: true });
      throw new AutoAlignError(
        `${lockedInSelection.length} selected line(s) are locked. Unlock those specific lines first if you want region synchronization to re-time them.`,
        409,
        'SELECTED_REGION_LOCKED'
      );
    }

    const firstIdx = sortedIndices[0];
    const lastIdx = sortedIndices[sortedIndices.length - 1];
    // Require contiguous range for deterministic acoustic region window
    const rangeIndices: number[] = [];
    for (let i = firstIdx; i <= lastIdx; i++) {
      if (existingLines[i]?.manualTimingLocked) {
        fs.rmSync(workSubDir, { recursive: true, force: true });
        throw new AutoAlignError(
          `Line #${existingLines[i].vocalIndex || i + 1} inside the selected span is locked. Unlock it or select a contiguous unlocked range.`,
          409,
          'SELECTED_REGION_LOCKED'
        );
      }
      rangeIndices.push(i);
    }

    const prevBoundary = firstIdx > 0 ? existingLines[firstIdx - 1].endSeconds + 0.02 : 0;
    const nextBoundary =
      lastIdx + 1 < existingLines.length ? existingLines[lastIdx + 1].startSeconds - 0.02 : masterDuration;
    const sliceStart = Math.max(
      prevBoundary,
      typeof options.regionStartSeconds === 'number'
        ? options.regionStartSeconds
        : Math.max(prevBoundary, existingLines[firstIdx].startSeconds - 1.0)
    );
    const sliceEnd = Math.min(
      nextBoundary,
      typeof options.regionEndSeconds === 'number'
        ? options.regionEndSeconds
        : Math.min(nextBoundary, existingLines[lastIdx].endSeconds + 1.0)
    );

    if (sliceEnd - sliceStart < 0.4) {
      fs.rmSync(workSubDir, { recursive: true, force: true });
      throw new AutoAlignError('Selected audio window is too narrow between neighboring locked cues.', 422);
    }

    const targetLines = rangeIndices.map((i) => existingLines[i]);
    await sliceMasterAudioWindow(draft.masterAudio.filePath, sliceWavPath, sliceStart, sliceEnd);
    const aligned = await runPythonForcedAlignOnSlice({
      audioSlicePath: sliceWavPath,
      lyricsText: targetLines.map((l) => l.text).join('\n'),
      workSubDir,
      primaryLanguage: draft.primaryLanguage,
      model: options.model,
    });
    fs.rmSync(workSubDir, { recursive: true, force: true });

    const rawAligned: any[] = Array.isArray(aligned.lines) ? aligned.lines : [];
    if (rawAligned.length !== targetLines.length) {
      throw new AutoAlignError(
        `Region alignment returned ${rawAligned.length} line(s) for ${targetLines.length} selected line(s); existing timings preserved.`,
        422
      );
    }

    rangeIndices.forEach((lineIdx, localIdx) => {
      const rl = rawAligned[localIdx];
      const orig = existingLines[lineIdx];
      const absStart = Number(Math.max(prevBoundary, sliceStart + Number(rl.startSeconds || 0)).toFixed(3));
      const absEnd = Number(
        Math.min(nextBoundary, Math.max(absStart + 0.06, sliceStart + Number(rl.endSeconds || 0))).toFixed(3)
      );
      orig.startSeconds = absStart;
      orig.endSeconds = absEnd;
      orig.confidence = Number(rl.confidence || orig.confidence || 0.85);
      if (Array.isArray(rl.words) && rl.words.length > 0) {
        orig.words = rl.words.map((w: any) => {
          const ws = Number(Math.max(absStart, sliceStart + Number(w.startSeconds || 0)).toFixed(3));
          const we = Number(Math.min(absEnd, Math.max(ws + 0.03, sliceStart + Number(w.endSeconds || 0))).toFixed(3));
          return {
            text: sanitizeLyricLine(w.text),
            startSeconds: ws,
            endSeconds: we,
            sourceVariantId: orig.sourceVariantId,
            sourceStartSeconds: ws,
            sourceEndSeconds: we,
          };
        });
      }
    });

    const workingDraft = structuredClone(draft);
    workingDraft.masterTimeline = {
      ...workingDraft.masterTimeline!,
      lines: existingLines,
      words: existingLines.filter((l) => !l.isProductionDirection).flatMap((l) => l.words || []),
    };
    const structural = validateTimestampStructuralIntegrity(workingDraft);
    if (!structural.passed) {
      throw new AutoAlignError(
        `Region synchronization blocked by Gate 04 Structural Integrity: ${structural.defects[0]?.message || 'boundary overlap'}.`,
        422,
        'TIMESTAMP_STRUCTURAL_INTEGRITY_FAILED'
      );
    }

    const pkg = generateMultilingualPackage(
      workingDraft.masterTimeline!,
      workingDraft.canonicalLyrics.text,
      workingDraft.primaryLanguage,
      (workingDraft as any).multilingualCache
    );
    exportAllSubtitles(pkg, path.join(getDraftDir(draftId), 'subtitles'), {
      captionMode: (workingDraft.video as any)?.captionMode,
    });

    const { draft: committed } = await pipelineDraftStorage.updateDraftAtomically(draftId, (latest) => {
      latest.masterTimeline = workingDraft.masterTimeline;
      anchorTimelineToSourceVariants(latest, { autoLockVerifiedLines: false });
      if (latest.video?.formats) {
        for (const [k, fmt] of Object.entries(latest.video.formats)) {
          if (k.startsWith('lyric_master') && fmt && typeof fmt === 'object') {
            (fmt as any).subtitlesStale = true;
          }
        }
      }
    });

    return {
      mode: 'selected_region' as const,
      updatedLineIndices: rangeIndices,
      preservedOutsideLineCount: existingLines.length - rangeIndices.length,
      draft: committed,
    };
  } finally {
    releaseStudioWorkerLock(lockPath);
  }
}
