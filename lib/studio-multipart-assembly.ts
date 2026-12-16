/**
 * lib/studio-multipart-assembly.ts
 *
 * Authoritative Pure-TypeScript Composition Mode, Multi-Source Audio Assembly EDL Math,
 * 16-Stage Production Gate State Machine, Medley Chapter Calculator, and Cross-Script
 * Urdu / Roman Urdu / Devanagari Phonetic Lyric Overlap & Refrain Intelligence.
 *
 * Safe for both Client Cockpit UI and Server API Routes (zero Node `fs` imports).
 */

import { computeDeterministicHash } from './hybrid-studio-dependencies';
import { validateDraftVocalSynchronization, evaluateMasterFormatReadiness } from './hybrid-studio-integrity';
import type {
  AssemblySegmentEDL,
  AssemblyTransition,
  AudioAssemblyEDL,
  CompositionMode,
  MedleyChapterTimestampRecord,
  PipelineDraft,
  VariantSource,
} from '@/server/types/pipeline-draft';

export const ALL_COMPOSITION_MODES: ReadonlyArray<{
  mode: CompositionMode;
  code: string;
  title: string;
  subtitle: string;
}> = [
  {
    mode: 'single',
    code: 'MODE 01',
    title: 'Single Recording',
    subtitle: 'One complete recording imported from Suno or an authorized audio upload.',
  },
  {
    mode: 'multi_part',
    code: 'MODE 02',
    title: 'Multi-Part Composition',
    subtitle: 'Combine Part A, Part B, Part C, Part D+ sequential recordings into one continuous composition.',
  },
  {
    mode: 'composite',
    code: 'MODE 03',
    title: 'Multi-Variant Composite',
    subtitle: 'Select verses, choruses, hooks, bridges, intros & outros across takes without duplicating audio files.',
  },
  {
    mode: 'medley',
    code: 'MODE 04',
    title: 'Medley Composition',
    subtitle: 'Assemble multiple independent compositions while preserving song titles, authorship & chapter timestamps.',
  },
];

export interface TransitionBoundaryInfo {
  boundaryIndex: number;
  fromSegmentId: string;
  toSegmentId: string;
  fromLabel: string;
  toLabel: string;
  atMasterSeconds: number;
  transitionType: AssemblyTransition['type'];
  crossfadeSeconds: number;
  silenceGapSeconds: number;
}

export interface EdlTimelineIssue {
  severity: 'info' | 'warning' | 'critical';
  code:
    | 'UNINTENDED_OVERLAP'
    | 'UNINTENDED_GAP'
    | 'POTENTIAL_CLIPPING'
    | 'ABRUPT_TRANSITION'
    | 'SOURCE_FORMAT_MISMATCH'
    | 'EMPTY_SEGMENT_WINDOW';
  segmentId?: string;
  atMasterSeconds?: number;
  message: string;
}

export interface AssemblyTimelineMathResult {
  normalizedSegments: AssemblySegmentEDL[];
  enabledSegmentCount: number;
  uniqueSourceCount: number;
  untrimmedDurationSeconds: number;
  trimmedPreCrossfadeSeconds: number;
  crossfadeOverlapSeconds: number;
  intentionalSilenceSeconds: number;
  assembledDurationSeconds: number;
  transitionBoundaries: TransitionBoundaryInfo[];
  chapters: MedleyChapterTimestampRecord[];
  issues: EdlTimelineIssue[];
  edlFingerprint: string;
}

export interface LyricOverlapMatch {
  fromVariantId: string;
  toVariantId: string;
  fromLabel: string;
  toLabel: string;
  overlappingLineCount: number;
  isIntentionalChorusRepetition: boolean;
  tailLines: string[];
  headLines: string[];
  averageSimilarity: number;
  suggestedAction: string;
}

export interface CanonicalCoverageSummary {
  canonicalVocalLineCount: number;
  partLineCounts: Array<{ variantId: string; label: string; lineCount: number; hasLyrics: boolean }>;
  adjacentOverlaps: LyricOverlapMatch[];
  repeatedCanonicalRefrainCount: number;
}

export interface StudioProductionStageStatus {
  number: string; // '01' .. '16'
  index: number;  // 1 .. 16
  key: string;
  title: string;
  status: 'completed' | 'current' | 'pending' | 'blocked';
  detail: string;
}

