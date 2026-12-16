import { NextRequest, NextResponse } from 'next/server';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { requireAdmin } from '@/server/middleware/authenticate';
import {
  pipelineDraftStorage,
  isValidDraftId,
  getDraftAudioDir,
} from '@/server/storage/pipeline-draft-storage';
import { analyzeVariantQuality } from '@/server/services/audio-quality-analyzer';
import { reconcileMasterTimestamps } from '@/server/services/timestamp-reconciler';
import { renderMasterWav } from '@/server/services/audio-splicer';
import { reconcileTimelineAndSubtitlesAfterMasterEdit } from '@/server/services/post-cut-lyric-reconciler';
import {
  anchorTimelineToSourceVariants,
  renderAndReconcileAuthoritativeMasterWav,
} from '@/server/services/authoritative-master-service';
import { evaluateProposedAudioCutSafety } from '@/lib/studio-human-diagnostics';
import {
  cutBeginning,
  cutEnd,
  cutMultipleRegions,
  cutSelectedRegion,
  keepSelectedRegion,
  liftDelete,
  resetToOriginalRecording,
  restoreRemovedRegion,
  rippleDelete,
  splitAtPlayhead,
  splitAtSelection,
  type AudioEditorScope,
} from '@/lib/studio-audio-cutter';
import {
  analyzeMultiPartAssemblyDiagnostics,
  identifyPerformedLyricsForVariant,
} from '@/server/services/multipart-overlap-detector';
import {
  buildSequentialMultiPartEDL,
  computeAssemblyTimelineMath,
  evaluateStudio16ProductionStages,
  getAssemblyApprovalBlockReason,
  getImportedAudioVariants,
  getMinimumRequiredSegmentsForMode,
  isAssemblyApprovalRequired,
  isAssemblyEdlApprovedForMasterRender,
  isMasterAssemblyApproved,
  isMultiSourceMode,
  partIndexToLetter,
  resolveCompositionMode,
} from '@/lib/studio-multipart-assembly';
import type {
  AssemblySegmentEDL,
  AudioAssemblyEDL,
  CompositionMode,
  MusicalSectionRole,
} from '@/server/types/pipeline-draft';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function parseCompositionMode(raw: unknown): CompositionMode {
  if (raw === 'multi_part' || raw === 'composite' || raw === 'medley' || raw === 'single') {
    return raw;
  }
  return 'single';
}

