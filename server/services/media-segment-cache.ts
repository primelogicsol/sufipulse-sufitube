/**
 * server/services/media-segment-cache.ts
 *
 * SufiPulse Hybrid Studio V1.0 — Work Package 01 & Work Package 02:
 * Persistent Content-Addressed Global Media Cache & Reusable Normalized Segment Builder.
 *
 * Cached Subsystems:
 *  - `part-a`      : Normalized 1080p (1920x1080 / 1080x1920) opener segments per thumbnail/video, duration, audioPolicy & caption hash
 *  - `part-b-base` : Pre-scaled 1080p 30fps CFR base visual loop from 4K Canva source (eliminates 4K decode & scaling per song)
 *  - `part-b`      : Normalized 1080p song segments (reused across assembly retries, thumbnail/promo edits, and Part B previews)
 *  - `part-c`      : Global 1080p promotional video cache (10m08s 19-scene Canva promo pre-rendered ONCE per orientation and reused across ALL songs)
 *
 * Cache Identity Contract (WP01):
 *  Every cache key hashes:
 *    - sourceSha256 (content hash of visual/audio/subtitle inputs)
 *    - resolution & orientation (1920x1080 landscape / 1080x1920 portrait)
 *    - frameRate (30 CFR)
 *    - codec & encoderId (h264 High@L4.1 + active encoder signature for avcC stream-copy compatibility)
 *    - encodingSettings (bf=0, g=60, timescale=15360)
 *    - colorCharacteristics (yuv420p, tv709, setsar=1)
 *    - audioConfig (AAC-LC 320kbps 48000Hz stereo + policy)
 *    - engineVersion (HS-V1.0-SEG-1)
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  type EncoderCandidateSpec,
  type EncoderId,
  type FfmpegProgressSnapshot,
  getMediaCacheRoot,
  getSelectedWorkstationEncoder,
  runFfmpegEncodeWithFallback,
} from './hardware-encoder';
import { probeMediaFile } from './video-renderer';

export const SEGMENT_CACHE_ENGINE_VERSION = 'HS-V1.0-SEG-1';

export type CachedSegmentKind = 'part-a' | 'part-b-base' | 'part-b' | 'part-c';

export interface MediaCacheEntryRecord {
  cacheKey: string;
  kind: CachedSegmentKind;
  filePath: string;
  sha256: string;
  sizeBytes: number;
  durationSeconds: number;
  width: number;
  height: number;
  orientation: 'landscape' | 'portrait';
  encoderId: EncoderId;
  hasBurnedSubtitles: boolean;
  descriptor: Record<string, unknown>;
  createdAt: string;
  lastAccessedAt: string;
  hitCount: number;
}

interface MediaCacheIndexFile {
  schemaVersion: 'HS-V1.0-CACHE-1';
  updatedAt: string;
  fileHashMemo: Record<string, { size: number; mtimeMs: number; sha256: string }>;
  entries: Record<string, MediaCacheEntryRecord>;
}

export interface SegmentBuildResult {
  cacheKey: string;
  kind: CachedSegmentKind;
  filePath: string;
  sha256: string;
  durationSeconds: number;
  width: number;
  height: number;
  cacheHit: boolean;
  baseVisualLoopCacheHit?: boolean;
  encoderUsed: EncoderCandidateSpec;
  fallbackTriggered: boolean;
  fallbackReason?: string;
  encodeSeconds: number;
  averageFps: number;
  processedFrames: number;
}

const inMemoryHashMemo = new Map<string, { size: number; mtimeMs: number; sha256: string }>();

function getIndexFilePath(): string {
  return path.join(getMediaCacheRoot(), 'cache-index.json');
}

function loadCacheIndex(): MediaCacheIndexFile {
  const indexPath = getIndexFilePath();
  if (fs.existsSync(indexPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(indexPath, 'utf8')) as MediaCacheIndexFile;
      if (parsed && parsed.schemaVersion === 'HS-V1.0-CACHE-1' && parsed.entries) {
        parsed.fileHashMemo = parsed.fileHashMemo || {};
        return parsed;
      }
    } catch {}
  }
  return {
    schemaVersion: 'HS-V1.0-CACHE-1',
    updatedAt: new Date().toISOString(),
    fileHashMemo: {},
    entries: {},
  };
}

function saveCacheIndex(index: MediaCacheIndexFile): void {
  const indexPath = getIndexFilePath();
  fs.mkdirSync(path.dirname(indexPath), { recursive: true });
  index.updatedAt = new Date().toISOString();
  const tmp = `${indexPath}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(index, null, 2), 'utf8');
  fs.renameSync(tmp, indexPath);
}

/**
 * Compute file SHA-256 with `(resolvedPath, size, mtimeMs)` memoization so large shared assets
 * (like the 608s Part C MP4) are hashed once and re-verified instantaneously until modified.
 */
