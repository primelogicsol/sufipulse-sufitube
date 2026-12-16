import { NextRequest, NextResponse } from 'next/server';
import fs from 'node:fs';
import path from 'node:path';
import { requireAdmin } from '@/server/middleware/authenticate';
import {
  pipelineDraftStorage,
  isValidDraftId,
  getDraftAudioDir,
  getDraftDir,
} from '@/server/storage/pipeline-draft-storage';
import {
  inspectStudioRecovery,
  reclaimDeadDraftWorkerLocks,
  verifyStudioRetrySource,
} from '@/server/services/studio-recovery';
import { renderMasterWav } from '@/server/services/audio-splicer';
import { reconcileMasterTimestamps } from '@/server/services/timestamp-reconciler';
import { renderAndReconcileAuthoritativeMasterWav } from '@/server/services/authoritative-master-service';
import { hydrateDraftMultilingualLines } from '@/server/services/auto-translation-service';
import { generateMultilingualPackage } from '@/server/services/multilingual-pipeline';
import { exportAllSubtitles } from '@/server/services/subtitle-generator';
import { runAutoAlignForDraft } from '@/server/services/auto-align-runner';
import { validateTimestampStructuralIntegrity } from '@/lib/hybrid-studio-integrity';
import { translateStudioErrorToHumanLanguage } from '@/lib/studio-human-diagnostics';
import { observeWorkerLock } from '@/server/services/studio-worker-observation';
import { POST as produce } from '../produce/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ draftId: string }> };

