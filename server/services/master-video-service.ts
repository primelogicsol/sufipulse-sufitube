import 'server-only';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import fs from 'node:fs';
import { pipelineDraftStorage, getDraftDir } from '@/server/storage/pipeline-draft-storage';
import type { PipelineDraft } from '@/server/types/pipeline-draft';
import { hasChangingVideoFrames } from '@/server/services/video-motion-validator';
import {
  render1080pMusicVideo,
  getFfmpegPath,
  probeMediaFile,
  type VideoRenderProgressEvent,
} from '@/server/services/video-renderer';
import { applyDefaultVideoParts } from '@/server/services/default-video-parts';
import { generateMultilingualPackage } from '@/server/services/multilingual-pipeline';
import { hydrateDraftMultilingualLines } from '@/server/services/auto-translation-service';
import { exportAllSubtitles, type CaptionRenderMode } from '@/server/services/subtitle-generator';
import { validateDraftVocalSynchronization, type MasterFormatKey } from '@/lib/hybrid-studio-integrity';
import { computeDraftDependencyFingerprints } from '@/lib/hybrid-studio-dependencies';

export class MasterVideoError extends Error {
  constructor(message: string, public status = 422, public code?: string) {
    super(message);
  }
}

export interface MasterVideoParams {
  format?: 'lyric_master' | 'clean_cinematic' | string;
  orientation?: 'landscape' | 'portrait' | string;
  partAEnabled?: boolean;
  partADurationSeconds?: number;
  partBPlaybackMode?: string;
  partCEnabled?: boolean;
  partCAudioMode?: string;
  onProgress?: (event: VideoRenderProgressEvent) => void;
  simulateHardwareEncoderFailure?: boolean;
  simulateStreamCopyFailure?: boolean;
  forceFullRenderFallback?: boolean;
}

/**
 * Render one delivery master (Part A + Part B + Part C) for a draft and record it.
 * Shared by the render-video API route and the automated production chain.
 */