function buildAssemblyDiagnosticPayload(draftId: string) {
  const draft = pipelineDraftStorage.getDraft(draftId);
  if (!draft) return null;

  const orderedImported = getImportedAudioVariants(draft);
  const math = computeAssemblyTimelineMath(
    draft.assembly?.segments || [],
    draft.variants || {},
    draft.assembly?.loudnessNormalizationTargetDb
  );
  const diagnostics = analyzeMultiPartAssemblyDiagnostics(draft, orderedImported);

  const activeVar = draft.variants[draft.activeVariantId];
  const otherVars = Object.values(draft.variants).filter((v) => v.variantId !== draft.activeVariantId);
  const anomalies = activeVar ? analyzeVariantQuality(activeVar, otherVars) : [];

  const recon = reconcileMasterTimestamps(
    { ...draft.assembly, segments: math.normalizedSegments },
    draft.variants
  );

  const mode = resolveCompositionMode(draft);
  const stages = evaluateStudio16ProductionStages(draft);

  return {
    assembly: {
      ...draft.assembly,
      segments: math.normalizedSegments,
      removedSegments: draft.assembly?.removedSegments || [],
      removedRegions: draft.assembly?.removedRegions || [],
    },
    stages,
    compositionMode: mode,
    expectedPartCount:
      draft.expectedPartCount || (isMultiSourceMode(mode) ? Math.max(2, orderedImported.length) : 1),
    assemblyApproval: draft.assemblyApproval || { status: 'pending' },
    approvalRequired: isAssemblyApprovalRequired(draft),
    isEdlApproved: isAssemblyEdlApprovedForMasterRender(draft),
    isApproved: isMasterAssemblyApproved(draft),
    blockReason: getAssemblyApprovalBlockReason(draft),
    math,
    importedVariants: orderedImported,
    acousticBounds: diagnostics.acousticBounds,
    transitionAdvice: diagnostics.transitionAdvice,
    overlapSummary: diagnostics.overlapSummary,
    currentRevision: draft.currentRevision,
    revisions: draft.assemblyRevisions.map((r) => ({
      revision: r.revision,
      updatedAt: r.updatedAt,
      changeNote: r.changeNote,
      masterDurationSeconds: r.masterDurationSeconds,
      masterSha256: r.masterSha256,
    })),
    previewAudio: draft.assembly?.previewAudio || null,
    previewTimeline: recon.timeline,
    anomalies,
    warnings: recon.warnings,
    errors: recon.errors,
    masterAudio: draft.masterAudio,
  };
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ draftId: string }> }
) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { draftId } = await params;
    if (!isValidDraftId(draftId)) {
      return NextResponse.json({ error: 'Invalid draft ID' }, { status: 400 });
    }
    const payload = buildAssemblyDiagnosticPayload(draftId);
    if (!payload) return NextResponse.json({ error: 'Draft not found' }, { status: 404 });

    return NextResponse.json(payload, {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ draftId: string }> }
) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { draftId } = await params;
    if (!isValidDraftId(draftId)) {
      return NextResponse.json({ error: 'Invalid draft ID' }, { status: 400 });
    }
    const draft = pipelineDraftStorage.getDraft(draftId);
    if (!draft) return NextResponse.json({ error: 'Draft not found' }, { status: 404 });

    const body = await request.json();
    const action = String(body.action || 'update_assembly');

    // 1. Switch Composition Mode (NEVER deletes previously imported recordings!)
    if (action === 'set_composition_mode') {
      const mode = parseCompositionMode(body.compositionMode);
      const expectedPartCount = isMultiSourceMode(mode)
        ? Math.max(2, Math.min(32, Number(body.expectedPartCount || draft.expectedPartCount || 2)))
        : 1;

      const { draft: updated } = pipelineDraftStorage.mutateDraftSync(draftId, (latest) => {
        const imported = getImportedAudioVariants(latest);
        if (mode === 'single' && imported.length > 1 && body.confirmSingleOverride !== true) {
          throw new Error(
            `This draft holds ${imported.length} imported recordings (all recordings remain preserved). Confirm switching to Single Recording mode.`
          );
        }
        latest.compositionMode = mode;
        latest.compositionModeConfirmed = true;
        latest.expectedPartCount = expectedPartCount;

        if (isMultiSourceMode(mode)) {
          if (!latest.assemblyApproval || !isMasterAssemblyApproved(latest)) {
            latest.assemblyApproval = {
              status: 'pending',
              continuityReviewed: latest.assemblyApproval?.continuityReviewed || false,
            };
          }
          // If switching to multi-part/medley and multiple sources exist while EDL only had 0-1 segments, stage them sequentially
          const activeSegs = (latest.assembly?.segments || []).filter(
            (s) => s.enabled && latest.variants?.[s.sourceVariantId]?.sourceType === 'audio_upload'
          );
          if ((mode === 'multi_part' || mode === 'medley') && imported.length > 1 && activeSegs.length < 2) {
            if (latest.masterTimeline?.lines?.length) {
              anchorTimelineToSourceVariants(latest, {
                autoLockVerifiedLines: true,
                snapshotLabel: `Before switching to ${mode} mode`,
              });
              (latest as any).lastVerifiedMasterTimeline = structuredClone(latest.masterTimeline);
            }
            latest.assembly = {
              ...buildSequentialMultiPartEDL(imported, {
                trimSilence: false,
                crossfadeSeconds: 0,
                mode,
                version: latest.currentRevision,
              }),
              removedSegments: latest.assembly?.removedSegments || [],
            };
            latest.masterAudio = null;
            latest.masterTimeline = null;
            latest.downstreamStatus.timestampsValid = false;
            latest.downstreamStatus.subtitlesValid = false;
            latest.downstreamStatus.videoValid = false;
            latest.downstreamStatus.approvalStatus = 'assembly_pending_review';
          }
        }
      });

      return NextResponse.json({
        success: true,
        draft: updated,
        diagnostics: buildAssemblyDiagnosticPayload(draftId),
      });
    }

    // 2. Rename Source
    if (action === 'rename_source') {
      const variantId = String(body.variantId || '');
      const label = String(body.label || '').trim();
      if (!variantId || !label) {
        return NextResponse.json({ error: 'variantId and non-empty label are required' }, { status: 400 });
      }
      const { draft: updated } = pipelineDraftStorage.mutateDraftSync(draftId, (latest) => {
        if (!latest.variants?.[variantId]) throw new Error('Audio source not found');
        latest.variants[variantId].label = label;
      });
      return NextResponse.json({
        success: true,
        draft: updated,
        diagnostics: buildAssemblyDiagnosticPayload(draftId),
      });
    }

    // 3. Reorder Sources (updates partOrder without deleting any audio)
    if (action === 'reorder_sources') {
      const orderedIds: string[] = Array.isArray(body.variantOrder) ? body.variantOrder : [];
      const { draft: updated } = pipelineDraftStorage.mutateDraftSync(draftId, (latest) => {
        orderedIds.forEach((id, idx) => {
          if (latest.variants?.[id]) {
            latest.variants[id].partOrder = idx + 1;
          }
        });
      });
      return NextResponse.json({
        success: true,
        draft: updated,
        diagnostics: buildAssemblyDiagnosticPayload(draftId),
      });
    }

    // 4. Select Existing Imported Recording -> Add Segment to Assembly (zero duplicate file on disk!)
    if (action === 'add_segment_from_source') {
      const variantId = String(body.variantId || '');
      const v = draft.variants?.[variantId];
      if (!v || v.sourceType !== 'audio_upload') {
        return NextResponse.json({ error: 'Select a valid imported recording' }, { status: 422 });
      }
      const inSec = Math.max(0, Math.min(v.durationSeconds, Number(body.sourceInSeconds ?? 0)));
      const outSec = Math.max(
        inSec + 0.1,
        Math.min(v.durationSeconds, Number(body.sourceOutSeconds ?? v.durationSeconds))
      );
      const sectionRole: MusicalSectionRole = body.sectionRole || 'verse';
      const nextIdx = (draft.assembly?.segments || []).length;
      const mode = resolveCompositionMode(draft);
      const newSeg: AssemblySegmentEDL = {
        segmentId: `seg_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
        label:
          String(body.label || '').trim() ||
          (mode === 'medley'
            ? v.label
            : mode === 'composite'
            ? `${v.label} • ${sectionRole.toUpperCase()}`
            : `Part ${partIndexToLetter(nextIdx)}`),
        sectionRole: mode === 'medley' ? 'medley_chapter' : sectionRole,
        ...(mode === 'medley'
          ? {
              medleyChapter: {
                songTitle: String(body.songTitle || v.label).trim(),
                lyricist: body.lyricist ? String(body.lyricist).trim() : undefined,
                composer: body.composer ? String(body.composer).trim() : undefined,
                vocalist: body.vocalist ? String(body.vocalist).trim() : undefined,
                sourceProvenance: v.sourceUrl || v.fileName,
              },
            }
          : {}),
        sourceVariantId: v.variantId,
        sourceInSeconds: Number(inSec.toFixed(3)),
        sourceOutSeconds: Number(outSec.toFixed(3)),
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

      const nextEDL: AudioAssemblyEDL = {
        ...draft.assembly,
        segments: [...(draft.assembly?.segments || []), newSeg],
        removedSegments: draft.assembly?.removedSegments || [],
      };
      const updated = pipelineDraftStorage.updateAssembly(
        draftId,
        nextEDL,
        `Added segment "${newSeg.label}" from ${v.label}`
      );
      return NextResponse.json({
        success: true,
        draft: updated,
        diagnostics: buildAssemblyDiagnosticPayload(draftId),
      });
    }

    // 5. Duplicate Selected Segment (reuses underlying audio asset without file duplication!)
    if (action === 'duplicate_segment') {
      const segmentId = String(body.segmentId || '');
      const segs = [...(draft.assembly?.segments || [])];
      const idx = segs.findIndex((s) => s.segmentId === segmentId);
      if (idx < 0) return NextResponse.json({ error: 'Segment not found' }, { status: 404 });
      const orig = segs[idx];
      const copy: AssemblySegmentEDL = {
        ...JSON.parse(JSON.stringify(orig)),
        segmentId: `seg_dup_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
        label: `${orig.label || 'Segment'} (Copy)`,
        manualDestinationTimestamp: false,
      };
      segs.splice(idx + 1, 0, copy);
      const updated = pipelineDraftStorage.updateAssembly(
        draftId,
        { ...draft.assembly, segments: segs, removedSegments: draft.assembly?.removedSegments || [] },
        `Duplicated segment "${orig.label || orig.segmentId}"`
      );
      return NextResponse.json({
        success: true,
        draft: updated,
        diagnostics: buildAssemblyDiagnosticPayload(draftId),
      });
    }

    // 6. Remove Segment from Assembly (moves to `removedSegments` trash bin; preserves audio asset!)
    if (action === 'remove_segment') {
      const segmentId = String(body.segmentId || '');
      const segs = [...(draft.assembly?.segments || [])];
      const idx = segs.findIndex((s) => s.segmentId === segmentId);
      if (idx < 0) return NextResponse.json({ error: 'Segment not found' }, { status: 404 });
      const [removed] = segs.splice(idx, 1);
      const removedList = [removed, ...(draft.assembly?.removedSegments || [])].slice(0, 30);
      const updated = pipelineDraftStorage.updateAssembly(
        draftId,
        { ...draft.assembly, segments: segs, removedSegments: removedList },
        `Removed segment "${removed.label || removed.segmentId}" from assembly`
      );
      return NextResponse.json({
        success: true,
        draft: updated,
        diagnostics: buildAssemblyDiagnosticPayload(draftId),
      });
    }

    // 7. Restore Removed Segment
    if (action === 'restore_removed_segment') {
      const segmentId = String(body.segmentId || '');
      const removedList = [...(draft.assembly?.removedSegments || [])];
      const idx = removedList.findIndex((s) => s.segmentId === segmentId);
      if (idx < 0) return NextResponse.json({ error: 'Removed segment not found' }, { status: 404 });
      const [restored] = removedList.splice(idx, 1);
      restored.enabled = true;
      restored.manualDestinationTimestamp = false;
      const segs = [...(draft.assembly?.segments || []), restored];
      const updated = pipelineDraftStorage.updateAssembly(
        draftId,
        { ...draft.assembly, segments: segs, removedSegments: removedList },
        `Restored segment "${restored.label || restored.segmentId}"`
      );
      return NextResponse.json({
        success: true,
        draft: updated,
        diagnostics: buildAssemblyDiagnosticPayload(draftId),
      });
    }

    // 8. Auto-Sequence All Imported Parts (Part A, Part B, Part C, Part D+ dynamically)
    if (action === 'auto_sequence_parts') {
      const orderedIds: string[] = Array.isArray(body.variantOrder) ? body.variantOrder : [];
      const trimSilence = body.trimSilence === true;
      const normalizeLoudness = body.normalizeLoudness === true;
      const crossfadeSeconds = Math.max(0, Math.min(8.0, Number(body.crossfadeSeconds || 0)));

      const imported = getImportedAudioVariants(draft);
      if (imported.length === 0) {
        return NextResponse.json(
          { error: 'Import at least one genuine recording before building an assembly.' },
          { status: 422 }
        );
      }

      const orderedVariants =
        orderedIds.length > 0
          ? orderedIds
              .map((id) => imported.find((v) => v.variantId === id))
              .filter((v): v is NonNullable<typeof v> => Boolean(v))
          : imported;

      pipelineDraftStorage.mutateDraftSync(draftId, (latest) => {
        orderedVariants.forEach((v, idx) => {
          if (latest.variants[v.variantId]) {
            latest.variants[v.variantId].partOrder = idx + 1;
          }
        });
        if (orderedVariants.length > 1 && (!latest.compositionMode || latest.compositionMode === 'single')) {
          latest.compositionMode = 'multi_part';
        }
        if (orderedVariants.length > 1) {
          latest.expectedPartCount = Math.max(latest.expectedPartCount || 2, orderedVariants.length);
        }
      });

      const refreshed = pipelineDraftStorage.getDraft(draftId)!;
      const mode = resolveCompositionMode(refreshed);
      const diagnostics = analyzeMultiPartAssemblyDiagnostics(refreshed, orderedVariants);
      const enriched = orderedVariants.map((v) => {
        const b = diagnostics.acousticBounds[v.variantId];
        return b
          ? {
              ...v,
              silenceBounds: {
                leadingSilenceEndSeconds: b.leadingSilenceEndSeconds,
                trailingSilenceStartSeconds: b.trailingSilenceStartSeconds,
                headRmsDb: b.headRmsDb,
                tailRmsDb: b.tailRmsDb,
                integratedRmsDb: b.integratedRmsDb,
                peakDb: b.peakDb,
                estimatedBpm: b.estimatedBpm,
                estimatedKey: b.estimatedKey,
              },
            }
          : v;
      });

      const newEDL = {
        ...buildSequentialMultiPartEDL(enriched, {
          trimSilence,
          crossfadeSeconds,
          normalizeLoudness,
          mode,
          version: refreshed.currentRevision + 1,
        }),
        removedSegments: refreshed.assembly?.removedSegments || [],
      };

      const updated = pipelineDraftStorage.updateAssembly(
        draftId,
        newEDL,
        `Auto-sequenced ${orderedVariants.length} recording part(s)${trimSilence ? ' (silence trimmed)' : ''}${crossfadeSeconds > 0 ? ` (${crossfadeSeconds}s crossfade)` : ''}${normalizeLoudness ? ' (loudness normalized)' : ''}`
      );

      return NextResponse.json({
        success: true,
        draft: updated,
        diagnostics: buildAssemblyDiagnosticPayload(draftId),
      });
    }

    // 9. Save Versioned EDL Changes
    if (action === 'update_assembly') {
      const newEDL = body.edl as AudioAssemblyEDL;
      if (!newEDL || !Array.isArray(newEDL.segments)) {
        return NextResponse.json({ error: 'Valid EDL with segments array is required' }, { status: 400 });
      }

      if (body.variantLabels && typeof body.variantLabels === 'object') {
        pipelineDraftStorage.mutateDraftSync(draftId, (latest) => {
          for (const [vid, lbl] of Object.entries(body.variantLabels)) {
            if (latest.variants[vid] && typeof lbl === 'string' && lbl.trim()) {
              latest.variants[vid].label = lbl.trim();
            }
          }
        });
      }

      const note = String(body.changeNote || 'Manual EDL assembly edit');
      const updated = pipelineDraftStorage.updateAssembly(draftId, newEDL, note);

      return NextResponse.json({
        success: true,
        draft: updated,
        diagnostics: buildAssemblyDiagnosticPayload(draftId),
      });
    }

    // 10. Stage 05 Sign-Off: Mark Musical Continuity Reviewed
    if (action === 'mark_continuity_reviewed') {
      const reviewer = (auth as any)?.email || (auth as any)?.id || 'admin';
      const now = new Date().toISOString();
      const { draft: updated } = pipelineDraftStorage.mutateDraftSync(draftId, (latest) => {
        latest.assemblyApproval = {
          ...(latest.assemblyApproval || { status: 'pending' }),
          continuityReviewed: true,
          continuityReviewedAt: now,
          continuityReviewedBy: reviewer,
        };
      });
      return NextResponse.json({
        success: true,
        draft: updated,
        diagnostics: buildAssemblyDiagnosticPayload(draftId),
      });
    }

    // 11. Stage 06: Generate Assembly Preview WAV (non-destructive audition preview; does NOT commit Master WAV or start video renders)
    if (action === 'render_preview') {
      const latestCheck = pipelineDraftStorage.getDraft(draftId);
      if (!latestCheck) return NextResponse.json({ error: 'Draft not found' }, { status: 404 });

      const math = computeAssemblyTimelineMath(
        latestCheck.assembly?.segments || [],
        latestCheck.variants || {},
        latestCheck.assembly?.loudnessNormalizationTargetDb
      );
      if (math.enabledSegmentCount === 0) {
        return NextResponse.json({ error: 'Enable at least one segment before rendering preview' }, { status: 422 });
      }

      const audioDir = getDraftAudioDir(draftId);
      const previewPath = path.join(audioDir, `assembly_preview_rev${latestCheck.currentRevision}.wav`);
      const rendered = await renderMasterWav(
        { ...latestCheck.assembly, segments: math.normalizedSegments },
        latestCheck.variants,
        previewPath
      );

      const now = new Date().toISOString();
      const { draft: updated } = pipelineDraftStorage.mutateDraftSync(draftId, (latest) => {
        latest.assembly.segments = math.normalizedSegments;
        latest.assembly.previewAudio = {
          filePath: rendered.outputPath,
          sha256: rendered.sha256,
          durationSeconds: rendered.durationSeconds,
          edlVersion: latest.currentRevision,
          edlFingerprint: math.edlFingerprint,
          renderedAt: now,
        };
        latest.assemblyApproval = {
          ...(latest.assemblyApproval || { status: 'pending' }),
          previewRenderedRevision: latest.currentRevision,
          previewSha256: rendered.sha256,
          previewDurationSeconds: rendered.durationSeconds,
        };
      });

      return NextResponse.json({
        success: true,
        previewAudio: updated.assembly.previewAudio,
        draft: updated,
        diagnostics: buildAssemblyDiagnosticPayload(draftId),
      });
    }

    // 12. Stage 07: Approve Assembly (enforces minimum segments, Medley titles, Stage 05 Continuity Review & Stage 06 Preview)
    if (action === 'approve_assembly') {
      const latestCheck = pipelineDraftStorage.getDraft(draftId);
      if (!latestCheck) return NextResponse.json({ error: 'Draft not found' }, { status: 404 });

      const mode = resolveCompositionMode(latestCheck);
      const minSegs = getMinimumRequiredSegmentsForMode(latestCheck);
      const enabledImportedSegments = (latestCheck.assembly?.segments || []).filter(
        (s) => s.enabled && latestCheck.variants?.[s.sourceVariantId]?.sourceType === 'audio_upload'
      );

      if (enabledImportedSegments.length < minSegs) {
        return NextResponse.json(
          {
            error: `Cannot approve incomplete assembly: ${enabledImportedSegments.length} of ${minSegs} required segment(s) are enabled.`,
            code: 'INCOMPLETE_MULTIPART_ASSEMBLY',
          },
          { status: 422 }
        );
      }

      if (mode === 'medley') {
        const missingChapter = enabledImportedSegments.find((s) => !s.medleyChapter?.songTitle?.trim());
        if (missingChapter) {
          return NextResponse.json(
            {
              error: 'Every enabled Medley segment must specify its individual Song Title before approval.',
              code: 'MEDLEY_METADATA_REQUIRED',
            },
            { status: 422 }
          );
        }
      }

      const math = computeAssemblyTimelineMath(
        latestCheck.assembly?.segments || [],
        latestCheck.variants || {},
        latestCheck.assembly?.loudnessNormalizationTargetDb
      );

      const hasValidPreview =
        Boolean(
          latestCheck.assembly?.previewAudio?.filePath &&
            fs.existsSync(latestCheck.assembly.previewAudio.filePath) &&
            latestCheck.assembly.previewAudio.edlFingerprint === math.edlFingerprint
        ) ||
        Boolean(
          latestCheck.masterAudio?.filePath &&
            fs.existsSync(latestCheck.masterAudio.filePath) &&
            (!latestCheck.masterAudio.edlFingerprint ||
              latestCheck.masterAudio.edlFingerprint === math.edlFingerprint)
        );

      if (!hasValidPreview) {
        return NextResponse.json(
          {
            error:
              'Generate and audition the Assembly Preview WAV (Stage 06) for the current EDL before approving the assembly.',
            code: 'PREVIEW_AUDIO_REQUIRED',
          },
          { status: 422 }
        );
      }

      const approver = (auth as any)?.email || (auth as any)?.id || 'admin';
      const now = new Date().toISOString();

      const { draft: approvedDraft } = pipelineDraftStorage.mutateDraftSync(draftId, (latest) => {
        latest.assemblyApproval = {
          ...(latest.assemblyApproval || {}),
          status: 'approved',
          continuityReviewed: true,
          continuityReviewedAt: latest.assemblyApproval?.continuityReviewedAt || now,
          continuityReviewedBy: latest.assemblyApproval?.continuityReviewedBy || approver,
          approvedRevision: latest.currentRevision,
          approvedEdlFingerprint: math.edlFingerprint,
          approvedMasterSha256:
            latest.masterAudio?.edlFingerprint === math.edlFingerprint
              ? latest.masterAudio?.sha256
              : undefined,
          approvedDurationSeconds: math.assembledDurationSeconds,
          approvedSegmentCount: enabledImportedSegments.length,
          approvedAt: now,
          approvedBy: approver,
          notes: body.notes ? String(body.notes).trim() : undefined,
        };
      });

      return NextResponse.json({
        success: true,
        draft: approvedDraft,
        diagnostics: buildAssemblyDiagnosticPayload(draftId),
      });
    }

    // 13. Revoke Assembly Approval
    if (action === 'revoke_approval') {
      const { draft: revoked } = pipelineDraftStorage.mutateDraftSync(draftId, (latest) => {
        latest.assemblyApproval = {
          ...(latest.assemblyApproval || {}),
          status: 'pending',
        };
      });
      return NextResponse.json({
        success: true,
        draft: revoked,
        diagnostics: buildAssemblyDiagnosticPayload(draftId),
      });
    }

    // 14. Per-Source Performed Lyric Identification (Section 08)
    if (action === 'identify_source_lyrics') {
      const variantId = String(body.variantId || '');
      if (!variantId) return NextResponse.json({ error: 'variantId is required' }, { status: 400 });
      const record = await identifyPerformedLyricsForVariant(draftId, variantId, {
        model: body.model ? String(body.model) : 'medium',
      });
      return NextResponse.json({
        success: true,
        performedLyrics: record,
        draft: pipelineDraftStorage.getDraft(draftId),
        diagnostics: buildAssemblyDiagnosticPayload(draftId),
      });
    }

    // 15. Restore Previous Assembly Revision
    if (action === 'rollback') {
      const targetRev = Number(body.targetRevision);
      if (!targetRev) return NextResponse.json({ error: 'targetRevision is required' }, { status: 400 });
      const updated = pipelineDraftStorage.rollbackAssembly(draftId, targetRev);
      return NextResponse.json({
        success: true,
        draft: updated,
        diagnostics: buildAssemblyDiagnosticPayload(draftId),
      });
    }

    // 16. Precision Audio Cutting Studio Operations (Sections 05, 07, 09, 10, 11)
    if (action === 'apply_precision_cut') {
      const op = String(body.operation || 'cut_selected_region');
      const scope: AudioEditorScope = body.scope === 'source' ? 'source' : 'master';
      const targetVariantId = body.targetVariantId ? String(body.targetVariantId) : undefined;
      const editor = (auth as any)?.email || (auth as any)?.id || 'admin';
      const baseEdl: AudioAssemblyEDL =
        body.edl && Array.isArray(body.edl.segments) ? body.edl : draft.assembly;

      const cutOpts = {
        scope,
        targetVariantId,
        transitionType: body.transitionType || 'micro_fade',
        transitionDurationSeconds:
          body.transitionDurationSeconds !== undefined ? Number(body.transitionDurationSeconds) : undefined,
        editedBy: editor,
        revision: draft.currentRevision + 1,
        lyricTimeline: draft.masterTimeline,
      };

      let cutRes;
      if (op === 'cut_beginning') {
        cutRes = cutBeginning(baseEdl, draft.variants, Number(body.atSeconds ?? body.inSeconds ?? 0), cutOpts);
      } else if (op === 'cut_end') {
        cutRes = cutEnd(baseEdl, draft.variants, Number(body.atSeconds ?? body.outSeconds ?? 0), cutOpts);
      } else if (op === 'cut_selected_region' || op === 'lyric_region_cut' || op === 'remove_repeated_chorus') {
        cutRes = cutSelectedRegion(
          baseEdl,
          draft.variants,
          Number(body.inSeconds),
          Number(body.outSeconds),
          cutOpts,
          op as any
        );
      } else if (op === 'keep_selected_region') {
        cutRes = keepSelectedRegion(
          baseEdl,
          draft.variants,
          Number(body.inSeconds),
          Number(body.outSeconds),
          cutOpts
        );
      } else if (op === 'split_at_playhead') {
        cutRes = splitAtPlayhead(baseEdl, draft.variants, Number(body.atSeconds ?? body.playheadSeconds), cutOpts);
      } else if (op === 'split_at_selection') {
        cutRes = splitAtSelection(
          baseEdl,
          draft.variants,
          Number(body.inSeconds),
          Number(body.outSeconds),
          cutOpts
        );
      } else if (op === 'ripple_delete') {
        cutRes = rippleDelete(baseEdl, draft.variants, Number(body.inSeconds), Number(body.outSeconds), cutOpts);
      } else if (op === 'lift_delete') {
        cutRes = liftDelete(baseEdl, draft.variants, Number(body.inSeconds), Number(body.outSeconds), cutOpts);
      } else if (op === 'multi_region_cut') {
        cutRes = cutMultipleRegions(baseEdl, draft.variants, body.regions || [], cutOpts);
      } else if (op === 'restore_removed_region') {
        cutRes = restoreRemovedRegion(baseEdl, draft.variants, String(body.regionId || ''), editor);
      } else if (op === 'restore_all_removed_regions' || op === 'reset_to_original') {
        cutRes = resetToOriginalRecording(baseEdl, draft.variants, {
          scope,
          targetVariantId,
          editedBy: editor,
        });
      } else {
        return NextResponse.json({ error: `Unsupported cutting operation: ${op}` }, { status: 400 });
      }

      // Section 04 Human-Language Destructive Audio-Cut Safeguard:
      // Block accidental >=35% / <25s / >=20-lyric-line removals unless administrator explicitly confirms (`confirmMajorCut === true`).
      const isRestoreOrSplit =
        op === 'restore_removed_region' ||
        op === 'restore_all_removed_regions' ||
        op === 'reset_to_original' ||
        op === 'split_at_playhead' ||
        op === 'split_at_selection';

      if (!isRestoreOrSplit && body.confirmMajorCut !== true) {
        const beforeMath = computeAssemblyTimelineMath(
          baseEdl.segments || [],
          draft.variants || {},
          baseEdl.loudnessNormalizationTargetDb
        );
        const safety = evaluateProposedAudioCutSafety({
          beforeDurationSeconds: beforeMath.assembledDurationSeconds,
          afterDurationSeconds: cutRes.assembledDurationSeconds,
          selectedDurationSeconds:
            Number.isFinite(Number(body.inSeconds)) && Number.isFinite(Number(body.outSeconds))
              ? Math.abs(Number(body.outSeconds) - Number(body.inSeconds))
              : undefined,
          operation: op,
          affectedLyricLineCount: cutRes.excludedLyricVocalIndices.length,
        });
        if (safety.requiresConfirmation) {
          return NextResponse.json(
            {
              error: `${safety.headline}: ${safety.explanation} (Before: ${safety.beforeFormatted} -> After: ${safety.afterFormatted}).`,
              code: 'AUDIO_CUT_CONFIRMATION_REQUIRED',
              safetyAssessment: safety,
            },
            { status: 409 }
          );
        }
      }

      const updated = pipelineDraftStorage.updateAssembly(
        draftId,
        cutRes.edl,
        String(body.changeNote || cutRes.changeSummary)
      );

      // Update excludedCanonicalVocalIndices cleanly (preserving approved translations in multilingualCache!)
      pipelineDraftStorage.mutateDraftSync(draftId, (latest) => {
        if (op === 'restore_all_removed_regions' || op === 'reset_to_original') {
          latest.excludedCanonicalVocalIndices = undefined;
        } else if (op === 'restore_removed_region') {
          const stillExcluded = new Set<number>();
          for (const r of latest.assembly.removedRegions || []) {
            (r.excludedLyricLineIndices || []).forEach((idx) => stillExcluded.add(idx));
          }
          latest.excludedCanonicalVocalIndices =
            stillExcluded.size > 0 ? Array.from(stillExcluded).sort((a, b) => a - b) : undefined;
        } else if (cutRes.excludedLyricVocalIndices.length > 0) {
          const mergedSet = new Set<number>([
            ...(latest.excludedCanonicalVocalIndices || []),
            ...cutRes.excludedLyricVocalIndices,
          ]);
          latest.excludedCanonicalVocalIndices = Array.from(mergedSet).sort((a, b) => a - b);
        }
      });

      const freshAfter = pipelineDraftStorage.getDraft(draftId)!;
      return NextResponse.json({
        success: true,
        cutResult: cutRes,
        draft: freshAfter,
        diagnostics: buildAssemblyDiagnosticPayload(draftId),
      });
    }

    // 17. Approve Edited Composition & Render Authoritative 48kHz/16-bit Stereo Master WAV (Sections 14, 15, 17, 18)
    // Works across ALL 4 Composition Modes (including Single Recording without forcing a mode switch!),
    // reconciles retained lyrics, excludes cut lyrics from all 4 caption tracks, updates Video Part B duration,
    // and NEVER auto-starts full video rendering!
    if (action === 'approve_edited_master') {
      const approver = (auth as any)?.email || (auth as any)?.id || 'admin';
      const now = new Date().toISOString();

      // Section 04 Human-Language Safeguard on Master Approval:
      // Prevent accidentally rendering a tiny <25s fragment from a full-length (>=45s) song unless explicitly confirmed!
      const candidateSegments =
        body.edl && Array.isArray(body.edl.segments) ? body.edl.segments : draft.assembly?.segments || [];
      const candidateMath = computeAssemblyTimelineMath(
        candidateSegments,
        draft.variants || {},
        draft.assembly?.loudnessNormalizationTargetDb
      );
      const totalOriginalSec = getImportedAudioVariants(draft).reduce(
        (sum, v) => sum + Number(v.durationSeconds || 0),
        0
      );
      if (body.confirmMajorCut !== true && totalOriginalSec >= 45) {
        const masterSafety = evaluateProposedAudioCutSafety({
          beforeDurationSeconds: draft.masterAudio?.durationSeconds || totalOriginalSec,
          afterDurationSeconds: candidateMath.assembledDurationSeconds,
          operation: 'approve_edited_master',
        });
        if (masterSafety.requiresConfirmation) {
          return NextResponse.json(
            {
              error: `${masterSafety.headline}: ${masterSafety.explanation} (Before: ${masterSafety.beforeFormatted} -> After: ${masterSafety.afterFormatted}).`,
              code: 'AUDIO_CUT_CONFIRMATION_REQUIRED',
              safetyAssessment: masterSafety,
            },
            { status: 409 }
          );
        }
      }

      const result = await renderAndReconcileAuthoritativeMasterWav(draftId, {
        edl: body.edl && Array.isArray(body.edl.segments) ? (body.edl as AudioAssemblyEDL) : undefined,
        changeNote: body.changeNote
          ? String(body.changeNote)
          : 'Committed Precision Audio Cutting Studio / Assembly edits for approval',
        approveAssembly: true,
        approvedBy: approver,
        approvalNotes: body.notes ? String(body.notes).trim() : 'Approved in Precision Audio Cutting Studio',
      });

      return NextResponse.json({
        success: true,
        masterAudio: result.masterAudio,
        hasUnalignedExtensionSegments: result.hasUnalignedExtensionSegments,
        lyricReconciliation: result.lyricReconciliation,
        draft: result.draft,
        diagnostics: buildAssemblyDiagnosticPayload(draftId),
      });
    }

    return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
