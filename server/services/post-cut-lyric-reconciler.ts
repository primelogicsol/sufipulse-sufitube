/**
 * server/services/post-cut-lyric-reconciler.ts
 *
 * SufiPulse Studio — Sections 14, 15, 17, 18:
 * Post-Cut Performed Lyric Sequence Reconciliation, 4-Language Subtitle Exclusion,
 * Editorial Translation Preservation, and Downstream Invalidation.
 */

import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import { getDraftDir } from '@/server/storage/pipeline-draft-storage';
import { computeAssemblyTimelineMath, resolveCompositionMode } from '@/lib/studio-multipart-assembly';
import {
  validateDraftVocalSynchronization,
  validateTimestampStructuralIntegrity,
} from '@/lib/hybrid-studio-integrity';
import { generateMultilingualPackage } from './multilingual-pipeline';
import { exportAllSubtitles } from './subtitle-generator';
import { buildCanonicalLyricTruthRegistry } from './auto-translation-service';
import { buildInstrumentalMapFromTimeline } from '@/lib/vocal-onset-instrumental';
import type {
  PipelineDraft,
  ReconciledLine,
  ReconciledMasterTimeline,
  ReconciledWord,
} from '@/server/types/pipeline-draft';

/**
 * Locate the most recent pre-cut synchronized timeline (either current `draft.masterTimeline`
 * or the newest `timelineSnapshot` in `draft.assemblyRevisions` that had synchronized lines).
 */
function findBaselineSourceTimeline(draft: PipelineDraft): ReconciledMasterTimeline | null {
  if (draft.masterTimeline && Array.isArray(draft.masterTimeline.lines) && draft.masterTimeline.lines.length > 0) {
    return draft.masterTimeline;
  }
  const revs = draft.assemblyRevisions || [];
  for (let i = revs.length - 1; i >= 0; i--) {
    const snap = revs[i]?.timelineSnapshot;
    if (snap && Array.isArray(snap.lines) && snap.lines.length > 0) {
      return snap;
    }
  }
  return null;
}

/**
 * Reconciles synchronized lyric lines against the newly rendered edited Master WAV:
 *  - Strictly removes any lyric lines whose audio passage was cut out (`excludedCanonicalVocalIndices`
 *    or falling outside enabled EDL source windows) so removed words NEVER appear in any of the 4 tracks.
 *  - Remaps retained lyric & word timestamps to the new master timeline (`t_master = destStart + (t_src - srcIn)`).
 *  - Preserves all previously approved 4-language editorial translations (`draft.multilingualCache`).
 *  - Purges stale subtitle caches and re-exports clean 4-language subtitles ONLY when structural & linguistic
 *    validation passes.
 */
