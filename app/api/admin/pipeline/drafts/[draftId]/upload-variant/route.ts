import { NextRequest, NextResponse } from 'next/server';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { requireAdmin } from '@/server/middleware/authenticate';
import {
  pipelineDraftStorage,
  isValidDraftId,
  BASE_DATA_DIR,
  getDraftAudioDir,
  computeFileSha256,
} from '@/server/storage/pipeline-draft-storage';
import { readWavHeader, probeAudioFile } from '@/server/services/audio-splicer';
import {
  extractSourceAssetId,
  fetchConfiguredPrivateAudioAlignment,
  normalizePrivateAudioAlignment,
} from '@/server/integrations/private-audio-alignment';
import { scrapePublicSunoSong } from '@/server/integrations/suno-public-scraper';
import { ingestStudioSunoAudio, studioSunoImportStatus } from '@/server/integrations/studio-suno-ingest';
import type { CompositionMode, VariantSource } from '@/server/types/pipeline-draft';
import { parseDurationInput } from '@/server/services/duration-parser';
import { resumeImportedRecording } from '@/server/services/studio-intake-continuity';
import { resumableRecording } from '@/lib/studio-intake-continuity';
import {
  computeAssemblyTimelineMath,
  getImportedAudioVariants,
  isAssemblyApprovalRequired,
  isMultiSourceMode,
  partIndexToLetter,
  resolveCompositionMode,
} from '@/lib/studio-multipart-assembly';
import { probeWavSilenceBounds } from '@/server/services/multipart-overlap-detector';
import { anchorTimelineToSourceVariants } from '@/server/services/authoritative-master-service';

export const dynamic = 'force-dynamic';

function selectRecordingForReferenceAssembly(
  updated: ReturnType<typeof pipelineDraftStorage.addVariant>,
  variant: VariantSource
) {
  const enabledSegments = updated.assembly.segments.filter((segment) => segment.enabled);
  if (
    enabledSegments.length &&
    enabledSegments.every((segment) => updated.variants[segment.sourceVariantId]?.sourceType === 'suno_url')
  ) {
    updated.activeVariantId = variant.variantId;
    updated.assembly.segments = [
      {
        segmentId: 'seg_recording_' + variant.variantId,
        sourceVariantId: variant.variantId,
        sourceInSeconds: 0,
        sourceOutSeconds: variant.durationSeconds,
        destinationStartSeconds: 0,
        transition: { type: 'cut' },
        trackType: 'full_mix',
        enabled: true,
      },
    ];
    updated.assembly.updatedAt = new Date().toISOString();
  }
}

/**
 * Credit-safe workstation cache lookup: if this exact Suno `sourceAssetId` was already
 * authorized and saved as a verified lossless WAV in another local draft on this workstation,
 * reuse the verified PCM bytes locally rather than spending a second Suno download credit.
 */