export function computeMemoizedFileSha256(filePath: string): string {
  const abs = path.resolve(filePath);
  const stat = fs.statSync(abs);
  const mtimeFloor = Math.floor(stat.mtimeMs);

  const mem = inMemoryHashMemo.get(abs);
  if (mem && mem.size === stat.size && mem.mtimeMs === mtimeFloor) {
    return mem.sha256;
  }

  const index = loadCacheIndex();
  const diskMemo = index.fileHashMemo[abs];
  if (diskMemo && diskMemo.size === stat.size && diskMemo.mtimeMs === mtimeFloor) {
    inMemoryHashMemo.set(abs, diskMemo);
    return diskMemo.sha256;
  }

  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(abs, 'r');
  try {
    const buf = Buffer.allocUnsafe(1024 * 1024);
    let bytesRead = 0;
    while ((bytesRead = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(bytesRead === buf.length ? buf : buf.subarray(0, bytesRead));
    }
  } finally {
    fs.closeSync(fd);
  }
  const sha256 = hash.digest('hex');
  const record = { size: stat.size, mtimeMs: mtimeFloor, sha256 };
  inMemoryHashMemo.set(abs, record);
  index.fileHashMemo[abs] = record;
  try {
    saveCacheIndex(index);
  } catch {}
  return sha256;
}

export function buildContentAddressedCacheKey(descriptor: Record<string, unknown>): string {
  const orderedKeys = Object.keys(descriptor).sort();
  const canonical: Record<string, unknown> = {};
  for (const k of orderedKeys) {
    canonical[k] = descriptor[k];
  }
  return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

function getSegmentOutputPath(kind: CachedSegmentKind, orientation: 'landscape' | 'portrait', cacheKey: string): string {
  return path.join(getMediaCacheRoot(), kind, `${kind}_${orientation}_${cacheKey.slice(0, 24)}.mp4`);
}

function lookupValidCacheHit(
  cacheKey: string,
  expectedKind: CachedSegmentKind,
  expectedWidth: number,
  expectedHeight: number
): MediaCacheEntryRecord | null {
  const index = loadCacheIndex();
  const entry = index.entries[cacheKey];
  if (!entry || entry.kind !== expectedKind) return null;
  if (!fs.existsSync(entry.filePath)) return null;
  const stat = fs.statSync(entry.filePath);
  if (stat.size < 1024 || stat.size !== entry.sizeBytes) return null;
  if (entry.width !== expectedWidth || entry.height !== expectedHeight) return null;

  entry.hitCount = (entry.hitCount || 0) + 1;
  entry.lastAccessedAt = new Date().toISOString();
  try {
    saveCacheIndex(index);
  } catch {}
  return entry;
}

function registerCacheEntry(entry: MediaCacheEntryRecord): void {
  const index = loadCacheIndex();
  index.entries[entry.cacheKey] = entry;
  saveCacheIndex(index);
}

function buildStandardSegmentStreamDescriptor(
  orientation: 'landscape' | 'portrait',
  encoderId: EncoderId
) {
  const width = orientation === 'portrait' ? 1080 : 1920;
  const height = orientation === 'portrait' ? 1920 : 1080;
  return {
    engineVersion: SEGMENT_CACHE_ENGINE_VERSION,
    orientation,
    resolution: `${width}x${height}`,
    fps: 30,
    codec: `h264:${encoderId}`,
    encodingSettings: 'high@4.1:bf0:g60:ts15360',
    colorCharacteristics: 'yuv420p:tv709:sar1',
    audioConfig: 'aac_lc:320k:48000hz:stereo',
  };
}

// ─── 1. PART A SEGMENT CACHE (Thumbnail / Video Opener) ──────────────────────

export async function ensureCachedPartASegment(params: {
  mediaPath: string;
  isVideo: boolean;
  hasSourceAudio: boolean;
  durationSeconds: number;
  orientation: 'landscape' | 'portrait';
  audioPolicy: 'silence' | 'ambient' | 'suno_starts_at_part_b' | 'suno_starts_at_part_a' | 'preserve_part_a_audio';
  songAudioPath?: string;
  songStartOffset?: number;
  burnedSubtitlePath?: string;
  preferredEncoderId?: EncoderId;
  simulateHardwareEncoderFailure?: boolean;
  onProgress?: (snap: FfmpegProgressSnapshot, encoder: EncoderCandidateSpec) => void;
}): Promise<SegmentBuildResult> {
  const targetWidth = params.orientation === 'portrait' ? 1080 : 1920;
  const targetHeight = params.orientation === 'portrait' ? 1920 : 1080;
  const dur = Math.round(params.durationSeconds * 100) / 100;
  const selected = getSelectedWorkstationEncoder(params.preferredEncoderId);

  const mediaSha = computeMemoizedFileSha256(params.mediaPath);
  const songStartsAtA = params.audioPolicy === 'suno_starts_at_part_a';
  const audioSha =
    songStartsAtA && params.songAudioPath && fs.existsSync(params.songAudioPath)
      ? computeMemoizedFileSha256(params.songAudioPath)
      : null;
  const subSha =
    songStartsAtA && params.burnedSubtitlePath && fs.existsSync(params.burnedSubtitlePath)
      ? computeMemoizedFileSha256(params.burnedSubtitlePath)
      : null;

  const encoderId = selected.spec.id;
  const injectFault = Boolean(params.simulateHardwareEncoderFailure);
  const descriptor: Record<string, unknown> = {
    ...buildStandardSegmentStreamDescriptor(params.orientation, encoderId),
    segmentType: 'part-a',
    sourceSha256: mediaSha,
    isVideo: params.isVideo,
    durationSeconds: dur,
    audioPolicy: songStartsAtA
      ? 'suno_starts_at_part_a'
      : params.isVideo && params.audioPolicy === 'preserve_part_a_audio' && params.hasSourceAudio
      ? 'preserve_part_a_audio'
      : 'silent_intro',
    audioSourceSha256: audioSha,
    songStartOffset: songStartsAtA ? params.songStartOffset || dur : 0,
    subtitlesSha256: subSha,
  };
  const cacheKey = buildContentAddressedCacheKey(descriptor);
  const hit = !injectFault ? lookupValidCacheHit(cacheKey, 'part-a', targetWidth, targetHeight) : null;
  if (hit) {
    return {
      cacheKey,
      kind: 'part-a',
      filePath: hit.filePath,
      sha256: hit.sha256,
      durationSeconds: hit.durationSeconds,
      width: hit.width,
      height: hit.height,
      cacheHit: true,
      encoderUsed: getSelectedWorkstationEncoder(hit.encoderId).spec,
      fallbackTriggered: false,
      encodeSeconds: 0,
      averageFps: 0,
      processedFrames: 0,
    };
  }

  const finalPath = getSegmentOutputPath('part-a', params.orientation, cacheKey);
  fs.mkdirSync(path.dirname(finalPath), { recursive: true });
  const tmpPath = `${finalPath}.tmp.${process.pid}.${Date.now()}.mp4`;

  let vf = `scale=${targetWidth}:${targetHeight}:force_original_aspect_ratio=decrease,pad=${targetWidth}:${targetHeight}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,trim=duration=${dur},setpts=PTS-STARTPTS`;
  if (subSha && params.burnedSubtitlePath) {
    const escSub = params.burnedSubtitlePath.replace(/\\/g, '/').replace(/:/g, '\\:');
    const escFonts = path.join(process.cwd(), 'public', 'fonts').replace(/\\/g, '/').replace(/:/g, '\\:');
    vf += `,subtitles='${escSub}':fontsdir='${escFonts}'`;
  }

  const encResult = await runFfmpegEncodeWithFallback({
    outputPath: tmpPath,
    preferredEncoderId: encoderId,
    simulateHardwareEncoderFailure: injectFault,
    onProgress: params.onProgress,
    buildArgsForEncoder: (videoArgs) => {
      const args: string[] = ['-y'];
      if (params.isVideo) {
        args.push('-stream_loop', '-1', '-t', String(dur), '-i', params.mediaPath);
      } else {
        args.push('-loop', '1', '-t', String(dur), '-i', params.mediaPath);
      }

      if (songStartsAtA && params.songAudioPath) {
        const offset = params.songStartOffset || dur;
        args.push('-t', String(offset), '-i', params.songAudioPath);
        args.push(
          '-filter_complex',
          `[0:v]${vf}[v];[1:a]aresample=48000,aformat=sample_rates=48000:channel_layouts=stereo,apad=whole_dur=${dur},atrim=0:${dur},asetpts=PTS-STARTPTS[a]`,
          '-map', '[v]',
          '-map', '[a]'
        );
      } else if (params.isVideo && params.audioPolicy === 'preserve_part_a_audio' && params.hasSourceAudio) {
        args.push(
          '-filter_complex',
          `[0:v]${vf}[v];[0:a]aresample=48000,aformat=sample_rates=48000:channel_layouts=stereo,apad=whole_dur=${dur},atrim=0:${dur},asetpts=PTS-STARTPTS[a]`,
          '-map', '[v]',
          '-map', '[a]'
        );
      } else {
        args.push('-f', 'lavfi', '-t', String(dur), '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000');
        args.push(
          '-filter_complex',
          `[0:v]${vf}[v];[1:a]aformat=sample_rates=48000:channel_layouts=stereo,atrim=0:${dur},asetpts=PTS-STARTPTS[a]`,
          '-map', '[v]',
          '-map', '[a]'
        );
      }

      args.push(
        '-r', '30',
        '-t', String(dur),
        ...videoArgs,
        '-video_track_timescale', '15360',
        '-c:a', 'aac',
        '-b:a', '320k',
        '-ar', '48000',
        '-ac', '2',
        '-movflags', '+faststart',
        tmpPath
      );
      return args;
    },
  });

  let actualDescriptor = descriptor;
  let actualKey = cacheKey;
  let actualFinalPath = finalPath;
  if (encResult.encoderUsed.id !== encoderId) {
    actualDescriptor = {
      ...descriptor,
      ...buildStandardSegmentStreamDescriptor(params.orientation, encResult.encoderUsed.id),
    };
    actualKey = buildContentAddressedCacheKey(actualDescriptor);
    actualFinalPath = getSegmentOutputPath('part-a', params.orientation, actualKey);
    fs.mkdirSync(path.dirname(actualFinalPath), { recursive: true });
  }

  const probe = await probeMediaFile(tmpPath);
  if (!probe.isValid || !probe.hasVideo || !probe.hasAudio || Math.abs(probe.durationSeconds - dur) > 0.4) {
    try { fs.rmSync(tmpPath, { force: true }); } catch {}
    throw new Error(`Part A segment cache validation failed (duration=${probe.durationSeconds}s, expected=${dur}s)`);
  }

  if (fs.existsSync(actualFinalPath)) {
    try { fs.rmSync(actualFinalPath, { force: true }); } catch {}
  }
  fs.renameSync(tmpPath, actualFinalPath);
  const sha256 = computeMemoizedFileSha256(actualFinalPath);
  const stat = fs.statSync(actualFinalPath);
  const now = new Date().toISOString();
  registerCacheEntry({
    cacheKey: actualKey,
    kind: 'part-a',
    filePath: actualFinalPath,
    sha256,
    sizeBytes: stat.size,
    durationSeconds: probe.durationSeconds,
    width: targetWidth,
    height: targetHeight,
    orientation: params.orientation,
    encoderId: encResult.encoderUsed.id,
    hasBurnedSubtitles: Boolean(subSha),
    descriptor: actualDescriptor,
    createdAt: now,
    lastAccessedAt: now,
    hitCount: 0,
  });

  return {
    cacheKey: actualKey,
    kind: 'part-a',
    filePath: actualFinalPath,
    sha256,
    durationSeconds: probe.durationSeconds,
    width: targetWidth,
    height: targetHeight,
    cacheHit: false,
    encoderUsed: encResult.encoderUsed,
    fallbackTriggered: encResult.fallbackTriggered,
    fallbackReason: encResult.fallbackReason,
    encodeSeconds: encResult.elapsedSeconds,
    averageFps: encResult.averageFps,
    processedFrames: encResult.processedFrames,
  };
}

// ─── 2. PART B BASE 1080p VISUAL LOOP CACHE (4K -> 1080p Pre-Render) ─────────

export async function ensureCachedPartBBaseVisualLoop(params: {
  sourceVideoPath: string;
  orientation: 'landscape' | 'portrait';
  loopStartSeconds?: number;
  loopEndSeconds?: number;
  playbackMode?: string;
}): Promise<{ filePath: string; sha256: string; cacheHit: boolean; encodeSeconds: number }> {
  const targetWidth = params.orientation === 'portrait' ? 1080 : 1920;
  const targetHeight = params.orientation === 'portrait' ? 1920 : 1080;
  const srcSha = computeMemoizedFileSha256(params.sourceVideoPath);

  const isCustomRange =
    params.playbackMode === 'custom_range' &&
    Number.isFinite(params.loopStartSeconds) &&
    Number.isFinite(params.loopEndSeconds) &&
    Number(params.loopEndSeconds) > Number(params.loopStartSeconds);

  const descriptor: Record<string, unknown> = {
    engineVersion: SEGMENT_CACHE_ENGINE_VERSION,
    segmentType: 'part-b-base',
    sourceSha256: srcSha,
    orientation: params.orientation,
    resolution: `${targetWidth}x${targetHeight}`,
    fps: 30,
    codec: 'h264:libx264_crf14_visloop',
    colorCharacteristics: 'yuv420p:tv709:sar1',
    loopStartSeconds: isCustomRange ? Number(params.loopStartSeconds) : 0,
    loopEndSeconds: isCustomRange ? Number(params.loopEndSeconds) : null,
  };
  const cacheKey = buildContentAddressedCacheKey(descriptor);
  const hit = lookupValidCacheHit(cacheKey, 'part-b-base', targetWidth, targetHeight);
  if (hit) {
    return { filePath: hit.filePath, sha256: hit.sha256, cacheHit: true, encodeSeconds: 0 };
  }

  const finalPath = getSegmentOutputPath('part-b-base', params.orientation, cacheKey);
  fs.mkdirSync(path.dirname(finalPath), { recursive: true });
  const tmpPath = `${finalPath}.tmp.${process.pid}.${Date.now()}.mp4`;

  let vf = `scale=${targetWidth}:${targetHeight}:force_original_aspect_ratio=increase,crop=${targetWidth}:${targetHeight},setsar=1,fps=30`;
  if (isCustomRange) {
    vf = `trim=start=${Number(params.loopStartSeconds)}:end=${Number(params.loopEndSeconds)},setpts=PTS-STARTPTS,${vf}`;
  }

  const encResult = await runFfmpegEncodeWithFallback({
    outputPath: tmpPath,
    preferredEncoderId: 'libx264_fast',
    buildArgsForEncoder: () => [
      '-y',
      '-i', params.sourceVideoPath,
      '-vf', vf,
      '-an',
      '-r', '30',
      '-c:v', 'libx264',
      '-preset', 'fast',
      '-crf', '14',
      '-pix_fmt', 'yuv420p',
      '-g', '30',
      '-bf', '0',
      '-video_track_timescale', '15360',
      '-movflags', '+faststart',
      tmpPath,
    ],
  });

  const probe = await probeMediaFile(tmpPath);
  if (!probe.isValid || !probe.hasVideo || probe.durationSeconds <= 0) {
    try { fs.rmSync(tmpPath, { force: true }); } catch {}
    throw new Error('Failed to pre-render Part B 1080p base visual loop');
  }

  if (fs.existsSync(finalPath)) {
    try { fs.rmSync(finalPath, { force: true }); } catch {}
  }
  fs.renameSync(tmpPath, finalPath);
  const sha256 = computeMemoizedFileSha256(finalPath);
  const stat = fs.statSync(finalPath);
  const now = new Date().toISOString();
  registerCacheEntry({
    cacheKey,
    kind: 'part-b-base',
    filePath: finalPath,
    sha256,
    sizeBytes: stat.size,
    durationSeconds: probe.durationSeconds,
    width: targetWidth,
    height: targetHeight,
    orientation: params.orientation,
    encoderId: 'libx264_fast',
    hasBurnedSubtitles: false,
    descriptor,
    createdAt: now,
    lastAccessedAt: now,
    hitCount: 0,
  });

  return {
    filePath: finalPath,
    sha256,
    cacheHit: false,
    encodeSeconds: encResult.elapsedSeconds,
  };
}

// ─── 3. PART B SONG SEGMENT CACHE (Clean or Burned Lyric Song Body) ──────────

export async function ensureCachedPartBSongSegment(params: {
  visualSourcePath: string;
  isVideoVisual: boolean;
  songAudioPath: string;
  songTotalDuration: number;
  songStartOffset: number;
  songPartBDuration: number;
  playbackMode: 'seamless_loop' | 'freeze_last_frame' | 'stretch' | 'custom_range';
  loopStartSeconds?: number;
  loopEndSeconds?: number;
  sourceDurationSeconds?: number;
  orientation: 'landscape' | 'portrait';
  burnedSubtitlePath?: string;
  preferredEncoderId?: EncoderId;
  simulateHardwareEncoderFailure?: boolean;
  onProgress?: (snap: FfmpegProgressSnapshot, encoder: EncoderCandidateSpec) => void;
}): Promise<SegmentBuildResult> {
  const targetWidth = params.orientation === 'portrait' ? 1080 : 1920;
  const targetHeight = params.orientation === 'portrait' ? 1920 : 1080;
  const partBDur = Math.round(params.songPartBDuration * 100) / 100;
  const startOff = Math.round(params.songStartOffset * 100) / 100;
  const totalSongDur = Math.round(params.songTotalDuration * 100) / 100;
  const selected = getSelectedWorkstationEncoder(params.preferredEncoderId);

  const visualSha = computeMemoizedFileSha256(params.visualSourcePath);
  const audioSha = computeMemoizedFileSha256(params.songAudioPath);
  const subSha =
    params.burnedSubtitlePath && fs.existsSync(params.burnedSubtitlePath)
      ? computeMemoizedFileSha256(params.burnedSubtitlePath)
      : null;

  const encoderId = selected.spec.id;
  const injectFault = Boolean(params.simulateHardwareEncoderFailure);

  const descriptor: Record<string, unknown> = {
    ...buildStandardSegmentStreamDescriptor(params.orientation, encoderId),
    segmentType: 'part-b',
    sourceSha256: visualSha,
    audioSourceSha256: audioSha,
    subtitlesSha256: subSha,
    songTotalDuration: totalSongDur,
    songStartOffset: startOff,
    durationSeconds: partBDur,
    playbackMode: params.playbackMode,
    loopStartSeconds: params.playbackMode === 'custom_range' ? params.loopStartSeconds ?? 0 : 0,
    loopEndSeconds: params.playbackMode === 'custom_range' ? params.loopEndSeconds ?? null : null,
  };
  const cacheKey = buildContentAddressedCacheKey(descriptor);
  const hit = !injectFault ? lookupValidCacheHit(cacheKey, 'part-b', targetWidth, targetHeight) : null;
  if (hit) {
    return {
      cacheKey,
      kind: 'part-b',
      filePath: hit.filePath,
      sha256: hit.sha256,
      durationSeconds: hit.durationSeconds,
      width: hit.width,
      height: hit.height,
      cacheHit: true,
      baseVisualLoopCacheHit: true,
      encoderUsed: getSelectedWorkstationEncoder(hit.encoderId).spec,
      fallbackTriggered: false,
      encodeSeconds: 0,
      averageFps: 0,
      processedFrames: 0,
    };
  }

  // Pre-render / reuse the 1080p Base Visual Loop for seamless_loop & custom_range video loops
  let effectiveVisualPath = params.visualSourcePath;
  let usingPreScaled1080Loop = false;
  let baseLoopHit: boolean | undefined;
  if (
    params.isVideoVisual &&
    (params.playbackMode === 'seamless_loop' || params.playbackMode === 'custom_range')
  ) {
    const baseLoop = await ensureCachedPartBBaseVisualLoop({
      sourceVideoPath: params.visualSourcePath,
      orientation: params.orientation,
      playbackMode: params.playbackMode,
      loopStartSeconds: params.loopStartSeconds,
      loopEndSeconds: params.loopEndSeconds,
    });
    effectiveVisualPath = baseLoop.filePath;
    usingPreScaled1080Loop = true;
    baseLoopHit = baseLoop.cacheHit;
  }

  const finalPath = getSegmentOutputPath('part-b', params.orientation, cacheKey);
  fs.mkdirSync(path.dirname(finalPath), { recursive: true });
  const tmpPath = `${finalPath}.tmp.${process.pid}.${Date.now()}.mp4`;

  let vf = usingPreScaled1080Loop
    ? 'setsar=1'
    : `scale=${targetWidth}:${targetHeight}:force_original_aspect_ratio=increase,crop=${targetWidth}:${targetHeight},setsar=1`;

  const srcDur = params.sourceDurationSeconds || 4.0;
  if (params.isVideoVisual && !usingPreScaled1080Loop) {
    if (params.playbackMode === 'freeze_last_frame') {
      const holdDur = Math.max(0, partBDur - srcDur);
      vf += `,tpad=stop_mode=clone:stop_duration=${holdDur.toFixed(2)},trim=duration=${partBDur},fps=30`;
    } else if (params.playbackMode === 'stretch') {
      const stretchRatio = (partBDur / Math.max(srcDur, 0.1)).toFixed(4);
      vf += `,setpts=${stretchRatio}*PTS,fps=30,trim=duration=${partBDur}`;
    } else {
      vf += `,fps=30,trim=duration=${partBDur}`;
    }
  } else {
    vf += `,fps=30,trim=duration=${partBDur}`;
  }

  if (subSha && params.burnedSubtitlePath) {
    const escSub = params.burnedSubtitlePath.replace(/\\/g, '/').replace(/:/g, '\\:');
    const escFonts = path.join(process.cwd(), 'public', 'fonts').replace(/\\/g, '/').replace(/:/g, '\\:');
    vf += `,setpts=PTS+${startOff}/TB,subtitles='${escSub}':fontsdir='${escFonts}',setpts=PTS-STARTPTS`;
  } else {
    vf += ',setpts=PTS-STARTPTS';
  }

  const af = `atrim=start=${startOff}:end=${totalSongDur},asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_rates=48000:channel_layouts=stereo,apad=whole_dur=${partBDur},atrim=0:${partBDur},asetpts=PTS-STARTPTS`;

  const encResult = await runFfmpegEncodeWithFallback({
    outputPath: tmpPath,
    preferredEncoderId: encoderId,
    simulateHardwareEncoderFailure: injectFault,
    onProgress: params.onProgress,
    buildArgsForEncoder: (videoArgs) => {
      const args: string[] = ['-y'];
      if (params.isVideoVisual) {
        if (params.playbackMode === 'freeze_last_frame' || params.playbackMode === 'stretch') {
          args.push('-i', effectiveVisualPath);
        } else {
          args.push('-stream_loop', '-1', '-t', String(partBDur), '-i', effectiveVisualPath);
        }
      } else {
        args.push('-loop', '1', '-t', String(partBDur), '-i', effectiveVisualPath);
      }
      args.push('-i', params.songAudioPath);
      args.push(
        '-filter_complex',
        `[0:v]${vf}[v];[1:a]${af}[a]`,
        '-map', '[v]',
        '-map', '[a]',
        '-r', '30',
        '-t', String(partBDur),
        ...videoArgs,
        '-video_track_timescale', '15360',
        '-c:a', 'aac',
        '-b:a', '320k',
        '-ar', '48000',
        '-ac', '2',
        '-movflags', '+faststart',
        tmpPath
      );
      return args;
    },
  });

  let actualDescriptor = descriptor;
  let actualKey = cacheKey;
  let actualFinalPath = finalPath;
  if (encResult.encoderUsed.id !== encoderId) {
    actualDescriptor = {
      ...descriptor,
      ...buildStandardSegmentStreamDescriptor(params.orientation, encResult.encoderUsed.id),
    };
    actualKey = buildContentAddressedCacheKey(actualDescriptor);
    actualFinalPath = getSegmentOutputPath('part-b', params.orientation, actualKey);
    fs.mkdirSync(path.dirname(actualFinalPath), { recursive: true });
  }

  const probe = await probeMediaFile(tmpPath);
  if (!probe.isValid || !probe.hasVideo || !probe.hasAudio || Math.abs(probe.durationSeconds - partBDur) > 0.75) {
    try { fs.rmSync(tmpPath, { force: true }); } catch {}
    throw new Error(`Part B segment cache validation failed (duration=${probe.durationSeconds}s, expected=${partBDur}s)`);
  }

  if (fs.existsSync(actualFinalPath)) {
    try { fs.rmSync(actualFinalPath, { force: true }); } catch {}
  }
  fs.renameSync(tmpPath, actualFinalPath);
  const sha256 = computeMemoizedFileSha256(actualFinalPath);
  const stat = fs.statSync(actualFinalPath);
  const now = new Date().toISOString();
  registerCacheEntry({
    cacheKey: actualKey,
    kind: 'part-b',
    filePath: actualFinalPath,
    sha256,
    sizeBytes: stat.size,
    durationSeconds: probe.durationSeconds,
    width: targetWidth,
    height: targetHeight,
    orientation: params.orientation,
    encoderId: encResult.encoderUsed.id,
    hasBurnedSubtitles: Boolean(subSha),
    descriptor: actualDescriptor,
    createdAt: now,
    lastAccessedAt: now,
    hitCount: 0,
  });

  return {
    cacheKey: actualKey,
    kind: 'part-b',
    filePath: actualFinalPath,
    sha256,
    durationSeconds: probe.durationSeconds,
    width: targetWidth,
    height: targetHeight,
    cacheHit: false,
    baseVisualLoopCacheHit: baseLoopHit,
    encoderUsed: encResult.encoderUsed,
    fallbackTriggered: encResult.fallbackTriggered,
    fallbackReason: encResult.fallbackReason,
    encodeSeconds: encResult.elapsedSeconds,
    averageFps: encResult.averageFps,
    processedFrames: encResult.processedFrames,
  };
}

// ─── 4. PART C GLOBAL PROMOTIONAL CACHE (10m08s Shared Across ALL Songs) ─────

export async function ensureCachedPartCPromoSegment(params: {
  promoVideoPath: string;
  promoDurationSeconds: number;
  promoHasAudio: boolean;
  orientation: 'landscape' | 'portrait';
  audioMode?: 'preserve_canva_audio' | 'crossfade' | 'mute';
  playbackMode?: 'full_19_scenes' | 'trimmed';
  trimStartSeconds?: number;
  trimEndSeconds?: number;
  preferredEncoderId?: EncoderId;
  simulateHardwareEncoderFailure?: boolean;
  onProgress?: (snap: FfmpegProgressSnapshot, encoder: EncoderCandidateSpec) => void;
}): Promise<SegmentBuildResult> {
  const targetWidth = params.orientation === 'portrait' ? 1080 : 1920;
  const targetHeight = params.orientation === 'portrait' ? 1920 : 1080;
  const selected = getSelectedWorkstationEncoder(params.preferredEncoderId);

  const isTrimmed =
    params.playbackMode === 'trimmed' &&
    Number.isFinite(params.trimStartSeconds) &&
    Number.isFinite(params.trimEndSeconds) &&
    Number(params.trimEndSeconds) > Number(params.trimStartSeconds);

  const trimStart = isTrimmed ? Math.max(0, Number(params.trimStartSeconds)) : 0;
  const trimEnd = isTrimmed
    ? Math.min(params.promoDurationSeconds, Number(params.trimEndSeconds))
    : params.promoDurationSeconds;
  const effectiveDur = Math.round(Math.max(0.5, trimEnd - trimStart) * 100) / 100;
  const audioMode = params.audioMode || 'preserve_canva_audio';
  const promoSha = computeMemoizedFileSha256(params.promoVideoPath);

  const encoderId = selected.spec.id;
  const injectFault = Boolean(params.simulateHardwareEncoderFailure);

  const descriptor: Record<string, unknown> = {
    ...buildStandardSegmentStreamDescriptor(params.orientation, encoderId),
    segmentType: 'part-c',
    sourceSha256: promoSha,
    durationSeconds: effectiveDur,
    trimStartSeconds: trimStart,
    trimEndSeconds: isTrimmed ? trimEnd : null,
    audioMode: params.promoHasAudio ? audioMode : 'silent_generated',
  };
  const cacheKey = buildContentAddressedCacheKey(descriptor);
  const hit = !injectFault ? lookupValidCacheHit(cacheKey, 'part-c', targetWidth, targetHeight) : null;
  if (hit) {
    return {
      cacheKey,
      kind: 'part-c',
      filePath: hit.filePath,
      sha256: hit.sha256,
      durationSeconds: hit.durationSeconds,
      width: hit.width,
      height: hit.height,
      cacheHit: true,
      encoderUsed: getSelectedWorkstationEncoder(hit.encoderId).spec,
      fallbackTriggered: false,
      encodeSeconds: 0,
      averageFps: 0,
      processedFrames: 0,
    };
  }

  const finalPath = getSegmentOutputPath('part-c', params.orientation, cacheKey);
  fs.mkdirSync(path.dirname(finalPath), { recursive: true });
  const tmpPath = `${finalPath}.tmp.${process.pid}.${Date.now()}.mp4`;

  const vf = `scale=${targetWidth}:${targetHeight}:force_original_aspect_ratio=decrease,pad=${targetWidth}:${targetHeight}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,trim=duration=${effectiveDur},setpts=PTS-STARTPTS`;

  const encResult = await runFfmpegEncodeWithFallback({
    outputPath: tmpPath,
    preferredEncoderId: encoderId,
    simulateHardwareEncoderFailure: injectFault,
    onProgress: params.onProgress,
    buildArgsForEncoder: (videoArgs) => {
      const args: string[] = ['-y'];
      if (trimStart > 0) args.push('-ss', String(trimStart));
      args.push('-t', String(effectiveDur), '-i', params.promoVideoPath);

      if (params.promoHasAudio && audioMode !== 'mute') {
        const fadePrefix = audioMode === 'crossfade' ? 'afade=t=in:st=0:d=1.5,' : '';
        args.push(
          '-filter_complex',
          `[0:v]${vf}[v];[0:a]${fadePrefix}aresample=48000,aformat=sample_rates=48000:channel_layouts=stereo,apad=whole_dur=${effectiveDur},atrim=0:${effectiveDur},asetpts=PTS-STARTPTS[a]`,
          '-map', '[v]',
          '-map', '[a]'
        );
      } else {
        args.push('-f', 'lavfi', '-t', String(effectiveDur), '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000');
        args.push(
          '-filter_complex',
          `[0:v]${vf}[v];[1:a]aformat=sample_rates=48000:channel_layouts=stereo,atrim=0:${effectiveDur},asetpts=PTS-STARTPTS[a]`,
          '-map', '[v]',
          '-map', '[a]'
        );
      }

      args.push(
        '-r', '30',
        '-t', String(effectiveDur),
        ...videoArgs,
        '-video_track_timescale', '15360',
        '-c:a', 'aac',
        '-b:a', '320k',
        '-ar', '48000',
        '-ac', '2',
        '-movflags', '+faststart',
        tmpPath
      );
      return args;
    },
  });

  let actualDescriptor = descriptor;
  let actualKey = cacheKey;
  let actualFinalPath = finalPath;
  if (encResult.encoderUsed.id !== encoderId) {
    actualDescriptor = {
      ...descriptor,
      ...buildStandardSegmentStreamDescriptor(params.orientation, encResult.encoderUsed.id),
    };
    actualKey = buildContentAddressedCacheKey(actualDescriptor);
    actualFinalPath = getSegmentOutputPath('part-c', params.orientation, actualKey);
    fs.mkdirSync(path.dirname(actualFinalPath), { recursive: true });
  }

  const probe = await probeMediaFile(tmpPath);
  if (!probe.isValid || !probe.hasVideo || !probe.hasAudio || Math.abs(probe.durationSeconds - effectiveDur) > 0.75) {
    try { fs.rmSync(tmpPath, { force: true }); } catch {}
    throw new Error(`Part C global cache validation failed (duration=${probe.durationSeconds}s, expected=${effectiveDur}s)`);
  }

  if (fs.existsSync(actualFinalPath)) {
    try { fs.rmSync(actualFinalPath, { force: true }); } catch {}
  }
  fs.renameSync(tmpPath, actualFinalPath);
  const sha256 = computeMemoizedFileSha256(actualFinalPath);
  const stat = fs.statSync(actualFinalPath);
  const now = new Date().toISOString();
  registerCacheEntry({
    cacheKey: actualKey,
    kind: 'part-c',
    filePath: actualFinalPath,
    sha256,
    sizeBytes: stat.size,
    durationSeconds: probe.durationSeconds,
    width: targetWidth,
    height: targetHeight,
    orientation: params.orientation,
    encoderId: encResult.encoderUsed.id,
    hasBurnedSubtitles: false,
    descriptor: actualDescriptor,
    createdAt: now,
    lastAccessedAt: now,
    hitCount: 0,
  });

  return {
    cacheKey: actualKey,
    kind: 'part-c',
    filePath: actualFinalPath,
    sha256,
    durationSeconds: probe.durationSeconds,
    width: targetWidth,
    height: targetHeight,
    cacheHit: false,
    encoderUsed: encResult.encoderUsed,
    fallbackTriggered: encResult.fallbackTriggered,
    fallbackReason: encResult.fallbackReason,
    encodeSeconds: encResult.elapsedSeconds,
    averageFps: encResult.averageFps,
    processedFrames: encResult.processedFrames,
  };
}

export function getMediaCacheSummary(): {
  totalEntries: number;
  totalBytes: number;
  byKind: Record<CachedSegmentKind, { entries: number; totalBytes: number; totalHits: number }>;
} {
  const index = loadCacheIndex();
  const byKind: Record<CachedSegmentKind, { entries: number; totalBytes: number; totalHits: number }> = {
    'part-a': { entries: 0, totalBytes: 0, totalHits: 0 },
    'part-b-base': { entries: 0, totalBytes: 0, totalHits: 0 },
    'part-b': { entries: 0, totalBytes: 0, totalHits: 0 },
    'part-c': { entries: 0, totalBytes: 0, totalHits: 0 },
  };
  let totalEntries = 0;
  let totalBytes = 0;

  for (const entry of Object.values(index.entries)) {
    if (!fs.existsSync(entry.filePath)) continue;
    totalEntries++;
    totalBytes += entry.sizeBytes || 0;
    if (byKind[entry.kind]) {
      byKind[entry.kind].entries++;
      byKind[entry.kind].totalBytes += entry.sizeBytes || 0;
      byKind[entry.kind].totalHits += entry.hitCount || 0;
    }
  }
  return { totalEntries, totalBytes, byKind };
}
