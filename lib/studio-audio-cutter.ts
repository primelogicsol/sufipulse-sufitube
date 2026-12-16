/**
 * lib/studio-audio-cutter.ts
 *
 * SufiPulse Studio — Permanent Precision Audio Cutting, Nondestructive EDL Algebra,
 * Source-vs-Master Coordinate Mapper, Real-Time Duration Intelligence, and Lyric-Based
 * Audio Cutting Navigator (Sections 02–15).
 *
 * Pure TypeScript (zero Node `fs` imports) so identical mathematical invariants execute
 * in the Cockpit Audio Editor UI, Server API routes, and Automated Acceptance Tests.
 */

import { computeAssemblyTimelineMath } from './studio-multipart-assembly';
import type {
  AssemblySegmentEDL,
  AssemblyTransition,
  AssemblyTransitionType,
  AudioAssemblyEDL,
  PrecisionCuttingOperationType,
  ReconciledLine,
  ReconciledMasterTimeline,
  RemovedAudioRegionRecord,
  VariantSource,
} from '@/server/types/pipeline-draft';

export const MIN_KEEP_SEGMENT_SECONDS = 0.04; // 40ms minimum retained slice
export const MIN_SELECTION_SECONDS = 0.02;    // 20ms minimum cut selection
export const STUDIO_VIDEO_FRAME_SECONDS = 1 / 30;
export const STUDIO_AUDIO_SAMPLE_SECONDS = 1 / 48000;

export type AudioEditorScope = 'source' | 'master';

export interface PrecisionCutOptions {
  scope: AudioEditorScope;
  /** Required when scope === 'source' */
  targetVariantId?: string;
  transitionType?: AssemblyTransitionType;
  transitionDurationSeconds?: number;
  editedBy?: string;
  revision?: number;
  lyricTimeline?: ReconciledMasterTimeline | null;
  reason?: string;
}

export interface PrecisionCutResult {
  edl: AudioAssemblyEDL;
  newlyRemovedRegions: RemovedAudioRegionRecord[];
  excludedLyricVocalIndices: number[];
  assembledDurationSeconds: number;
  changeSummary: string;
}

export interface RealTimeDurationIntelligence {
  /** Sum of untrimmed durations of original imported source recording(s) in scope */
  originalSourceDurationSeconds: number;
  /** Current normalized EDL assembled timeline duration */
  currentAssemblyDurationSeconds: number;
  /** Currently highlighted `[selectionIn, selectionOut]` span */
  selectedRegionDurationSeconds: number;
  /** Cumulative audio removed across active removedRegions / trimmed margins */
  totalRemovedDurationSeconds: number;
  /** Total raw retained audio across enabled segments before crossfades/silence */
  retainedAudioDurationSeconds: number;
  /** Signed transition adjustment (`+intentionalSilence - crossfadeOverlap`) */
  transitionAdjustmentDurationSeconds: number;
  /** Final estimated master duration (if a selection is active, shows expected post-cut duration; otherwise current EDL duration) */
  finalEstimatedMasterDurationSeconds: number;
  /** Expected duration immediately after cutting the active selection */
  expectedDurationAfterCuttingSelectionSeconds: number;
}

export interface SelectableLyricAudioUnit {
  unitId: string;
  kind:
    | 'line'
    | 'verse'
    | 'chorus'
    | 'hook'
    | 'bridge'
    | 'repeated_chorus'
    | 'instrumental_intro'
    | 'instrumental_interlude'
    | 'extended_outro';
  label: string;
  textPreview: string;
  startSeconds: number;
  endSeconds: number;
  durationSeconds: number;
  vocalIndices: number[];
  verifiedForLyricCut: boolean;
  unverifiedReason?: string;
  repetitionGroupIndex?: number;
}

/**
 * Format seconds in professional DAW `HH:MM:SS.mmm` format (Section 04).
 */
