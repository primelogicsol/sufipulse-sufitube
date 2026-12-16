/**
 * server/services/authoritative-master-service.ts
 *
 * SufiPulse Studio — Phases SC01, SC03, SC09:
 * Single Authoritative Master Audio Rendering, Source-Coordinate Timeline Anchoring,
 * Overlap Duplicate-Cue Suppression, and Granular Downstream State Invalidation Service.
 *
 * Eliminates all competing master-generation pathways (`/render-master` vs `/assembly` `approve_edited_master`)
 * and permanently resolves the 3 architectural defects verified in SC00:
 *  1. Appending an extension or switching modes NEVER destroys verified Part 1 synchronization.
 *  2. Timestamp reconciliation maps source-anchored & locked cues across ALL segments (even when external
 *     `rawAlignment` was not pre-populated at ingest) and suppresses duplicate lyrical cues across crossfade seams.
 *  3. Re-rendering a Master WAV ALWAYS protects verified synchronization, manual locks, `vocalOnsetConfig`,
 *     and `multilingualCache` rather than conditionally resetting `masterTimeline`.
 */

import 'server-only';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  computeFileSha256,
  getDraftAudioDir,
  getDraftDir,
  pipelineDraftStorage,
} from '@/server/storage/pipeline-draft-storage';
import { renderMasterWav } from '@/server/services/audio-splicer';
import { reconcileTimelineAndSubtitlesAfterMasterEdit } from '@/server/services/post-cut-lyric-reconciler';
import { generateMultilingualPackage } from '@/server/services/multilingual-pipeline';
import { exportAllSubtitles } from '@/server/services/subtitle-generator';
import {
  computeAssemblyTimelineMath,
  isAssemblyApprovalRequired,
  isMasterAssemblyApproved,
  resolveCompositionMode,
} from '@/lib/studio-multipart-assembly';
import {
  validateDraftVocalSynchronization,
  validateTimestampStructuralIntegrity,
} from '@/lib/hybrid-studio-integrity';
import { buildInstrumentalMapFromTimeline } from '@/lib/vocal-onset-instrumental';
import type {
  AudioAssemblyEDL,
  PipelineDraft,
  ReconciledLine,
  ReconciledMasterTimeline,
  ReconciledWord,
  TimingSyncHistorySnapshot,
} from '@/server/types/pipeline-draft';