/** Convert 0-based part index into Part A, Part B, Part C, Part D... Part Z, Part AA... */
export function partIndexToLetter(index: number): string {
  let n = Math.max(0, Math.floor(index));
  let letters = '';
  do {
    letters = String.fromCharCode(65 + (n % 26)) + letters;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return letters;
}

/** Format seconds into MM:SS.cc (e.g. 783.92 -> "13:03.92"). */
export function formatStudioDurationPrecise(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00.00';
  const mins = Math.floor(seconds / 60);
  const rem = seconds - mins * 60;
  const wholeSec = Math.floor(rem);
  const centis = Math.round((rem - wholeSec) * 100);
  if (centis === 100) {
    const nextSec = wholeSec + 1;
    if (nextSec === 60) {
      return `${mins + 1}:00.00`;
    }
    return `${mins}:${String(nextSec).padStart(2, '0')}.00`;
  }
  return `${mins}:${String(wholeSec).padStart(2, '0')}.${String(centis).padStart(2, '0')}`;
}

/** Return genuine imported audio variants (excluding legacy synthetic `suno_url` reference tones), ordered deterministically. */
export function getImportedAudioVariants(
  draft: Pick<PipelineDraft, 'variants'> | null | undefined
): VariantSource[] {
  if (!draft?.variants) return [];
  return Object.values(draft.variants)
    .filter((v) => v && v.sourceType === 'audio_upload')
    .sort((a, b) => {
      const ao = typeof a.partOrder === 'number' ? a.partOrder : Number.MAX_SAFE_INTEGER;
      const bo = typeof b.partOrder === 'number' ? b.partOrder : Number.MAX_SAFE_INTEGER;
      if (ao !== bo) return ao - bo;
      return new Date(a.importedAt || 0).getTime() - new Date(b.importedAt || 0).getTime();
    });
}

/** Infer effective composition mode across all four Studio modes. */
export function resolveCompositionMode(
  draft: Pick<PipelineDraft, 'compositionMode' | 'compositionModeConfirmed' | 'variants' | 'assembly'> | null | undefined
): CompositionMode {
  if (!draft) return 'single';
  const imported = getImportedAudioVariants(draft);
  const importedCount = imported.length;
  const enabledSegs = (draft.assembly?.segments || []).filter((s) => s.enabled);
  const distinctSources = new Set(enabledSegs.map((s) => s.sourceVariantId));

  if (
    draft.compositionMode === 'multi_part' ||
    draft.compositionMode === 'composite' ||
    draft.compositionMode === 'medley' ||
    draft.compositionMode === 'single'
  ) {
    if (draft.compositionMode !== 'single') return draft.compositionMode;
    // Section 02 Invariant: Cutting or splitting a Single Recording into multiple segments from the SAME
    // single recording must NEVER force a switch out of Single Recording mode!
    if (draft.compositionModeConfirmed) return 'single';
    if (importedCount > 1 || distinctSources.size > 1) return 'multi_part';
    return 'single';
  }
  if (importedCount > 1 || distinctSources.size > 1) return 'multi_part';
  return 'single';
}

/** True for Mode 02 (multi_part), Mode 03 (composite), and Mode 04 (medley). */
export function isMultiSourceMode(mode: CompositionMode): boolean {
  return mode === 'multi_part' || mode === 'composite' || mode === 'medley';
}

/** True whenever mandatory multi-source assembly approval applies before vocal sync / 4-master production. */
export function isAssemblyApprovalRequired(
  draft: Pick<PipelineDraft, 'compositionMode' | 'variants' | 'assembly' | 'expectedPartCount'> | null | undefined
): boolean {
  if (!draft) return false;
  const mode = resolveCompositionMode(draft);
  if (isMultiSourceMode(mode)) return true;
  if ((draft.expectedPartCount || 1) > 1) return true;
  return false;
}

/** Compute deterministic fingerprint of the active EDL decisions so any edit automatically invalidates stale approval/masters. */
export function computeEdlFingerprint(
  segments: AssemblySegmentEDL[],
  variants: Record<string, VariantSource>,
  loudnessTargetDb?: number
): string {
  const active = (segments || [])
    .filter((s) => s && s.enabled)
    .map((s) => ({
      id: s.segmentId,
      src: s.sourceVariantId,
      sha: variants?.[s.sourceVariantId]?.sha256 || null,
      in: Number((s.sourceInSeconds || 0).toFixed(3)),
      out: Number((s.sourceOutSeconds || variants?.[s.sourceVariantId]?.durationSeconds || 0).toFixed(3)),
      dest: Number((s.destinationStartSeconds || 0).toFixed(3)),
      manualDest: Boolean(s.manualDestinationTimestamp),
      trType: s.transition?.type || 'cut',
      trDur: Number((s.transition?.durationSeconds || 0).toFixed(3)),
      gain: Number((s.gainDb || 0).toFixed(2)),
      norm: Boolean(s.normalizeLoudness),
      fi: Number((s.fadeInSeconds || 0).toFixed(3)),
      fo: Number((s.fadeOutSeconds || 0).toFixed(3)),
      pan: Number((s.pan || 0).toFixed(2)),
      silAfter: Number((s.intentionalSilenceAfterSeconds || 0).toFixed(3)),
      role: s.sectionRole || 'full_part',
      medleyTitle: s.medleyChapter?.songTitle || '',
    }));
  return computeDeterministicHash({
    targetDb: Number((loudnessTargetDb ?? -14).toFixed(1)),
    segments: active,
  });
}

/** Minimum enabled segment count required for the current composition mode. */
export function getMinimumRequiredSegmentsForMode(draft: Pick<PipelineDraft, 'compositionMode' | 'expectedPartCount' | 'variants' | 'assembly'>): number {
  const mode = resolveCompositionMode(draft);
  if (mode === 'single') return 1;
  if (mode === 'multi_part') return Math.max(2, Number(draft.expectedPartCount || 2));
  if (mode === 'medley') return Math.max(2, Number(draft.expectedPartCount || 2));
  // Mode 03 (composite): may assemble >=2 segments from >=1 recordings (e.g. Verse 1 + Chorus from Take A & Bridge from Take B, or trimmed sub-passages from 1 recording)
  return Math.max(2, Number(draft.expectedPartCount || 2));
}

/** True only when either single-recording mode applies OR the current multi-source assembly & authoritative master WAV are approved. */
export function isMasterAssemblyApproved(draft: PipelineDraft | null | undefined): boolean {
  if (!draft) return false;
  if (!isAssemblyApprovalRequired(draft)) return true;

  const mode = resolveCompositionMode(draft);
  const minSegs = getMinimumRequiredSegmentsForMode(draft);
  const enabledSegments = (draft.assembly?.segments || []).filter(
    (s) => s.enabled && draft.variants?.[s.sourceVariantId]?.sourceType === 'audio_upload'
  );
  if (enabledSegments.length < minSegs) return false;

  // In Multi-Part & Medley modes, require at least 2 distinct recordings unless composite mode
  if (mode === 'multi_part' || mode === 'medley') {
    const distinctSources = new Set(enabledSegments.map((s) => s.sourceVariantId));
    const minSources = Math.min(minSegs, 2);
    if (distinctSources.size < minSources) return false;
  }

  if (!draft.masterAudio?.filePath || !draft.masterAudio?.sha256) return false;

  const approval = draft.assemblyApproval;
  if (!approval || approval.status !== 'approved') return false;

  const currentFp = computeAssemblyTimelineMath(
    draft.assembly?.segments || [],
    draft.variants || {},
    draft.assembly?.loudnessNormalizationTargetDb
  ).edlFingerprint;

  // Check EDL fingerprint match when recorded, plus Master SHA match when post-approval master exists
  if (approval.approvedEdlFingerprint && approval.approvedEdlFingerprint !== currentFp) {
    return false;
  }
  if (approval.approvedMasterSha256 && approval.approvedMasterSha256 !== draft.masterAudio.sha256) {
    return false;
  }
  if (
    !approval.approvedEdlFingerprint &&
    typeof approval.approvedRevision === 'number' &&
    approval.approvedRevision !== draft.currentRevision
  ) {
    return false;
  }
  return true;
}

/** True when Stage 07 (Assembly Approved) is signed off for the current EDL, even if Stage 08 (Authoritative Master WAV) is about to render. */
export function isAssemblyEdlApprovedForMasterRender(draft: PipelineDraft | null | undefined): boolean {
  if (!draft) return false;
  if (!isAssemblyApprovalRequired(draft)) return true;
  const approval = draft.assemblyApproval;
  if (!approval || approval.status !== 'approved') return false;
  const currentFp = computeAssemblyTimelineMath(
    draft.assembly?.segments || [],
    draft.variants || {},
    draft.assembly?.loudnessNormalizationTargetDb
  ).edlFingerprint;
  if (approval.approvedEdlFingerprint) {
    return approval.approvedEdlFingerprint === currentFp;
  }
  return typeof approval.approvedRevision === 'number' && approval.approvedRevision === draft.currentRevision;
}

/** Explain why assembly approval is still blocking production, or null when ready. */
export function getAssemblyApprovalBlockReason(draft: PipelineDraft | null | undefined): string | null {
  if (!draft || !isAssemblyApprovalRequired(draft)) return null;
  const mode = resolveCompositionMode(draft);
  const imported = getImportedAudioVariants(draft);
  const minSegs = getMinimumRequiredSegmentsForMode(draft);

  if (mode === 'multi_part' || mode === 'medley') {
    const requiredImports = mode === 'multi_part' ? Math.max(2, Number(draft.expectedPartCount || 2)) : 2;
    if (imported.length < requiredImports) {
      return `${mode === 'medley' ? 'Medley Composition' : 'Multi-Part Composition'} requires at least ${requiredImports} imported recordings (${imported.length}/${requiredImports} imported). Import the remaining recording(s) first.`;
    }
  } else if (imported.length < 1) {
    return 'Multi-Variant Composite requires at least 1 imported recording.';
  }

  const enabledSegments = (draft.assembly?.segments || []).filter(
    (s) => s.enabled && draft.variants?.[s.sourceVariantId]?.sourceType === 'audio_upload'
  );
  if (enabledSegments.length < minSegs) {
    return `Assembly timeline currently has ${enabledSegments.length} enabled segment(s), but at least ${minSegs} segments are required in this mode.`;
  }

  if (mode === 'medley') {
    const missingTitle = enabledSegments.find((s) => !s.medleyChapter?.songTitle?.trim());
    if (missingTitle) {
      return 'Every enabled Medley segment must specify its individual Song Title & chapter metadata before approval.';
    }
  }

  const currentFp = computeAssemblyTimelineMath(
    draft.assembly?.segments || [],
    draft.variants || {},
    draft.assembly?.loudnessNormalizationTargetDb
  ).edlFingerprint;

  const preview = draft.assembly?.previewAudio;
  const hasCurrentPreview =
    Boolean(preview?.filePath && preview.edlFingerprint === currentFp) ||
    Boolean(draft.masterAudio?.filePath && draft.masterAudio?.edlFingerprint === currentFp);

  if (draft.assemblyApproval?.continuityReviewed !== true) {
    return 'Stage 05 (Musical Continuity Review) is required: review the adjacent continuity analysis and mark Musical Continuity Reviewed.';
  }

  if (!hasCurrentPreview && draft.assemblyApproval?.status !== 'approved') {
    return 'Stage 06 (Assembly Preview) is required: click "Generate Assembly Preview" and audition transitions before approving.';
  }

  if (!isAssemblyEdlApprovedForMasterRender(draft)) {
    return 'Stage 07 (Assembly Approval) is pending: click "Approve Assembly" after auditioning the assembly preview.';
  }

  if (!draft.masterAudio?.filePath || !draft.masterAudio?.sha256 || !isMasterAssemblyApproved(draft)) {
    return 'Stage 08 (Authoritative Master WAV) is pending: click "Render Authoritative 48kHz Master WAV" from the approved assembly.';
  }

  return null;
}

/**
 * Deterministically computes `destinationStartSeconds`, transitions, intentional silence,
 * medley chapter timestamps, and diagnostic issues across ordered EDL segments.
 */
export function computeAssemblyTimelineMath(
  segments: AssemblySegmentEDL[],
  variants: Record<string, VariantSource>,
  loudnessTargetDb: number = -14
): AssemblyTimelineMathResult {
  let cursor = 0;
  let untrimmedTotal = 0;
  let trimmedTotal = 0;
  let crossfadeOverlapTotal = 0;
  let silenceTotal = 0;
  let assembledEndMax = 0;

  const transitionBoundaries: TransitionBoundaryInfo[] = [];
  const chapters: MedleyChapterTimestampRecord[] = [];
  const issues: EdlTimelineIssue[] = [];
  const seenSourcesForUntrimmed = new Set<string>();
  const sampleRates = new Set<number>();
  const channelCounts = new Set<number>();

  let prevEnabledSeg: AssemblySegmentEDL | null = null;
  let prevEnabledEnd = 0;
  let enabledIdx = 0;

  const normalizedSegments: AssemblySegmentEDL[] = (segments || []).map((seg, idx) => {
    const v = variants?.[seg.sourceVariantId];
    const fullDur = Math.max(0, Number(v?.durationSeconds || 0));
    const rawIn = Math.max(0, Math.min(fullDur, Number(seg.sourceInSeconds || 0)));
    const rawOutInput = Number(seg.sourceOutSeconds);
    const rawOut =
      Number.isFinite(rawOutInput) && rawOutInput > rawIn
        ? Math.min(fullDur || rawOutInput, rawOutInput)
        : fullDur;
    const clipLen = Math.max(0, rawOut - rawIn);

    const gainDb = Math.max(-24, Math.min(12, Number(seg.gainDb || 0)));
    const fadeInSeconds = Math.max(0, Math.min(clipLen * 0.5, Number(seg.fadeInSeconds || 0)));
    const fadeOutSeconds = Math.max(0, Math.min(clipLen * 0.5, Number(seg.fadeOutSeconds || 0)));
    const pan = Math.max(-1, Math.min(1, Number(seg.pan || 0)));
    const silenceAfter = Math.max(0, Math.min(30, Number(seg.intentionalSilenceAfterSeconds || 0)));

    if (!seg.enabled || !v) {
      return {
        ...seg,
        segmentId: seg.segmentId || `seg_${idx + 1}_${seg.sourceVariantId}`,
        sourceInSeconds: Number(rawIn.toFixed(3)),
        sourceOutSeconds: Number(rawOut.toFixed(3)),
        destinationStartSeconds: Number(cursor.toFixed(3)),
        gainDb: Number(gainDb.toFixed(2)),
        fadeInSeconds: Number(fadeInSeconds.toFixed(3)),
        fadeOutSeconds: Number(fadeOutSeconds.toFixed(3)),
        pan: Number(pan.toFixed(2)),
        intentionalSilenceAfterSeconds: Number(silenceAfter.toFixed(3)),
      };
    }

    if (clipLen <= 0.02) {
      issues.push({
        severity: 'critical',
        code: 'EMPTY_SEGMENT_WINDOW',
        segmentId: seg.segmentId,
        message: `Segment "${seg.label || v.label}" has an empty trim window (${rawIn.toFixed(2)}s – ${rawOut.toFixed(2)}s).`,
      });
    }

    if (!seenSourcesForUntrimmed.has(v.variantId)) {
      seenSourcesForUntrimmed.add(v.variantId);
      untrimmedTotal += fullDur;
    }
    if (v.sampleRate) sampleRates.add(v.sampleRate);
    if (v.channels) channelCounts.add(v.channels);

    trimmedTotal += clipLen;

    let trType: AssemblyTransition['type'] =
      enabledIdx > 0 ? seg.transition?.type || 'cut' : 'cut';
    let xfadeSec = 0;
    let trSilenceSec = 0;

    if (enabledIdx > 0 && prevEnabledSeg) {
      if (trType === 'crossfade') {
        const prevV = variants?.[prevEnabledSeg.sourceVariantId];
        const prevLen = Math.max(
          0,
          (prevEnabledSeg.sourceOutSeconds || prevV?.durationSeconds || 0) -
            (prevEnabledSeg.sourceInSeconds || 0)
        );
        xfadeSec = Math.max(0, Math.min(15.0, Number(seg.transition?.durationSeconds || 1.5)));
        xfadeSec = Math.min(xfadeSec, Math.max(0, prevLen * 0.48), Math.max(0, clipLen * 0.48));
        if (xfadeSec < 0.05) {
          trType = 'cut';
          xfadeSec = 0;
        }
      } else if (trType === 'intentional_silence') {
        trSilenceSec = Math.max(0.05, Math.min(30, Number(seg.transition?.durationSeconds || 1.0)));
      }
    } else {
      trType = 'cut';
    }

    let destStart = Math.max(0, cursor - xfadeSec + trSilenceSec);
    if (seg.manualDestinationTimestamp && Number.isFinite(Number(seg.destinationStartSeconds))) {
      destStart = Math.max(0, Number(seg.destinationStartSeconds));
      // Detect unintended overlaps or unintended gaps when manual destination timestamp is pinned
      if (enabledIdx > 0) {
        const diff = destStart - prevEnabledEnd;
        if (diff < -0.02 && trType !== 'crossfade') {
          issues.push({
            severity: 'warning',
            code: 'UNINTENDED_OVERLAP',
            segmentId: seg.segmentId,
            atMasterSeconds: Number(destStart.toFixed(3)),
            message: `Unintended overlap of ${Math.abs(diff).toFixed(2)}s before "${seg.label || v.label}" without crossfade enabled.`,
          });
        } else if (diff > 0.05 && trType !== 'intentional_silence' && (prevEnabledSeg?.intentionalSilenceAfterSeconds || 0) === 0) {
          issues.push({
            severity: 'warning',
            code: 'UNINTENDED_GAP',
            segmentId: seg.segmentId,
            atMasterSeconds: Number(prevEnabledEnd.toFixed(3)),
            message: `Unintended timeline gap of ${diff.toFixed(2)}s before "${seg.label || v.label}". Use Intentional Silence if deliberate.`,
          });
        }
      }
    }

    // Clipping check from probed peakDb + gainDb / loudness normalization
    const srcPeakDb = typeof v.silenceBounds?.peakDb === 'number' ? v.silenceBounds.peakDb : -1.5;
    const srcRmsDb = typeof v.silenceBounds?.integratedRmsDb === 'number' ? v.silenceBounds.integratedRmsDb : -14.0;
    const autoNormDelta = seg.normalizeLoudness ? Math.max(-12, Math.min(10, loudnessTargetDb - srcRmsDb)) : 0;
    const totalEffectiveGainDb = gainDb + autoNormDelta;
    if (srcPeakDb + totalEffectiveGainDb > 0.2) {
      issues.push({
        severity: 'warning',
        code: 'POTENTIAL_CLIPPING',
        segmentId: seg.segmentId,
        atMasterSeconds: Number(destStart.toFixed(3)),
        message: `"${seg.label || v.label}" peak (${srcPeakDb.toFixed(1)} dBFS) + gain (${totalEffectiveGainDb >= 0 ? '+' : ''}${totalEffectiveGainDb.toFixed(1)} dB) exceeds 0 dBFS; soft-knee peak limiter will protect output, or reduce gain.`,
      });
    }

    // Abrupt transition check (hot boundary with direct cut and zero fade)
    if (enabledIdx > 0 && prevEnabledSeg && (trType === 'cut' || trType === 'gapless')) {
      const prevV = variants?.[prevEnabledSeg.sourceVariantId];
      const prevHotTail =
        prevV?.silenceBounds?.tailRmsDb !== undefined &&
        prevV.silenceBounds.tailRmsDb > -24 &&
        (prevEnabledSeg.fadeOutSeconds || 0) < 0.05;
      const currHotHead =
        v.silenceBounds?.headRmsDb !== undefined &&
        v.silenceBounds.headRmsDb > -24 &&
        fadeInSeconds < 0.05;
      if (prevHotTail || currHotHead) {
        issues.push({
          severity: 'info',
          code: 'ABRUPT_TRANSITION',
          segmentId: seg.segmentId,
          atMasterSeconds: Number(destStart.toFixed(3)),
          message: `Hot audio energy across direct cut into "${seg.label || v.label}". Consider a 0.5s–1.5s crossfade or micro-fade.`,
        });
      }
    }

    if (enabledIdx > 0 && prevEnabledSeg) {
      crossfadeOverlapTotal += xfadeSec;
      silenceTotal += trSilenceSec;
      const fromV = variants?.[prevEnabledSeg.sourceVariantId];
      transitionBoundaries.push({
        boundaryIndex: transitionBoundaries.length + 1,
        fromSegmentId: prevEnabledSeg.segmentId,
        toSegmentId: seg.segmentId || `seg_${idx + 1}_${seg.sourceVariantId}`,
        fromLabel: prevEnabledSeg.label || fromV?.label || prevEnabledSeg.sourceVariantId,
        toLabel: seg.label || v.label || seg.sourceVariantId,
        atMasterSeconds: Number(destStart.toFixed(3)),
        transitionType: trType,
        crossfadeSeconds: Number(xfadeSec.toFixed(3)),
        silenceGapSeconds: Number(trSilenceSec.toFixed(3)),
      });
    }

    const segEnd = destStart + clipLen;
    silenceTotal += silenceAfter;

    chapters.push({
      chapterIndex: chapters.length + 1,
      segmentId: seg.segmentId || `seg_${idx + 1}_${seg.sourceVariantId}`,
      sourceVariantId: seg.sourceVariantId,
      songTitle: seg.medleyChapter?.songTitle?.trim() || seg.label || v.label,
      lyricIdentity: seg.medleyChapter?.lyricIdentity,
      lyricist: seg.medleyChapter?.lyricist,
      composer: seg.medleyChapter?.composer,
      vocalist: seg.medleyChapter?.vocalist,
      sourceProvenance: seg.medleyChapter?.sourceProvenance || v.sourceUrl || v.fileName,
      startSeconds: Number(destStart.toFixed(3)),
      endSeconds: Number(segEnd.toFixed(3)),
    });

    const normalized: AssemblySegmentEDL = {
      ...seg,
      segmentId: seg.segmentId || `seg_${idx + 1}_${seg.sourceVariantId}`,
      label: seg.label || `Part ${partIndexToLetter(enabledIdx)}`,
      sectionRole: seg.sectionRole || 'full_part',
      sourceInSeconds: Number(rawIn.toFixed(3)),
      sourceOutSeconds: Number(rawOut.toFixed(3)),
      destinationStartSeconds: Number(destStart.toFixed(3)),
      gainDb: Number(gainDb.toFixed(2)),
      normalizeLoudness: Boolean(seg.normalizeLoudness),
      appliedNormalizationDb: Number(autoNormDelta.toFixed(2)),
      fadeInSeconds: Number(fadeInSeconds.toFixed(3)),
      fadeOutSeconds: Number(fadeOutSeconds.toFixed(3)),
      pan: Number(pan.toFixed(2)),
      intentionalSilenceAfterSeconds: Number(silenceAfter.toFixed(3)),
      transition:
        trType === 'crossfade'
          ? { type: 'crossfade', durationSeconds: Number(xfadeSec.toFixed(3)) }
          : trType === 'intentional_silence'
          ? { type: 'intentional_silence', durationSeconds: Number(trSilenceSec.toFixed(3)) }
          : trType === 'micro_fade' || trType === 'custom_fade'
          ? {
              type: trType,
              durationSeconds: Number(
                Math.max(0.008, Math.min(4.0, Number(seg.transition?.durationSeconds || (trType === 'micro_fade' ? 0.025 : 0.25)))).toFixed(3)
              ),
            }
          : { type: trType },
    };

    prevEnabledEnd = segEnd;
    cursor = segEnd + silenceAfter;
    if (cursor > assembledEndMax) assembledEndMax = cursor;
    prevEnabledSeg = normalized;
    enabledIdx++;
    return normalized;
  });

  if (sampleRates.size > 1 || channelCounts.size > 1) {
    issues.push({
      severity: 'info',
      code: 'SOURCE_FORMAT_MISMATCH',
      message: `Mixed source specs detected (${Array.from(sampleRates).join('/')} Hz, ${Array.from(channelCounts).join('/')} ch). Authoritative assembly engine will resample & conform all segments to 48kHz / 16-bit Stereo PCM WAV.`,
    });
  }

  const edlFingerprint = computeEdlFingerprint(normalizedSegments, variants, loudnessTargetDb);

  return {
    normalizedSegments,
    enabledSegmentCount: enabledIdx,
    uniqueSourceCount: seenSourcesForUntrimmed.size,
    untrimmedDurationSeconds: Number(untrimmedTotal.toFixed(3)),
    trimmedPreCrossfadeSeconds: Number(trimmedTotal.toFixed(3)),
    crossfadeOverlapSeconds: Number(crossfadeOverlapTotal.toFixed(3)),
    intentionalSilenceSeconds: Number(silenceTotal.toFixed(3)),
    assembledDurationSeconds: Number(assembledEndMax.toFixed(3)),
    transitionBoundaries,
    chapters,
    issues,
    edlFingerprint,
  };
}

/** Build a clean sequential multi-part EDL from ordered imported variants (supports dynamic Part A, B, C, D...). */
export function buildSequentialMultiPartEDL(
  orderedVariants: VariantSource[],
  options?: {
    trimSilence?: boolean;
    crossfadeSeconds?: number;
    normalizeLoudness?: boolean;
    mode?: CompositionMode;
    version?: number;
  }
): AudioAssemblyEDL {
  const xfade = Math.max(0, Number(options?.crossfadeSeconds || 0));
  const mode = options?.mode || 'multi_part';
  const rawSegments: AssemblySegmentEDL[] = orderedVariants.map((v, idx) => {
    const inSec =
      options?.trimSilence && v.silenceBounds
        ? Math.max(0, Math.min(v.durationSeconds * 0.2, v.silenceBounds.leadingSilenceEndSeconds))
        : 0;
    const outSec =
      options?.trimSilence &&
      v.silenceBounds &&
      v.silenceBounds.trailingSilenceStartSeconds > inSec + 1.0
        ? Math.min(v.durationSeconds, v.silenceBounds.trailingSilenceStartSeconds)
        : v.durationSeconds;

    const partLetter = partIndexToLetter(idx);
    return {
      segmentId: `seg_part_${partLetter.toLowerCase()}_${v.variantId}`,
      label: mode === 'medley' ? v.label || `Song ${idx + 1}` : `Part ${partLetter}`,
      sectionRole: mode === 'medley' ? 'medley_chapter' : 'full_part',
      ...(mode === 'medley'
        ? {
            medleyChapter: {
              songTitle: v.label || `Song ${idx + 1}`,
              sourceProvenance: v.sourceUrl || v.fileName,
            },
          }
        : {}),
      sourceVariantId: v.variantId,
      sourceInSeconds: Number(inSec.toFixed(3)),
      sourceOutSeconds: Number(outSec.toFixed(3)),
      destinationStartSeconds: 0,
      transition:
        idx > 0 && xfade >= 0.1
          ? { type: 'crossfade', durationSeconds: Number(xfade.toFixed(2)) }
          : { type: 'cut' },
      trackType: 'full_mix',
      gainDb: 0,
      normalizeLoudness: Boolean(options?.normalizeLoudness),
      fadeInSeconds: 0,
      fadeOutSeconds: 0,
      pan: 0,
      intentionalSilenceAfterSeconds: 0,
      enabled: true,
    };
  });

  const variantMap: Record<string, VariantSource> = {};
  for (const v of orderedVariants) variantMap[v.variantId] = v;
  const math = computeAssemblyTimelineMath(rawSegments, variantMap);

  return {
    version: options?.version || 1,
    updatedAt: new Date().toISOString(),
    segments: math.normalizedSegments,
    removedSegments: [],
  };
}

// ---------------------------------------------------------------------------
// 16-Stage Production Gate State Machine (Section 06)
// ---------------------------------------------------------------------------

export function evaluateStudio16ProductionStages(draft: any): StudioProductionStageStatus[] {
  const mode = resolveCompositionMode(draft);
  const multiSource = isAssemblyApprovalRequired(draft);
  const imported = getImportedAudioVariants(draft);
  const minSegs = getMinimumRequiredSegmentsForMode(draft || {});
  const requiredImports =
    mode === 'multi_part' || mode === 'medley'
      ? Math.max(2, Number(draft?.expectedPartCount || 2))
      : 1;

  const math = computeAssemblyTimelineMath(
    draft?.assembly?.segments || [],
    draft?.variants || {},
    draft?.assembly?.loudnessNormalizationTargetDb
  );

  // 01. Composition Mode Selected
  const s01Done = Boolean(draft?.compositionMode || imported.length > 0);
  // 02. Audio Sources Imported
  const s02Done = imported.length >= requiredImports;
  // 03. Audio Sources Verified
  const s03Done =
    s02Done &&
    imported.every(
      (v) => /^[a-f0-9]{64}$/i.test(v.sha256 || '') && Number(v.durationSeconds) > 0 && Number(v.sampleRate) > 0
    );
  // 04. Assembly Draft Created
  const s04Done =
    s03Done &&
    math.enabledSegmentCount >= minSegs &&
    (mode !== 'medley' ||
      math.normalizedSegments
        .filter((s) => s.enabled)
        .every((s) => Boolean(s.medleyChapter?.songTitle?.trim())));
  // 05. Musical Continuity Reviewed
  const s05Done =
    s04Done &&
    (!multiSource ||
      draft?.assemblyApproval?.continuityReviewed === true ||
      draft?.assemblyApproval?.status === 'approved');
  // 06. Assembly Preview Generated
  const hasCurrentPreview =
    Boolean(
      draft?.assembly?.previewAudio?.filePath &&
        draft.assembly.previewAudio.edlFingerprint === math.edlFingerprint
    ) ||
    Boolean(
      draft?.masterAudio?.filePath &&
        (!draft.masterAudio.edlFingerprint || draft.masterAudio.edlFingerprint === math.edlFingerprint)
    );
  const s06Done = s05Done && (!multiSource ? Boolean(draft?.masterAudio?.filePath || imported.length === 1) : hasCurrentPreview);
  // 07. Assembly Approved
  const s07Done = s06Done && (!multiSource || isAssemblyEdlApprovedForMasterRender(draft));
  // 08. Authoritative Master WAV Rendered
  const s08Done =
    s07Done &&
    Boolean(draft?.masterAudio?.filePath && /^[a-f0-9]{64}$/i.test(draft?.masterAudio?.sha256 || '')) &&
    (!multiSource || isMasterAssemblyApproved(draft));
  // 09. Canonical Lyrics Reconciled
  const hasLyrics = Boolean(draft?.canonicalLyrics?.text?.trim());
  const s09Done = s08Done && hasLyrics && (!multiSource || draft?.canonicalLyricsReconciled !== false);

  const syncVal = validateDraftVocalSynchronization(draft);
  const gates = draft?.alignmentStatus?.qualityGates;
  // 10. Vocal Synchronization Completed
  const s10Done = s08Done && hasLyrics && syncVal.wordSyncComplete && syncVal.shaMatchesAudio;
  // 11. Synchronization Validated (55% / 30% / 45% quality thresholds + word bounds)
  const s11Done = s10Done && (gates ? gates.passed === true : Boolean(draft?.downstreamStatus?.timestampsValid));
  // 12. Multilingual Tracks Generated
  const s12Done = s11Done && syncVal.multilingualComplete && Boolean(draft?.downstreamStatus?.subtitlesValid);
  // 13. Video Assets Prepared
  const s13Done =
    s12Done &&
    Boolean(draft?.video?.partA?.enabled !== false || draft?.video?.partB?.enabled !== false);
  // 14. Four Master Videos Generated
  const r1 = evaluateMasterFormatReadiness(draft, 'lyric_master_landscape', undefined, syncVal).ready;
  const r2 = evaluateMasterFormatReadiness(draft, 'clean_cinematic_landscape', undefined, syncVal).ready;
  const r3 = evaluateMasterFormatReadiness(draft, 'lyric_master_portrait', undefined, syncVal).ready;
  const r4 = evaluateMasterFormatReadiness(draft, 'clean_cinematic_portrait', undefined, syncVal).ready;
  const s14Done = s12Done && r1 && r2 && r3 && r4;
  // 15. Final Production Reviewed
  const s15Done =
    s14Done &&
    ['approved_for_publishing', 'published'].includes(draft?.downstreamStatus?.approvalStatus || '');
  // 16. Release Authorized
  const s16Done =
    s15Done &&
    (draft?.downstreamStatus?.approvalStatus === 'published' ||
      draft?.publishingTx?.status === 'VISIBILITY_UNVEILED' ||
      Boolean(draft?.publishingTx?.cmsReleaseId));

  const defs: Array<{ key: string; title: string; done: boolean; detail: string }> = [
    {
      key: 'mode_selected',
      title: 'Composition Mode Selected',
      done: s01Done,
      detail: ALL_COMPOSITION_MODES.find((m) => m.mode === mode)?.title || mode,
    },
    {
      key: 'sources_imported',
      title: 'Audio Sources Imported',
      done: s02Done,
      detail: `${imported.length} of ${requiredImports}+ source(s) imported`,
    },
    {
      key: 'sources_verified',
      title: 'Audio Sources Verified',
      done: s03Done,
      detail: s03Done ? 'SHA-256 & PCM specs verified' : 'Awaiting SHA-256 & PCM verification',
    },
    {
      key: 'assembly_draft',
      title: 'Assembly Draft Created',
      done: s04Done,
      detail: `${math.enabledSegmentCount} segment(s) • ${formatStudioDurationPrecise(math.assembledDurationSeconds)}`,
    },
    {
      key: 'continuity_reviewed',
      title: 'Musical Continuity Reviewed',
      done: s05Done,
      detail: s05Done ? 'Adjacent boundaries reviewed' : 'Review continuity advisor proposals',
    },
    {
      key: 'preview_generated',
      title: 'Assembly Preview Generated',
      done: s06Done,
      detail: s06Done ? 'Preview WAV ready for audition' : 'Render assembly preview WAV',
    },
    {
      key: 'assembly_approved',
      title: 'Assembly Approved',
      done: s07Done,
      detail: s07Done ? 'EDL locked & approved' : 'Explicit administrator sign-off required',
    },
    {
      key: 'master_wav_rendered',
      title: 'Authoritative Master WAV Rendered',
      done: s08Done,
      detail: s08Done
        ? `48kHz / 16-bit PCM • ${formatStudioDurationPrecise(draft?.masterAudio?.durationSeconds || 0)}`
        : 'Render 48kHz 16-bit PCM master WAV',
    },
    {
      key: 'lyrics_reconciled',
      title: 'Canonical Lyrics Reconciled',
      done: s09Done,
      detail: hasLyrics ? 'Canonical lyric sheet active' : 'Add canonical lyrics',
    },
    {
      key: 'vocal_sync_completed',
      title: 'Vocal Synchronization Completed',
      done: s10Done,
      detail: s10Done ? `${syncVal.alignedLineCount} lines word-synced` : 'Run Urdu-aware vocal sync',
    },
    {
      key: 'sync_validated',
      title: 'Synchronization Validated',
      done: s11Done,
      detail: s11Done ? 'Passed 55% / 30% / 45% quality gates' : 'Awaiting quality gate validation',
    },
    {
      key: 'multilingual_generated',
      title: 'Multilingual Tracks Generated',
      done: s12Done,
      detail: s12Done ? 'Urdu • Roman • Devanagari • English' : 'Generate & export 4 subtitle tracks',
    },
    {
      key: 'video_assets_prepared',
      title: 'Video Assets Prepared',
      done: s13Done,
      detail: 'Part A + Part B + Part C configured',
    },
    {
      key: 'four_masters_generated',
      title: 'Four Master Videos Generated',
      done: s14Done,
      detail: `${[r1, r2, r3, r4].filter(Boolean).length} / 4 verified 1080p masters`,
    },
    {
      key: 'final_reviewed',
      title: 'Final Production Reviewed',
      done: s15Done,
      detail: s15Done ? 'Human gate signed off' : 'Human review required',
    },
    {
      key: 'release_authorized',
      title: 'Release Authorized',
      done: s16Done,
      detail: s16Done ? 'Authorized in CMS / YouTube' : 'Pending release authorization',
    },
  ];

  let foundFirstIncomplete = false;
  return defs.map((d, i) => {
    const num = String(i + 1).padStart(2, '0');
    if (d.done) {
      return { number: num, index: i + 1, key: d.key, title: d.title, status: 'completed', detail: d.detail };
    }
    if (!foundFirstIncomplete) {
      foundFirstIncomplete = true;
      return { number: num, index: i + 1, key: d.key, title: d.title, status: 'current', detail: d.detail };
    }
    return { number: num, index: i + 1, key: d.key, title: d.title, status: 'pending', detail: d.detail };
  });
}

// ---------------------------------------------------------------------------
// Cross-Script Urdu / Roman Urdu / Devanagari Phonetic Normalization
// ---------------------------------------------------------------------------

const URDU_CHAR_TO_PHONETIC: Record<string, string> = {
  'ا': 'a', 'آ': 'a', 'أ': 'a', 'إ': 'i', 'ع': 'a', 'ء': '',
  'ب': 'b', 'پ': 'p', 'ت': 't', 'ٹ': 't', 'ث': 's',
  'ج': 'j', 'چ': 'C', 'ح': 'h', 'خ': 'K',
  'د': 'd', 'ڈ': 'd', 'ذ': 'z', 'ر': 'r', 'ڑ': 'r', 'ز': 'z', 'ژ': 'Z',
  'س': 's', 'ش': 'S', 'ص': 's', 'ض': 'z', 'ط': 't', 'ظ': 'z',
  'غ': 'G', 'ف': 'f', 'ق': 'k', 'ک': 'k', 'ك': 'k', 'گ': 'g',
  'ل': 'l', 'م': 'm', 'ن': 'n', 'ں': 'n',
  'و': 'o', 'ؤ': 'o',
  'ہ': 'h', 'ۃ': 'h', 'ھ': 'H', 'ه': 'h',
  'ی': 'i', 'ے': 'e', 'ي': 'i', 'ئ': 'i',
};

const DEVA_CHAR_TO_PHONETIC: Record<string, string> = {
  'अ': 'a', 'आ': 'a', 'इ': 'i', 'ई': 'i', 'उ': 'o', 'ऊ': 'o', 'ए': 'e', 'ऐ': 'e', 'ओ': 'o', 'औ': 'o',
  'ा': 'a', 'ि': 'i', 'ी': 'i', 'ु': 'o', 'ू': 'o', 'े': 'e', 'ै': 'e', 'ो': 'o', 'ौ': 'o',
  'ं': 'n', 'ँ': 'n', 'ः': 'h', '्': '', '़': '',
  'क': 'k', 'ख': 'K', 'ग': 'g', 'घ': 'G', 'ङ': 'n',
  'च': 'C', 'छ': 'CH', 'ज': 'j', 'झ': 'jH', 'ञ': 'n',
  'ट': 't', 'ठ': 'tH', 'ड': 'd', 'ढ': 'dH', 'ण': 'n',
  'त': 't', 'थ': 'tH', 'द': 'd', 'ध': 'dH', 'न': 'n',
  'प': 'p', 'फ': 'f', 'ब': 'b', 'भ': 'bH', 'म': 'm',
  'य': 'i', 'र': 'r', 'ल': 'l', 'व': 'o',
  'श': 'S', 'ष': 'S', 'स': 's', 'ह': 'h',
  'क़': 'k', 'ख़': 'K', 'ग़': 'G', 'ज़': 'z', 'ड़': 'r', 'ढ़': 'rH', 'फ़': 'f',
};

export function toUrduPhoneticToken(rawToken: string): string {
  const tok = String(rawToken || '').trim().toLowerCase();
  if (!tok) return '';

  let mapped = '';
  if (/[\u0600-\u06FF]/.test(tok)) {
    const clean = tok.replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, '');
    for (let i = 0; i < clean.length; i++) {
      const ch = clean[i];
      const next = clean[i + 1];
      if (next === 'ھ') {
        const base = URDU_CHAR_TO_PHONETIC[ch] || '';
        if (ch === 'ک' || ch === 'ك') mapped += 'K';
        else if (ch === 'گ') mapped += 'G';
        else if (ch === 'پ') mapped += 'f';
        else mapped += base;
        i++;
        continue;
      }
      if (ch in URDU_CHAR_TO_PHONETIC) mapped += URDU_CHAR_TO_PHONETIC[ch];
    }
  } else if (/[\u0900-\u097F]/.test(tok)) {
    for (let i = 0; i < tok.length; i++) {
      const pair = tok.slice(i, i + 2);
      if (pair in DEVA_CHAR_TO_PHONETIC) {
        mapped += DEVA_CHAR_TO_PHONETIC[pair];
        i++;
        continue;
      }
      const ch = tok[i];
      if (ch in DEVA_CHAR_TO_PHONETIC) mapped += DEVA_CHAR_TO_PHONETIC[ch];
    }
  } else {
    let s = tok.replace(/[^a-z]/g, '');
    const exactRomanMap: Record<string, string> = {
      tu: 'to', too: 'to', tum: 'tm', kaun: 'kon', kon: 'kon',
      hai: 'he', hain: 'hn', he: 'he', ho: 'ho', hoon: 'ho', hun: 'ho',
      yeh: 'ie', ye: 'ie', woh: 'oo', wo: 'oo', voh: 'oo',
      mein: 'mn', main: 'mn', men: 'mn', mai: 'mn',
      nahin: 'nhi', nahi: 'nhi', naheen: 'nhi', na: 'na',
      kya: 'kia', kiya: 'kia', khud: 'Kod',
      aks: 'aks', aqs: 'aks', ehsaas: 'ahsas', ehsas: 'ahsas', ihsas: 'ahsas',
      saaya: 'saia', saya: 'saia', rooh: 'roh', ruh: 'roh',
      waqt: 'okt', wakt: 'okt', noor: 'nor', nur: 'nor',
      aaina: 'aina', aayina: 'aina', ayina: 'aina',
      mehman: 'mhmn', mehmaan: 'mhmn', azaan: 'azn', azan: 'azn',
      tujhe: 'tje', tujh: 'tj', mujhe: 'mje', mujh: 'mj',
    };
    if (exactRomanMap[s]) s = exactRomanMap[s];
    s = s
      .replace(/chh/g, 'C')
      .replace(/ch/g, 'C')
      .replace(/sh/g, 'S')
      .replace(/kh/g, 'K')
      .replace(/gh/g, 'G')
      .replace(/ph/g, 'f')
      .replace(/zh/g, 'Z')
      .replace(/([bdjpt])h/g, '$1')
      .replace(/q/g, 'k')
      .replace(/[vw]/g, 'o')
      .replace(/y/g, 'i')
      .replace(/aa+/g, 'a')
      .replace(/ee+/g, 'i')
      .replace(/oo+/g, 'o')
      .replace(/ai|ay|ei/g, 'e')
      .replace(/au|aw|ou/g, 'o')
      .replace(/u/g, 'o');
    mapped = s;
  }

  if (!mapped) return '';
  const collapsed = mapped.replace(/(.)\1+/g, '$1');
  if (collapsed.length <= 2) return collapsed.toLowerCase();
  const head = collapsed[0];
  const tail = collapsed.slice(1).replace(/[aeio]/g, '');
  const result = (head + (tail || collapsed.slice(1))).replace(/h$/i, '') || collapsed[0];
  return result.toLowerCase();
}