export function formatTimecodeHhMmSsMmm(seconds: number, alwaysShowHours = true): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return alwaysShowHours ? '00:00:00.000' : '00:00.000';
  }
  const totalMs = Math.round(seconds * 1000);
  const hrs = Math.floor(totalMs / 3_600_000);
  const remAfterHrs = totalMs - hrs * 3_600_000;
  const mins = Math.floor(remAfterHrs / 60_000);
  const remAfterMins = remAfterHrs - mins * 60_000;
  const secs = Math.floor(remAfterMins / 1000);
  const ms = remAfterMins - secs * 1000;

  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  const mmm = String(ms).padStart(3, '0');
  if (alwaysShowHours || hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${mm}:${ss}.${mmm}`;
  }
  return `${mm}:${ss}.${mmm}`;
}

/**
 * Parse `HH:MM:SS.mmm`, `MM:SS.mmm`, or decimal seconds string into seconds.
 */
export function parseTimecodeToSeconds(input: string | number): number | null {
  if (typeof input === 'number') {
    return Number.isFinite(input) && input >= 0 ? input : null;
  }
  const s = String(input || '').trim();
  if (!s) return null;
  if (/^\d+(\.\d+)?s?$/i.test(s)) {
    const v = parseFloat(s);
    return Number.isFinite(v) && v >= 0 ? v : null;
  }
  const parts = s.split(':').map((p) => p.trim());
  if (parts.some((p) => !/^\d+(\.\d+)?$/.test(p))) return null;
  if (parts.length === 2) {
    const mins = parseInt(parts[0], 10);
    const secs = parseFloat(parts[1]);
    return mins * 60 + secs;
  }
  if (parts.length === 3) {
    const hrs = parseInt(parts[0], 10);
    const mins = parseInt(parts[1], 10);
    const secs = parseFloat(parts[2]);
    return hrs * 3600 + mins * 60 + secs;
  }
  return null;
}

/** Step timestamp by +/- N video frames (30fps) or +/- N audio samples (48kHz). */
export function stepPlayheadPrecision(
  currentSeconds: number,
  maxDurationSeconds: number,
  unit: 'frame' | '10ms' | 'sample_block' | 'second',
  direction: -1 | 1
): number {
  const delta =
    unit === 'frame'
      ? STUDIO_VIDEO_FRAME_SECONDS
      : unit === '10ms'
      ? 0.01
      : unit === 'sample_block'
      ? 128 * STUDIO_AUDIO_SAMPLE_SECONDS // 128 samples = 2.67ms DAW sample block
      : 1.0;
  const next = currentSeconds + direction * delta;
  return Number(Math.max(0, Math.min(maxDurationSeconds, next)).toFixed(4));
}

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function buildTransitionSpec(
  type?: AssemblyTransitionType,
  durationSeconds?: number
): AssemblyTransition {
  const tr = type || 'micro_fade';
  if (tr === 'crossfade') {
    return { type: 'crossfade', durationSeconds: Number(Math.max(0.08, durationSeconds ?? 0.6).toFixed(3)) };
  }
  if (tr === 'intentional_silence') {
    return {
      type: 'intentional_silence',
      durationSeconds: Number(Math.max(0.05, durationSeconds ?? 1.0).toFixed(3)),
    };
  }
  if (tr === 'micro_fade') {
    return { type: 'micro_fade', durationSeconds: Number(Math.max(0.01, durationSeconds ?? 0.025).toFixed(3)) };
  }
  if (tr === 'custom_fade') {
    return { type: 'custom_fade', durationSeconds: Number(Math.max(0.02, durationSeconds ?? 0.25).toFixed(3)) };
  }
  return { type: tr };
}

/**
 * Ensure an EDL is seeded with at least one enabled segment if genuine variants exist.
 */
export function ensureSeededEdl(
  edl: AudioAssemblyEDL | null | undefined,
  variants: Record<string, VariantSource>,
  preferredVariantId?: string
): AudioAssemblyEDL {
  const now = new Date().toISOString();
  const genuine = Object.values(variants || {})
    .filter((v) => v && v.sourceType === 'audio_upload')
    .sort((a, b) => (a.partOrder ?? 999) - (b.partOrder ?? 999));

  if (edl && Array.isArray(edl.segments) && edl.segments.length > 0) {
    return {
      ...edl,
      segments: JSON.parse(JSON.stringify(edl.segments)),
      removedSegments: [...(edl.removedSegments || [])],
      removedRegions: [...(edl.removedRegions || [])],
    };
  }

  const chosen =
    (preferredVariantId && variants?.[preferredVariantId]?.sourceType === 'audio_upload'
      ? variants[preferredVariantId]
      : genuine[0]) || null;

  return {
    version: edl?.version || 1,
    updatedAt: now,
    loudnessNormalizationTargetDb: edl?.loudnessNormalizationTargetDb,
    segments: chosen
      ? [
          {
            segmentId: `seg_1_${chosen.variantId}`,
            label: chosen.label || 'Part A',
            sectionRole: 'full_part',
            sourceVariantId: chosen.variantId,
            sourceInSeconds: 0,
            sourceOutSeconds: Number(chosen.durationSeconds.toFixed(3)),
            destinationStartSeconds: 0,
            transition: { type: 'cut' },
            trackType: 'full_mix',
            gainDb: 0,
            normalizeLoudness: false,
            fadeInSeconds: 0,
            fadeOutSeconds: 0,
            pan: 0,
            intentionalSilenceAfterSeconds: 0,
            enabled: true,
          },
        ]
      : [],
    removedSegments: [...(edl?.removedSegments || [])],
    removedRegions: [...(edl?.removedRegions || [])],
  };
}

/**
 * Find lyric vocal indices whose audio window falls predominantly inside `[cutStartSec, cutEndSec]`
 * on the edited timeline so removed lyrics never linger in subtitles.
 */
export function findExcludedVocalIndicesInWindow(
  timeline: ReconciledMasterTimeline | null | undefined,
  cutStartSec: number,
  cutEndSec: number,
  scope: AudioEditorScope,
  targetVariantId?: string
): { vocalIndices: number[]; lyricPreview: string } {
  if (!timeline?.lines?.length || cutEndSec <= cutStartSec) {
    return { vocalIndices: [], lyricPreview: '' };
  }
  const vocalIndices: number[] = [];
  const snippets: string[] = [];

  timeline.lines.forEach((line, idx) => {
    if (!line || line.isProductionDirection || !String(line.text || '').trim()) return;
    if (scope === 'source' && targetVariantId && line.sourceVariantId && line.sourceVariantId !== targetVariantId) {
      return;
    }
    const lineStart =
      scope === 'source' && Array.isArray(line.words) && line.words.length > 0 && Number.isFinite(line.words[0].sourceStartSeconds)
        ? Number(line.words[0].sourceStartSeconds)
        : Number(line.startSeconds);
    const lineEnd =
      scope === 'source' && Array.isArray(line.words) && line.words.length > 0 && Number.isFinite(line.words[line.words.length - 1].sourceEndSeconds)
        ? Number(line.words[line.words.length - 1].sourceEndSeconds)
        : Number(line.endSeconds);

    if (!Number.isFinite(lineStart) || !Number.isFinite(lineEnd) || lineEnd <= lineStart) return;
    const dur = lineEnd - lineStart;
    const overlapStart = Math.max(cutStartSec, lineStart);
    const overlapEnd = Math.min(cutEndSec, lineEnd);
    const overlap = Math.max(0, overlapEnd - overlapStart);
    // Exclude line when >= 60% of its sung duration was cut out
    if (overlap >= dur * 0.6) {
      vocalIndices.push(Number(line.vocalIndex || idx + 1));
      if (snippets.length < 3) snippets.push(String(line.romanUrdu || line.text).trim());
    }
  });

  return {
    vocalIndices,
    lyricPreview: snippets.join(' / '),
  };
}

/**
 * Core nondestructive interval cutter supporting BOTH:
 *  - `scope === 'source'` (edits segments referencing `targetVariantId` in source-time coordinates `[0 .. source.durationSeconds]`)
 *  - `scope === 'master'` (edits across the complete assembled master timeline `[0 .. assembledDurationSeconds]`,
 *     accurately mapping master coordinates back to each underlying `AssemblySegmentEDL` & `VariantSource`!)
 */
function removeIntervalFromEdlInternal(
  baseEdl: AudioAssemblyEDL,
  variants: Record<string, VariantSource>,
  rawCutInSec: number,
  rawCutOutSec: number,
  operation: PrecisionCuttingOperationType,
  preserveGapAsSilence: boolean,
  opts: PrecisionCutOptions
): PrecisionCutResult {
  const seeded = ensureSeededEdl(baseEdl, variants, opts.targetVariantId);
  const mathBefore = computeAssemblyTimelineMath(
    seeded.segments,
    variants,
    seeded.loudnessNormalizationTargetDb
  );

  const scope = opts.scope;
  const targetVar = scope === 'source' && opts.targetVariantId ? variants[opts.targetVariantId] : undefined;
  if (scope === 'source' && !targetVar) {
    throw new Error('Select a valid imported source recording for Source Audio Editing.');
  }

  const timelineMax =
    scope === 'source'
      ? Number(targetVar!.durationSeconds || 0)
      : Number(mathBefore.assembledDurationSeconds || 0);

  const cutIn = Number(Math.max(0, Math.min(timelineMax, rawCutInSec)).toFixed(3));
  const cutOut = Number(Math.max(cutIn, Math.min(timelineMax, rawCutOutSec)).toFixed(3));

  if (cutOut - cutIn < MIN_SELECTION_SECONDS) {
    throw new Error(
      `Selected cut region (${(cutOut - cutIn).toFixed(3)}s) is shorter than the minimum ${MIN_SELECTION_SECONDS}s threshold.`
    );
  }

  const now = new Date().toISOString();
  const editor = opts.editedBy || 'admin';
  const rev = opts.revision ?? (seeded.version || 1) + 1;
  const joinTransition = buildTransitionSpec(opts.transitionType, opts.transitionDurationSeconds);
  const microFadeSec =
    opts.transitionType === 'micro_fade'
      ? Math.max(0.01, opts.transitionDurationSeconds ?? 0.025)
      : opts.transitionType === 'custom_fade'
      ? Math.max(0.02, opts.transitionDurationSeconds ?? 0.25)
      : 0;

  const newlyRemovedRegions: RemovedAudioRegionRecord[] = [];
  const nextSegments: AssemblySegmentEDL[] = [];

  const { vocalIndices: excludedVocalIndices, lyricPreview } = findExcludedVocalIndicesInWindow(
    opts.lyricTimeline,
    cutIn,
    cutOut,
    scope,
    opts.targetVariantId
  );

  // If scope === 'source' and targetVariantId isn't in EDL yet, ensure it has an active segment first
  let workingSegments = mathBefore.normalizedSegments;
  if (
    scope === 'source' &&
    targetVar &&
    !workingSegments.some((s) => s.enabled && s.sourceVariantId === targetVar.variantId)
  ) {
    workingSegments = [
      ...workingSegments,
      {
        segmentId: `seg_${makeId('src')}`,
        label: targetVar.label,
        sectionRole: 'full_part',
        sourceVariantId: targetVar.variantId,
        sourceInSeconds: 0,
        sourceOutSeconds: Number(targetVar.durationSeconds.toFixed(3)),
        destinationStartSeconds: mathBefore.assembledDurationSeconds,
        transition: { type: 'cut' },
        trackType: 'full_mix',
        enabled: true,
      },
    ];
    workingSegments = computeAssemblyTimelineMath(
      workingSegments,
      variants,
      seeded.loudnessNormalizationTargetDb
    ).normalizedSegments;
  }

  let liftSilencePending = 0;

  for (const seg of workingSegments) {
    const v = variants[seg.sourceVariantId];
    if (!seg.enabled || !v) {
      nextSegments.push(seg);
      continue;
    }

    if (scope === 'source' && seg.sourceVariantId !== opts.targetVariantId) {
      nextSegments.push(seg);
      continue;
    }

    const segSrcIn = seg.sourceInSeconds;
    const segSrcOut = seg.sourceOutSeconds || v.durationSeconds;
    const segLen = Math.max(0, segSrcOut - segSrcIn);
    const segMasterStart = seg.destinationStartSeconds;
    const segMasterEnd = segMasterStart + segLen;

    // Interval of this segment in the active coordinate space ('source' vs 'master')
    const winStart = scope === 'source' ? segSrcIn : segMasterStart;
    const winEnd = scope === 'source' ? segSrcOut : segMasterEnd;

    // Disjoint from `[cutIn, cutOut]` -> keep untouched (attaching pending Lift Delete silence if right after cut!)
    if (cutOut <= winStart + 0.0005 || cutIn >= winEnd - 0.0005) {
      if (liftSilencePending > 0 && winStart >= cutOut - 0.001) {
        nextSegments.push({
          ...seg,
          manualDestinationTimestamp: false,
          transition: {
            type: 'intentional_silence',
            durationSeconds: Number(liftSilencePending.toFixed(3)),
          },
        });
        liftSilencePending = 0;
      } else {
        nextSegments.push(seg);
      }
      continue;
    }

    // Overlap inside this segment in coordinate space
    const ovStart = Math.max(winStart, cutIn);
    const ovEnd = Math.min(winEnd, cutOut);
    const ovDur = Math.max(0, ovEnd - ovStart);

    // Map `[ovStart, ovEnd]` back to exact underlying source timestamps `[remSrcIn, remSrcOut]`
    const remSrcIn = scope === 'source' ? ovStart : segSrcIn + (ovStart - segMasterStart);
    const remSrcOut = scope === 'source' ? ovEnd : segSrcIn + (ovEnd - segMasterStart);
    const remMasterIn = scope === 'source' ? segMasterStart + (ovStart - segSrcIn) : ovStart;
    const remMasterOut = scope === 'source' ? segMasterStart + (ovEnd - segSrcIn) : ovEnd;

    if (ovDur >= MIN_SELECTION_SECONDS * 0.5) {
      newlyRemovedRegions.push({
        regionId: makeId('rem'),
        sourceVariantId: v.variantId,
        sourceLabel: v.label,
        sourceSha256: v.sha256,
        originalSourceDurationSeconds: v.durationSeconds,
        sourceInSeconds: Number(remSrcIn.toFixed(3)),
        sourceOutSeconds: Number(remSrcOut.toFixed(3)),
        masterInSecondsAtRemoval: Number(remMasterIn.toFixed(3)),
        masterOutSecondsAtRemoval: Number(remMasterOut.toFixed(3)),
        durationSeconds: Number((remSrcOut - remSrcIn).toFixed(3)),
        operation,
        editorScope: scope,
        transitionApplied: joinTransition.type,
        excludedLyricLineIndices: excludedVocalIndices.length ? excludedVocalIndices : undefined,
        lyricPreview: lyricPreview || undefined,
        removedAt: now,
        removedBy: editor,
        revision: rev,
      });
    }

    const leftLen = ovStart - winStart;
    const rightLen = winEnd - ovEnd;

    const keepLeft = leftLen >= MIN_KEEP_SEGMENT_SECONDS;
    const keepRight = rightLen >= MIN_KEEP_SEGMENT_SECONDS;

    if (keepLeft && keepRight) {
      // Internal cut splits this segment cleanly into Left + Right retained segments!
      const leftSrcOut = scope === 'source' ? ovStart : segSrcIn + leftLen;
      const rightSrcIn = scope === 'source' ? ovEnd : segSrcOut - rightLen;

      const leftSeg: AssemblySegmentEDL = {
        ...seg,
        segmentId: `${seg.segmentId}_a`,
        label: `${seg.label || v.label} (A)`,
        sourceInSeconds: Number(segSrcIn.toFixed(3)),
        sourceOutSeconds: Number(leftSrcOut.toFixed(3)),
        manualDestinationTimestamp: false,
        fadeOutSeconds: Math.max(Number(seg.fadeOutSeconds || 0), microFadeSec),
        intentionalSilenceAfterSeconds: preserveGapAsSilence ? 0 : seg.intentionalSilenceAfterSeconds,
      };

      const rightSeg: AssemblySegmentEDL = {
        ...seg,
        segmentId: makeId('seg'),
        label: `${seg.label || v.label} (B)`,
        sourceInSeconds: Number(rightSrcIn.toFixed(3)),
        sourceOutSeconds: Number(segSrcOut.toFixed(3)),
        manualDestinationTimestamp: false,
        fadeInSeconds: Math.max(Number(seg.fadeInSeconds || 0), microFadeSec),
        transition: preserveGapAsSilence
          ? { type: 'intentional_silence', durationSeconds: Number(ovDur.toFixed(3)) }
          : joinTransition,
      };

      nextSegments.push(leftSeg, rightSeg);
    } else if (keepLeft) {
      // Trailing portion of this segment removed
      const leftSrcOut = scope === 'source' ? ovStart : segSrcIn + leftLen;
      const leftSeg: AssemblySegmentEDL = {
        ...seg,
        sourceOutSeconds: Number(leftSrcOut.toFixed(3)),
        manualDestinationTimestamp: false,
        fadeOutSeconds: Math.max(Number(seg.fadeOutSeconds || 0), microFadeSec),
      };
      if (preserveGapAsSilence) {
        liftSilencePending += ovDur;
      }
      nextSegments.push(leftSeg);
    } else if (keepRight) {
      // Leading portion of this segment removed
      const rightSrcIn = scope === 'source' ? ovEnd : segSrcOut - rightLen;
      const pendingSil = preserveGapAsSilence ? liftSilencePending + ovDur : 0;
      liftSilencePending = 0;
      const rightSeg: AssemblySegmentEDL = {
        ...seg,
        sourceInSeconds: Number(rightSrcIn.toFixed(3)),
        manualDestinationTimestamp: false,
        fadeInSeconds: Math.max(Number(seg.fadeInSeconds || 0), microFadeSec),
        transition:
          pendingSil > 0 && nextSegments.filter((x) => x.enabled).length > 0
            ? { type: 'intentional_silence', durationSeconds: Number(pendingSil.toFixed(3)) }
            : nextSegments.filter((x) => x.enabled).length > 0
            ? joinTransition
            : { type: 'cut' },
      };
      nextSegments.push(rightSeg);
    } else {
      // Entire segment fell inside `[cutIn, cutOut]`!
      if (preserveGapAsSilence) {
        liftSilencePending += segLen;
      }
    }
  }

  // If Lift Delete removed trailing end after the last retained segment, attach trailing intentional silence
  if (preserveGapAsSilence && liftSilencePending > 0) {
    for (let i = nextSegments.length - 1; i >= 0; i--) {
      if (nextSegments[i].enabled) {
        nextSegments[i] = {
          ...nextSegments[i],
          intentionalSilenceAfterSeconds: Number(
            ((nextSegments[i].intentionalSilenceAfterSeconds || 0) + liftSilencePending).toFixed(3)
          ),
        };
        break;
      }
    }
  }

  const enabledRemaining = nextSegments.filter((s) => s.enabled);
  if (enabledRemaining.length === 0) {
    throw new Error(
      'Cannot remove the entire composition leaving 0.00s of audio. Retain at least one musical passage.'
    );
  }

  // Ensure first enabled segment starts cleanly at 0 without crossfade
  let seenFirst = false;
  const cleanedSegments = nextSegments.map((s) => {
    if (!s.enabled) return s;
    if (!seenFirst) {
      seenFirst = true;
      return { ...s, transition: { type: 'cut' as const }, manualDestinationTimestamp: false };
    }
    return { ...s, manualDestinationTimestamp: false };
  });

  const mathAfter = computeAssemblyTimelineMath(
    cleanedSegments,
    variants,
    seeded.loudnessNormalizationTargetDb
  );

  const nextEdl: AudioAssemblyEDL = {
    ...seeded,
    version: rev,
    updatedAt: now,
    segments: mathAfter.normalizedSegments,
    removedRegions: [...newlyRemovedRegions, ...(seeded.removedRegions || [])],
    cuttingAudit: {
      lastOperation: operation,
      lastEditorScope: scope,
      lastTargetVariantId: opts.targetVariantId,
      editedAt: now,
      editedBy: editor,
      approvalStatus: 'draft_edit',
    },
    previewAudio: null,
  };

  return {
    edl: nextEdl,
    newlyRemovedRegions,
    excludedLyricVocalIndices: excludedVocalIndices,
    assembledDurationSeconds: mathAfter.assembledDurationSeconds,
    changeSummary: `${operation.replace(/_/g, ' ')}: removed ${(cutOut - cutIn).toFixed(2)}s [${formatTimecodeHhMmSsMmm(
      cutIn,
      false
    )} – ${formatTimecodeHhMmSsMmm(cutOut, false)}] -> new duration ${formatTimecodeHhMmSsMmm(
      mathAfter.assembledDurationSeconds,
      false
    )}`,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Section 05 — All 10 Precision Nondestructive Audio Cutting Operations
// ─────────────────────────────────────────────────────────────────────────────

/** 1. CUT BEGINNING: Remove everything before the selected playhead or IN marker. */
export function cutBeginning(
  edl: AudioAssemblyEDL,
  variants: Record<string, VariantSource>,
  atSeconds: number,
  opts: PrecisionCutOptions
): PrecisionCutResult {
  const seeded = ensureSeededEdl(edl, variants, opts.targetVariantId);
  let startBound = 0;
  if (opts.scope === 'source' && opts.targetVariantId) {
    const srcSegs = seeded.segments.filter((s) => s.enabled && s.sourceVariantId === opts.targetVariantId);
    if (srcSegs.length > 0) {
      startBound = Math.min(...srcSegs.map((s) => s.sourceInSeconds));
    }
  }
  if (atSeconds <= startBound + MIN_SELECTION_SECONDS) {
    throw new Error('Move the playhead or IN marker past the beginning before clicking Cut Beginning.');
  }
  return removeIntervalFromEdlInternal(
    seeded,
    variants,
    startBound,
    atSeconds,
    'cut_beginning',
    false,
    opts
  );
}

/** 2. CUT END: Remove everything after the selected playhead or OUT marker. */
export function cutEnd(
  edl: AudioAssemblyEDL,
  variants: Record<string, VariantSource>,
  atSeconds: number,
  opts: PrecisionCutOptions
): PrecisionCutResult {
  const seeded = ensureSeededEdl(edl, variants, opts.targetVariantId);
  const math = computeAssemblyTimelineMath(seeded.segments, variants, seeded.loudnessNormalizationTargetDb);
  let endBound = math.assembledDurationSeconds;
  if (opts.scope === 'source' && opts.targetVariantId) {
    const v = variants[opts.targetVariantId];
    const srcSegs = math.normalizedSegments.filter((s) => s.enabled && s.sourceVariantId === opts.targetVariantId);
    endBound =
      srcSegs.length > 0
        ? Math.max(...srcSegs.map((s) => s.sourceOutSeconds || v?.durationSeconds || 0))
        : v?.durationSeconds || 0;
  }
  if (atSeconds >= endBound - MIN_SELECTION_SECONDS) {
    throw new Error('Move the playhead or OUT marker before the end before clicking Cut End.');
  }
  return removeIntervalFromEdlInternal(seeded, variants, atSeconds, endBound, 'cut_end', false, opts);
}

/** 3. CUT SELECTED REGION: Remove `[inSeconds, outSeconds]` from anywhere in the recording and close gap. */
export function cutSelectedRegion(
  edl: AudioAssemblyEDL,
  variants: Record<string, VariantSource>,
  inSeconds: number,
  outSeconds: number,
  opts: PrecisionCutOptions,
  operationOverride: PrecisionCuttingOperationType = 'cut_selected_region'
): PrecisionCutResult {
  return removeIntervalFromEdlInternal(
    edl,
    variants,
    Math.min(inSeconds, outSeconds),
    Math.max(inSeconds, outSeconds),
    operationOverride,
    false,
    opts
  );
}

/** 4. KEEP SELECTED REGION: Retain ONLY `[inSeconds, outSeconds]`, recording leading & trailing passages in removedRegions. */
export function keepSelectedRegion(
  edl: AudioAssemblyEDL,
  variants: Record<string, VariantSource>,
  inSeconds: number,
  outSeconds: number,
  opts: PrecisionCutOptions
): PrecisionCutResult {
  const selIn = Math.min(inSeconds, outSeconds);
  const selOut = Math.max(inSeconds, outSeconds);
  if (selOut - selIn < MIN_KEEP_SEGMENT_SECONDS) {
    throw new Error('Selected region to keep must be at least 40 milliseconds long.');
  }

  const seeded = ensureSeededEdl(edl, variants, opts.targetVariantId);
  const math = computeAssemblyTimelineMath(seeded.segments, variants, seeded.loudnessNormalizationTargetDb);
  const maxEnd =
    opts.scope === 'source' && opts.targetVariantId
      ? variants[opts.targetVariantId]?.durationSeconds || 0
      : math.assembledDurationSeconds;

  let working = seeded;
  const removedAcc: RemovedAudioRegionRecord[] = [];
  const excludedSet = new Set<number>();

  // Remove trailing `[selOut, maxEnd]` first so `[0, selIn]` coordinates never shift!
  if (maxEnd - selOut >= MIN_SELECTION_SECONDS) {
    const rTail = removeIntervalFromEdlInternal(
      working,
      variants,
      selOut,
      maxEnd,
      'keep_selected_region',
      false,
      opts
    );
    working = rTail.edl;
    removedAcc.push(...rTail.newlyRemovedRegions);
    rTail.excludedLyricVocalIndices.forEach((i) => excludedSet.add(i));
  }

  let startMin = 0;
  if (opts.scope === 'source' && opts.targetVariantId) {
    const srcSegs = working.segments.filter((s) => s.enabled && s.sourceVariantId === opts.targetVariantId);
    if (srcSegs.length > 0) startMin = Math.min(...srcSegs.map((s) => s.sourceInSeconds));
  }

  if (selIn - startMin >= MIN_SELECTION_SECONDS) {
    const rHead = removeIntervalFromEdlInternal(
      working,
      variants,
      startMin,
      selIn,
      'keep_selected_region',
      false,
      opts
    );
    working = rHead.edl;
    removedAcc.push(...rHead.newlyRemovedRegions);
    rHead.excludedLyricVocalIndices.forEach((i) => excludedSet.add(i));
  }

  const finalMath = computeAssemblyTimelineMath(
    working.segments,
    variants,
    working.loudnessNormalizationTargetDb
  );

  return {
    edl: {
      ...working,
      segments: finalMath.normalizedSegments,
    },
    newlyRemovedRegions: removedAcc,
    excludedLyricVocalIndices: Array.from(excludedSet).sort((a, b) => a - b),
    assembledDurationSeconds: finalMath.assembledDurationSeconds,
    changeSummary: `Kept selected region [${formatTimecodeHhMmSsMmm(selIn, false)} – ${formatTimecodeHhMmSsMmm(
      selOut,
      false
    )}] (${formatTimecodeHhMmSsMmm(finalMath.assembledDurationSeconds, false)})`,
  };
}

/** 5. SPLIT AT PLAYHEAD: Divide the segment at `playheadSeconds` into two independently editable segments. */
export function splitAtPlayhead(
  edl: AudioAssemblyEDL,
  variants: Record<string, VariantSource>,
  playheadSeconds: number,
  opts: PrecisionCutOptions
): PrecisionCutResult {
  const seeded = ensureSeededEdl(edl, variants, opts.targetVariantId);
  const mathBefore = computeAssemblyTimelineMath(
    seeded.segments,
    variants,
    seeded.loudnessNormalizationTargetDb
  );
  const now = new Date().toISOString();
  const rev = opts.revision ?? (seeded.version || 1) + 1;
  const nextSegments: AssemblySegmentEDL[] = [];
  let didSplit = false;

  for (const seg of mathBefore.normalizedSegments) {
    const v = variants[seg.sourceVariantId];
    if (!seg.enabled || !v || (opts.scope === 'source' && seg.sourceVariantId !== opts.targetVariantId)) {
      nextSegments.push(seg);
      continue;
    }

    const segSrcIn = seg.sourceInSeconds;
    const segSrcOut = seg.sourceOutSeconds || v.durationSeconds;
    const segLen = Math.max(0, segSrcOut - segSrcIn);
    const winStart = opts.scope === 'source' ? segSrcIn : seg.destinationStartSeconds;
    const winEnd = opts.scope === 'source' ? segSrcOut : seg.destinationStartSeconds + segLen;

    if (
      !didSplit &&
      playheadSeconds > winStart + MIN_KEEP_SEGMENT_SECONDS &&
      playheadSeconds < winEnd - MIN_KEEP_SEGMENT_SECONDS
    ) {
      didSplit = true;
      const splitSrcAt =
        opts.scope === 'source'
          ? playheadSeconds
          : segSrcIn + (playheadSeconds - seg.destinationStartSeconds);

      const segA: AssemblySegmentEDL = {
        ...seg,
        segmentId: `${seg.segmentId}_s1`,
        label: `${seg.label || v.label} (Pt 1)`,
        sourceInSeconds: Number(segSrcIn.toFixed(3)),
        sourceOutSeconds: Number(splitSrcAt.toFixed(3)),
        intentionalSilenceAfterSeconds: 0,
      };
      const segB: AssemblySegmentEDL = {
        ...seg,
        segmentId: makeId('seg'),
        label: `${seg.label || v.label} (Pt 2)`,
        sourceInSeconds: Number(splitSrcAt.toFixed(3)),
        sourceOutSeconds: Number(segSrcOut.toFixed(3)),
        transition: { type: 'gapless' },
        manualDestinationTimestamp: false,
      };
      nextSegments.push(segA, segB);
    } else {
      nextSegments.push(seg);
    }
  }

  if (!didSplit) {
    throw new Error(
      'Playhead is already on a segment boundary or outside active audio. Position playhead inside a segment to split.'
    );
  }

  const mathAfter = computeAssemblyTimelineMath(
    nextSegments,
    variants,
    seeded.loudnessNormalizationTargetDb
  );

  return {
    edl: {
      ...seeded,
      version: rev,
      updatedAt: now,
      segments: mathAfter.normalizedSegments,
      cuttingAudit: {
        lastOperation: 'split_at_playhead',
        lastEditorScope: opts.scope,
        lastTargetVariantId: opts.targetVariantId,
        editedAt: now,
        editedBy: opts.editedBy || 'admin',
        approvalStatus: 'draft_edit',
      },
      previewAudio: null,
    },
    newlyRemovedRegions: [],
    excludedLyricVocalIndices: [],
    assembledDurationSeconds: mathAfter.assembledDurationSeconds,
    changeSummary: `Split segment at playhead ${formatTimecodeHhMmSsMmm(playheadSeconds, false)} into 2 independent segments.`,
  };
}

/** 6. SPLIT AT SELECTION: Divide the recording at BOTH the IN and OUT markers. */
export function splitAtSelection(
  edl: AudioAssemblyEDL,
  variants: Record<string, VariantSource>,
  inSeconds: number,
  outSeconds: number,
  opts: PrecisionCutOptions
): PrecisionCutResult {
  const selIn = Math.min(inSeconds, outSeconds);
  const selOut = Math.max(inSeconds, outSeconds);
  if (selOut - selIn < MIN_KEEP_SEGMENT_SECONDS) {
    throw new Error('Select a region of at least 40ms to split at both IN and OUT markers.');
  }

  let working = ensureSeededEdl(edl, variants, opts.targetVariantId);
  let splitCount = 0;

  // Split at OUT first, then at IN (since gapless split preserves exact timeline duration!)
  try {
    working = splitAtPlayhead(working, variants, selOut, opts).edl;
    splitCount++;
  } catch {}
  try {
    working = splitAtPlayhead(working, variants, selIn, opts).edl;
    splitCount++;
  } catch {}

  if (splitCount === 0) {
    throw new Error('Selection IN and OUT markers already coincide with existing segment boundaries.');
  }

  const mathAfter = computeAssemblyTimelineMath(
    working.segments,
    variants,
    working.loudnessNormalizationTargetDb
  );
  const now = new Date().toISOString();

  return {
    edl: {
      ...working,
      updatedAt: now,
      segments: mathAfter.normalizedSegments,
      cuttingAudit: {
        lastOperation: 'split_at_selection',
        lastEditorScope: opts.scope,
        lastTargetVariantId: opts.targetVariantId,
        editedAt: now,
        editedBy: opts.editedBy || 'admin',
        approvalStatus: 'draft_edit',
      },
    },
    newlyRemovedRegions: [],
    excludedLyricVocalIndices: [],
    assembledDurationSeconds: mathAfter.assembledDurationSeconds,
    changeSummary: `Split at selection boundaries [${formatTimecodeHhMmSsMmm(selIn, false)} & ${formatTimecodeHhMmSsMmm(
      selOut,
      false
    )}].`,
  };
}

/** 7. RIPPLE DELETE: Remove `[inSeconds, outSeconds]` and shift all subsequent segments forward to close gap. */
export function rippleDelete(
  edl: AudioAssemblyEDL,
  variants: Record<string, VariantSource>,
  inSeconds: number,
  outSeconds: number,
  opts: PrecisionCutOptions
): PrecisionCutResult {
  return removeIntervalFromEdlInternal(
    edl,
    variants,
    Math.min(inSeconds, outSeconds),
    Math.max(inSeconds, outSeconds),
    'ripple_delete',
    false,
    opts
  );
}

/** 8. LIFT DELETE: Remove `[inSeconds, outSeconds]` while intentionally preserving its timeline duration as silence. */
export function liftDelete(
  edl: AudioAssemblyEDL,
  variants: Record<string, VariantSource>,
  inSeconds: number,
  outSeconds: number,
  opts: PrecisionCutOptions
): PrecisionCutResult {
  return removeIntervalFromEdlInternal(
    edl,
    variants,
    Math.min(inSeconds, outSeconds),
    Math.max(inSeconds, outSeconds),
    'lift_delete',
    true,
    opts
  );
}

/**
 * 9. MULTIPLE REGION CUTTING: Remove several independent unwanted sections during the same editing session.
 * Sorts and merges non-overlapping regions from latest to earliest so earlier timestamps never drift!
 */
export function cutMultipleRegions(
  edl: AudioAssemblyEDL,
  variants: Record<string, VariantSource>,
  regions: Array<{ inSeconds: number; outSeconds: number }>,
  opts: PrecisionCutOptions
): PrecisionCutResult {
  if (!Array.isArray(regions) || regions.length === 0) {
    throw new Error('Queue at least one region for Multi-Region Cutting.');
  }

  const normalized = regions
    .map((r) => ({
      inSeconds: Math.min(Number(r.inSeconds), Number(r.outSeconds)),
      outSeconds: Math.max(Number(r.inSeconds), Number(r.outSeconds)),
    }))
    .filter((r) => Number.isFinite(r.inSeconds) && Number.isFinite(r.outSeconds) && r.outSeconds - r.inSeconds >= MIN_SELECTION_SECONDS)
    .sort((a, b) => a.inSeconds - b.inSeconds);

  if (normalized.length === 0) {
    throw new Error('No valid cut regions (>= 20ms) supplied.');
  }

  // Merge overlapping or touching regions cleanly
  const merged: Array<{ inSeconds: number; outSeconds: number }> = [];
  for (const r of normalized) {
    const last = merged[merged.length - 1];
    if (last && r.inSeconds <= last.outSeconds + 0.005) {
      last.outSeconds = Math.max(last.outSeconds, r.outSeconds);
    } else {
      merged.push({ ...r });
    }
  }

  // Execute in descending order `[highest .. lowest]` so removing region k never shifts region k-1!
  let working = ensureSeededEdl(edl, variants, opts.targetVariantId);
  const allRemoved: RemovedAudioRegionRecord[] = [];
  const excludedSet = new Set<number>();

  for (let i = merged.length - 1; i >= 0; i--) {
    const reg = merged[i];
    const stepRes = removeIntervalFromEdlInternal(
      working,
      variants,
      reg.inSeconds,
      reg.outSeconds,
      'multi_region_cut',
      false,
      opts
    );
    working = stepRes.edl;
    allRemoved.push(...stepRes.newlyRemovedRegions);
    stepRes.excludedLyricVocalIndices.forEach((vIdx) => excludedSet.add(vIdx));
  }

  const finalMath = computeAssemblyTimelineMath(
    working.segments,
    variants,
    working.loudnessNormalizationTargetDb
  );

  const totalCutSec = merged.reduce((sum, r) => sum + (r.outSeconds - r.inSeconds), 0);

  return {
    edl: {
      ...working,
      segments: finalMath.normalizedSegments,
    },
    newlyRemovedRegions: allRemoved,
    excludedLyricVocalIndices: Array.from(excludedSet).sort((a, b) => a - b),
    assembledDurationSeconds: finalMath.assembledDurationSeconds,
    changeSummary: `Multi-region cut: removed ${merged.length} regions (${totalCutSec.toFixed(2)}s total) -> ${formatTimecodeHhMmSsMmm(
      finalMath.assembledDurationSeconds,
      false
    )}`,
  };
}

/**
 * 10. RESTORE REMOVED REGION: Restore a previously excluded passage to its chronological source position
 * without re-importing the original recording!
 */
export function restoreRemovedRegion(
  edl: AudioAssemblyEDL,
  variants: Record<string, VariantSource>,
  regionId: string,
  editedBy = 'admin'
): PrecisionCutResult {
  const seeded = ensureSeededEdl(edl, variants);
  const removedList = [...(seeded.removedRegions || [])];
  const idx = removedList.findIndex((r) => r.regionId === regionId);
  if (idx < 0) {
    throw new Error('Removed audio region not found in history.');
  }
  const [region] = removedList.splice(idx, 1);
  const v = variants[region.sourceVariantId];
  if (!v) {
    throw new Error(`Original source recording (${region.sourceVariantId}) is missing.`);
  }

  const now = new Date().toISOString();
  const rev = (seeded.version || 1) + 1;
  const segs = [...seeded.segments];

  // Check if `region` adjoins an existing segment from the same `sourceVariantId` so we can heal/merge seamlessly!
  const ADJOIN_TOL = 0.035;
  let mergedAdjacent = false;

  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    if (!s.enabled || s.sourceVariantId !== region.sourceVariantId) continue;

    // Region immediately precedes segment `s`
    if (Math.abs(s.sourceInSeconds - region.sourceOutSeconds) <= ADJOIN_TOL) {
      segs[i] = {
        ...s,
        sourceInSeconds: Number(Math.min(s.sourceInSeconds, region.sourceInSeconds).toFixed(3)),
      };
      mergedAdjacent = true;
      // Also check if previous segment `i - 1` can now merge continuously with `segs[i]`!
      if (
        i > 0 &&
        segs[i - 1].enabled &&
        segs[i - 1].sourceVariantId === region.sourceVariantId &&
        Math.abs((segs[i - 1].sourceOutSeconds || v.durationSeconds) - segs[i].sourceInSeconds) <= ADJOIN_TOL
      ) {
        segs[i - 1] = {
          ...segs[i - 1],
          sourceOutSeconds: segs[i].sourceOutSeconds,
          label: v.label,
        };
        segs.splice(i, 1);
      }
      break;
    }

    // Region immediately follows segment `s`
    const sOut = s.sourceOutSeconds || v.durationSeconds;
    if (Math.abs(sOut - region.sourceInSeconds) <= ADJOIN_TOL) {
      segs[i] = {
        ...s,
        sourceOutSeconds: Number(Math.max(sOut, region.sourceOutSeconds).toFixed(3)),
      };
      mergedAdjacent = true;
      if (
        i + 1 < segs.length &&
        segs[i + 1].enabled &&
        segs[i + 1].sourceVariantId === region.sourceVariantId &&
        Math.abs(segs[i].sourceOutSeconds - segs[i + 1].sourceInSeconds) <= ADJOIN_TOL
      ) {
        segs[i] = {
          ...segs[i],
          sourceOutSeconds: segs[i + 1].sourceOutSeconds,
          label: v.label,
        };
        segs.splice(i + 1, 1);
      }
      break;
    }
  }

  if (!mergedAdjacent) {
    const restoredSeg: AssemblySegmentEDL = {
      segmentId: makeId('seg_restored'),
      label: `${region.sourceLabel} (Restored)`,
      sectionRole: 'verse',
      sourceVariantId: region.sourceVariantId,
      sourceInSeconds: region.sourceInSeconds,
      sourceOutSeconds: region.sourceOutSeconds,
      destinationStartSeconds: region.masterInSecondsAtRemoval,
      transition: { type: 'micro_fade', durationSeconds: 0.025 },
      trackType: 'full_mix',
      enabled: true,
    };

    // Insert at chronological position for that source or master timestamp
    let insertAt = segs.length;
    for (let i = 0; i < segs.length; i++) {
      if (!segs[i].enabled) continue;
      if (
        segs[i].sourceVariantId === region.sourceVariantId &&
        segs[i].sourceInSeconds > region.sourceInSeconds
      ) {
        insertAt = i;
        break;
      }
      if (segs[i].destinationStartSeconds >= region.masterInSecondsAtRemoval) {
        insertAt = i;
        break;
      }
    }
    segs.splice(insertAt, 0, restoredSeg);
  }

  const mathAfter = computeAssemblyTimelineMath(segs, variants, seeded.loudnessNormalizationTargetDb);

  return {
    edl: {
      ...seeded,
      version: rev,
      updatedAt: now,
      segments: mathAfter.normalizedSegments,
      removedRegions: removedList,
      cuttingAudit: {
        lastOperation: 'restore_removed_region',
        lastEditorScope: region.editorScope,
        lastTargetVariantId: region.sourceVariantId,
        editedAt: now,
        editedBy,
        approvalStatus: 'draft_edit',
      },
      previewAudio: null,
    },
    newlyRemovedRegions: [],
    excludedLyricVocalIndices: [],
    assembledDurationSeconds: mathAfter.assembledDurationSeconds,
    changeSummary: `Restored removed region [${formatTimecodeHhMmSsMmm(
      region.sourceInSeconds,
      false
    )} – ${formatTimecodeHhMmSsMmm(region.sourceOutSeconds, false)}] from ${region.sourceLabel}.`,
  };
}

/** Restore ALL removed regions or reset scope back to 100% untrimmed original recording(s). */
export function resetToOriginalRecording(
  edl: AudioAssemblyEDL,
  variants: Record<string, VariantSource>,
  opts: { scope: AudioEditorScope; targetVariantId?: string; editedBy?: string }
): PrecisionCutResult {
  const now = new Date().toISOString();
  const rev = (edl?.version || 1) + 1;
  const genuine = Object.values(variants || {})
    .filter((v) => v && v.sourceType === 'audio_upload')
    .sort((a, b) => (a.partOrder ?? 999) - (b.partOrder ?? 999));

  if (genuine.length === 0) {
    throw new Error('No imported recordings available to reset.');
  }

  let nextSegments: AssemblySegmentEDL[];
  let nextRemovedRegions: RemovedAudioRegionRecord[];

  if (opts.scope === 'source' && opts.targetVariantId) {
    const v = variants[opts.targetVariantId];
    if (!v) throw new Error('Target source recording not found.');
    const others = (edl?.segments || []).filter((s) => s.sourceVariantId !== v.variantId);
    const fullSourceSeg: AssemblySegmentEDL = {
      segmentId: `seg_full_${v.variantId}`,
      label: v.label,
      sectionRole: 'full_part',
      sourceVariantId: v.variantId,
      sourceInSeconds: 0,
      sourceOutSeconds: Number(v.durationSeconds.toFixed(3)),
      destinationStartSeconds: 0,
      transition: { type: 'cut' },
      trackType: 'full_mix',
      gainDb: 0,
      normalizeLoudness: false,
      fadeInSeconds: 0,
      fadeOutSeconds: 0,
      pan: 0,
      intentionalSilenceAfterSeconds: 0,
      enabled: true,
    };
    nextSegments = others.length > 0 ? [...others, fullSourceSeg] : [fullSourceSeg];
    nextRemovedRegions = (edl?.removedRegions || []).filter((r) => r.sourceVariantId !== v.variantId);
  } else {
    nextSegments = genuine.map((v, idx) => ({
      segmentId: `seg_${idx + 1}_${v.variantId}`,
      label: v.label || `Part ${idx + 1}`,
      sectionRole: 'full_part',
      sourceVariantId: v.variantId,
      sourceInSeconds: 0,
      sourceOutSeconds: Number(v.durationSeconds.toFixed(3)),
      destinationStartSeconds: 0,
      transition: { type: 'cut' },
      trackType: 'full_mix',
      gainDb: 0,
      normalizeLoudness: false,
      fadeInSeconds: 0,
      fadeOutSeconds: 0,
      pan: 0,
      intentionalSilenceAfterSeconds: 0,
      enabled: true,
    }));
    nextRemovedRegions = [];
  }

  const mathAfter = computeAssemblyTimelineMath(
    nextSegments,
    variants,
    edl?.loudnessNormalizationTargetDb
  );

  return {
    edl: {
      ...(edl || { version: rev, updatedAt: now, segments: [] }),
      version: rev,
      updatedAt: now,
      segments: mathAfter.normalizedSegments,
      removedRegions: nextRemovedRegions,
      removedSegments: [],
      cuttingAudit: {
        lastOperation: 'reset_to_original',
        lastEditorScope: opts.scope,
        lastTargetVariantId: opts.targetVariantId,
        editedAt: now,
        editedBy: opts.editedBy || 'admin',
        approvalStatus: 'draft_edit',
      },
      previewAudio: null,
    },
    newlyRemovedRegions: [],
    excludedLyricVocalIndices: [],
    assembledDurationSeconds: mathAfter.assembledDurationSeconds,
    changeSummary: `Reset ${
      opts.scope === 'source' && opts.targetVariantId
        ? variants[opts.targetVariantId]?.label || 'source'
        : 'complete assembly'
    } to untrimmed original recording (${formatTimecodeHhMmSsMmm(mathAfter.assembledDurationSeconds, false)}).`,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Section 12 — Real-Time Duration Intelligence
// ─────────────────────────────────────────────────────────────────────────────

export function computeRealTimeDurationIntelligence(params: {
  edl: AudioAssemblyEDL | null | undefined;
  variants: Record<string, VariantSource>;
  scope: AudioEditorScope;
  targetVariantId?: string;
  selectionInSeconds?: number | null;
  selectionOutSeconds?: number | null;
  proposedTransitionType?: AssemblyTransitionType;
  proposedTransitionDurationSeconds?: number;
}): RealTimeDurationIntelligence {
  const seeded = ensureSeededEdl(params.edl, params.variants, params.targetVariantId);
  const math = computeAssemblyTimelineMath(
    seeded.segments,
    params.variants,
    seeded.loudnessNormalizationTargetDb
  );

  const genuine = Object.values(params.variants || {}).filter((v) => v && v.sourceType === 'audio_upload');
  const originalSourceDurationSeconds =
    params.scope === 'source' && params.targetVariantId && params.variants[params.targetVariantId]
      ? Number(params.variants[params.targetVariantId].durationSeconds.toFixed(3))
      : Number(genuine.reduce((sum, v) => sum + Number(v.durationSeconds || 0), 0).toFixed(3));

  const currentAssemblyDurationSeconds = Number(math.assembledDurationSeconds.toFixed(3));
  const retainedAudioDurationSeconds = Number(math.trimmedPreCrossfadeSeconds.toFixed(3));
  const transitionAdjustmentDurationSeconds = Number(
    (math.intentionalSilenceSeconds - math.crossfadeOverlapSeconds).toFixed(3)
  );

  const explicitRemovedSum = (seeded.removedRegions || [])
    .filter((r) => (params.scope === 'source' && params.targetVariantId ? r.sourceVariantId === params.targetVariantId : true))
    .reduce((sum, r) => sum + Number(r.durationSeconds || 0), 0);

  const inferredRemoved = Math.max(
    explicitRemovedSum,
    Math.max(0, originalSourceDurationSeconds - retainedAudioDurationSeconds)
  );
  const totalRemovedDurationSeconds = Number(inferredRemoved.toFixed(3));

  let selectedRegionDurationSeconds = 0;
  if (
    typeof params.selectionInSeconds === 'number' &&
    typeof params.selectionOutSeconds === 'number' &&
    Number.isFinite(params.selectionInSeconds) &&
    Number.isFinite(params.selectionOutSeconds)
  ) {
    selectedRegionDurationSeconds = Number(
      Math.max(0, Math.abs(params.selectionOutSeconds - params.selectionInSeconds)).toFixed(3)
    );
  }

  const xfadeExtra =
    selectedRegionDurationSeconds > 0 && params.proposedTransitionType === 'crossfade'
      ? Math.max(0, Number(params.proposedTransitionDurationSeconds || 0.5))
      : 0;
  const silenceExtra =
    selectedRegionDurationSeconds > 0 && params.proposedTransitionType === 'intentional_silence'
      ? Math.max(0, Number(params.proposedTransitionDurationSeconds || 1.0))
      : 0;

  const expectedDurationAfterCuttingSelectionSeconds = Number(
    Math.max(
      0,
      currentAssemblyDurationSeconds - selectedRegionDurationSeconds - xfadeExtra + silenceExtra
    ).toFixed(3)
  );

  return {
    originalSourceDurationSeconds,
    currentAssemblyDurationSeconds,
    selectedRegionDurationSeconds,
    totalRemovedDurationSeconds,
    retainedAudioDurationSeconds,
    transitionAdjustmentDurationSeconds,
    finalEstimatedMasterDurationSeconds:
      selectedRegionDurationSeconds >= MIN_SELECTION_SECONDS
        ? expectedDurationAfterCuttingSelectionSeconds
        : currentAssemblyDurationSeconds,
    expectedDurationAfterCuttingSelectionSeconds,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Section 07 — Lyric-Based Audio Cutting Navigator (with Unverified Region Guard!)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Checks whether a single timeline lyric line is structurally & acoustically verified
 * for automatic lyric-based audio cutting.
 * Strictly blocks unverified, out-of-bounds, interpolated-tail, or non-monotonic lines
 * (such as lines #167..#227 on Part 1 of `Tu Kaun Hai?`!).
 */
export function isLyricLineVerifiedForCutting(
  line: ReconciledLine,
  maxAudioDurationSeconds: number,
  unmatchedLineIndicesSet: Set<number>,
  prevLineEndSeconds: number
): { verified: boolean; reason?: string } {
  const start = Number(line.startSeconds);
  const end = Number(line.endSeconds);
  const vocalNum = Number(line.vocalIndex || line.lineIndex + 1);

  if (unmatchedLineIndicesSet.has(vocalNum)) {
    return {
      verified: false,
      reason: `Line #${vocalNum} has no verified vocal anchor in this recording (use manual waveform editing).`,
    };
  }
  const words = Array.isArray(line.words) ? line.words : [];
  const minSpan = words.length >= 3 ? Math.max(0.11, words.length * 0.022) : 0.04;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start + minSpan) {
    return { verified: false, reason: `Line #${vocalNum} has collapsed or invalid start/end timestamps.` };
  }
  if (maxAudioDurationSeconds > 0 && end > maxAudioDurationSeconds + 0.15) {
    return {
      verified: false,
      reason: `Line #${vocalNum} end (${end.toFixed(2)}s) exceeds recording duration (${maxAudioDurationSeconds.toFixed(2)}s).`,
    };
  }
  if (start < prevLineEndSeconds - 0.25) {
    return { verified: false, reason: `Line #${vocalNum} overlaps previous vocal line non-monotonically.` };
  }

  if (words.length === 0) {
    return { verified: false, reason: `Line #${vocalNum} lacks word-level timestamps.` };
  }

  let prevWordStart = -1;
  for (let wIdx = 0; wIdx < words.length; wIdx++) {
    const w = words[wIdx];
    const ws = Number(w?.startSeconds);
    const we = Number(w?.endSeconds);
    if (
      !Number.isFinite(ws) ||
      !Number.isFinite(we) ||
      we <= ws ||
      ws < start - 0.12 ||
      we > end + 0.2 ||
      (maxAudioDurationSeconds > 0 && we > maxAudioDurationSeconds + 0.15) ||
      ws < prevWordStart - 0.01
    ) {
      return {
        verified: false,
        reason: `Line #${vocalNum} word #${wIdx + 1} ("${w?.text || ''}") has structurally invalid timestamp.`,
      };
    }
    prevWordStart = ws;
  }

  if ((line as any).alignmentMode === 'interpolated' && Number(line.confidence || 0) < 0.55) {
    return {
      verified: false,
      reason: `Line #${vocalNum} timestamp was interpolated with low confidence (${Math.round(
        Number(line.confidence || 0) * 100
      )}%).`,
    };
  }

  return { verified: true };
}