function normalizePhraseKey(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function phraseTokenOverlapSimilarity(a: string, b: string): number {
  const na = normalizePhraseKey(a);
  const nb = normalizePhraseKey(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.includes(nb) || nb.includes(na)) {
    return Math.min(na.length, nb.length) / Math.max(na.length, nb.length);
  }
  const ta = new Set(na.split(' ').filter(Boolean));
  const tb = new Set(nb.split(' ').filter(Boolean));
  if (ta.size === 0 || tb.size === 0) return 0;
  let common = 0;
  for (const tok of ta) {
    if (tb.has(tok)) common++;
  }
  return common / Math.max(ta.size, tb.size);
}

/**
 * Anchors every verified cue in `draft.masterTimeline` back onto its originating `VariantSource.rawAlignment`
 * in immutable source-file coordinates (`[0 .. variant.durationSeconds]`), and optionally locks all verified lines
 * (`autoLockVerifiedLines: true`, used automatically before appending a Part 2+ extension so Part 1's timing is
 * 100% protected across combined assembly and Hybrid re-syncs!).
 */
export function anchorTimelineToSourceVariants(
  draft: PipelineDraft,
  options?: {
    autoLockVerifiedLines?: boolean;
    snapshotLabel?: string;
  }
): {
  anchoredLineCount: number;
  lockedLineCount: number;
} {
  const tl = draft.masterTimeline;
  if (!tl || !Array.isArray(tl.lines) || tl.lines.length === 0) {
    return { anchoredLineCount: 0, lockedLineCount: 0 };
  }

  const variants = draft.variants || {};
  const primaryVariantId =
    draft.activeVariantId && variants[draft.activeVariantId]
      ? draft.activeVariantId
      : Object.values(variants).find((v) => v && v.sourceType === 'audio_upload')?.variantId || '';

  const math = computeAssemblyTimelineMath(
    draft.assembly?.segments || [],
    variants,
    draft.assembly?.loudnessNormalizationTargetDb
  );
  const enabledSegments = math.normalizedSegments.filter((s) => s.enabled);

  // Save a durable timingHistory snapshot before any mode/extension/master transition
  if (options?.snapshotLabel) {
    const snap: TimingSyncHistorySnapshot = {
      id: `snap_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      label: options.snapshotLabel,
      createdAt: new Date().toISOString(),
      masterSha256: draft.masterAudio?.sha256,
      masterRevision: draft.currentRevision,
      vocalOnsetConfig: draft.vocalOnsetConfig
        ? structuredClone(draft.vocalOnsetConfig)
        : tl.vocalOnsetConfig
        ? structuredClone(tl.vocalOnsetConfig)
        : undefined,
      lines: structuredClone(tl.lines),
    };
    const ledger = draft.timingHistory || {
      masterSha256: draft.masterAudio?.sha256,
      masterRevision: draft.currentRevision,
      undoStack: [],
      redoStack: [],
    };
    if (!ledger.originalBaseline) {
      ledger.originalBaseline = structuredClone(snap);
    }
    ledger.undoStack = [...(ledger.undoStack || []).slice(-23), snap];
    draft.timingHistory = ledger;
  }

  const perVariantLines = new Map<string, any[]>();
  const nowIso = new Date().toISOString();
  let anchoredLineCount = 0;
  let lockedLineCount = 0;

  for (let i = 0; i < tl.lines.length; i++) {
    const line = tl.lines[i];
    if (!line || line.isProductionDirection || !String(line.text || '').trim()) continue;
    if (!Array.isArray(line.words) || line.words.length === 0) continue;

    // Resolve owning segment & sourceVariantId + master-to-source offset
    const midMaster = 0.5 * (Number(line.startSeconds || 0) + Number(line.endSeconds || 0));
    const matchedSeg =
      enabledSegments.find((s) => s.segmentId === line.segmentId) ||
      enabledSegments.find((s) => {
        const v = variants[s.sourceVariantId];
        const segLen = Math.max(0, (s.sourceOutSeconds || v?.durationSeconds || 0) - s.sourceInSeconds);
        return midMaster >= s.destinationStartSeconds - 0.05 && midMaster <= s.destinationStartSeconds + segLen + 0.05;
      }) ||
      enabledSegments[0];

    const varId =
      (line.sourceVariantId && variants[line.sourceVariantId] ? line.sourceVariantId : undefined) ||
      (matchedSeg?.sourceVariantId && variants[matchedSeg.sourceVariantId]
        ? matchedSeg.sourceVariantId
        : primaryVariantId);
    if (!varId || !variants[varId]) continue;

    const masterToSrcOffset = matchedSeg
      ? Number((matchedSeg.sourceInSeconds - matchedSeg.destinationStartSeconds).toFixed(3))
      : 0;

    const shouldLock =
      Boolean(line.manualTimingLocked) ||
      (options?.autoLockVerifiedLines === true &&
        Number(line.confidence ?? 0.9) >= 0.45 &&
        line.alignmentMode !== 'interpolated_between_anchors');

    if (shouldLock && !line.manualTimingLocked) {
      line.manualTimingLocked = true;
      line.manualTimingUpdatedAt = nowIso;
    }
    if (line.manualTimingLocked) lockedLineCount++;

    const srcWords = line.words.map((w) => {
      const hasValidSrc =
        Number.isFinite(Number(w.sourceStartSeconds)) &&
        Number.isFinite(Number(w.sourceEndSeconds)) &&
        Number(w.sourceEndSeconds) > Number(w.sourceStartSeconds);
      const ws = hasValidSrc
        ? Number(Number(w.sourceStartSeconds).toFixed(3))
        : Number(Math.max(0, Number(w.startSeconds) + masterToSrcOffset).toFixed(3));
      const we = hasValidSrc
        ? Number(Number(w.sourceEndSeconds).toFixed(3))
        : Number(Math.max(ws + 0.03, Number(w.endSeconds) + masterToSrcOffset).toFixed(3));
      w.sourceVariantId = varId;
      w.sourceStartSeconds = ws;
      w.sourceEndSeconds = we;
      if (shouldLock) w.manualTimingLocked = true;
      return {
        text: w.text,
        startSeconds: ws,
        endSeconds: we,
        manualTimingLocked: Boolean(w.manualTimingLocked),
      };
    });

    const lineSrcStart = srcWords[0].startSeconds;
    const lineSrcEnd = Math.max(lineSrcStart + 0.05, srcWords[srcWords.length - 1].endSeconds);
    line.sourceVariantId = varId;

    const bucket = perVariantLines.get(varId) || [];
    bucket.push({
      index: Number.isFinite(Number(line.sourceLineIndex)) ? Number(line.sourceLineIndex) : bucket.length,
      vocalIndex: line.vocalIndex || i + 1,
      startSeconds: lineSrcStart,
      endSeconds: lineSrcEnd,
      text: line.text,
      urduNastaliq: line.urduNastaliq,
      romanUrdu: line.romanUrdu,
      devanagariUrdu: line.devanagariUrdu,
      englishTranslation: line.englishTranslation,
      speaker: line.speaker,
      section: line.section,
      alignmentMode: line.alignmentMode || 'asr_anchor',
      confidence: line.confidence ?? 0.95,
      manualTimingLocked: Boolean(line.manualTimingLocked),
      manualTimingUpdatedAt: line.manualTimingUpdatedAt,
      words: srcWords,
    });
    perVariantLines.set(varId, bucket);
    anchoredLineCount++;
  }

  for (const [varId, rawLines] of perVariantLines.entries()) {
    const v = variants[varId];
    if (!v) continue;
    rawLines.sort((a, b) => a.startSeconds - b.startSeconds);
    v.rawAlignment = {
      sourceDurationSeconds: v.durationSeconds,
      anchoredAt: nowIso,
      lines: rawLines,
    } as any;
  }

  // Also ensure `firstVocalSourceSeconds` is recorded on `vocalOnsetConfig` so onset remaps accurately across cuts/overlaps
  const cfg = draft.vocalOnsetConfig || tl.vocalOnsetConfig;
  if (cfg && typeof cfg.firstVocalSourceSeconds !== 'number' && enabledSegments[0]) {
    cfg.firstVocalSourceSeconds = Number(
      (enabledSegments[0].sourceInSeconds + Math.max(0, cfg.firstVocalOnsetSeconds - enabledSegments[0].destinationStartSeconds)).toFixed(3)
    );
  }

  return { anchoredLineCount, lockedLineCount };
}

/**
 * Suppresses duplicate lyrical cues inside crossfade / overlap seams (`transition.type === 'crossfade'`
 * or pinned overlapping `destinationStartSeconds`) so overlapping Part 1 + Part 2 audio NEVER produces
 * duplicate captions for the same sung transition line.
 */
export function deduplicateOverlapSeamCues(
  timeline: ReconciledMasterTimeline,
  edl: AudioAssemblyEDL,
  variants: Record<string, any>
): {
  timeline: ReconciledMasterTimeline;
  suppressedDuplicateCount: number;
} {
  const math = computeAssemblyTimelineMath(
    edl?.segments || [],
    variants || {},
    edl?.loudnessNormalizationTargetDb
  );
  const seamPoints = math.transitionBoundaries.map((b) => ({
    at: b.atMasterSeconds,
    windowLo: Math.max(0, b.atMasterSeconds - Math.max(2.5, (b.crossfadeSeconds || 0) + 1.5)),
    windowHi: b.atMasterSeconds + Math.max(2.5, (b.crossfadeSeconds || 0) + 1.5),
  }));

  if (seamPoints.length === 0 || (timeline.lines?.length || 0) < 2) {
    return { timeline, suppressedDuplicateCount: 0 };
  }

  const kept: ReconciledLine[] = [];
  let suppressedDuplicateCount = 0;

  for (const cur of timeline.lines) {
    if (kept.length === 0 || cur.isProductionDirection) {
      kept.push(cur);
      continue;
    }
    const prev = kept[kept.length - 1];
    const nearSeam = seamPoints.some(
      (sp) =>
        (cur.startSeconds >= sp.windowLo && cur.startSeconds <= sp.windowHi) ||
        (prev.endSeconds >= sp.windowLo && prev.endSeconds <= sp.windowHi)
    );

    if (nearSeam && prev.segmentId && cur.segmentId && prev.segmentId !== cur.segmentId) {
      const gapOrOverlap = Math.abs(cur.startSeconds - prev.startSeconds);
      const sim = Math.max(
        phraseTokenOverlapSimilarity(prev.text, cur.text),
        phraseTokenOverlapSimilarity(prev.romanUrdu || '', cur.romanUrdu || '')
      );
      const temporallyOverlapping = cur.startSeconds < prev.endSeconds + 1.25 && gapOrOverlap <= 4.5;

      if (sim >= 0.78 && temporallyOverlapping) {
        // Keep whichever cue is manually locked or has higher confidence; discard the seam echo duplicate!
        const keepCurrentInstead =
          !prev.manualTimingLocked &&
          (Boolean(cur.manualTimingLocked) || Number(cur.confidence || 0) > Number(prev.confidence || 0) + 0.08);
        if (keepCurrentInstead) {
          kept[kept.length - 1] = cur;
        }
        suppressedDuplicateCount++;
        continue;
      }
    }

    // If two distinct lines slightly overlap across an audio crossfade seam:
    // NEVER mutate a locked Part 1 line (`prev.manualTimingLocked`); advance unlocked `cur.startSeconds` instead!
    if (nearSeam && cur.startSeconds < prev.endSeconds && cur.startSeconds > prev.startSeconds + 0.12) {
      if (prev.manualTimingLocked && !cur.manualTimingLocked) {
        const nextStart = Number((prev.endSeconds + 0.02).toFixed(3));
        if (nextStart < cur.endSeconds - 0.06) {
          cur.startSeconds = nextStart;
          if (Array.isArray(cur.words) && cur.words.length > 0) {
            const span = Math.max(0.06, cur.endSeconds - cur.startSeconds);
            const step = span / cur.words.length;
            cur.words = cur.words.map((w, wi) =>
              w.startSeconds < cur.startSeconds
                ? {
                    ...w,
                    startSeconds: Number((cur.startSeconds + wi * step).toFixed(3)),
                    endSeconds: Number(
                      Math.min(
                        cur.endSeconds,
                        Math.max(cur.startSeconds + wi * step + 0.03, cur.startSeconds + (wi + 1) * step)
                      ).toFixed(3)
                    ),
                  }
                : w
            );
          }
        }
      } else if (!prev.manualTimingLocked) {
        prev.endSeconds = Number(cur.startSeconds.toFixed(3));
        if (Array.isArray(prev.words) && prev.words.length > 0) {
          prev.words = prev.words
            .filter((w) => w.startSeconds < prev.endSeconds - 0.01)
            .map((w, wi, arr) =>
              wi === arr.length - 1 ? { ...w, endSeconds: Math.min(w.endSeconds, prev.endSeconds) } : w
            );
        }
      }
    }

    kept.push(cur);
  }

  if (suppressedDuplicateCount > 0) {
    kept.forEach((l, idx) => {
      l.lineIndex = idx;
      l.vocalIndex = idx + 1;
    });
  }

  const nextTl: ReconciledMasterTimeline = {
    ...timeline,
    lines: kept,
    words: kept.filter((l) => !l.isProductionDirection).flatMap((l) => l.words || []),
    stats: {
      ...timeline.stats,
      lineCount: kept.length,
      wordCount: kept.reduce((s, l) => s + (l.words?.length || 0), 0),
    },
  };
  return { timeline: nextTl, suppressedDuplicateCount };
}

/**
 * Reconstructs a baseline source-coordinate timeline across ALL enabled segments whenever
 * `draft.masterTimeline` was cleared (e.g. after importing Part 2) by reading each variant's
 * preserved `rawAlignment` (anchored before Part 2 was added!).
 */
function buildCompositeBaselineFromVariantAnchors(draft: PipelineDraft): ReconciledMasterTimeline | null {
  const variants = draft.variants || {};
  const collected: ReconciledLine[] = [];

  const orderedVars = Object.values(variants)
    .filter((v) => v && v.sourceType === 'audio_upload')
    .sort((a, b) => (a.partOrder ?? 999) - (b.partOrder ?? 999));

  for (const v of orderedVars) {
    const rawLines: any[] = (v.rawAlignment as any)?.lines || [];
    for (let i = 0; i < rawLines.length; i++) {
      const rl = rawLines[i];
      if (!rl || !String(rl.text || '').trim()) continue;
      const words: ReconciledWord[] = Array.isArray(rl.words)
        ? rl.words.map((w: any) => ({
            text: w.text,
            startSeconds: Number(w.startSeconds),
            endSeconds: Number(w.endSeconds),
            sourceVariantId: v.variantId,
            sourceStartSeconds: Number(w.startSeconds),
            sourceEndSeconds: Number(w.endSeconds),
            manualTimingLocked: Boolean(w.manualTimingLocked ?? rl.manualTimingLocked),
          }))
        : [];
      collected.push({
        lineIndex: collected.length,
        vocalIndex: rl.vocalIndex || collected.length + 1,
        segmentId: `seg_${v.variantId}`,
        sourceVariantId: v.variantId,
        sourceLineIndex: Number.isFinite(Number(rl.index)) ? Number(rl.index) : i,
        startSeconds: Number(rl.startSeconds),
        endSeconds: Number(rl.endSeconds),
        text: rl.text,
        urduNastaliq: rl.urduNastaliq,
        romanUrdu: rl.romanUrdu,
        devanagariUrdu: rl.devanagariUrdu,
        englishTranslation: rl.englishTranslation,
        speaker: rl.speaker,
        section: rl.section,
        alignmentMode: rl.alignmentMode || 'asr_anchor',
        confidence: rl.confidence ?? 0.95,
        manualTimingLocked: Boolean(rl.manualTimingLocked),
        manualTimingUpdatedAt: rl.manualTimingUpdatedAt,
        isProductionDirection: false,
        words,
      });
    }
  }

  if (collected.length === 0) return null;
  return {
    revision: draft.currentRevision,
    durationSeconds: Number(draft.masterAudio?.durationSeconds || 0),
    vocalOnsetConfig: draft.vocalOnsetConfig,
    lines: collected,
    words: collected.flatMap((l) => l.words),
    stats: {
      lineCount: collected.length,
      wordCount: collected.reduce((s, l) => s + l.words.length, 0),
      overlapCount: 0,
      crossfadeBoundaryWarnings: 0,
    },
    validation: { isMonotonic: true, boundaryClashes: [], confidenceScore: 95 },
  };
}

export interface AuthoritativeMasterRenderOptions {
  selectVariantId?: string;
  edl?: AudioAssemblyEDL;
  changeNote?: string;
  approveAssembly?: boolean;
  approvedBy?: string;
  approvalNotes?: string;
}

/**
 * Single Authoritative Master WAV Renderer & Reconciler (`SC01` BUG-01 & BUG-03, `SC03`, `SC09`).
 * Used identically by `POST /render-master` and `POST /assembly` (`approve_edited_master`).
 */
export async function renderAndReconcileAuthoritativeMasterWav(
  draftId: string,
  options: AuthoritativeMasterRenderOptions = {}
) {
  let draft = pipelineDraftStorage.getDraft(draftId);
  if (!draft) throw new Error('Draft not found');

  const actor = options.approvedBy || 'admin';
  const now = new Date().toISOString();

  // 1. Anchor any existing verified timeline lines onto their originating `VariantSource.rawAlignment`
  // BEFORE modifying segments or rendering a new WAV so verified synchronization is NEVER lost!
  pipelineDraftStorage.mutateDraftSync(draftId, (latest) => {
    anchorTimelineToSourceVariants(latest, {
      autoLockVerifiedLines: false,
      snapshotLabel: 'Before Master WAV Render',
    });
  });

  if (options.selectVariantId) {
    const chosen = draft.variants?.[options.selectVariantId];
    if (!chosen || chosen.sourceType === 'suno_url') {
      throw new Error('Choose a genuine imported recording for the master.');
    }
    const singleEdl: AudioAssemblyEDL = {
      ...draft.assembly,
      segments: [
        {
          segmentId: `seg_master_${chosen.variantId}`,
          label: chosen.label || 'Part A',
          sectionRole: 'full_part',
          sourceVariantId: chosen.variantId,
          sourceInSeconds: 0,
          sourceOutSeconds: chosen.durationSeconds,
          destinationStartSeconds: 0,
          transition: { type: 'cut' },
          trackType: 'full_mix',
          enabled: true,
        },
      ],
    };
    pipelineDraftStorage.updateAssembly(draftId, singleEdl, `Selected "${chosen.label}" for master`);
    pipelineDraftStorage.mutateDraftSync(draftId, (latest) => {
      latest.activeVariantId = chosen.variantId;
    });
  } else if (options.edl && Array.isArray(options.edl.segments)) {
    pipelineDraftStorage.updateAssembly(
      draftId,
      options.edl,
      options.changeNote || 'Updated assembly EDL for authoritative Master WAV render'
    );
  }

  draft = pipelineDraftStorage.getDraft(draftId)!;

  // Seed initial segment if EDL is empty
  if (!draft.assembly.segments.length) {
    const genuineVars = Object.values(draft.variants || {}).filter((v) => v?.sourceType === 'audio_upload');
    if (genuineVars.length === 0) {
      throw new Error('No genuine audio recordings imported yet.');
    }
    const primary = draft.variants[draft.activeVariantId] || genuineVars[0];
    pipelineDraftStorage.mutateDraftSync(draftId, (latest) => {
      latest.assembly.segments = [
        {
          segmentId: `seg_init_${primary.variantId}`,
          label: primary.label || 'Part A',
          sectionRole: 'full_part',
          sourceVariantId: primary.variantId,
          sourceInSeconds: 0,
          sourceOutSeconds: primary.durationSeconds,
          destinationStartSeconds: 0,
          transition: { type: 'cut' },
          trackType: 'full_mix',
          enabled: true,
        },
      ];
    });
    draft = pipelineDraftStorage.getDraft(draftId)!;
  }

  const math = computeAssemblyTimelineMath(
    draft.assembly?.segments || [],
    draft.variants || {},
    draft.assembly?.loudnessNormalizationTargetDb
  );
  const enabledSegments = math.normalizedSegments.filter((s) => s.enabled);
  if (enabledSegments.length === 0) {
    throw new Error('No enabled audio segments in assembly.');
  }
  if (enabledSegments.some((s) => draft!.variants?.[s.sourceVariantId]?.sourceType === 'suno_url')) {
    throw new Error(
      'One or more segments reference a placeholder URL reference tone. Import or upload genuine audio first.'
    );
  }

  // 2. Render lossless 48kHz / 16-bit Stereo PCM Master WAV
  const audioDir = getDraftAudioDir(draftId);
  const masterWavPath = path.join(audioDir, `master_rev${draft.currentRevision}.wav`);
  const renderResult = await renderMasterWav(
    { ...draft.assembly, segments: math.normalizedSegments },
    draft.variants,
    masterWavPath
  );

  if (Math.abs(renderResult.durationSeconds - math.assembledDurationSeconds) > 0.28) {
    throw new Error(
      `Rendered Master WAV duration (${renderResult.durationSeconds.toFixed(
        3
      )}s) diverged from EDL calculation (${math.assembledDurationSeconds.toFixed(3)}s).`
    );
  }

  // 3. Reconcile source-anchored / existing synchronized lyrics across the new Master WAV
  // (Even if `draft.masterTimeline` was null after adding Part 2, reconstructs Part 1's locked cues from `variant.rawAlignment`!)
  const draftForRecon: PipelineDraft = {
    ...draft,
    assembly: { ...draft.assembly, segments: math.normalizedSegments },
    masterTimeline: draft.masterTimeline?.lines?.length
      ? draft.masterTimeline
      : buildCompositeBaselineFromVariantAnchors(draft),
  };

  const lyricRecon = reconcileTimelineAndSubtitlesAfterMasterEdit(
    draftForRecon,
    renderResult.durationSeconds,
    renderResult.sha256
  );

  // Deduplicate any overlapping seam lyrics across crossfades
  const deduped = deduplicateOverlapSeamCues(
    lyricRecon.timeline,
    { ...draft.assembly, segments: math.normalizedSegments },
    draft.variants
  );
  const finalTimeline = deduped.timeline;

  // Check whether every enabled segment's source variant already had aligned lyrics, or if a newly added extension
  // (`Part B`) still awaits synchronization in Stage 02!
  const variantsWithRetainedCues = new Set(finalTimeline.lines.map((l) => l.sourceVariantId).filter(Boolean));
  const enabledDistinctSources = Array.from(new Set(enabledSegments.map((s) => s.sourceVariantId)));
  const hasUnalignedExtensionSegments =
    enabledDistinctSources.length > 1 &&
    enabledDistinctSources.some((vid) => !variantsWithRetainedCues.has(vid));

  // If seam deduplication changed the line list and all segments are aligned, refresh subtitles cleanly
  let subtitlesValidNow = lyricRecon.subtitlesReexported && !hasUnalignedExtensionSegments;
  if (deduped.suppressedDuplicateCount > 0 && !hasUnalignedExtensionSegments && finalTimeline.lines.length > 0) {
    const subDir = path.join(getDraftDir(draftId), 'subtitles');
    const pkg = generateMultilingualPackage(
      finalTimeline,
      draft.canonicalLyrics?.text || '',
      draft.primaryLanguage,
      (draft as any).multilingualCache
    );
    const exp = exportAllSubtitles(pkg, subDir, {
      captionMode: (draft.video as any)?.captionMode,
    });
    subtitlesValidNow = Boolean(exp.__validation?.passed);
  }

  // Ensure vocalOnsetConfig stays bound to the new Master SHA-256
  if (!finalTimeline.vocalOnsetConfig && draft.vocalOnsetConfig) {
    finalTimeline.vocalOnsetConfig = buildInstrumentalMapFromTimeline({
      lines: finalTimeline.lines,
      durationSeconds: renderResult.durationSeconds,
      existingConfig: {
        ...draft.vocalOnsetConfig,
        masterSha256: renderResult.sha256,
        masterRevision: draft.currentRevision,
      },
    });
  }

  // 4. Record assembly approval BEFORE `commitMasterRender` binds `approvedMasterSha256`
  if (options.approveAssembly || !isAssemblyApprovalRequired(draft)) {
    pipelineDraftStorage.mutateDraftSync(draftId, (latest) => {
      latest.assembly.segments = math.normalizedSegments;
      latest.assembly.cuttingAudit = {
        ...(latest.assembly.cuttingAudit || {}),
        approvalStatus: 'approved',
        approvedAt: now,
        approvedBy: actor,
      };
      latest.assemblyApproval = {
        ...(latest.assemblyApproval || {}),
        status: 'approved',
        continuityReviewed: true,
        continuityReviewedAt: now,
        continuityReviewedBy: actor,
        approvedRevision: latest.currentRevision,
        approvedEdlFingerprint: math.edlFingerprint,
        approvedMasterSha256: renderResult.sha256,
        approvedDurationSeconds: renderResult.durationSeconds,
        approvedSegmentCount: math.enabledSegmentCount,
        approvedAt: now,
        approvedBy: actor,
        notes: options.approvalNotes || 'Approved via Authoritative Master Audio Service',
      };
    });
  }

  // 5. Commit Master WAV + Reconciled Timeline
  pipelineDraftStorage.commitMasterRender(
    draftId,
    renderResult.outputPath,
    renderResult.durationSeconds,
    finalTimeline,
    renderResult.engineUsed
  );

  // 6. Granular Downstream Status Update (SC09: Only invalidate downstream artifacts genuinely affected!)
  const { draft: finalDraft } = pipelineDraftStorage.mutateDraftSync(draftId, (latest) => {
    if (lyricRecon.effectiveExcludedCanonicalVocalIndices !== undefined) {
      latest.excludedCanonicalVocalIndices = lyricRecon.effectiveExcludedCanonicalVocalIndices;
    } else if (resolveCompositionMode(latest) === 'multi_part') {
      latest.excludedCanonicalVocalIndices = undefined;
    }
    if (finalTimeline.vocalOnsetConfig) {
      latest.vocalOnsetConfig = finalTimeline.vocalOnsetConfig;
    }

    const structural = validateTimestampStructuralIntegrity(latest);
    const syncValid = validateDraftVocalSynchronization(latest);
    const completeSync =
      !hasUnalignedExtensionSegments &&
      structural.passed &&
      syncValid.wordSyncComplete &&
      finalTimeline.lines.length > 0;

    latest.downstreamStatus.timestampsValid = completeSync;
    latest.downstreamStatus.subtitlesValid = completeSync && subtitlesValidNow;
    latest.downstreamStatus.videoValid = false;

    if (latest.alignmentStatus?.qualityGates) {
      const qg = latest.alignmentStatus.qualityGates;
      qg.structuralIntegrityPassed = structural.passed && !hasUnalignedExtensionSegments;
      qg.structuralIntegrity = structural;
      const anchorsOk =
        typeof qg.anchorCoverage === 'number' && typeof qg.requiredAnchorCoverage === 'number'
          ? qg.anchorCoverage >= qg.requiredAnchorCoverage &&
            (qg.tokenCoverage ?? 1) >= (qg.requiredTokenCoverage ?? 0.3) &&
            (qg.averageConfidence ?? 1) >= (qg.requiredAverageConfidence ?? 0.45)
          : Boolean(qg.passed);
      qg.passed = anchorsOk && qg.structuralIntegrityPassed;
    }
  });

  return {
    draft: finalDraft,
    masterAudio: finalDraft.masterAudio,
    timeline: finalDraft.masterTimeline,
    engineUsed: renderResult.engineUsed,
    hasUnalignedExtensionSegments,
    suppressedOverlapDuplicateCount: deduped.suppressedDuplicateCount,
    assemblyApproved: isMasterAssemblyApproved(finalDraft),
    lyricReconciliation: {
      retainedLineCount: finalTimeline.lines.length,
      excludedLineCount: lyricRecon.excludedLineCount,
      suppressedOverlapDuplicates: deduped.suppressedDuplicateCount,
      hasUnalignedExtensionSegments,
      structuralIntegrityPassed: lyricRecon.structuralIntegrityPassed && !hasUnalignedExtensionSegments,
      subtitlesReexported: subtitlesValidNow,
    },
  };
}
