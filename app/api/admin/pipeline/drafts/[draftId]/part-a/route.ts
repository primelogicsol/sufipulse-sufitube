import { NextRequest, NextResponse } from 'next/server';
import path from 'node:path';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { requireAdmin } from '@/server/middleware/authenticate';
import { pipelineDraftStorage, isValidDraftId, getDraftDir } from '@/server/storage/pipeline-draft-storage';
import { probeMediaFile, getFfmpegPath } from '@/server/services/video-renderer';
import { applySelectiveInvalidationToDraft } from '@/lib/hybrid-studio-dependencies';

export const dynamic = 'force-dynamic';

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
    if (!draft) {
      return NextResponse.json({ error: 'Draft not found' }, { status: 404 });
    }

    const videoDir = path.join(getDraftDir(draftId), 'video');
    fs.mkdirSync(videoDir, { recursive: true });

    if (!draft.video) {
      draft.video = {
        status: 'PENDING',
        renderedAt: new Date().toISOString(),
        formats: {},
      };
    }

    const contentType = request.headers.get('content-type') || '';
    const { searchParams } = new URL(request.url);
    const isThumbnailUpload =
      request.headers.get('x-thumbnail-upload') === 'true' ||
      searchParams.get('asset') === 'thumbnail';

    // ─── 1. DEDICATED PART A UPLOAD (Image Cover or Video Opener) ──────────────
    if (isThumbnailUpload) {
      const requestedName = decodeURIComponent(request.headers.get('x-file-name') || 'opener.jpg');
      const requestedExt = path.extname(requestedName).toLowerCase();
      const isVideo = ['.mp4', '.mov', '.webm', '.mkv'].includes(requestedExt);
      const safeExt = isVideo
        ? requestedExt
        : (['.jpg', '.jpeg', '.png', '.webp'].includes(requestedExt) ? requestedExt : '.jpg');
      const targetFileName = isVideo ? `part_a_video_${Date.now()}${safeExt}` : `thumbnail_${Date.now()}${safeExt}`;
      const targetFilePath = path.join(videoDir, targetFileName);

      if (contentType.includes('multipart/form-data')) {
        const formData = await request.formData();
        const file = formData.get('file') as File | null;
        if (!file) return NextResponse.json({ error: 'No media file provided' }, { status: 400 });
        const writeStream = fs.createWriteStream(targetFilePath);
        await pipeline(Readable.fromWeb(file.stream() as any), writeStream);
      } else if (request.body) {
        const writeStream = fs.createWriteStream(targetFilePath);
        await pipeline(Readable.fromWeb(request.body as any), writeStream);
      }

      if (!fs.existsSync(targetFilePath) || fs.statSync(targetFilePath).size === 0) {
        return NextResponse.json({ error: 'Empty media file received' }, { status: 400 });
      }

      let thumbFilePath: string = targetFilePath;
      let durationSeconds = 5.0;
      let width: number | undefined;
      let height: number | undefined;
      let hasAudio = false;

      if (isVideo) {
        // Probe video for duration, dimensions, and audio stream
        try {
          const probe = await probeMediaFile(targetFilePath);
          if (probe.isValid) {
            durationSeconds = probe.durationSeconds > 0 ? probe.durationSeconds : 5.0;
            width = probe.width;
            height = probe.height;
            hasAudio = probe.hasAudio;
          }
        } catch (e) {
          console.warn('[part-a] Probe error:', e);
        }

        // Extract frame at t=0 as canonical YouTube thumbnail
        const extractedThumbName = `thumbnail_${Date.now()}.jpg`;
        const extractedThumbPath = path.join(videoDir, extractedThumbName);
        const canonicalThumb = path.join(videoDir, 'thumbnail.jpg');
        try {
          const ffBin = getFfmpegPath();
          const proc = spawn(ffBin, [
            '-ss', '0',
            '-i', targetFilePath,
            '-vframes', '1',
            '-q:v', '2',
            '-y',
            extractedThumbPath,
          ]);
          await new Promise<void>((resolve) => {
            proc.on('close', () => resolve());
            proc.on('error', () => resolve());
          });
          if (fs.existsSync(extractedThumbPath) && fs.statSync(extractedThumbPath).size > 0) {
            thumbFilePath = extractedThumbPath;
            try { fs.copyFileSync(extractedThumbPath, canonicalThumb); } catch {}
          }
        } catch (thumbErr) {
          console.warn('[part-a] Thumbnail extraction warning:', thumbErr);
        }
      } else {
        const canonicalThumb = path.join(videoDir, `thumbnail${safeExt}`);
        try { fs.copyFileSync(targetFilePath, canonicalThumb); } catch {}
      }

      if (!draft.video.partA) {
        draft.video.partA = {
          enabled: true,
          durationSeconds: isVideo ? durationSeconds : 5.0,
          sourceType: isVideo ? 'uploaded_video' : 'uploaded_image',
          audioPolicy: isVideo && hasAudio ? 'preserve_part_a_audio' : 'suno_starts_at_part_b',
          canvaDesignId: 'DAHa7St5CYs',
          canvaUrl: 'https://canva.link/ezqj8ymddv6yl2d',
          title: 'Part A Opener',
        };
      }
      const partA = draft.video.partA!;
      partA.thumbnailPath = thumbFilePath;
      partA.thumbnailMode = isVideo ? 'first_frame' : 'custom_upload';
      partA.sourceType = isVideo ? 'uploaded_video' : 'uploaded_image';
      partA.mediaType = isVideo ? 'video' : 'image';
      partA.filePath = targetFilePath;
      partA.fileName = requestedName;
      // If video, default duration to probed video duration (up to 60s max) or preserve existing duration
      partA.durationSeconds = isVideo ? Math.min(60, Math.max(1, durationSeconds)) : (partA.durationSeconds || 5.0);
      partA.width = width || partA.width || 1920;
      partA.height = height || partA.height || 1080;
      partA.hasAudio = hasAudio;
      if (isVideo && hasAudio && (!partA.audioPolicy || partA.audioPolicy === 'suno_starts_at_part_b')) {
        partA.audioPolicy = 'preserve_part_a_audio';
      }
      partA.validationStatus = 'VALID';
      partA.uploadedAt = new Date().toISOString();

      const nextPartA = { ...partA };
      const { draft: fresh } = await pipelineDraftStorage.updateDraftAtomically(draftId, (latest) => {
        if (!latest.video) latest.video = { status: 'PENDING', renderedAt: new Date().toISOString(), formats: {} } as any;
        latest.video!.partA = { ...(latest.video!.partA || {}), ...nextPartA };
        applySelectiveInvalidationToDraft(latest);
      });
      return NextResponse.json({ success: true, partA: fresh.video?.partA, draft: fresh });
    }

    // ─── 2. JSON SETTINGS & ACTIONS (Playback mode, Frame extraction) ───────────
    if (contentType.includes('application/json')) {
      const body = await request.json();

      if (!draft.video.partA) {
        draft.video.partA = {
          enabled: true,
          durationSeconds: 5.0,
          sourceType: 'uploaded_image',
          audioPolicy: 'suno_starts_at_part_b',
          canvaDesignId: 'DAHa7St5CYs',
          canvaUrl: 'https://canva.link/ezqj8ymddv6yl2d',
          title: 'Part A Background Theme',
        };
      }
      const partA = draft.video.partA!;

      // Action: Extract specific frame from existing video as thumbnail
      if (body.action === 'extract_thumbnail_frame' && partA.filePath) {
        const timestamp = typeof body.timestampSeconds === 'number' ? Math.max(0, body.timestampSeconds) : 0;
        const thumbFileName = `thumbnail_frame_${Date.now()}.jpg`;
        const thumbFilePath = path.join(videoDir, thumbFileName);
        const canonicalThumb = path.join(videoDir, 'thumbnail.jpg');

        const ffBin = getFfmpegPath();
        const proc = spawn(ffBin, [
          '-ss', String(timestamp),
          '-i', partA.filePath,
          '-vframes', '1',
          '-q:v', '2',
          '-y',
          thumbFilePath,
        ]);

        await new Promise<void>((resolve, reject) => {
          proc.on('close', (code) => {
            if (code === 0) resolve();
            else reject(new Error(`FFmpeg exited with code ${code}`));
          });
          proc.on('error', reject);
        });

        if (fs.existsSync(thumbFilePath)) {
          try { fs.copyFileSync(thumbFilePath, canonicalThumb); } catch {}
          partA.thumbnailPath = thumbFilePath;
          partA.thumbnailMode = timestamp === 0 ? 'first_frame' : 'custom_frame';
          partA.thumbnailTimestampSeconds = timestamp;
        }

        const nextPartA = { ...partA };
        const { draft: fresh } = await pipelineDraftStorage.updateDraftAtomically(draftId, (latest) => {
          if (!latest.video) latest.video = { status: 'PENDING', renderedAt: new Date().toISOString(), formats: {} } as any;
          latest.video!.partA = { ...(latest.video!.partA || {}), ...nextPartA };
          applySelectiveInvalidationToDraft(latest);
        });
        return NextResponse.json({ success: true, partA: fresh.video?.partA, draft: fresh });
      }

      // Update Playback Mode, Duration and Settings
      if (typeof body.durationSeconds === 'number') partA.durationSeconds = body.durationSeconds;
      if (body.audioPolicy) partA.audioPolicy = body.audioPolicy;
      if (body.playbackMode) partA.playbackMode = body.playbackMode;
      if (typeof body.loopStartSeconds === 'number') partA.loopStartSeconds = body.loopStartSeconds;
      if (typeof body.loopEndSeconds === 'number') partA.loopEndSeconds = body.loopEndSeconds;
      if (body.canvaDesignId) partA.canvaDesignId = body.canvaDesignId;
      if (body.canvaUrl) partA.canvaUrl = body.canvaUrl;
      if (body.title) partA.title = body.title;

      // Always maintain dynamic duration matching with Master Audio
      partA.playbackDurationSeconds = draft.masterAudio?.durationSeconds || partA.playbackDurationSeconds || 285.2;

      const nextPartA = { ...partA };
      const { draft: fresh } = await pipelineDraftStorage.updateDraftAtomically(draftId, (latest) => {
        if (!latest.video) latest.video = { status: 'PENDING', renderedAt: new Date().toISOString(), formats: {} } as any;
        latest.video!.partA = { ...(latest.video!.partA || {}), ...nextPartA };
        applySelectiveInvalidationToDraft(latest);
      });
      return NextResponse.json({ success: true, partA: fresh.video?.partA, draft: fresh });
    }

    // ─── 3. BACKGROUND MEDIA UPLOAD (Direct Stream or Multipart) ───────────────
    if (
      contentType.includes('application/octet-stream') ||
      contentType.includes('image/') ||
      contentType.includes('video/') ||
      contentType.includes('multipart/form-data')
    ) {
      let fileName = 'part_a_theme.mp4';
      let canvaDesignId = 'DAHa7St5CYs';
      let canvaUrl = 'https://canva.link/ezqj8ymddv6yl2d';
      let title = 'Part A Background Theme';

      const fileNameHeader = request.headers.get('x-file-name');
      if (fileNameHeader) fileName = decodeURIComponent(fileNameHeader);
      if (request.headers.get('x-canva-design-id')) canvaDesignId = request.headers.get('x-canva-design-id')!;
      if (request.headers.get('x-canva-url')) canvaUrl = decodeURIComponent(request.headers.get('x-canva-url')!);
      if (request.headers.get('x-title')) title = decodeURIComponent(request.headers.get('x-title')!);

      const ext = path.extname(fileName) || '.mp4';
      const targetFileName = `part_a_theme_${Date.now()}${ext}`;
      const targetPath = path.join(videoDir, targetFileName);

      if (contentType.includes('multipart/form-data')) {
        const formData = await request.formData();
        const file = formData.get('file') as File | null;
        if (!file) return NextResponse.json({ error: 'No media file provided' }, { status: 400 });
        fileName = file.name;
        const writeStream = fs.createWriteStream(targetPath);
        await pipeline(Readable.fromWeb(file.stream() as any), writeStream);
        if (formData.get('canvaDesignId')) canvaDesignId = String(formData.get('canvaDesignId'));
        if (formData.get('canvaUrl')) canvaUrl = String(formData.get('canvaUrl'));
        if (formData.get('title')) title = String(formData.get('title'));
      } else if (request.body) {
        const writeStream = fs.createWriteStream(targetPath);
        await pipeline(Readable.fromWeb(request.body as any), writeStream);
      }

      if (!fs.existsSync(targetPath) || fs.statSync(targetPath).size === 0) {
        return NextResponse.json({ error: 'Empty media file received' }, { status: 400 });
      }

      let mediaType: 'image' | 'video' = 'image';
      let durationSeconds: number | undefined = undefined;
      let width: number | undefined = undefined;
      let height: number | undefined = undefined;
      let thumbnailPath: string | undefined = undefined;

      const isVideoFile = ext.toLowerCase() === '.mp4' || ext.toLowerCase() === '.mov' || ext.toLowerCase() === '.webm' || contentType.includes('video/');

      if (isVideoFile) {
        mediaType = 'video';
        try {
          const probe = await probeMediaFile(targetPath);
          if (probe.isValid) {
            durationSeconds = probe.durationSeconds;
            width = probe.width;
            height = probe.height;
          }
        } catch (probeErr) {
          console.warn('[part-a] Video probe warning:', probeErr);
        }

        // Extract initial frame (t=0) as default thumbnail
        const thumbFileName = `thumbnail_${Date.now()}.jpg`;
        const thumbFilePath = path.join(videoDir, thumbFileName);
        const canonicalThumb = path.join(videoDir, 'thumbnail.jpg');
        try {
          const ffBin = getFfmpegPath();
          const proc = spawn(ffBin, [
            '-ss', '0',
            '-i', targetPath,
            '-vframes', '1',
            '-q:v', '2',
            '-y',
            thumbFilePath,
          ]);
          await new Promise<void>((resolve) => {
            proc.on('close', () => resolve());
            proc.on('error', () => resolve());
          });
          if (fs.existsSync(thumbFilePath) && fs.statSync(thumbFilePath).size > 0) {
            thumbnailPath = thumbFilePath;
            try { fs.copyFileSync(thumbFilePath, canonicalThumb); } catch {}
          }
        } catch (thumbErr) {
          console.warn('[part-a] Thumbnail extraction warning:', thumbErr);
        }
      }

      // Dynamic duration matching: Part A playback duration matches Master Audio duration
      const playbackDurationSeconds = draft.masterAudio?.durationSeconds || 285.2;

      draft.video.partA = {
        enabled: true,
        sourceType: mediaType === 'video' ? 'video_frame' : 'uploaded_image',
        audioPolicy: 'suno_starts_at_part_b',
        canvaDesignId,
        canvaUrl,
        title,
        mediaType,
        filePath: targetPath,
        fileName,
        thumbnailPath: thumbnailPath || draft.video.partA?.thumbnailPath,
        durationSeconds: durationSeconds || 4.0, // Source Canva duration
        playbackDurationSeconds, // Dynamic extended duration matching song
        playbackMode: draft.video.partA?.playbackMode || 'seamless_loop',
        thumbnailMode: draft.video.partA?.thumbnailMode || 'first_frame',
        width: width || 1920,
        height: height || 1080,
        validationStatus: 'VALID',
        uploadedAt: new Date().toISOString(),
      };

      const nextPartA = draft.video.partA;
      const { draft: fresh } = await pipelineDraftStorage.updateDraftAtomically(draftId, (latest) => {
        if (!latest.video) latest.video = { status: 'PENDING', renderedAt: new Date().toISOString(), formats: {} } as any;
        latest.video!.partA = nextPartA;
        applySelectiveInvalidationToDraft(latest);
      });
      return NextResponse.json({ success: true, partA: fresh.video?.partA, draft: fresh });
    }

    return NextResponse.json({ error: 'Unsupported Content-Type' }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