export function extractComparableVocalLines(
  rawLyricsText: string | undefined
): Array<{ raw: string; phonetic: string; sectionTag: string }> {
  if (!rawLyricsText || !rawLyricsText.trim()) return [];
  const out: Array<{ raw: string; phonetic: string; sectionTag: string }> = [];
  let currentSection = '';
  for (const rawLine of rawLyricsText.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    const bracketMatch = trimmed.match(/^\[(.*)\]$/);
    if (bracketMatch) {
      currentSection = bracketMatch[1].trim().toLowerCase();
      continue;
    }
    if (/^\((?:intro|outro|instrumental|music|verse|chorus|bridge|hook|refrain).*\)$/i.test(trimmed)) {
      currentSection = trimmed.replace(/[()]/g, '').trim().toLowerCase();
      continue;
    }
    const tokens = trimmed
      .split(/[\s,.;:!?'"“”‘’—–\-|/\\()[\]]+/)
      .map(toUrduPhoneticToken)
      .filter(Boolean);
    if (tokens.length === 0) continue;
    out.push({ raw: trimmed, phonetic: tokens.join(' '), sectionTag: currentSection });
  }
  return out;
}

export function diceBigramSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return a === b ? 1 : 0;
  const bigramsA = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i++) {
    const bg = a.slice(i, i + 2);
    bigramsA.set(bg, (bigramsA.get(bg) || 0) + 1);
  }
  let matches = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const bg = b.slice(i, i + 2);
    const count = bigramsA.get(bg) || 0;
    if (count > 0) {
      bigramsA.set(bg, count - 1);
      matches++;
    }
  }
  return (2 * matches) / (a.length - 1 + (b.length - 1));
}