export async function renderMasterVideoForDraft(draftId: string, body: MasterVideoParams = {}) {
  const loaded = pipelineDraftStorage.getDraft(draftId);
  if (!loaded) throw new MasterVideoError('Draft not found', 404);
  let draft: PipelineDraft = loaded;
  if (applyDefaultVideoParts(draft)) {
    draft = pipelineDraftStorage.mutateDraftSync(draftId, (latest) => {
      applyDefaultVideoParts(latest);
    }).draft;
  }

  if (!draft.masterAudio || !fs.existsSync(draft.masterAudio.filePath)) {
    throw new MasterVideoError('A real, readable master WAV is required before video rendering.');
  }
  const masterAudio = draft.masterAudio;
  if (!draft.masterTimeline?.lines?.some((line) => !line.isProductionDirection && line.text?.trim())) {
    throw new MasterVideoError('Phase 2 has no timed vocal lines. Generate and review actual caption timing before rendering.');
  }
  if (!draft.downstreamStatus.timestampsValid || !draft.downstreamStatus.subtitlesValid) {
    throw new MasterVideoError('Phase 2 timing and subtitle verification must pass before rendering.');
  }
  const alignedTo = (draft.masterTimeline as any)?.alignedToMasterSha256;
  if (alignedTo && alignedTo !== draft.masterAudio.sha256) {
    throw new MasterVideoError('The captions were aligned to a different recording than the current master. Run Auto-Sync again.', 422, 'CAPTIONS_STALE');
  }
  const assemblySources = draft.assembly.segments.filter((s) => s.enabled).map((s) => s.sourceVariantId);
  const selectedSources = assemblySources.length ? assemblySources : [draft.activeVariantId];
  const currentVariants = draft.variants;
  if (selectedSources.some((id) => !currentVariants[id] || currentVariants[id].sourceType === 'suno_url')) {
    throw new MasterVideoError('Suno source audio is not verified. Re-ingest the genuine recording in Phase 1.');
  }

  const format = (body.format === 'clean_cinematic' ? 'clean_cinematic' : 'lyric_master') as 'lyric_master' | 'clean_cinematic';
  const syncValidation = validateDraftVocalSynchronization(draft);
  if (format === 'lyric_master' && (!syncValidation.wordSyncComplete || !syncValidation.shaMatchesAudio)) {
    throw new MasterVideoError(
      `Cannot burn incomplete or unverified captions: ${syncValidation.reason || 'every vocal line requires verified word timestamps.'}`,
      422,
      'CAPTION_ALIGNMENT_MISSING'
    );
  }
  const orientation = (body.orientation === 'portrait' ? 'portrait' : 'landscape') as 'landscape' | 'portrait';

  const draftRoot = getDraftDir(draftId);
  const videoDir = path.join(draftRoot, 'video');
  fs.mkdirSync(videoDir, { recursive: true });
  const key = `${format}_${orientation}`;
  const outputPath = path.join(videoDir, `video_${format}_${orientation}_rev${draft.currentRevision}.mp4`);
  const subDir = path.join(draftRoot, 'subtitles');
  // Production Validation Gate: recompile progressive captions using the draft's active mode
  // and block Lyric Master rendering if any mandatory integrity check fails.
  if (format === 'lyric_master') {
    if (!syncValidation.multilingualComplete) {
      await hydrateDraftMultilingualLines(draft);
      const hydratedCache = (draft as any).multilingualCache;
      const hydratedLines = draft.masterTimeline!.lines;
      draft = (
        await pipelineDraftStorage.updateDraftAtomically(draftId, (latest) => {
          (latest as any).multilingualCache = {
            ...((latest as any).multilingualCache || {}),
            ...(hydratedCache || {}),
          };
          if (latest.masterTimeline?.lines?.length === hydratedLines.length) {
            hydratedLines.forEach((hl, i) => {
              const target = latest.masterTimeline!.lines[i];
              if (!target) return;
              target.urduNastaliq = target.urduNastaliq || hl.urduNastaliq;
              target.romanUrdu = target.romanUrdu || hl.romanUrdu;
              target.devanagariUrdu = target.devanagariUrdu || hl.devanagariUrdu;
              target.englishTranslation = target.englishTranslation || hl.englishTranslation;
            });
          }
        })
      ).draft;
    }
    const captionMode = (((draft.video as any)?.captionMode) || 'progressive_word') as CaptionRenderMode;
    const styleOverrides = (draft.video as any)?.captionStyleOverrides;
    const pkg = generateMultilingualPackage(
      structuredClone(draft.masterTimeline!),
      draft.canonicalLyrics?.text,
      draft.primaryLanguage,
      (draft as any).multilingualCache
    );
    const exported = exportAllSubtitles(pkg, subDir, { captionMode, styleOverrides });
    const report = orientation === 'portrait' ? exported.__validation?.portrait : exported.__validation?.landscape;
    if (report && !report.passed) {
      const pixelCollisions = report.pixelPreflight?.pixelCollisionFrames ?? 0;
      const unreadable = report.unreadableFitCount ?? 0;
      throw new MasterVideoError(
        `SCRS v1.5 Caption Integrity Gate blocked ${key}: pixelCollisions=${pixelCollisions}, unreadableFit=${unreadable}, premature=${report.prematureWords}, overflow=${report.overflowCount}, verticalOverlap=${report.verticalOverlapCount}, scriptLeaks=${report.scriptLeakCount}. ${report.issues.slice(0, 3).join('; ')}`,
        422,
        'CAPTION_VALIDATION_FAILED'
      );
    }
  }
  const portraitSub = path.join(subDir, 'master_dual_urdu_english_portrait.ass');
  const defaultSub = path.join(subDir, 'master_dual_urdu_english.ass');
  const subPath = orientation === 'portrait' && fs.existsSync(portraitSub) ? portraitSub : defaultSub;

  const partAPath = draft.video?.partA?.filePath || draft.video?.partA?.thumbnailPath;
  const isPartAVideo = draft.video?.partA?.mediaType === 'video' ||
    ['.mp4', '.mov', '.webm', '.mkv'].some(ext => (partAPath || '').toLowerCase().endsWith(ext));

  const partAConfig = {
    enabled: body.partAEnabled !== false && draft.video?.partA?.enabled !== false,
    durationSeconds: Number(body.partADurationSeconds || draft.video?.partA?.durationSeconds || 5.0),
    imagePath: partAPath,
    mediaPath: partAPath,
    mediaType: (isPartAVideo ? 'video' : 'image') as 'video' | 'image',
    hasAudio: Boolean(draft.video?.partA?.hasAudio),
    audioPolicy: (draft.video?.partA?.audioPolicy || (isPartAVideo && draft.video?.partA?.hasAudio ? 'preserve_part_a_audio' : 'suno_starts_at_part_b')) as any,
  };

  const songVisualCandidate = draft.video?.partB?.filePath;
  if (!songVisualCandidate || !fs.existsSync(songVisualCandidate)) {
    throw new MasterVideoError('SOURCE VIDEO UNAVAILABLE: RECONNECT OR REPLACE PART B BACKGROUND. Silent fallbacks are disabled.', 422, 'MISSING_PART_B_SOURCE');
  }
  if (!(await hasChangingVideoFrames(songVisualCandidate, 0.5))) {
    throw new MasterVideoError('Part B source is frozen or cannot be decoded as dynamic video. Attach the real Canva 4-second background loop.', 422, 'STATIC_PART_B_SOURCE');
  }
  if (!partAConfig.imagePath || !fs.existsSync(partAConfig.imagePath)) {
    throw new MasterVideoError('The selected thumbnail file is missing. Save or upload the real Part A artwork first.', 422, 'MISSING_PART_A_THUMBNAIL');
  }
  const partBConfig = {
    videoPath: songVisualCandidate,
    audioPath: masterAudio.filePath,
    durationSeconds: masterAudio.durationSeconds || 285.16,
    subtitlesPath: format === 'lyric_master' ? subPath : undefined,
    playbackMode: (body.partBPlaybackMode || draft.video?.partB?.playbackMode || 'seamless_loop') as any,
    sourceDurationSeconds: draft.video?.partB?.sourceDurationSeconds || 4.0,
  };

  const promoCandidate = draft.video?.partC?.filePath;
  if (body.partCEnabled === false || draft.video?.partC?.enabled === false || !promoCandidate || !fs.existsSync(promoCandidate)) {
    throw new MasterVideoError('Part C is required for the final A+B+C master. Attach the genuine Canva promotional video.', 422, 'MISSING_PART_C_SOURCE');
  }
  if (!(await hasChangingVideoFrames(promoCandidate))) {
    throw new MasterVideoError('Part C is frozen, not a genuine multi-scene Canva production. Replace the placeholder MP4.', 422, 'STATIC_PART_C_SOURCE');
  }
  const partCConfig = {
    enabled: true,
    videoPath: promoCandidate,
    durationSeconds: draft.video?.partC?.durationSeconds || 608.0,
    audioMode: (body.partCAudioMode || draft.video?.partC?.audioMode || 'preserve_canva_audio') as any,
  };

  const result = await render1080pMusicVideo({
    draftId,
    outputPath,
    format,
    orientation,
    partA: partAConfig,
    partB: partBConfig,
    partC: partCConfig,
    onProgress: body.onProgress,
    simulateHardwareEncoderFailure: body.simulateHardwareEncoderFailure,
    simulateStreamCopyFailure: body.simulateStreamCopyFailure,
    forceFullRenderFallback: body.forceFullRenderFallback,
  } as any);

  // Lightweight Part B stream preview: reuse the exact rendered Part B segment when available (0ms spawn).
  const partBPreview = path.join(videoDir, 'part_b_' + result.sha256 + '.mp4');
  try {
    if (result.partBSegmentPath && fs.existsSync(result.partBSegmentPath)) {
      fs.copyFileSync(result.partBSegmentPath, partBPreview);
    } else {
      await promisify(execFile)(getFfmpegPath(), [
        '-hide_banner', '-loglevel', 'error', '-y',
        '-ss', String(result.partASeconds || 0), '-i', result.outputPath,
        '-t', String(result.partBSeconds || 285.16), '-c', 'copy', '-movflags', '+faststart', partBPreview,
      ], { timeout: 60_000 });
    }
  } catch {}

  // Verify the file we just made before recording it as READY.
  const probe = await probeMediaFile(result.outputPath);
  const expected = Math.round(((result.partASeconds || 0) + (result.partBSeconds || 0) + (result.partCSeconds || 0)) * 100) / 100;
  const problems: string[] = [];
  if (!probe.isValid || !probe.hasVideo) problems.push('output has no decodable video');
  if (!probe.hasAudio) problems.push('output has no audio');
  if (probe.width && probe.width !== result.width) problems.push(`width ${probe.width} != ${result.width}`);
  if (probe.height && probe.height !== result.height) problems.push(`height ${probe.height} != ${result.height}`);
  if (probe.durationSeconds && Math.abs(probe.durationSeconds - expected) > 1.5) {
    problems.push(`duration ${probe.durationSeconds}s differs from expected ${expected}s`);
  }
  if (problems.length) throw new MasterVideoError(`Rendered ${key} failed verification: ${problems.join('; ')}`, 500, 'RENDER_VERIFICATION_FAILED');

  const nowIso = new Date().toISOString();
  const baseFormatInfo = {
    format: key,
    outputPath: result.outputPath,
    sha256: result.sha256,
    durationSeconds: result.durationSeconds,
    hasBurnedSubtitles: format === 'lyric_master',
    partASeconds: result.partASeconds,
    partBSeconds: result.partBSeconds,
    partCSeconds: result.partCSeconds,
    width: result.width,
    height: result.height,
    verified: true,
    renderedAt: nowIso,
    subtitlesStale: false,
    dependencyStale: false,
    assemblyMethod: result.assemblyMethod || 'segment_stream_copy',
    encoderUsed: result.encoderShortLabel || result.encoderUsed || 'CPU libx264',
    cacheHits: result.cacheHits ?? 0,
    cacheMisses: result.cacheMisses ?? 0,
  };
  if (orientation === 'landscape') {
    const flat = path.join(videoDir, `${format}.mp4`);
    if (outputPath !== flat) { try { fs.copyFileSync(outputPath, flat); } catch {} }
  } else {
    const flat = path.join(videoDir, `${format}_portrait.mp4`);
    if (outputPath !== flat) { try { fs.copyFileSync(outputPath, flat); } catch {} }
  }

  const { draft: fresh } = await pipelineDraftStorage.updateDraftAtomically(draftId, (latest) => {
    const fp = computeDraftDependencyFingerprints(latest);
    (latest as any).artifactFingerprints = fp;
    const formatInfo = {
      ...baseFormatInfo,
      dependencyFingerprint: fp.formats[key as MasterFormatKey],
      cleanBaseFingerprint:
        orientation === 'portrait'
          ? fp.formats.clean_cinematic_portrait
          : fp.formats.clean_cinematic_landscape,
    };
    if (!latest.video) latest.video = { status: 'RENDERED', renderedAt: nowIso, formats: {} } as any;
    latest.video!.status = 'RENDERED';
    latest.video!.renderedAt = nowIso;
    latest.video!.activeFormat = format;
    latest.video!.activeOrientation = orientation;
    latest.video!.formats = latest.video!.formats || {};
    latest.video!.formats[key] = formatInfo as any;
    if (orientation === 'landscape') {
      latest.video!.formats[format] = formatInfo as any;
    } else {
      latest.video!.formats[`${format}_portrait`] = formatInfo as any;
    }
    const lyricLandStale = Boolean(latest.video!.formats.lyric_master_landscape?.subtitlesStale);
    const lyricPortStale = Boolean(latest.video!.formats.lyric_master_portrait?.subtitlesStale);
    if (!lyricLandStale && !lyricPortStale) {
      latest.downstreamStatus.videoValid = true;
    }
  });
  return { result, draft: fresh };
}