export function reconcileTimelineAndSubtitlesAfterMasterEdit(
  draft: PipelineDraft,
  renderedMasterDurationSeconds: number,
  renderedMasterSha256: string
): {
  timeline: ReconciledMasterTimeline;
  retainedLineCount: number;
  excludedLineCount: number;
  structuralIntegrityPassed: boolean;
  structuralIntegrity?: ReturnType<typeof validateTimestampStructuralIntegrity>;
  effectiveExcludedCanonicalVocalIndices?: number[];
  subtitlesReexported: boolean;
} {
  const variants = draft.variants || {};
  const primaryVariantId =
    draft.activeVariantId ||
    Object.values(variants).find((v) => v && v.sourceType === 'audio_upload')?.variantId ||
    'primary';

  const math = computeAssemblyTimelineMath(
    draft.assembly?.segments || [],
    variants,
    draft.assembly?.loudnessNormalizationTargetDb
  );
  const enabledSegments = math.normalizedSegments.filter((s) => s.enabled);
  const baseline = findBaselineSourceTimeline(draft);
  const explicitExcluded = new Set<number>(draft.excludedCanonicalVocalIndices || []);

  // Purge any previous disk subtitle / layout files first so stale removed lyrics can NEVER survive!
  const subDir = path.join(getDraftDir(draft.draftId), 'subtitles');
  try {
    if (fs.existsSync(subDir)) {
      for (const f of fs.readdirSync(subDir)) {
        if (
          f.endsWith('.vtt') ||
          f.endsWith('.srt') ||
          f.endsWith('.ass') ||
          f.startsWith('caption_layout_')
        ) {
          fs.rmSync(path.join(subDir, f), { force: true });
        }
      }
    }
  } catch {}

  if (!baseline || !baseline.lines?.length || enabledSegments.length === 0) {
    const emptyTimeline: ReconciledMasterTimeline = {
      revision: draft.currentRevision,
      durationSeconds: Number(renderedMasterDurationSeconds.toFixed(3)),
      alignedToMasterSha256: renderedMasterSha256,
      lines: [],
      words: [],
      stats: { lineCount: 0, wordCount: 0, overlapCount: 0, crossfadeBoundaryWarnings: 0 },
      validation: { isMonotonic: true, boundaryClashes: [], confidenceScore: 0 },
    };
    return {
      timeline: emptyTimeline,
      retainedLineCount: 0,
      excludedLineCount: 0,
      structuralIntegrityPassed: false,
      subtitlesReexported: false,
    };
  }

  const remappedLines: ReconciledLine[] = [];
  const allWords: ReconciledWord[] = [];
  let excludedLineCount = 0;

  for (let i = 0; i < baseline.lines.length; i++) {
    const srcLine = baseline.lines[i];
    if (!srcLine || srcLine.isProductionDirection || !String(srcLine.text || '').trim()) continue;

    const origVocalIdx = Number(srcLine.vocalIndex || i + 1);
    if (explicitExcluded.has(origVocalIdx)) {
      excludedLineCount++;
      continue;
    }

    const lineVariantId =
      srcLine.sourceVariantId && variants[srcLine.sourceVariantId]
        ? srcLine.sourceVariantId
        : primaryVariantId;

    const srcWords = Array.isArray(srcLine.words) ? srcLine.words : [];
    const lineSrcStart =
      srcWords.length > 0 && Number.isFinite(Number(srcWords[0].sourceStartSeconds))
        ? Number(srcWords[0].sourceStartSeconds)
        : Number(srcLine.startSeconds);
    const lineSrcEnd =
      srcWords.length > 0 && Number.isFinite(Number(srcWords[srcWords.length - 1].sourceEndSeconds))
        ? Number(srcWords[srcWords.length - 1].sourceEndSeconds)
        : Number(srcLine.endSeconds);
    const lineSrcDur = Math.max(0.01, lineSrcEnd - lineSrcStart);

    // Check every enabled segment referencing `lineVariantId` (supports repeated segments in Mode 03 Composite too!)
    let matchedAtLeastOnce = false;
    for (const seg of enabledSegments) {
      if (seg.sourceVariantId !== lineVariantId) continue;
      if (Array.isArray(seg.excludedLineIndexes) && seg.excludedLineIndexes.includes(origVocalIdx)) {
        continue;
      }
      const v = variants[seg.sourceVariantId];
      const segIn = seg.sourceInSeconds;
      const segOut = seg.sourceOutSeconds || v?.durationSeconds || 0;

      const ovStart = Math.max(lineSrcStart, segIn);
      const ovEnd = Math.min(lineSrcEnd, segOut);
      const ov = ovEnd - ovStart;

      // Require >= 55% of the sung line to remain inside the retained segment window; otherwise the lyric was cut!
      if (ov < lineSrcDur * 0.55 || ov <= 0.04) {
        continue;
      }

      const masterStart = Number((seg.destinationStartSeconds + (ovStart - segIn)).toFixed(3));
      const masterEnd = Number((seg.destinationStartSeconds + (ovEnd - segIn)).toFixed(3));

      const mappedWords: ReconciledWord[] = [];
      for (const w of srcWords) {
        const wSrcStart = Number.isFinite(Number(w.sourceStartSeconds))
          ? Number(w.sourceStartSeconds)
          : Number(w.startSeconds);
        const wSrcEnd = Number.isFinite(Number(w.sourceEndSeconds))
          ? Number(w.sourceEndSeconds)
          : Number(w.endSeconds);

        if (wSrcEnd <= segIn + 0.005 || wSrcStart >= segOut - 0.005) {
          continue; // Cut word omitted cleanly
        }
        const cwStart = Math.max(segIn, wSrcStart);
        const cwEnd = Math.min(segOut, wSrcEnd);
        if (cwEnd <= cwStart + 0.004) continue;

        const mw: ReconciledWord = {
          text: w.text,
          startSeconds: Number((seg.destinationStartSeconds + (cwStart - segIn)).toFixed(3)),
          endSeconds: Number((seg.destinationStartSeconds + (cwEnd - segIn)).toFixed(3)),
          sourceVariantId: seg.sourceVariantId,
          sourceStartSeconds: Number(cwStart.toFixed(3)),
          sourceEndSeconds: Number(cwEnd.toFixed(3)),
          manualTimingLocked: w.manualTimingLocked,
        };
        mappedWords.push(mw);
      }

      if (mappedWords.length === 0) continue;
      matchedAtLeastOnce = true;

      const wasClippedByCut = ov < lineSrcDur * 0.96;
      remappedLines.push({
        ...srcLine,
        lineIndex: remappedLines.length,
        vocalIndex: remappedLines.length + 1,
        segmentId: seg.segmentId,
        sourceVariantId: seg.sourceVariantId,
        startSeconds: Math.min(masterStart, mappedWords[0].startSeconds),
        endSeconds: Math.max(masterEnd, mappedWords[mappedWords.length - 1].endSeconds),
        needsRevalidationAfterAudioEdit: Boolean(srcLine.manualTimingLocked && wasClippedByCut),
        words: mappedWords,
      });
      allWords.push(...mappedWords);
    }

    if (!matchedAtLeastOnce) {
      excludedLineCount++;
    }
  }

  remappedLines.sort((a, b) => a.startSeconds - b.startSeconds || a.endSeconds - b.endSeconds);
  remappedLines.forEach((l, idx) => {
    l.lineIndex = idx;
    l.vocalIndex = idx + 1;
  });
  allWords.sort((a, b) => a.startSeconds - b.startSeconds);

  // Remap & revalidate manual Vocal Onset & Instrumental overrides across the new Master Audio EDL
  const priorOnsetCfg = draft.vocalOnsetConfig || baseline.vocalOnsetConfig;
  let remappedOnsetCfg = undefined;
  if (priorOnsetCfg) {
    let remappedOnsetSec = remappedLines[0]?.startSeconds ?? 0;
    let onsetNeedsReval = false;
    if (priorOnsetCfg.lockedFirstVocalOnset) {
      const srcOnset =
        typeof priorOnsetCfg.firstVocalSourceSeconds === 'number'
          ? priorOnsetCfg.firstVocalSourceSeconds
          : (enabledSegments[0]?.sourceInSeconds || 0) + priorOnsetCfg.firstVocalOnsetSeconds;
      const segForOnset = enabledSegments.find((s) => {
        const v = variants[s.sourceVariantId];
        const sOut = s.sourceOutSeconds || v?.durationSeconds || 0;
        return srcOnset >= s.sourceInSeconds && srcOnset <= sOut;
      });
      if (segForOnset) {
        remappedOnsetSec = Number(
          Math.max(0, segForOnset.destinationStartSeconds + (srcOnset - segForOnset.sourceInSeconds)).toFixed(3)
        );
      } else {
        onsetNeedsReval = true;
      }
    }
    remappedOnsetCfg = buildInstrumentalMapFromTimeline({
      lines: remappedLines,
      durationSeconds: renderedMasterDurationSeconds,
      existingConfig: {
        ...priorOnsetCfg,
        firstVocalOnsetSeconds: remappedOnsetSec,
        masterSha256: renderedMasterSha256,
        masterRevision: draft.currentRevision,
        needsRevalidationAfterAudioEdit:
          onsetNeedsReval || remappedLines.some((l) => l.needsRevalidationAfterAudioEdit),
      },
    });
  }

  const timeline: ReconciledMasterTimeline = {
    revision: draft.currentRevision,
    durationSeconds: Number(renderedMasterDurationSeconds.toFixed(3)),
    alignedToMasterSha256: renderedMasterSha256,
    alignerVersion: baseline.alignerVersion,
    ...(remappedOnsetCfg ? { vocalOnsetConfig: remappedOnsetCfg } : {}),
    lines: remappedLines,
    words: allWords,
    stats: {
      lineCount: remappedLines.length,
      wordCount: allWords.length,
      overlapCount: 0,
      crossfadeBoundaryWarnings: 0,
    },
    validation: {
      isMonotonic: true,
      boundaryClashes: [],
      confidenceScore: baseline.validation?.confidenceScore || 90,
    },
  };

  // When an explicit end-cut is applied in Single Recording mode, automatically exclude trailing canonical
  // verses after the last retained canonical vocal line so Gate 04 & future Hybrid re-syncs never re-inject cut tail lines!
  const lastEnabledSeg = enabledSegments[enabledSegments.length - 1];
  const lastSegVariant = lastEnabledSeg ? variants[lastEnabledSeg.sourceVariantId] : undefined;
  const hasExplicitSingleEndCut =
    resolveCompositionMode(draft) === 'single' &&
    Boolean(lastEnabledSeg && lastSegVariant) &&
    Number(lastEnabledSeg.sourceOutSeconds || lastSegVariant!.durationSeconds) <
      Number(lastSegVariant!.durationSeconds) - 0.5;

  const mergedExcludedSet = new Set<number>(explicitExcluded);
  if (hasExplicitSingleEndCut && remappedLines.length > 0) {
    const canonicalVocalLines = String(draft.canonicalLyrics?.text || '')
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter((s) => s && !s.startsWith('['));
    const maxRetainedCanonicalIdx = remappedLines.reduce((mx, ln) => {
      const cIdx = Number.isFinite(Number(ln.sourceLineIndex))
        ? Number(ln.sourceLineIndex) + 1
        : Number(ln.vocalIndex || 0);
      return Math.max(mx, cIdx);
    }, 0);
    if (maxRetainedCanonicalIdx > 0 && canonicalVocalLines.length > maxRetainedCanonicalIdx) {
      for (let ci = maxRetainedCanonicalIdx + 1; ci <= canonicalVocalLines.length; ci++) {
        mergedExcludedSet.add(ci);
      }
    }
  }
  const effectiveExcludedCanonicalVocalIndices =
    mergedExcludedSet.size > 0 ? Array.from(mergedExcludedSet).sort((a, b) => a - b) : undefined;

  // Validate against Gate 04 Timestamp Structural Integrity & 4-Language Fidelity
  const candidateDraft: PipelineDraft = {
    ...draft,
    excludedCanonicalVocalIndices: effectiveExcludedCanonicalVocalIndices,
    masterAudio: {
      ...(draft.masterAudio || {
        format: 'wav',
        sampleRate: 48000,
        bitDepth: 16,
        channels: 2,
        filePath: 'pending.wav',
        renderedAt: new Date().toISOString(),
      }),
      durationSeconds: renderedMasterDurationSeconds,
      sha256: renderedMasterSha256,
    },
    masterTimeline: timeline,
  };

  // Re-attach preserved 4-language translations from `draft.multilingualCache` without regenerating!
  const pkg = generateMultilingualPackage(
    timeline,
    draft.canonicalLyrics?.text || '',
    draft.primaryLanguage,
    (draft as any).multilingualCache
  );
  pkg.lines.forEach((pl, idx) => {
    const cue = timeline.lines[idx];
    if (!cue) return;
    cue.urduNastaliq = cue.urduNastaliq || pl.urduNastaliq || '';
    cue.romanUrdu = cue.romanUrdu || pl.romanUrdu || '';
    cue.devanagariUrdu = cue.devanagariUrdu || pl.devanagariUrdu || '';
    cue.englishTranslation = cue.englishTranslation || pl.englishTranslation || '';
  });

  const structural = validateTimestampStructuralIntegrity(candidateDraft);
  timeline.stats.overlapCount = structural.overlapCount;
  timeline.validation.isMonotonic = structural.nonMonotonicCount === 0 && structural.overlapCount === 0;
  timeline.validation.boundaryClashes = structural.defects.slice(0, 20).map((d) => d.message);

  const syncCheck = validateDraftVocalSynchronization(candidateDraft);
  let subtitlesReexported = false;

  if (structural.passed && syncCheck.valid && remappedLines.length > 0) {
    const verifiedPkg = generateMultilingualPackage(
      timeline,
      draft.canonicalLyrics?.text || '',
      draft.primaryLanguage,
      (draft as any).multilingualCache
    );
    const exp = exportAllSubtitles(verifiedPkg, subDir, {
      captionMode: (draft.video as any)?.captionMode,
    });
    subtitlesReexported = Boolean(exp.__validation?.passed);
    candidateDraft.canonicalLyricsRegistry = buildCanonicalLyricTruthRegistry(candidateDraft);
  }

  return {
    timeline,
    retainedLineCount: remappedLines.length,
    excludedLineCount,
    structuralIntegrityPassed: structural.passed,
    structuralIntegrity: structural,
    effectiveExcludedCanonicalVocalIndices,
    subtitlesReexported,
  };
}