/**
 * Detects overlapping lyrics between adjacent recordings while distinguishing
 * intentional chorus/hook/refrain repetitions from unwanted continuation verse duplication!
 */
export function detectLyricOverlapsAndCoverage(
  orderedVariants: VariantSource[],
  canonicalLyricsText: string
): CanonicalCoverageSummary {
  const canonicalLines = extractComparableVocalLines(canonicalLyricsText);

  const canonicalCountByPhonetic = new Map<string, number>();
  const chorusPhonetics = new Set<string>();
  let repeatedCanonicalRefrainCount = 0;

  for (const cl of canonicalLines) {
    const c = (canonicalCountByPhonetic.get(cl.phonetic) || 0) + 1;
    canonicalCountByPhonetic.set(cl.phonetic, c);
    if (c > 1) {
      repeatedCanonicalRefrainCount++;
      chorusPhonetics.add(cl.phonetic);
    }
    if (/chorus|hook|refrain|mukhda|tarana|مکھڑا|ترانہ|मुखड़ा/.test(cl.sectionTag)) {
      chorusPhonetics.add(cl.phonetic);
    }
  }

  const perPartLines = orderedVariants.map((v) => {
    const sourceText =
      v.performedLyrics?.lines?.map((l) => l.text).join('\n') ||
      v.extractedLyrics ||
      v.lyricsText ||
      (v.rawAlignment?.lines?.length ? v.rawAlignment.lines.map((l) => l.text).join('\n') : '');
    const lines = extractComparableVocalLines(sourceText);
    return {
      variant: v,
      lines,
    };
  });

  const adjacentOverlaps: LyricOverlapMatch[] = [];

  for (let i = 0; i < perPartLines.length - 1; i++) {
    const left = perPartLines[i];
    const right = perPartLines[i + 1];
    if (left.lines.length === 0 || right.lines.length === 0) continue;

    const maxWindow = Math.min(12, left.lines.length, right.lines.length);
    let bestK = 0;
    let bestSim = 0;

    for (let k = maxWindow; k >= 1; k--) {
      let sumSim = 0;
      let allStrong = true;
      for (let j = 0; j < k; j++) {
        const lLine = left.lines[left.lines.length - k + j];
        const rLine = right.lines[j];
        const sim = diceBigramSimilarity(lLine.phonetic, rLine.phonetic);
        sumSim += sim;
        if (sim < 0.72) {
          allStrong = false;
          break;
        }
      }
      const avg = sumSim / k;
      if (allStrong && avg >= 0.78) {
        bestK = k;
        bestSim = avg;
        break;
      }
    }

    if (bestK > 0) {
      const matchedTail = left.lines.slice(left.lines.length - bestK);
      const isIntentionalChorus = matchedTail.every(
        (ml) =>
          chorusPhonetics.has(ml.phonetic) ||
          /chorus|hook|refrain/.test(ml.sectionTag) ||
          Array.from(chorusPhonetics).some((cp) => diceBigramSimilarity(cp, ml.phonetic) >= 0.82)
      );

      adjacentOverlaps.push({
        fromVariantId: left.variant.variantId,
        toVariantId: right.variant.variantId,
        fromLabel: left.variant.label,
        toLabel: right.variant.label,
        overlappingLineCount: bestK,
        isIntentionalChorusRepetition: isIntentionalChorus,
        tailLines: matchedTail.map((l) => l.raw),
        headLines: right.lines.slice(0, bestK).map((l) => l.raw),
        averageSimilarity: Number(bestSim.toFixed(3)),
        suggestedAction: isIntentionalChorus
          ? `Intentional Chorus/Refrain Repetition recognized (${bestK} line(s) between ${left.variant.label} & ${right.variant.label}). Preserved without automatic trimming; audition boundary to confirm musical flow.`
          : `Unwanted Duplicate Continuation Passage candidate (${bestK} line(s) repeated at end of ${left.variant.label} and start of ${right.variant.label}). Audition transition and approve proposed trim if duplicated unintentionally.`,
      });
    }
  }

  return {
    canonicalVocalLineCount: canonicalLines.length,
    partLineCounts: perPartLines.map((p) => ({
      variantId: p.variant.variantId,
      label: p.variant.label,
      lineCount: p.lines.length,
      hasLyrics: p.lines.length > 0,
    })),
    adjacentOverlaps,
    repeatedCanonicalRefrainCount,
  };
}