export async function GET(request: NextRequest, ctx: Params) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;
  const { draftId } = await ctx.params;
  if (!isValidDraftId(draftId)) {
    return NextResponse.json({ error: 'INVALID_DRAFT_ID' }, { status: 400 });
  }
  const d = pipelineDraftStorage.getDraft(draftId);
  if (!d) {
    return NextResponse.json({ error: 'DRAFT_NOT_FOUND' }, { status: 404 });
  }
  const report = inspectStudioRecovery(d);
  if (request.nextUrl.searchParams.get('export') === '1') {
    const diagnosticBundle = {
      exportedAt: new Date().toISOString(),
      studioVersion: 'SC00-SC16-Autonomous-Cockpit',
      draftId: d.draftId,
      title: d.title,
      compositionMode: d.compositionMode || 'single',
      appliedTemplateId: (d as any).appliedTemplateId || null,
      assessment: report,
    };
    return new NextResponse(JSON.stringify(diagnosticBundle, null, 2), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="${d.draftId}-studio-diagnostics.json"`,
        'Cache-Control': 'no-store',
      },
    });
  }
  return NextResponse.json(report, {
    headers: { 'Cache-Control': 'no-store' },
  });
}

export async function POST(request: NextRequest, ctx: Params) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;
  const { draftId } = await ctx.params;
  if (!isValidDraftId(draftId)) {
    return NextResponse.json({ error: 'INVALID_DRAFT_ID' }, { status: 400 });
  }

  const body = await request.json().catch(() => null);
  const d = pipelineDraftStorage.getDraft(draftId);
  if (!d) {
    return NextResponse.json({ error: 'DRAFT_NOT_FOUND' }, { status: 404 });
  }

  const actionId = typeof body?.actionId === 'string' ? body.actionId : null;

  if (actionId) {
    try {
      // 1. Restore Previous Audio Revision
      if (actionId === 'restore_previous_audio_version') {
        const revisions = [...(d.assemblyRevisions || [])].sort(
          (a, b) => b.revision - a.revision
        );
        const bestTarget =
          revisions.find((r) => Number(r.masterDurationSeconds || 0) >= 25) || revisions[0];
        if (!bestTarget) {
          return NextResponse.json(
            { error: 'No previous saved audio version is available yet.' },
            { status: 422 }
          );
        }
        const updated = pipelineDraftStorage.rollbackAssembly(draftId, bestTarget.revision);
        return NextResponse.json({
          success: true,
          actionId,
          humanNotice: `Restored saved audio version #${bestTarget.revision} (${Number(
            updated.masterAudio?.durationSeconds || 0
          ).toFixed(2)}s).`,
          assessment: inspectStudioRecovery(updated),
        });
      }

      // 2. Restore Full Original Untrimmed Recording OR Recover Missing Local Master WAV (0 Suno Credits)
      if (
        actionId === 'reset_to_untrimmed_recording' ||
        actionId === 'recover_local_master_wav'
      ) {
        const uploadedSources = Object.values(d.variants || {}).filter(
          (v) => v && v.sourceType === 'audio_upload' && v.filePath && fs.existsSync(v.filePath)
        );
        if (uploadedSources.length === 0) {
          return NextResponse.json(
            {
              error:
                'No local recording file was found on disk for this draft. Upload or import the recording once.',
            },
            { status: 422 }
          );
        }

        if (actionId === 'reset_to_untrimmed_recording' || !d.assembly?.segments?.length) {
          let cursor = 0;
          const untrimmedSegments = uploadedSources.map((src, idx) => {
            const seg = {
              segmentId: `seg_restored_${idx + 1}_${src.variantId}`,
              sourceVariantId: src.variantId,
              sourceInSeconds: 0,
              sourceOutSeconds: src.durationSeconds,
              destinationStartSeconds: cursor,
              transition: { type: 'cut' as const },
              trackType: 'full_mix' as const,
              enabled: true,
              label: src.label || `Part ${idx + 1}`,
            };
            cursor = Number((cursor + src.durationSeconds).toFixed(3));
            return seg;
          });
          pipelineDraftStorage.updateAssembly(
            draftId,
            {
              ...d.assembly,
              segments: untrimmedSegments,
              removedRegions: [],
              removedSegments: [],
            },
            'Restored full untrimmed local recording (0 Suno credits)'
          );
          pipelineDraftStorage.mutateDraftSync(draftId, (latest) => {
            latest.excludedCanonicalVocalIndices = undefined;
          });
        }

        const authRender = await renderAndReconcileAuthoritativeMasterWav(draftId, {
          approveAssembly: true,
          approvedBy: 'self_service_recovery',
          approvalNotes: 'Recovered local 48 kHz Master WAV (0 Suno credits)',
        });
        await hydrateDraftMultilingualLines(authRender.draft, { forceRefreshAuto: false });
        pipelineDraftStorage.saveDraft(authRender.draft);
        return NextResponse.json({
          success: true,
          actionId,
          humanNotice: `Rebuilt lossless 48 kHz Master WAV (${Number(
            authRender.masterAudio?.durationSeconds || 0
          ).toFixed(2)}s) from saved local recording with 0 Suno credits while preserving verified lyric sync.`,
          assessment: inspectStudioRecovery(authRender.draft),
        });
      }

      // 3. Reclaim Dead Server-Restart Worker Locks
      if (actionId === 'reclaim_server_restart_locks') {
        const res = reclaimDeadDraftWorkerLocks(draftId);
        const updated = pipelineDraftStorage.getDraft(draftId)!;
        return NextResponse.json({
          success: true,
          actionId,
          humanNotice: `Cleared ${res.reclaimedLockCount} stale background lock(s). Checkpoints are intact and ready to resume.`,
          assessment: inspectStudioRecovery(updated),
        });
      }

      // 4. Guided Performed-Lyrics Reconciliation (Safely archives full manuscript & trims unperformed trailing Part 2 lines)
      if (actionId === 'reconcile_performed_lyrics') {
        const structural = validateTimestampStructuralIntegrity(d);
        if (
          !structural.passed &&
          structural.firstInvalidLineNumber &&
          structural.firstInvalidLineNumber > 4 &&
          d.masterTimeline?.lines
        ) {
          const keepCount = structural.firstInvalidLineNumber - 1;
          const subDir = path.join(getDraftDir(draftId), 'subtitles');
          let keptTimeline = structuredClone(d.masterTimeline);
          let keptLyricsText = d.canonicalLyrics.text;

          pipelineDraftStorage.mutateDraftSync(draftId, (latest) => {
            if (!latest.canonicalLyrics.originalManuscriptText) {
              latest.canonicalLyrics.originalManuscriptText = latest.canonicalLyrics.text;
            }
            const vocalLines = (latest.masterTimeline?.lines || []).filter(
              (l) => !l.isProductionDirection && l.text?.trim()
            );
            const retained = vocalLines.slice(0, keepCount).map((line, idx) => ({
              ...line,
              lineIndex: idx,
              vocalIndex: idx + 1,
            }));
            keptLyricsText = retained.map((l) => l.text).join('\n');
            latest.canonicalLyrics.text = keptLyricsText;
            latest.canonicalLyricsReconciled = true;
            latest.canonicalLyricsReconciledAt = new Date().toISOString();
            if (latest.masterTimeline) {
              latest.masterTimeline.lines = retained;
              latest.masterTimeline.words = retained.flatMap((l) => l.words || []);
              keptTimeline = structuredClone(latest.masterTimeline);
            }
            if (latest.alignmentStatus?.qualityGates) {
              latest.alignmentStatus.qualityGates.expectedLineCount = retained.length;
              latest.alignmentStatus.qualityGates.passed = true;
            }
            latest.downstreamStatus.timestampsValid = true;
          });

          const afterTrim = pipelineDraftStorage.getDraft(draftId)!;
          const pkg = generateMultilingualPackage(
            keptTimeline,
            keptLyricsText,
            afterTrim.primaryLanguage,
            (afterTrim as any).multilingualCache
          );
          exportAllSubtitles(pkg, subDir);
          pipelineDraftStorage.mutateDraftSync(draftId, (latest) => {
            if (latest.masterTimeline && pkg.lines.length === latest.masterTimeline.lines.length) {
              latest.masterTimeline.lines = latest.masterTimeline.lines.map((existing, idx) => ({
                ...existing,
                urduNastaliq: pkg.lines[idx]?.urduNastaliq || existing.urduNastaliq,
                romanUrdu: pkg.lines[idx]?.romanUrdu || existing.romanUrdu,
                devanagariUrdu: pkg.lines[idx]?.devanagariUrdu || existing.devanagariUrdu,
                englishTranslation: pkg.lines[idx]?.englishTranslation || existing.englishTranslation,
              }));
            }
            latest.downstreamStatus.subtitlesValid = true;
          });

          const finalDraft = pipelineDraftStorage.getDraft(draftId)!;
          return NextResponse.json({
            success: true,
            actionId,
            humanNotice: `Matched canonical lyrics to the ${keepCount} sung verses in this recording (full original poem archived safely in manuscript history).`,
            assessment: inspectStudioRecovery(finalDraft),
          });
        }

        return NextResponse.json({
          success: true,
          actionId,
          uiNavigateTo: 'sync_panel',
          humanNotice: 'Opened Canonical Lyrics & Vocal Synchronization panel for guided review.',
          assessment: inspectStudioRecovery(d),
        });
      }

      // 5. Fresh Vocal Re-Synchronization (Purges failed alignment cache & re-aligns)
      if (actionId === 'auto_repair_word_timestamps') {
        reclaimDeadDraftWorkerLocks(draftId);
        await runAutoAlignForDraft(draftId, { forceRealign: true });
        const updated = pipelineDraftStorage.getDraft(draftId)!;
        return NextResponse.json({
          success: true,
          actionId,
          humanNotice: 'Completed fresh vocal synchronization and updated word timestamps.',
          assessment: inspectStudioRecovery(updated),
        });
      }

      // 6. Regenerate Missing Four-Language Lines (Preserves Manual Edits)
      if (actionId === 'regenerate_missing_translations') {
        if (!d.masterTimeline) {
          return NextResponse.json(
            { error: 'Build or restore Master Audio before generating four-language tracks.' },
            { status: 422 }
          );
        }
        await hydrateDraftMultilingualLines(d, { forceRefreshAuto: true });
        const pkg = generateMultilingualPackage(
          structuredClone(d.masterTimeline),
          d.canonicalLyrics.text,
          d.primaryLanguage,
          (d as any).multilingualCache
        );
        const subDir = path.join(getDraftDir(draftId), 'subtitles');
        exportAllSubtitles(pkg, subDir);
        const hydratedLines = d.masterTimeline.lines;
        const hydratedCache = (d as any).multilingualCache;
        const { draft: updated } = pipelineDraftStorage.mutateDraftSync(draftId, (latest) => {
          if (latest.masterTimeline) {
            latest.masterTimeline.lines = hydratedLines;
          }
          (latest as any).multilingualCache = hydratedCache || {};
          const structural = validateTimestampStructuralIntegrity(latest);
          latest.downstreamStatus.subtitlesValid = structural.passed;
        });
        return NextResponse.json({
          success: true,
          actionId,
          humanNotice:
            'Regenerated all four language tracks (Urdu Nastaliq, Roman Urdu, Devanagari, and English) while preserving your manual edits.',
          assessment: inspectStudioRecovery(updated),
        });
      }

      // 7. Restore Last Known Working Configuration
      if (actionId === 'restore_last_working_config') {
        const updated = pipelineDraftStorage.restoreLastKnownWorkingConfiguration(draftId);
        return NextResponse.json({
          success: true,
          actionId,
          humanNotice:
            'Restored the last verified Studio configuration. Your audio recordings and lyrics were preserved untouched.',
          assessment: inspectStudioRecovery(updated),
        });
      }

      // 8. Resume Idempotent YouTube Upload Without Duplicate Publication
      if (actionId === 'resume_idempotent_youtube_upload') {
        const draftDir = getDraftDir(draftId);
        const uploadLock = path.join(draftDir, 'youtube-upload-session.json.lock');
        if (observeWorkerLock(uploadLock) === 'dead') {
          try {
            fs.rmSync(uploadLock, { force: true });
          } catch {}
        }
        const { draft: updated } = pipelineDraftStorage.mutateDraftSync(draftId, (latest) => {
          if (latest.publishingTx && latest.publishingTx.status === 'FAILED') {
            latest.publishingTx.status = latest.publishingTx.youtubeVideoId
              ? 'PRIVATE_UPLOAD_COMPLETED'
              : 'NOT_STARTED';
            (latest.publishingTx as any).error = undefined;
          }
        });
        return NextResponse.json({
          success: true,
          actionId,
          uiNavigateTo: 'publishing_panel',
          humanNotice: updated.publishingTx?.youtubeVideoId
            ? `Verified existing private upload checkpoint (${updated.publishingTx.youtubeVideoId}). Continue caption & metadata steps without creating a duplicate video.`
            : 'Cleared transient upload failure. You can start the private YouTube upload safely.',
          assessment: inspectStudioRecovery(updated),
        });
      }

      // 9. Resume Video Production / Retry FFmpeg Safe CPU / Refresh Stale Video Masters
      if (
        actionId === 'resume_from_checkpoint' ||
        actionId === 'retry_ffmpeg_safe_cpu' ||
        actionId === 'regenerate_stale_assets'
      ) {
        reclaimDeadDraftWorkerLocks(draftId);
        return produce(request, ctx);
      }

      // 10. Reset Failed or Stalled Job State (`SC07` + `SC08`)
      if (actionId === 'reset_failed_or_stalled_job') {
        const reclaimed = reclaimDeadDraftWorkerLocks(draftId);
        const { draft: updated } = pipelineDraftStorage.mutateDraftSync(draftId, (latest) => {
          const now = new Date().toISOString();
          if (latest.productionStatus?.state === 'failed') {
            latest.productionStatus = {
              ...latest.productionStatus,
              state: 'cancelled' as any,
              error: undefined,
              updatedAt: now,
            };
          }
          if (latest.alignmentStatus?.state === 'failed') {
            latest.alignmentStatus = {
              ...latest.alignmentStatus,
              state: 'idle' as any,
              code: undefined,
              message: 'Failed synchronization state cleared by operator.',
              updatedAt: now,
            };
          }
        });
        return NextResponse.json({
          success: true,
          actionId,
          humanNotice: `Reset failed/stalled job state (${reclaimed.reclaimedLockCount} dead lock(s) cleared). All verified assets and timings were preserved.`,
          assessment: inspectStudioRecovery(updated),
        });
      }

      // 11. Rebuild Derived Subtitle & Layout Artifacts (`SC08`)
      if (actionId === 'rebuild_derived_subtitles') {
        if (!d.masterTimeline?.lines?.length) {
          return NextResponse.json(
            { error: 'Synchronized lyric timeline is required before rebuilding subtitles.' },
            { status: 422 }
          );
        }
        const subDir = path.join(getDraftDir(draftId), 'subtitles');
        const pkg = generateMultilingualPackage(
          structuredClone(d.masterTimeline),
          d.canonicalLyrics.text,
          d.primaryLanguage,
          (d as any).multilingualCache
        );
        const exp = exportAllSubtitles(pkg, subDir, {
          captionMode: (d.video as any)?.captionMode,
          styleOverrides: (d.video as any)?.captionStyleOverrides,
        });
        const { draft: updated } = pipelineDraftStorage.mutateDraftSync(draftId, (latest) => {
          const structural = validateTimestampStructuralIntegrity(latest);
          latest.downstreamStatus.subtitlesValid = Boolean(structural.passed && exp.__validation?.passed);
        });
        return NextResponse.json({
          success: true,
          actionId,
          humanNotice: 'Rebuilt all 4-language .vtt, .srt, and .ass subtitle masters from your verified timeline.',
          assessment: inspectStudioRecovery(updated),
        });
      }

      // 12. Validate Current Project Integrity (`SC08`)
      if (actionId === 'validate_current_project') {
        const assessment = inspectStudioRecovery(d);
        const issueCount = Array.isArray(assessment.diagnostics) ? assessment.diagnostics.length : 0;
        return NextResponse.json({
          success: true,
          actionId,
          humanNotice:
            issueCount === 0
              ? `Project validation passed with 0 defects (Master on disk: ${
                  assessment.masterExistsOnDisk ? 'Yes' : 'No'
                }, Gate 04: ${assessment.structuralIntegrity.passed ? 'PASS' : 'Pending'}).`
              : `Project validation detected ${issueCount} actionable item(s). Use the guided recovery buttons below to resolve each item.`,
          assessment,
        });
      }

      return NextResponse.json(
        { error: `Unsupported recovery action: ${actionId}` },
        { status: 400 }
      );
    } catch (err: any) {
      const human = translateStudioErrorToHumanLanguage(err?.message || String(err));
      return NextResponse.json(
        {
          error: `${human.headline}: ${human.explanation}`,
          headline: human.headline,
          explanation: human.explanation,
          category: human.category,
        },
        { status: 422 }
      );
    }
  }

  // Legacy checkpoint retry path (`{ revision, confirm: true }`)
  const plan = inspectStudioRecovery(d);
  if (!plan.retry || body?.revision !== plan.revision || body?.confirm !== true) {
    return NextResponse.json(
      {
        error: 'Recovery state changed or retry is not permitted. Refresh the assessment.',
        plan,
      },
      { status: 409 }
    );
  }
  if (!verifyStudioRetrySource(d)) {
    return NextResponse.json(
      { error: 'Recording or master integrity check failed. Review the source before retrying.' },
      { status: 422 }
    );
  }
  const fresh = pipelineDraftStorage.getDraft(draftId);
  if (
    !fresh ||
    fresh.storageRevision !== d.storageRevision ||
    !inspectStudioRecovery(fresh).retry
  ) {
    return NextResponse.json({ error: 'Draft changed. Refresh and retry.' }, { status: 409 });
  }
  return produce(request, ctx);
}