function findVerifiedLocalRecordingByAssetId(sourceAssetId: string): VariantSource | null {
  try {
    const drafts = pipelineDraftStorage.listDrafts();
    for (const d of drafts) {
      for (const v of Object.values(d.variants || {})) {
        if (
          v &&
          v.sourceType === 'audio_upload' &&
          v.sourceAssetId === sourceAssetId &&
          v.filePath &&
          /^[a-f0-9]{64}$/.test(v.sha256 || '') &&
          fs.existsSync(v.filePath) &&
          computeFileSha256(v.filePath) === v.sha256
        ) {
          return v;
        }
      }
    }
  } catch {}
  return null;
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
      return NextResponse.json(
        { error: `Invalid draft ID format: "${draftId}"`, code: 'INVALID_DRAFT_ID', draftId },
        { status: 400 }
      );
    }

    if (!fs.existsSync(BASE_DATA_DIR)) {
      return NextResponse.json(
        { error: 'Draft storage directory unavailable', code: 'DRAFT_STORAGE_UNAVAILABLE' },
        { status: 500 }
      );
    }

    const draft = pipelineDraftStorage.getDraft(draftId);
    if (!draft) {
      console.warn(`[upload-variant] Draft not found on disk: "${draftId}" in ${BASE_DATA_DIR}`);
      return NextResponse.json(
        { error: `Pipeline draft not found: ${draftId}`, code: 'DRAFT_NOT_FOUND', draftId },
        { status: 404 }
      );
    }

    const contentType = request.headers.get('content-type') || '';
    const audioDir = getDraftAudioDir(draftId);
    const variantId = `var_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;

    if (contentType.includes('application/json')) {
      const body = await request.json();
      const sunoUrl = String(body.sunoUrl || '').trim();
      const replaceVariantId = body.replaceVariantId ? String(body.replaceVariantId).trim() : '';
      const existingImported = getImportedAudioVariants(draft);
      const requestedMode: CompositionMode | undefined =
        body.compositionMode === 'multi_part' ||
        body.compositionMode === 'composite' ||
        body.compositionMode === 'medley' ||
        body.compositionMode === 'single'
          ? body.compositionMode
          : undefined;
      const currentMode = requestedMode || resolveCompositionMode(draft);
      const effectiveMultiSource =
        isMultiSourceMode(currentMode) ||
        isAssemblyApprovalRequired(draft) ||
        (!replaceVariantId && existingImported.length >= 1);
      const defaultPartIndex = replaceVariantId
        ? draft.variants?.[replaceVariantId]?.partOrder || existingImported.length
        : existingImported.length + 1;
      const defaultLabel = replaceVariantId && draft.variants?.[replaceVariantId]
        ? draft.variants[replaceVariantId].label
        : effectiveMultiSource
        ? currentMode === 'medley'
          ? `Song ${defaultPartIndex}`
          : currentMode === 'composite'
          ? `Take ${partIndexToLetter(defaultPartIndex - 1)}`
          : `Part ${partIndexToLetter(defaultPartIndex - 1)}`
        : `Variant ${Object.keys(draft.variants).length + 1}`;
      const label = String(body.label || defaultLabel).trim();

      const sourceAssetId = extractSourceAssetId(sunoUrl);
      if (!sourceAssetId) {
        return NextResponse.json(
          { error: 'Valid Suno URL or 36-char Asset ID is required', code: 'AUDIO_SOURCE_UNAVAILABLE' },
          { status: 400 }
        );
      }

      if (body.rightsConfirmed !== true) {
        return NextResponse.json(
          {
            error: 'Confirm that this song is yours or that you have authorization to import the recording.',
            code: 'RIGHTS_CONFIRMATION_REQUIRED',
          },
          { status: 403 }
        );
      }

      // In Multi-Source modes (or when a 2nd recording is added), ALWAYS force import-only (never premature single-part production!)
      const importOnly = body.importOnly === true || effectiveMultiSource || Boolean(replaceVariantId);

      // Credit-safe deduplication inside this draft ALWAYS runs before touching Suno (regardless of importOnly)
      const existingInDraft = Object.values(draft.variants).find((v) => {
        try {
          return (
            v.sourceType === 'audio_upload' &&
            v.sourceAssetId === sourceAssetId &&
            fs.existsSync(v.filePath) &&
            computeFileSha256(v.filePath) === v.sha256
          );
        } catch {
          return false;
        }
      });

      if (existingInDraft) {
        if (importOnly) {
          return NextResponse.json({
            success: true,
            reused: true,
            creditSaved: true,
            variant: existingInDraft,
            needsMasterRender: false,
            handoff: { state: 'imported_only', compositionMode: effectiveMultiSource ? currentMode : 'single' },
            draft,
          });
        }
        const pending = resumableRecording(draft);
        if (pending?.sourceAssetId === sourceAssetId) {
          const handoff = await resumeImportedRecording(draftId, pending.variantId);
          if (handoff.state !== 'review_required') {
            return NextResponse.json({
              success: true,
              reused: true,
              creditSaved: true,
              variant: pending,
              needsMasterRender: false,
              handoff,
              draft: pipelineDraftStorage.getDraft(draftId) || draft,
            });
          }
        }
        return NextResponse.json({
          success: true,
          reused: true,
          creditSaved: true,
          variant: existingInDraft,
          needsMasterRender: false,
          handoff: { state: 'imported_only' },
          draft,
        });
      }

      const connection = studioSunoImportStatus();
      const cachedWorkstationSource = findVerifiedLocalRecordingByAssetId(sourceAssetId);
      if (
        !cachedWorkstationSource &&
        !connection.renewableSunoConnected &&
        !connection.streamConfigured &&
        !connection.localSunoBrowserAvailable
      ) {
        return NextResponse.json(
          {
            error:
              'No authorized audio provider is connected. Configure Suno OAuth in Studio Audio Settings, or use Upload Audio for an official Suno export.',
            code: 'AUDIO_PROVIDER_NOT_CONFIGURED',
            sourceAssetId,
          },
          { status: 422 }
        );
      }

      console.log(
        `[upload-variant] Ingesting Suno variant for draft ${draftId}: assetId=${sourceAssetId} (mode=${effectiveMultiSource ? currentMode : 'single'}, importOnly=${importOnly})`
      );

      let rawAlignment: any = null;
      const userDuration = parseDurationInput(body.duration);
      let durationSeconds = userDuration || 30.0;
      let alignmentPayload: any = undefined;
      let scrapedPartLyrics: string | undefined;

      try {
        const rawPayload = await fetchConfiguredPrivateAudioAlignment(sourceAssetId);
        rawAlignment = normalizePrivateAudioAlignment(rawPayload);
        durationSeconds = userDuration || rawAlignment.durationSeconds || 30.0;
        alignmentPayload = {
          lines: rawAlignment.lines.map((l: any) => ({
            index: l.index,
            text: l.text,
            startSeconds: l.startSeconds,
            endSeconds: l.endSeconds,
            words: l.words,
          })),
          words: rawAlignment.words,
          alignmentQuality: rawAlignment.alignmentQuality,
        };
      } catch (err: any) {
        console.warn(
          `[upload-variant] Private alignment notice: ${err.message}. Attempting public Suno metadata fallback.`
        );
        try {
          const scraped = await scrapePublicSunoSong(sourceAssetId);
          if (scraped) {
            if (
              scraped.durationSeconds > 0 &&
              (!userDuration || (userDuration < 30 && scraped.durationSeconds >= 30))
            ) {
              durationSeconds = scraped.durationSeconds;
            }
            if (scraped.lyrics?.trim()) {
              scrapedPartLyrics = scraped.lyrics.trim();
            }
            pipelineDraftStorage.mutateDraftSync(draftId, (latest) => {
              const selected = latest.variants[latest.activeVariantId];
              if (
                scraped.title &&
                (latest.title.startsWith('Suno Release') || latest.title.startsWith('Untitled')) &&
                (!selected || selected.sourceType !== 'audio_upload' || selected.sourceAssetId === sourceAssetId)
              ) {
                latest.title = scraped.title;
              }
              if (scraped.lyrics && !latest.canonicalLyrics.text.trim()) {
                latest.canonicalLyrics.text = scraped.lyrics;
              }
            });
          }
        } catch (scrapeErr: any) {
          console.warn(`[upload-variant] Public Suno scrape notice: ${scrapeErr.message}`);
        }
      }

      const fileName = `${variantId}_authorized.wav`;
      const filePath = path.join(audioDir, fileName);
      let retrieved: {
        durationSeconds: number;
        sampleRate: number;
        channels: number;
        extractedLyrics?: string;
      };
      let creditSavedFromLocalCache = false;

      if (cachedWorkstationSource) {
        fs.copyFileSync(cachedWorkstationSource.filePath, filePath);
        retrieved = {
          durationSeconds: cachedWorkstationSource.durationSeconds,
          sampleRate: cachedWorkstationSource.sampleRate,
          channels: cachedWorkstationSource.channels,
          extractedLyrics: cachedWorkstationSource.extractedLyrics || cachedWorkstationSource.lyricsText,
        };
        creditSavedFromLocalCache = true;
      } else {
        try {
          retrieved = await ingestStudioSunoAudio(
            sourceAssetId,
            filePath,
            body.confirmDownloadAssetId === sourceAssetId
          );
        } catch (error) {
          const detail = error instanceof Error ? error.message : 'Suno export failed.';
          if (
            detail.includes('DOWNLOAD_CREDIT_APPROVAL_REQUIRED') ||
            detail.includes('explicit download credit approval')
          ) {
            return NextResponse.json(
              {
                error:
                  'Suno requires one download credit to unlock this recording. Confirm the credit explicitly or cancel.',
                sourceAssetId,
                code: 'DOWNLOAD_CREDIT_APPROVAL_REQUIRED',
              },
              { status: 402 }
            );
          }
          return NextResponse.json(
            {
              error: detail,
              code: 'SUNO_EXPORT_FAILED',
            },
            { status: 422 }
          );
        }
      }

      const sha256 = computeFileSha256(filePath);
      const browserLyrics = retrieved.extractedLyrics?.trim() || scrapedPartLyrics;
      const targetVarId = replaceVariantId && draft.variants?.[replaceVariantId] ? replaceVariantId : variantId;
      const variant: VariantSource = {
        variantId: targetVarId,
        label,
        role: body.role || (effectiveMultiSource && defaultPartIndex > 1 ? 'extension' : 'primary'),
        partOrder: typeof body.partOrder === 'number' ? body.partOrder : defaultPartIndex,
        sourceType: 'audio_upload',
        sourceAssetId,
        sourceUrl: sunoUrl,
        fileName,
        filePath,
        format: 'wav',
        durationSeconds: retrieved.durationSeconds || durationSeconds,
        sampleRate: retrieved.sampleRate,
        bitDepth: 16,
        channels: retrieved.channels,
        sha256,
        importedAt: new Date().toISOString(),
        lyricsText: browserLyrics,
        extractedLyrics: browserLyrics,
        rawAlignment: alignmentPayload,
      };
      const probedSilence = probeWavSilenceBounds(variant);
      if (probedSilence) {
        variant.bitDepth = probedSilence.bitDepth || 16;
        variant.silenceBounds = {
          leadingSilenceEndSeconds: probedSilence.leadingSilenceEndSeconds,
          trailingSilenceStartSeconds: probedSilence.trailingSilenceStartSeconds,
          headRmsDb: probedSilence.headRmsDb,
          tailRmsDb: probedSilence.tailRmsDb,
          integratedRmsDb: probedSilence.integratedRmsDb,
          peakDb: probedSilence.peakDb,
          estimatedBpm: probedSilence.estimatedBpm,
          estimatedKey: probedSilence.estimatedKey,
        };
      }

      const committed = pipelineDraftStorage.mutateDraftSync(draftId, (latest) => {
        if (!replaceVariantId) {
          const duplicate = Object.values(latest.variants).find((v) => {
            try {
              return (
                v.sourceType === 'audio_upload' &&
                v.sourceAssetId === sourceAssetId &&
                v.sha256 === sha256 &&
                computeFileSha256(v.filePath) === sha256
              );
            } catch {
              return false;
            }
          });
          if (duplicate) return { recording: duplicate, reused: true };
        }

        const priorImported = getImportedAudioVariants(latest);
        const resolvedNextMode: CompositionMode =
          requestedMode && isMultiSourceMode(requestedMode)
            ? requestedMode
            : isMultiSourceMode(resolveCompositionMode(latest))
            ? resolveCompositionMode(latest)
            : !replaceVariantId && priorImported.length >= 1
            ? 'multi_part'
            : 'single';
        const nowMultiSource = isMultiSourceMode(resolvedNextMode) || isAssemblyApprovalRequired(latest);

        if (!replaceVariantId) {
          variant.partOrder = typeof body.partOrder === 'number' ? body.partOrder : priorImported.length + 1;
        }
        if (latest.masterTimeline?.lines?.length) {
          anchorTimelineToSourceVariants(latest, {
            autoLockVerifiedLines: true,
            snapshotLabel: replaceVariantId
              ? `Before replacing ${variant.label}`
              : `Before importing ${variant.label}`,
          });
          (latest as any).lastVerifiedMasterTimeline = structuredClone(latest.masterTimeline);
        }
        const prevReplacedVariant = replaceVariantId ? latest.variants[targetVarId] : undefined;
        if (prevReplacedVariant && !variant.rawAlignment && prevReplacedVariant.rawAlignment) {
          variant.rawAlignment = structuredClone(prevReplacedVariant.rawAlignment);
        }
        if (prevReplacedVariant && variant.partOrder === undefined) {
          variant.partOrder = prevReplacedVariant.partOrder;
        }
        if (prevReplacedVariant && !variant.role) {
          variant.role = prevReplacedVariant.role;
        }
        latest.variants[targetVarId] = variant;

        const selected = latest.variants[latest.activeVariantId];
        if (
          browserLyrics &&
          !latest.canonicalLyrics.text.trim() &&
          (!selected || selected.sourceType === 'suno_url' || selected.sourceAssetId === sourceAssetId)
        ) {
          latest.canonicalLyrics.text = browserLyrics;
        }

        const isFrozenRelease =
          Boolean(latest.publishingTx?.youtubeVideoId) ||
          ['approved_for_publishing', 'published'].includes(latest.downstreamStatus.approvalStatus);

        if (!isFrozenRelease) {
          if (replaceVariantId) {
            const prevVarDur = Number(prevReplacedVariant?.durationSeconds || 0);
            // Update clamp bounds on any segment referencing the replaced source while preserving custom cuts
            const updatedSegs = (latest.assembly?.segments || []).map((s) => {
              if (s.sourceVariantId !== targetVarId) return s;
              const nextIn = Math.min(s.sourceInSeconds, Math.max(0, variant.durationSeconds - 0.1));
              const hadCustomOutTrim = prevVarDur > 0 && s.sourceOutSeconds < prevVarDur - 0.05;
              const nextOut = hadCustomOutTrim
                ? Math.min(variant.durationSeconds, Math.max(nextIn + 0.1, s.sourceOutSeconds))
                : variant.durationSeconds;
              return {
                ...s,
                sourceInSeconds: nextIn,
                sourceOutSeconds: nextOut,
              };
            });
            const math = computeAssemblyTimelineMath(updatedSegs, latest.variants);
            latest.assembly = {
              ...latest.assembly,
              version: latest.currentRevision,
              updatedAt: new Date().toISOString(),
              segments: math.normalizedSegments,
              previewAudio: null,
            };
            if (isAssemblyApprovalRequired(latest)) {
              latest.assemblyApproval = { status: 'pending', continuityReviewed: false };
            }
            latest.masterAudio = null;
            latest.masterTimeline = null;
            latest.downstreamStatus.timestampsValid = false;
            latest.downstreamStatus.subtitlesValid = false;
            latest.downstreamStatus.videoValid = false;
            latest.downstreamStatus.approvalStatus = 'assembly_pending_review';
          } else if (nowMultiSource) {
            latest.compositionMode = resolvedNextMode;
            const allImported = getImportedAudioVariants(latest);
            latest.expectedPartCount = Math.max(latest.expectedPartCount || 2, allImported.length);
            if (resolvedNextMode === 'multi_part') {
              // Re-enable trailing Part 2+ canonical verses that were excluded during a single-part end cut!
              latest.excludedCanonicalVocalIndices = undefined;
            }
            const reqOverlapSec = Math.max(
              0,
              Math.min(15.0, Number(body.overlapSeconds ?? 0) || 0)
            );
            const reqTrimInSec = Math.max(
              0,
              Math.min(
                Math.max(0, variant.durationSeconds - 0.5),
                Number(body.trimInSeconds ?? 0) || 0
              )
            );

            const nonReferenceSegments = latest.assembly.segments.filter(
              (s) => latest.variants[s.sourceVariantId]?.sourceType === 'audio_upload'
            );
            // In Multi-Part & Medley modes (or empty Composite EDL), stage the newly imported source automatically
            const shouldAppendToEdl =
              resolvedNextMode !== 'composite' || nonReferenceSegments.length === 0;
            const alreadyInEdl = nonReferenceSegments.some((s) => s.sourceVariantId === targetVarId);
            const nextSegments =
              !shouldAppendToEdl || alreadyInEdl
                ? nonReferenceSegments
                : [
                    ...nonReferenceSegments,
                    {
                      segmentId: `seg_part_${partIndexToLetter(nonReferenceSegments.length).toLowerCase()}_${targetVarId}`,
                      label:
                        resolvedNextMode === 'medley'
                          ? variant.label
                          : `Part ${partIndexToLetter(nonReferenceSegments.length)}`,
                      sectionRole:
                        resolvedNextMode === 'medley'
                          ? ('medley_chapter' as const)
                          : ('full_part' as const),
                      ...(resolvedNextMode === 'medley'
                        ? {
                            medleyChapter: {
                              songTitle: variant.label,
                              sourceProvenance: sunoUrl,
                            },
                          }
                        : {}),
                      sourceVariantId: targetVarId,
                      sourceInSeconds: Number(reqTrimInSec.toFixed(3)),
                      sourceOutSeconds: variant.durationSeconds,
                      destinationStartSeconds: 0,
                      transition:
                        nonReferenceSegments.length > 0 && reqOverlapSec >= 0.05
                          ? { type: 'crossfade' as const, durationSeconds: Number(reqOverlapSec.toFixed(3)) }
                          : { type: 'cut' as const },
                      trackType: 'full_mix' as const,
                      enabled: true,
                    },
                  ];
            const math = computeAssemblyTimelineMath(nextSegments, latest.variants);
            latest.assembly = {
              ...latest.assembly,
              version: latest.currentRevision,
              updatedAt: new Date().toISOString(),
              segments: math.normalizedSegments,
              previewAudio: null,
            };
            if (!latest.activeVariantId || latest.variants[latest.activeVariantId]?.sourceType === 'suno_url') {
              latest.activeVariantId = allImported[0]?.variantId || targetVarId;
            }
            latest.assemblyApproval = { status: 'pending', continuityReviewed: false };
            latest.masterAudio = null;
            latest.masterTimeline = null;
            latest.downstreamStatus.timestampsValid = false;
            latest.downstreamStatus.subtitlesValid = false;
            latest.downstreamStatus.videoValid = false;
            latest.downstreamStatus.approvalStatus = 'assembly_pending_review';
            if (latest.video) {
              latest.video.status = 'PENDING';
              latest.video.formats = {};
            }
          } else if (!latest.masterAudio) {
            const enabled = latest.assembly.segments.filter((s) => s.enabled);
            if (!latest.assembly.segments.length) {
              latest.activeVariantId = targetVarId;
              latest.assembly.segments = [
                {
                  segmentId: 'seg_recording_' + targetVarId,
                  sourceVariantId: targetVarId,
                  sourceInSeconds: 0,
                  sourceOutSeconds: variant.durationSeconds,
                  destinationStartSeconds: 0,
                  transition: { type: 'cut' },
                  trackType: 'full_mix',
                  enabled: true,
                },
              ];
              latest.assembly.updatedAt = new Date().toISOString();
            } else if (
              enabled.length &&
              enabled.every((s) => latest.variants[s.sourceVariantId]?.sourceType === 'suno_url')
            ) {
              selectRecordingForReferenceAssembly(latest, variant);
            }
            if (resumableRecording(latest, targetVarId)) {
              latest.masterTimeline = null;
              latest.downstreamStatus.timestampsValid = false;
              latest.downstreamStatus.subtitlesValid = false;
              latest.downstreamStatus.videoValid = false;
              latest.downstreamStatus.approvalStatus = 'assembly_pending_review';
              if (latest.video) {
                latest.video.status = 'PENDING';
                latest.video.formats = {};
              }
            }
          }
        }
        return { recording: variant, reused: false };
      });

      const { recording, reused } = committed.result;
      if (reused) fs.rmSync(filePath, { force: true });
      const handoff = importOnly
        ? {
            state: 'imported_only',
            compositionMode: committed.draft.compositionMode || 'single',
            assemblyApprovalRequired: isAssemblyApprovalRequired(committed.draft),
          }
        : resumableRecording(committed.draft, recording.variantId)
        ? await resumeImportedRecording(draftId, recording.variantId)
        : { state: 'not_selected' };

      return NextResponse.json({
        success: true,
        variant: recording,
        reused,
        creditSaved: reused || creditSavedFromLocalCache,
        needsMasterRender: false,
        handoff,
        draft: pipelineDraftStorage.getDraft(draftId) || committed.draft,
      });
    }

    // Direct file upload fallback (FormData or direct binary stream)
    if (
      contentType.includes('multipart/form-data') ||
      contentType.includes('application/octet-stream') ||
      contentType.includes('audio/')
    ) {
      const existingImported = getImportedAudioVariants(draft);
      const headerMode = request.headers.get('x-composition-mode') as CompositionMode | null;
      const replaceVariantId = request.headers.get('x-replace-variant-id') || '';
      const headerImportOnly = request.headers.get('x-import-only') === 'true';
      const headerOverlapSec = Math.max(
        0,
        Math.min(15.0, Number(request.headers.get('x-overlap-seconds') || 0) || 0)
      );
      const headerTrimInSec = Math.max(
        0,
        Number(request.headers.get('x-trim-in-seconds') || 0) || 0
      );
      const resolvedFileMode: CompositionMode =
        headerMode && (headerMode === 'multi_part' || headerMode === 'composite' || headerMode === 'medley')
          ? headerMode
          : isMultiSourceMode(resolveCompositionMode(draft))
          ? resolveCompositionMode(draft)
          : !replaceVariantId && existingImported.length >= 1
          ? 'multi_part'
          : 'single';
      const effectiveMultiPart = isMultiSourceMode(resolvedFileMode) || isAssemblyApprovalRequired(draft);

      let fileName = 'variant_audio.wav';
      let label =
        replaceVariantId && draft.variants?.[replaceVariantId]
          ? draft.variants[replaceVariantId].label
          : effectiveMultiPart
          ? resolvedFileMode === 'medley'
            ? `Song ${existingImported.length + 1}`
            : `Part ${partIndexToLetter(existingImported.length)}`
          : `Variant ${Object.keys(draft.variants).length + 1}`;
      const extFromMime = contentType.includes('mpeg') || contentType.includes('mp3') ? 'mp3' : 'wav';
      const targetFileName = `${variantId}_audio.${extFromMime}`;
      const filePath = path.join(audioDir, targetFileName);

      const labelHeader = request.headers.get('x-label');
      if (labelHeader) label = decodeURIComponent(labelHeader);
      const fileNameHeader = request.headers.get('x-file-name');
      if (fileNameHeader) fileName = decodeURIComponent(fileNameHeader);

      if (contentType.includes('multipart/form-data')) {
        const formData = await request.formData();
        const file = formData.get('file') as File | null;
        if (!file) {
          return NextResponse.json(
            { error: 'No audio file provided', code: 'AUDIO_SOURCE_UNAVAILABLE' },
            { status: 400 }
          );
        }
        fileName = file.name;
        if (formData.get('label')) label = String(formData.get('label')).trim();
        const writeStream = fs.createWriteStream(filePath);
        const { pipeline: streamPipeline } = await import('node:stream/promises');
        const { Readable } = await import('node:stream');
        await streamPipeline(Readable.fromWeb(file.stream() as any), writeStream);
      } else if (request.body) {
        const writeStream = fs.createWriteStream(filePath);
        const { pipeline: streamPipeline } = await import('node:stream/promises');
        const { Readable } = await import('node:stream');
        await streamPipeline(Readable.fromWeb(request.body as any), writeStream);
      }

      if (!fs.existsSync(filePath) || fs.statSync(filePath).size === 0) {
        return NextResponse.json(
          { error: 'Empty audio file received', code: 'AUDIO_SOURCE_UNAVAILABLE' },
          { status: 400 }
        );
      }

      const ext = path.extname(fileName).toLowerCase().replace('.', '') || extFromMime;

      let durationSeconds = 30.0;
      let sampleRate = 48000;
      let channels = 2;
      let bitDepth = 16;

      if (ext === 'wav') {
        try {
          const buffer = fs.readFileSync(filePath);
          const meta = readWavHeader(buffer);
          durationSeconds = meta.durationSeconds;
          sampleRate = meta.sampleRate;
          channels = meta.channels;
          bitDepth = meta.bitsPerSample || 16;
        } catch {}
      }

      try {
        const probed = await probeAudioFile(filePath);
        if (probed && probed.durationSeconds > 0) {
          durationSeconds = Math.round(probed.durationSeconds * 100) / 100;
          sampleRate = probed.sampleRate || sampleRate;
          channels = probed.channels || channels;
          bitDepth = probed.bitDepth || bitDepth;
        }
      } catch {}

      const targetFileVarId =
        replaceVariantId && draft.variants?.[replaceVariantId] ? replaceVariantId : variantId;
      const variant: VariantSource = {
        variantId: targetFileVarId,
        label,
        role: effectiveMultiPart && existingImported.length >= 1 ? 'extension' : 'primary',
        partOrder:
          replaceVariantId && draft.variants?.[replaceVariantId]
            ? draft.variants[replaceVariantId].partOrder
            : existingImported.length + 1,
        sourceType: 'audio_upload',
        fileName,
        filePath,
        format: ext as any,
        durationSeconds,
        sampleRate,
        bitDepth,
        channels,
        sha256: computeFileSha256(filePath),
        importedAt: new Date().toISOString(),
      };
      const probedSilence = probeWavSilenceBounds(variant);
      if (probedSilence) {
        variant.silenceBounds = {
          leadingSilenceEndSeconds: probedSilence.leadingSilenceEndSeconds,
          trailingSilenceStartSeconds: probedSilence.trailingSilenceStartSeconds,
          headRmsDb: probedSilence.headRmsDb,
          tailRmsDb: probedSilence.tailRmsDb,
          integratedRmsDb: probedSilence.integratedRmsDb,
          peakDb: probedSilence.peakDb,
          estimatedBpm: probedSilence.estimatedBpm,
          estimatedKey: probedSilence.estimatedKey,
        };
      }

      if (effectiveMultiPart || replaceVariantId) {
        const { draft: updated } = pipelineDraftStorage.mutateDraftSync(draftId, (latest) => {
          if (latest.masterTimeline?.lines?.length) {
            anchorTimelineToSourceVariants(latest, {
              autoLockVerifiedLines: true,
              snapshotLabel: replaceVariantId
                ? `Before replacing ${variant.label}`
                : `Before uploading ${variant.label}`,
            });
            (latest as any).lastVerifiedMasterTimeline = structuredClone(latest.masterTimeline);
          }
          const prevReplacedVariant = replaceVariantId ? latest.variants[targetFileVarId] : undefined;
          if (prevReplacedVariant && !variant.rawAlignment && prevReplacedVariant.rawAlignment) {
            variant.rawAlignment = structuredClone(prevReplacedVariant.rawAlignment);
          }
          if (prevReplacedVariant && variant.partOrder === undefined) {
            variant.partOrder = prevReplacedVariant.partOrder;
          }
          if (prevReplacedVariant && !variant.role) {
            variant.role = prevReplacedVariant.role;
          }
          latest.variants[targetFileVarId] = variant;
          if (effectiveMultiPart) latest.compositionMode = resolvedFileMode;
          const allImported = getImportedAudioVariants(latest);
          if (effectiveMultiPart) {
            latest.expectedPartCount = Math.max(latest.expectedPartCount || 2, allImported.length);
          }

          if (resolvedFileMode === 'multi_part' && !replaceVariantId) {
            latest.excludedCanonicalVocalIndices = undefined;
          }
          const clampedFileTrimIn = Math.min(
            headerTrimInSec,
            Math.max(0, variant.durationSeconds - 0.5)
          );
          const nonReferenceSegments = latest.assembly.segments.filter(
            (s) => latest.variants[s.sourceVariantId]?.sourceType === 'audio_upload'
          );
          const prevVarDur = Number(prevReplacedVariant?.durationSeconds || 0);
          const nextSegments = replaceVariantId
            ? nonReferenceSegments.map((s) => {
                if (s.sourceVariantId !== targetFileVarId) return s;
                const nextIn = Math.min(s.sourceInSeconds, Math.max(0, variant.durationSeconds - 0.1));
                const hadCustomOutTrim = prevVarDur > 0 && s.sourceOutSeconds < prevVarDur - 0.05;
                const nextOut = hadCustomOutTrim
                  ? Math.min(variant.durationSeconds, Math.max(nextIn + 0.1, s.sourceOutSeconds))
                  : variant.durationSeconds;
                return {
                  ...s,
                  sourceInSeconds: nextIn,
                  sourceOutSeconds: nextOut,
                };
              })
            : resolvedFileMode === 'composite' && nonReferenceSegments.length > 0
            ? nonReferenceSegments
            : [
                ...nonReferenceSegments,
                {
                  segmentId: `seg_part_${partIndexToLetter(nonReferenceSegments.length).toLowerCase()}_${targetFileVarId}`,
                  label:
                    resolvedFileMode === 'medley'
                      ? variant.label
                      : `Part ${partIndexToLetter(nonReferenceSegments.length)}`,
                  sectionRole:
                    resolvedFileMode === 'medley'
                      ? ('medley_chapter' as const)
                      : ('full_part' as const),
                  ...(resolvedFileMode === 'medley'
                    ? { medleyChapter: { songTitle: variant.label, sourceProvenance: fileName } }
                    : {}),
                  sourceVariantId: targetFileVarId,
                  sourceInSeconds: Number(clampedFileTrimIn.toFixed(3)),
                  sourceOutSeconds: variant.durationSeconds,
                  destinationStartSeconds: 0,
                  transition:
                    nonReferenceSegments.length > 0 && headerOverlapSec >= 0.05
                      ? { type: 'crossfade' as const, durationSeconds: Number(headerOverlapSec.toFixed(3)) }
                      : { type: 'cut' as const },
                  trackType: 'full_mix' as const,
                  enabled: true,
                },
              ];
          const math = computeAssemblyTimelineMath(nextSegments, latest.variants);
          latest.assembly = {
            ...latest.assembly,
            version: latest.currentRevision,
            updatedAt: new Date().toISOString(),
            segments: math.normalizedSegments,
            previewAudio: null,
          };
          if (!latest.activeVariantId || latest.variants[latest.activeVariantId]?.sourceType === 'suno_url') {
            latest.activeVariantId = allImported[0]?.variantId || targetFileVarId;
          }
          if (effectiveMultiPart) {
            latest.assemblyApproval = { status: 'pending', continuityReviewed: false };
          }
          latest.masterAudio = null;
          latest.masterTimeline = null;
          latest.downstreamStatus.timestampsValid = false;
          latest.downstreamStatus.subtitlesValid = false;
          latest.downstreamStatus.videoValid = false;
          latest.downstreamStatus.approvalStatus = 'assembly_pending_review';
          if (latest.video) latest.video.status = 'PENDING';
        });
        return NextResponse.json({
          success: true,
          variant,
          needsMasterRender: !effectiveMultiPart,
          handoff: {
            state: 'imported_only',
            compositionMode: resolvedFileMode,
            assemblyApprovalRequired: effectiveMultiPart,
          },
          draft: updated,
        });
      }

      const updated = pipelineDraftStorage.addVariant(draftId, variant);
      selectRecordingForReferenceAssembly(updated, variant);
      if (
        headerImportOnly ||
        updated.activeVariantId !== variant.variantId ||
        !updated.assembly.segments.some(
          (segment) => segment.enabled && segment.sourceVariantId === variant.variantId
        )
      ) {
        return NextResponse.json({
          success: true,
          variant,
          needsMasterRender: false,
          handoff: headerImportOnly ? { state: 'imported_only' } : undefined,
          draft: updated,
        });
      }
      updated.masterAudio = null;
      updated.masterTimeline = null;
      updated.downstreamStatus.timestampsValid = false;
      updated.downstreamStatus.subtitlesValid = false;
      updated.downstreamStatus.videoValid = false;
      updated.downstreamStatus.approvalStatus = 'assembly_pending_review';
      if (updated.video) updated.video.status = 'PENDING';
      pipelineDraftStorage.saveDraft(updated);
      return NextResponse.json({ success: true, variant, needsMasterRender: true, draft: updated });
    }

    return NextResponse.json({ error: 'Unsupported Content-Type', code: 'AUDIO_SOURCE_UNAVAILABLE' }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json({ error: err.message, code: 'DRAFT_STORAGE_UNAVAILABLE' }, { status: 500 });
  }
}