/**
 * Builds selectable lyric lines, grouped verses/choruses/hooks/bridges, repeated choruses,
 * and instrumental intro/interlude/outro passages for the Precision Audio Cutting Studio.
 */
export function buildLyricCuttingNavigator(params: {
  timeline: ReconciledMasterTimeline | null | undefined;
  audioDurationSeconds: number;
  unmatchedLineIndices?: number[];
}): {
  lineUnits: SelectableLyricAudioUnit[];
  sectionUnits: SelectableLyricAudioUnit[];
  instrumentalUnits: SelectableLyricAudioUnit[];
  repeatedChorusUnits: SelectableLyricAudioUnit[];
  verifiedLineCount: number;
  unverifiedLineCount: number;
} {
  const maxDur = Math.max(0, Number(params.audioDurationSeconds || params.timeline?.durationSeconds || 0));
  const rawLines = (params.timeline?.lines || []).filter(
    (l) => l && !l.isProductionDirection && String(l.text || '').trim().length > 0
  );
  const unmatchedSet = new Set<number>(params.unmatchedLineIndices || []);

  const lineUnits: SelectableLyricAudioUnit[] = [];
  let verifiedLineCount = 0;
  let unverifiedLineCount = 0;
  let prevVerifiedEnd = 0;

  for (let i = 0; i < rawLines.length; i++) {
    const l = rawLines[i];
    const vocalNum = Number(l.vocalIndex || i + 1);
    const check = isLyricLineVerifiedForCutting(l, maxDur, unmatchedSet, prevVerifiedEnd);
    if (check.verified) {
      verifiedLineCount++;
      prevVerifiedEnd = Math.max(prevVerifiedEnd, Number(l.endSeconds));
    } else {
      unverifiedLineCount++;
    }

    const displayText = String(l.romanUrdu || l.text || '').trim();
    lineUnits.push({
      unitId: `line_${vocalNum}`,
      kind: 'line',
      label: `Line #${vocalNum}${l.section ? ` • ${l.section}` : ''}`,
      textPreview: displayText,
      startSeconds: Number(Number(l.startSeconds || 0).toFixed(3)),
      endSeconds: Number(Number(l.endSeconds || 0).toFixed(3)),
      durationSeconds: Number(Math.max(0, Number(l.endSeconds || 0) - Number(l.startSeconds || 0)).toFixed(3)),
      vocalIndices: [vocalNum],
      verifiedForLyricCut: check.verified,
      unverifiedReason: check.reason,
    });
  }

  // Group consecutive lines into poetic sections (Verse, Chorus, Hook, Bridge)
  const sectionUnits: SelectableLyricAudioUnit[] = [];
  let bucket: { sectionName: string; items: SelectableLyricAudioUnit[]; rawSectionIdx: number } | null = null;
  let secCounter = 0;

  rawLines.forEach((l, idx) => {
    const unit = lineUnits[idx];
    const secLabel = String(l.section || '').trim() || `Stanza ${Math.floor(idx / 6) + 1}`;
    const timeGapFromPrev =
      bucket && bucket.items.length > 0
        ? unit.startSeconds - bucket.items[bucket.items.length - 1].endSeconds
        : 0;

    if (!bucket || bucket.sectionName !== secLabel || timeGapFromPrev > 8.0) {
      if (bucket && bucket.items.length > 0) {
        sectionUnits.push(finalizeSectionBucket(bucket.sectionName, bucket.items, ++secCounter));
      }
      bucket = { sectionName: secLabel, items: [unit], rawSectionIdx: idx };
    } else {
      bucket.items.push(unit);
    }
  });
  if (bucket && (bucket as any).items.length > 0) {
    sectionUnits.push(finalizeSectionBucket((bucket as any).sectionName, (bucket as any).items, ++secCounter));
  }

  // Detect repeated choruses / refrains (2nd+ occurrence of normalized text fingerprint)
  const seenFingerprints = new Map<string, number>();
  const repeatedChorusUnits: SelectableLyricAudioUnit[] = [];
  sectionUnits.forEach((sec) => {
    const fp = sec.textPreview
      .toLowerCase()
      .replace(/[^a-z0-9\u0600-\u06FF\u0900-\u097F]+/g, ' ')
      .trim()
      .slice(0, 48);
    if (!fp) return;
    const count = (seenFingerprints.get(fp) || 0) + 1;
    seenFingerprints.set(fp, count);
    if (count >= 2 || (sec.kind === 'chorus' && count >= 2)) {
      repeatedChorusUnits.push({
        ...sec,
        unitId: `rep_${sec.unitId}`,
        kind: 'repeated_chorus',
        label: `Repeated ${sec.label} (Occurrence #${count})`,
        repetitionGroupIndex: count,
      });
    }
  });

  // Also detect repeated multi-line vocal refrain blocks even when `[Chorus]` header was not repeated
  if (repeatedChorusUnits.length === 0 && lineUnits.length >= 8) {
    const lineFirstSeen = new Map<string, number>();
    let run: SelectableLyricAudioUnit[] = [];
    const flushRun = () => {
      if (run.length >= 2) {
        const allVerified = run.every((u) => u.verifiedForLyricCut);
        const start = run[0].startSeconds;
        const end = run[run.length - 1].endSeconds;
        repeatedChorusUnits.push({
          unitId: `rep_lines_${run[0].vocalIndices[0]}_${run[run.length - 1].vocalIndices[0]}`,
          kind: 'repeated_chorus',
          label: `Repeated Refrain (Lines #${run[0].vocalIndices[0]}–#${run[run.length - 1].vocalIndices[0]})`,
          textPreview: run
            .slice(0, 2)
            .map((r) => r.textPreview)
            .join(' / '),
          startSeconds: start,
          endSeconds: end,
          durationSeconds: Number(Math.max(0, end - start).toFixed(3)),
          vocalIndices: run.flatMap((r) => r.vocalIndices),
          verifiedForLyricCut: allVerified,
          unverifiedReason: allVerified
            ? undefined
            : 'Contains unverified lyric timestamps — use manual waveform cutting.',
        });
      }
      run = [];
    };

    for (const lu of lineUnits) {
      const key = lu.textPreview.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      if (key.length >= 8 && lineFirstSeen.has(key)) {
        run.push(lu);
      } else {
        flushRun();
        if (key.length >= 8) lineFirstSeen.set(key, lu.vocalIndices[0]);
      }
    }
    flushRun();
  }

  // Detect Instrumental Introduction, Instrumental Interludes, and Extended Outro from verified vocal islands
  const instrumentalUnits: SelectableLyricAudioUnit[] = [];
  const verifiedLines = lineUnits.filter((u) => u.verifiedForLyricCut);
  if (verifiedLines.length > 0 && maxDur > 0) {
    const firstVocalStart = verifiedLines[0].startSeconds;
    if (firstVocalStart >= 2.0) {
      instrumentalUnits.push({
        unitId: 'inst_intro',
        kind: 'instrumental_intro',
        label: 'Instrumental Introduction',
        textPreview: `Opening instrumental before Line #${verifiedLines[0].vocalIndices[0]}`,
        startSeconds: 0,
        endSeconds: Number(Math.max(0.1, firstVocalStart - 0.08).toFixed(3)),
        durationSeconds: Number(Math.max(0.1, firstVocalStart - 0.08).toFixed(3)),
        vocalIndices: [],
        verifiedForLyricCut: true,
      });
    }

    for (let i = 1; i < verifiedLines.length; i++) {
      const gapStart = verifiedLines[i - 1].endSeconds;
      const gapEnd = verifiedLines[i].startSeconds;
      if (gapEnd - gapStart >= 4.0) {
        instrumentalUnits.push({
          unitId: `inst_interlude_${i}`,
          kind: 'instrumental_interlude',
          label: `Instrumental Interlude (${formatTimecodeHhMmSsMmm(gapStart, false)})`,
          textPreview: `Between Line #${verifiedLines[i - 1].vocalIndices[0]} and Line #${verifiedLines[i].vocalIndices[0]}`,
          startSeconds: Number((gapStart + 0.06).toFixed(3)),
          endSeconds: Number((gapEnd - 0.06).toFixed(3)),
          durationSeconds: Number((gapEnd - gapStart - 0.12).toFixed(3)),
          vocalIndices: [],
          verifiedForLyricCut: true,
        });
      }
    }

    const lastVocalEnd = verifiedLines[verifiedLines.length - 1].endSeconds;
    if (maxDur - lastVocalEnd >= 2.5 && unverifiedLineCount === 0) {
      instrumentalUnits.push({
        unitId: 'inst_outro',
        kind: 'extended_outro',
        label: 'Extended Instrumental Outro',
        textPreview: `Closing instrumental after final vocal line #${verifiedLines[verifiedLines.length - 1].vocalIndices[0]}`,
        startSeconds: Number((lastVocalEnd + 0.1).toFixed(3)),
        endSeconds: Number(maxDur.toFixed(3)),
        durationSeconds: Number((maxDur - lastVocalEnd - 0.1).toFixed(3)),
        vocalIndices: [],
        verifiedForLyricCut: true,
      });
    }
  }

  return {
    lineUnits,
    sectionUnits,
    instrumentalUnits,
    repeatedChorusUnits,
    verifiedLineCount,
    unverifiedLineCount,
  };
}

function finalizeSectionBucket(
  sectionName: string,
  items: SelectableLyricAudioUnit[],
  secIdx: number
): SelectableLyricAudioUnit {
  const lower = sectionName.toLowerCase();
  const kind: SelectableLyricAudioUnit['kind'] = /chorus|مکھڑا|मुखड़ा|ترانہ|तराना/.test(lower)
    ? 'chorus'
    : /hook|refrain/.test(lower)
    ? 'hook'
    : /bridge|درمیان|दरमियान|पुल/.test(lower)
    ? 'bridge'
    : 'verse';

  const start = items[0].startSeconds;
  const end = items[items.length - 1].endSeconds;
  const allVerified = items.every((i) => i.verifiedForLyricCut);
  const firstBad = items.find((i) => !i.verifiedForLyricCut);

  return {
    unitId: `sec_${secIdx}`,
    kind,
    label: `${sectionName} (Lines #${items[0].vocalIndices[0]}–#${items[items.length - 1].vocalIndices[0]})`,
    textPreview: items
      .slice(0, 2)
      .map((i) => i.textPreview)
      .join(' / '),
    startSeconds: start,
    endSeconds: end,
    durationSeconds: Number(Math.max(0, end - start).toFixed(3)),
    vocalIndices: items.flatMap((i) => i.vocalIndices),
    verifiedForLyricCut: allVerified,
    unverifiedReason: allVerified
      ? undefined
      : firstBad?.unverifiedReason || 'Unverified timestamps in this section — manual waveform cut required.',
  };
}
