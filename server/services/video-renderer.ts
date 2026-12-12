/**
 * server/services/video-renderer.ts
 *
 * Authoritative 1080p Three-Part Video Master Renderer (SufiPulse Hybrid Studio V1.0 — WP01, WP02, WP03).
 *
 * Architecture:
 *  - Primary Path (`segment_stream_copy`):
 *      1. Independently builds or reuses content-addressed cached segments for:
 *           • Part A: Thumbnail / Animated Video Introduction
 *           • Part B: Main Suno Song (using pre-rendered 1080p Canva loop + burned SCRS v1.5 captions or Clean)
 *           • Part C: Global Canva Promotional Video (10m08s 19-scene promo cached ONCE per orientation globally)
 *      2. Joins compatible H.264 High@L4.1 (`timescale 15360`) + 48kHz stereo AAC segments via
 *         lossless FFmpeg concat demuxer (`-f concat -safe 0 -c copy -movflags +faststart`).
 *      3. Verifies container probe, resolution, streams, total duration, and H.264/AAC transition boundaries.
 *  - Tested Recovery Fallback (`full_single_pass_fallback`):
 *      Retains the complete single-pass `-filter_complex` renderer and invokes it automatically if
 *      lossless segment concatenation or boundary verification ever fails.
 */

import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  type EncoderCandidateSpec,
  type EncoderId,
  type FfmpegProgressSnapshot,
  getSelectedWorkstationEncoder,
  runFfmpegEncodeWithFallback,
} from './hardware-encoder';
import {
  computeMemoizedFileSha256,
  ensureCachedPartASegment,
  ensureCachedPartBSongSegment,
  ensureCachedPartCPromoSegment,
} from './media-segment-cache';

export function isFfmpegAvailable(): Promise<boolean> {
  return new Promise((resolve) => {
    const proc = spawn(getFfmpegPath(), ['-version']);
    proc.on('error', () => resolve(false));
    proc.on('close', (code) => resolve(code === 0));
  });
}

export interface MediaProbeResult {
  isValid: boolean;
  filePath: string;
  sizeBytes: number;
  formatName?: string;
  durationSeconds: number;
  hasVideo: boolean;
  hasAudio: boolean;
  width?: number;
  height?: number;
  aspectRatio?: string;
  orientation?: 'landscape' | 'portrait' | 'square';
  videoCodec?: string;
  audioCodec?: string;
  fps?: number;
  sampleRate?: number;
  channels?: number;
  error?: string;
}

export function getFfprobePath(): string {
  if (process.env.FFPROBE_PATH && fs.existsSync(process.env.FFPROBE_PATH)) {
    return process.env.FFPROBE_PATH;
  }
  const wingetLink = 'C:\\Users\\Fayaz\\AppData\\Local\\Microsoft\\WinGet\\Links\\ffprobe.exe';
  if (fs.existsSync(wingetLink)) return wingetLink;
  const wingetFfprobe =
    'C:\\Users\\Fayaz\\AppData\\Local\\Microsoft\\WinGet\\Packages\\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\\ffmpeg-9.0.2-full_build\\bin\\ffprobe.exe';
  if (fs.existsSync(wingetFfprobe)) return wingetFfprobe;
  const shotcutFfprobe = 'C:\\Program Files\\Shotcut\\ffprobe.exe';
  if (fs.existsSync(shotcutFfprobe)) return shotcutFfprobe;
  return 'ffprobe';
}

export function getFfmpegPath(): string {
  if (process.env.FFMPEG_PATH && fs.existsSync(process.env.FFMPEG_PATH)) {
    return process.env.FFMPEG_PATH;
  }
  const wingetLink = 'C:\\Users\\Fayaz\\AppData\\Local\\Microsoft\\WinGet\\Links\\ffmpeg.exe';
  if (fs.existsSync(wingetLink)) return wingetLink;
  const wingetFfmpeg =
    'C:\\Users\\Fayaz\\AppData\\Local\\Microsoft\\WinGet\\Packages\\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\\ffmpeg-9.0.2-full_build\\bin\\ffmpeg.exe';
  if (fs.existsSync(wingetFfmpeg)) return wingetFfmpeg;
  const shotcutFfmpeg = 'C:\\Program Files\\Shotcut\\ffmpeg.exe';
  if (fs.existsSync(shotcutFfmpeg)) return shotcutFfmpeg;
  return 'ffmpeg';
}

export function probeMediaFile(filePath: string): Promise<MediaProbeResult> {
  return new Promise((resolve) => {
    if (!fs.existsSync(filePath)) {
      return resolve({
        isValid: false,
        filePath,
        sizeBytes: 0,
        durationSeconds: 0,
        hasVideo: false,
        hasAudio: false,
        error: `File does not exist on disk: ${filePath}`,
      });
    }

    let stat: fs.Stats;
    try {
      stat = fs.statSync(filePath);
    } catch (statErr: any) {
      return resolve({
        isValid: false,
        filePath,
        sizeBytes: 0,
        durationSeconds: 0,
        hasVideo: false,
        hasAudio: false,
        error: `Cannot read file stat: ${statErr.message}`,
      });
    }

    if (stat.size === 0) {
      return resolve({
        isValid: false,
        filePath,
        sizeBytes: 0,
        durationSeconds: 0,
        hasVideo: false,
        hasAudio: false,
        error: 'File is empty (0 bytes)',
      });
    }

    const ffprobeBin = getFfprobePath();
    const proc = spawn(ffprobeBin, [
      '-v',
      'error',
      '-show_entries',
      'format=duration,size,format_name,bit_rate',
      '-show_streams',
      '-of',
      'json',
      filePath,
    ]);

    let stdout = '';
    let stderr = '';

    proc.stdout.on('data', (d) => {
      stdout += d.toString();
    });
    proc.stderr.on('data', (d) => {
      stderr += d.toString();
    });

    proc.on('error', (err) => {
      resolve({
        isValid: false,
        filePath,
        sizeBytes: stat.size,
        durationSeconds: 0,
        hasVideo: false,
        hasAudio: false,
        error: `Failed to spawn ffprobe (${ffprobeBin}): ${err.message}`,
      });
    });

    proc.on('close', (code) => {
      if (code !== 0) {
        return resolve({
          isValid: false,
          filePath,
          sizeBytes: stat.size,
          durationSeconds: 0,
          hasVideo: false,
          hasAudio: false,
          error: `FFprobe exited with code ${code}. Stderr: ${stderr.slice(-300)}`,
        });
      }

      try {
        const data = JSON.parse(stdout);
        const streams = Array.isArray(data.streams) ? data.streams : [];
        const vStream = streams.find((s: any) => s.codec_type === 'video');
        const aStream = streams.find((s: any) => s.codec_type === 'audio');

        const formatDuration = parseFloat(data.format?.duration || '0');
        const vDuration = parseFloat(vStream?.duration || '0');
        const aDuration = parseFloat(aStream?.duration || '0');
        const rawDuration = formatDuration || vDuration || aDuration || 0;
        const durationSeconds = Math.round(rawDuration * 100) / 100;

        if (durationSeconds <= 0) {
          return resolve({
            isValid: false,
            filePath,
            sizeBytes: stat.size,
            durationSeconds: 0,
            hasVideo: !!vStream,
            hasAudio: !!aStream,
            error: 'No valid media duration detected (0.0s)',
          });
        }

        const width = vStream ? parseInt(vStream.width, 10) : undefined;
        const height = vStream ? parseInt(vStream.height, 10) : undefined;
        let orientation: 'landscape' | 'portrait' | 'square' | undefined = undefined;
        let aspectRatio: string | undefined = undefined;

        if (width && height) {
          if (width > height) orientation = 'landscape';
          else if (height > width) orientation = 'portrait';
          else orientation = 'square';
          aspectRatio = vStream.display_aspect_ratio || `${width}:${height}`;
        }

        let fps: number | undefined = undefined;
        if (vStream?.r_frame_rate) {
          const [num, den] = vStream.r_frame_rate.split('/').map(Number);
          if (num && den) fps = Math.round((num / den) * 100) / 100;
        }

        resolve({
          isValid: true,
          filePath,
          sizeBytes: stat.size,
          formatName: data.format?.format_name,
          durationSeconds,
          hasVideo: !!vStream,
          hasAudio: !!aStream,
          width,
          height,
          aspectRatio,
          orientation,
          videoCodec: vStream?.codec_name,
          audioCodec: aStream?.codec_name,
          fps,
          sampleRate: aStream?.sample_rate ? parseInt(aStream.sample_rate, 10) : undefined,
          channels: aStream?.channels ? parseInt(aStream.channels, 10) : undefined,
        });
      } catch (parseErr: any) {
        resolve({
          isValid: false,
          filePath,
          sizeBytes: stat.size,
          durationSeconds: 0,
          hasVideo: false,
          hasAudio: false,
          error: `Failed to parse ffprobe output: ${parseErr.message}`,
        });
      }
    });
  });
}

export interface VideoRenderProgressEvent {
  phase: 'part-c' | 'part-a' | 'part-b' | 'assembly' | 'fallback';
  percent: number;
  processedFrames: number;
  totalFrames: number;
  fps: number;
  activeEncoder: string;
  cacheHits: number;
  cacheMisses: number;
}

export interface VideoRenderOptions {
  draftId: string;
  outputPath: string;
  format: 'lyric_master' | 'clean_cinematic';
  orientation?: 'landscape' | 'portrait';
  durationSeconds?: number;
  partA?: {
    enabled?: boolean;
    durationSeconds?: number;
    imagePath?: string;
    mediaPath?: string;
    mediaType?: 'image' | 'video';
    hasAudio?: boolean;
    audioPolicy?: 'silence' | 'ambient' | 'suno_starts_at_part_b' | 'suno_starts_at_part_a' | 'preserve_part_a_audio';
    playbackMode?: 'seamless_loop' | 'freeze_last_frame' | 'stretch' | 'custom_range';
    loopStartSeconds?: number;
    loopEndSeconds?: number;
    sourceDurationSeconds?: number;
  };
  partB?: {
    enabled?: boolean;
    videoPath?: string;
    audioPath?: string;
    durationSeconds?: number;
    playbackMode?: 'seamless_loop' | 'freeze_last_frame' | 'stretch' | 'custom_range';
    loopStartSeconds?: number;
    loopEndSeconds?: number;
    sourceDurationSeconds?: number;
    subtitlesPath?: string;
    filePath?: string;
    hasAudio?: boolean;
    audioMode?: 'preserve_canva_audio' | 'crossfade' | 'mute';
    trimStartSeconds?: number;
    trimEndSeconds?: number;
  };
  partC?: {
    enabled?: boolean;
    videoPath?: string;
    filePath?: string;
    durationSeconds?: number;
    hasAudio?: boolean;
    audioMode?: 'preserve_canva_audio' | 'crossfade' | 'mute';
    playbackMode?: 'full_19_scenes' | 'trimmed';
    trimStartSeconds?: number;
    trimEndSeconds?: number;
  };
  audioPath?: string;
  artworkPath?: string;
  subtitlesPath?: string;
  preferredEncoderId?: EncoderId;
  /** Live telemetry callback (WP08) */
  onProgress?: (event: VideoRenderProgressEvent) => void;
  /** Test hooks for WP09 fault-injection regression tests */
  simulateHardwareEncoderFailure?: boolean;
  simulateStreamCopyFailure?: boolean;
  forceFullRenderFallback?: boolean;
}

export interface VideoRenderResult {
  outputPath: string;
  format: 'lyric_master' | 'clean_cinematic';
  orientation: 'landscape' | 'portrait';
  durationSeconds: number;
  partASeconds?: number;
  partBSeconds?: number;
  partCSeconds?: number;
  width: number;
  height: number;
  sha256: string;
  engineUsed: 'ffmpeg' | 'native_mp4_synth';
  hasBurnedSubtitles: boolean;
  assemblyMethod?: 'segment_stream_copy' | 'full_single_pass_fallback';
  encoderUsed?: EncoderId;
  encoderShortLabel?: string;
  hardwareFallbackTriggered?: boolean;
  cacheHits?: number;
  cacheMisses?: number;
  partACacheHit?: boolean;
  partBCacheHit?: boolean;
  partBBaseCacheHit?: boolean;
  partCCacheHit?: boolean;
  partBSegmentPath?: string;
  averageFps?: number;
  processedFrames?: number;
  encodeSeconds?: number;
  assemblySeconds?: number;
}

interface ResolvedThreePartInputs {
  orientation: 'landscape' | 'portrait';
  targetWidth: number;
  targetHeight: number;
  hasPartA: boolean;
  partADuration: number;
  partAPath: string;
  isPartAVideo: boolean;
  partAHasAudio: boolean;
  partAAudioPolicy: 'silence' | 'ambient' | 'suno_starts_at_part_b' | 'suno_starts_at_part_a' | 'preserve_part_a_audio';
  songStartsAtPartA: boolean;
  songStartOffset: number;
  songVisualPath: string;
  isSongVideoVisual: boolean;
  songAudioPath: string;
  songDuration: number;
  songPartBDuration: number;
  songPlaybackMode: 'seamless_loop' | 'freeze_last_frame' | 'stretch' | 'custom_range';
  songSourceDuration: number;
  burnedSubtitlePath?: string;
  escapedBurnedSubtitlePath?: string;
  escapedFontsDir?: string;
  hasPartC: boolean;
  promoVideoPath: string;
  promoDuration: number;
  promoHasAudio: boolean;
  promoAudioMode: 'preserve_canva_audio' | 'crossfade' | 'mute';
  promoPlaybackMode: 'full_19_scenes' | 'trimmed';
  promoTrimStart?: number;
  promoTrimEnd?: number;
}

async function resolveThreePartInputs(options: VideoRenderOptions): Promise<ResolvedThreePartInputs> {
  const orientation = options.orientation || 'landscape';
  const targetWidth = orientation === 'portrait' ? 1080 : 1920;
  const targetHeight = orientation === 'portrait' ? 1920 : 1080;

  const hasPartA = options.partA?.enabled !== false;
  const partADuration = hasPartA ? (options.partA?.durationSeconds ?? 5.0) : 0;
  let thumbnailPath = options.partA?.mediaPath || options.partA?.imagePath;
  if (!thumbnailPath || !fs.existsSync(thumbnailPath)) {
    if (options.artworkPath && !options.artworkPath.toLowerCase().endsWith('.mp4') && fs.existsSync(options.artworkPath)) {
      thumbnailPath = options.artworkPath;
    } else {
      thumbnailPath = path.join(process.cwd(), 'public', 'banner1.png');
    }
  }
  const partAPath = thumbnailPath;
  const isPartAVideo =
    options.partA?.mediaType === 'video' ||
    ['.mp4', '.mov', '.webm', '.mkv'].some((ext) => partAPath.toLowerCase().endsWith(ext));
  const partAHasAudio = Boolean(options.partA?.hasAudio);
  const partAAudioPolicy = (options.partA?.audioPolicy || 'suno_starts_at_part_b') as ResolvedThreePartInputs['partAAudioPolicy'];

  const resolvedPartBVisual =
    options.partB?.videoPath ||
    (options.artworkPath?.toLowerCase().endsWith('.mp4') ? options.artworkPath : null) ||
    options.partB?.filePath;
  if (!resolvedPartBVisual || !fs.existsSync(resolvedPartBVisual)) {
    throw new Error('SOURCE VIDEO UNAVAILABLE: RECONNECT OR REPLACE PART B BACKGROUND');
  }
  const songVisualPath = resolvedPartBVisual;
  const isSongVideoVisual = ['.mp4', '.mov', '.webm', '.mkv'].some((ext) =>
    songVisualPath.toLowerCase().endsWith(ext)
  );
  const songAudioPath = options.partB?.audioPath || options.audioPath;
  if (!songAudioPath || !fs.existsSync(songAudioPath)) {
    throw new Error('AUTHORITATIVE SUNO AUDIO MISSING: refusing to render a silent replacement track.');
  }
  const songDuration = options.partB?.durationSeconds || options.durationSeconds || 285.16;
  const songSubtitlesPath =
    options.partB?.subtitlesPath || (options.format === 'lyric_master' ? options.subtitlesPath : undefined);
  const songPlaybackMode = (options.partB?.playbackMode ||
    options.partA?.playbackMode ||
    'seamless_loop') as ResolvedThreePartInputs['songPlaybackMode'];
  const songSourceDuration = options.partB?.sourceDurationSeconds || options.partA?.sourceDurationSeconds || 4.0;

  const songStartsAtPartA = partAAudioPolicy === 'suno_starts_at_part_a';
  const songStartOffset =
    songStartsAtPartA && hasPartA ? Math.min(partADuration, Math.max(0, songDuration - 0.1)) : 0;
  const songPartBDuration = Math.max(0.1, songDuration - songStartOffset);

  let burnedSubtitlePath: string | undefined;
  let escapedBurnedSubtitlePath: string | undefined;
  let escapedFontsDir: string | undefined;
  if (options.format === 'lyric_master') {
    if (!songSubtitlesPath || !fs.existsSync(songSubtitlesPath)) {
      throw new Error('LYRIC SUBTITLES MISSING: refusing to label an uncaptioned render a Lyric Master.');
    }
    let sourceAssPath = songSubtitlesPath;
    if (orientation === 'portrait') {
      const portraitCandidate = songSubtitlesPath.replace(/\.ass$/, '_portrait.ass');
      if (fs.existsSync(portraitCandidate)) sourceAssPath = portraitCandidate;
    }
    const rawAss = fs.readFileSync(sourceAssPath, 'utf8');
    const cleanAss = rawAss.replace(/\{\\k\d+\}/g, '');
    burnedSubtitlePath = sourceAssPath.replace(/(_burned)?\.ass$/, '_burned.ass');
    fs.writeFileSync(burnedSubtitlePath, cleanAss, 'utf8');
    escapedBurnedSubtitlePath = burnedSubtitlePath.replace(/\\/g, '/').replace(/:/g, '\\:');
    escapedFontsDir = path.join(process.cwd(), 'public', 'fonts').replace(/\\/g, '/').replace(/:/g, '\\:');
  }

  let hasPartC = false;
  let promoVideoPath = '';
  let promoDuration = 0;
  let promoHasAudio = false;
  const candidatePromoPath =
    options.partC?.videoPath ||
    options.partC?.filePath ||
    (options.partB?.filePath?.includes('canva_part_b') ? options.partB.filePath : null);

  if (options.partC?.enabled !== false && (!candidatePromoPath || !fs.existsSync(candidatePromoPath))) {
    throw new Error('PART C MISSING: enabled promotional video has no valid source file.');
  }
  if (options.partC?.enabled !== false && candidatePromoPath && fs.existsSync(candidatePromoPath)) {
    promoVideoPath = candidatePromoPath;
    const probeC = await probeMediaFile(promoVideoPath);
    if (!probeC.isValid || !probeC.hasVideo || probeC.durationSeconds <= 0) {
      throw new Error('PART C INVALID: promotional file must decode as a real video with positive duration.');
    }
    hasPartC = true;
    promoDuration = probeC.durationSeconds;
    promoHasAudio = probeC.hasAudio;
  }

  return {
    orientation,
    targetWidth,
    targetHeight,
    hasPartA,
    partADuration,
    partAPath,
    isPartAVideo,
    partAHasAudio,
    partAAudioPolicy,
    songStartsAtPartA,
    songStartOffset,
    songVisualPath,
    isSongVideoVisual,
    songAudioPath,
    songDuration,
    songPartBDuration,
    songPlaybackMode,
    songSourceDuration,
    burnedSubtitlePath,
    escapedBurnedSubtitlePath,
    escapedFontsDir,
    hasPartC,
    promoVideoPath,
    promoDuration,
    promoHasAudio,
    promoAudioMode: options.partC?.audioMode || 'preserve_canva_audio',
    promoPlaybackMode: options.partC?.playbackMode || 'full_19_scenes',
    promoTrimStart: options.partC?.trimStartSeconds,
    promoTrimEnd: options.partC?.trimEndSeconds,
  };
}

/**
 * Verify lossless concatenated MP4 integrity across stream headers, total duration, and segment transition seams.
 */
async function verifyConcatenatedOutput(
  outputPath: string,
  expectedWidth: number,
  expectedHeight: number,
  expectedTotalDuration: number,
  seamTimestampsSeconds: number[]
): Promise<{ valid: boolean; reason?: string; probe: MediaProbeResult }> {
  const probe = await probeMediaFile(outputPath);
  if (!probe.isValid || !probe.hasVideo || !probe.hasAudio) {
    return { valid: false, reason: probe.error || 'Missing decodable video/audio stream', probe };
  }
  if (probe.width !== expectedWidth || probe.height !== expectedHeight) {
    return {
      valid: false,
      reason: `Dimensions ${probe.width}x${probe.height} != ${expectedWidth}x${expectedHeight}`,
      probe,
    };
  }
  if (Math.abs(probe.durationSeconds - expectedTotalDuration) > 0.85) {
    return {
      valid: false,
      reason: `Duration ${probe.durationSeconds}s differs from expected ${expectedTotalDuration}s`,
      probe,
    };
  }

  // Decode 1.5s across every segment transition seam to ensure zero avcC / SPS-PPS / AAC boundary errors
  const ffmpeg = getFfmpegPath();
  for (const seamSec of seamTimestampsSeconds) {
    if (seamSec <= 0 || seamSec >= expectedTotalDuration) continue;
    const windowStart = Math.max(0, seamSec - 0.5);
    const dec = spawnSync(
      ffmpeg,
      ['-hide_banner', '-v', 'error', '-ss', windowStart.toFixed(2), '-t', '1.5', '-i', outputPath, '-f', 'null', '-'],
      { encoding: 'utf8', timeout: 20_000 }
    );
    const errText = (dec.stderr || '').trim();
    if (dec.status !== 0 || errText.length > 0) {
      return {
        valid: false,
        reason: `Transition boundary decode error at t=${seamSec.toFixed(2)}s: ${errText.slice(0, 180) || `exit ${dec.status}`}`,
        probe,
      };
    }
  }

  return { valid: true, probe };
}

/**
 * Tested Single-Pass Full Filtergraph Renderer (Retained as WP02 Automatic Recovery Fallback).
 */
export async function render1080pMusicVideoFullFallback(
  options: VideoRenderOptions,
  resolved?: ResolvedThreePartInputs
): Promise<VideoRenderResult> {
  const inp = resolved || (await resolveThreePartInputs(options));
  fs.mkdirSync(path.dirname(options.outputPath), { recursive: true });

  const inputArgs: string[] = [];
  const filterParts: string[] = [];
  let inputIdx = 0;
  const vSegmentRefs: string[] = [];
  const aSegmentRefs: string[] = [];

  inputArgs.push('-i', inp.songAudioPath);
  const songAudioInputIdx = inputIdx++;

  // 1. Part A
  if (inp.hasPartA && inp.partADuration > 0) {
    let partAInputIdx: number;
    if (inp.isPartAVideo) {
      inputArgs.push('-stream_loop', '-1', '-t', String(inp.partADuration), '-i', inp.partAPath);
      partAInputIdx = inputIdx++;
    } else {
      inputArgs.push('-loop', '1', '-t', String(inp.partADuration), '-i', inp.partAPath);
      partAInputIdx = inputIdx++;
    }
    let partAFilter = `scale=${inp.targetWidth}:${inp.targetHeight}:force_original_aspect_ratio=decrease,pad=${inp.targetWidth}:${inp.targetHeight}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30`;
    if (
      inp.songStartsAtPartA &&
      options.format === 'lyric_master' &&
      inp.escapedBurnedSubtitlePath &&
      inp.escapedFontsDir
    ) {
      partAFilter += `,subtitles='${inp.escapedBurnedSubtitlePath}':fontsdir='${inp.escapedFontsDir}'`;
    }
    filterParts.push(`[${partAInputIdx}:v]${partAFilter}[v_part_a]`);

    if (inp.songStartsAtPartA) {
      filterParts.push(
        `[${songAudioInputIdx}:a]atrim=start=0:end=${inp.songStartOffset},asetpts=PTS-STARTPTS,aformat=sample_rates=48000:channel_layouts=stereo[a_part_a]`
      );
    } else if (inp.isPartAVideo && inp.partAAudioPolicy === 'preserve_part_a_audio' && inp.partAHasAudio) {
      filterParts.push(
        `[${partAInputIdx}:a]atrim=start=0:end=${inp.partADuration},asetpts=PTS-STARTPTS,aformat=sample_rates=48000:channel_layouts=stereo[a_part_a]`
      );
    } else {
      filterParts.push(`aevalsrc=0:d=${inp.partADuration}:s=48000:c=stereo[a_part_a]`);
    }
    vSegmentRefs.push('[v_part_a]');
    aSegmentRefs.push('[a_part_a]');
  }

  // 2. Part B
  let songBaseFilter = `scale=${inp.targetWidth}:${inp.targetHeight}:force_original_aspect_ratio=increase,crop=${inp.targetWidth}:${inp.targetHeight},setsar=1`;
  if (inp.isSongVideoVisual) {
    if (inp.songPlaybackMode === 'freeze_last_frame') {
      inputArgs.push('-i', inp.songVisualPath);
      const holdDuration = Math.max(0, inp.songPartBDuration - inp.songSourceDuration);
      songBaseFilter += `,tpad=stop_mode=clone:stop_duration=${holdDuration.toFixed(2)},trim=duration=${inp.songPartBDuration},fps=30`;
    } else if (inp.songPlaybackMode === 'stretch') {
      inputArgs.push('-i', inp.songVisualPath);
      const stretchRatio = (inp.songPartBDuration / Math.max(inp.songSourceDuration, 0.1)).toFixed(4);
      songBaseFilter += `,setpts=${stretchRatio}*PTS,fps=30,trim=duration=${inp.songPartBDuration}`;
    } else {
      inputArgs.push('-stream_loop', '-1', '-t', String(inp.songPartBDuration), '-i', inp.songVisualPath);
      songBaseFilter += ',fps=30';
    }
  } else {
    inputArgs.push('-loop', '1', '-t', String(inp.songPartBDuration), '-i', inp.songVisualPath);
    songBaseFilter += ',fps=30';
  }
  const songVisualInputIdx = inputIdx++;
  if (options.format === 'lyric_master' && inp.escapedBurnedSubtitlePath && inp.escapedFontsDir) {
    songBaseFilter += `,setpts=PTS+${inp.songStartOffset}/TB,subtitles='${inp.escapedBurnedSubtitlePath}':fontsdir='${inp.escapedFontsDir}',setpts=PTS-STARTPTS`;
  }
  filterParts.push(`[${songVisualInputIdx}:v]${songBaseFilter}[v_part_b]`);
  vSegmentRefs.push('[v_part_b]');
  filterParts.push(
    `[${songAudioInputIdx}:a]atrim=start=${inp.songStartOffset}:end=${inp.songDuration},asetpts=PTS-STARTPTS,aformat=sample_rates=48000:channel_layouts=stereo[a_part_b]`
  );
  aSegmentRefs.push('[a_part_b]');

  // 3. Part C
  if (inp.hasPartC && inp.promoDuration > 0) {
    inputArgs.push('-i', inp.promoVideoPath);
    const promoInputIdx = inputIdx++;
    filterParts.push(
      `[${promoInputIdx}:v]scale=${inp.targetWidth}:${inp.targetHeight}:force_original_aspect_ratio=decrease,pad=${inp.targetWidth}:${inp.targetHeight}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30[v_part_c]`
    );
    vSegmentRefs.push('[v_part_c]');
    if (inp.promoHasAudio && inp.promoAudioMode !== 'mute') {
      filterParts.push(`[${promoInputIdx}:a]aformat=sample_rates=48000:channel_layouts=stereo[a_part_c]`);
    } else {
      filterParts.push(`aevalsrc=0:d=${inp.promoDuration}:s=48000:c=stereo[a_part_c]`);
    }
    aSegmentRefs.push('[a_part_c]');
  }

  const concatCount = vSegmentRefs.length;
  let concatPairs = '';
  for (let i = 0; i < concatCount; i++) {
    concatPairs += `${vSegmentRefs[i]}${aSegmentRefs[i]}`;
  }
  filterParts.push(`${concatPairs}concat=n=${concatCount}:v=1:a=1[v][a]`);

  const totalDuration =
    Math.round((inp.partADuration + inp.songPartBDuration + (inp.hasPartC ? inp.promoDuration : 0)) * 100) / 100;
  const totalFrames = Math.max(1, Math.round(totalDuration * 30));

  const enc = await runFfmpegEncodeWithFallback({
    outputPath: options.outputPath,
    preferredEncoderId: options.preferredEncoderId,
    simulateHardwareEncoderFailure: options.simulateHardwareEncoderFailure,
    onProgress: (snap, encoder) => {
      options.onProgress?.({
        phase: 'fallback',
        percent: Math.min(99, Math.round((snap.frame / totalFrames) * 100)),
        processedFrames: snap.frame,
        totalFrames,
        fps: snap.fps,
        activeEncoder: encoder.shortLabel,
        cacheHits: 0,
        cacheMisses: concatCount,
      });
    },
    buildArgsForEncoder: (videoArgs) => [
      '-y',
      ...inputArgs,
      '-filter_complex',
      filterParts.join(';'),
      '-map',
      '[v]',
      '-map',
      '[a]',
      ...videoArgs,
      '-video_track_timescale',
      '15360',
      '-c:a',
      'aac',
      '-b:a',
      '320k',
      '-ar',
      '48000',
      '-ac',
      '2',
      '-movflags',
      '+faststart',
      options.outputPath,
    ],
  });

  const sha256 = computeMemoizedFileSha256(options.outputPath);
  return {
    outputPath: options.outputPath,
    format: options.format,
    orientation: inp.orientation,
    durationSeconds: totalDuration,
    partASeconds: inp.partADuration,
    partBSeconds: inp.songPartBDuration,
    partCSeconds: inp.hasPartC ? inp.promoDuration : undefined,
    width: inp.targetWidth,
    height: inp.targetHeight,
    sha256,
    engineUsed: 'ffmpeg',
    hasBurnedSubtitles: options.format === 'lyric_master',
    assemblyMethod: 'full_single_pass_fallback',
    encoderUsed: enc.encoderUsed.id,
    encoderShortLabel: enc.encoderUsed.shortLabel,
    hardwareFallbackTriggered: enc.fallbackTriggered,
    cacheHits: 0,
    cacheMisses: concatCount,
    averageFps: enc.averageFps,
    processedFrames: enc.processedFrames,
    encodeSeconds: enc.elapsedSeconds,
    assemblySeconds: 0,
  };
}

/**
 * Primary Authoritative 1080p Three-Part Video Renderer:
 * Uses Global Content-Addressed Media Cache (WP01) + Lossless Segment Stream-Copy Concatenation (WP02)
 * + Quality-Validated Hardware/CPU Encoder Selection (WP03) + Tested Full-Render Fallback.
 */
export async function render1080pMusicVideo(options: VideoRenderOptions): Promise<VideoRenderResult> {
  const hasFfmpeg = await isFfmpegAvailable();
  if (!hasFfmpeg) {
    throw new Error('FFmpeg is unavailable. Cannot render a genuine three-part video.');
  }

  try {
    fs.mkdirSync(path.dirname(options.outputPath), { recursive: true });
    const inp = await resolveThreePartInputs(options);

    if (options.forceFullRenderFallback) {
      return await render1080pMusicVideoFullFallback(options, inp);
    }

    const initialSelection = getSelectedWorkstationEncoder(options.preferredEncoderId);
    let activeEncoderId: EncoderId = initialSelection.spec.id;
    let activeEncoderSpec: EncoderCandidateSpec = initialSelection.spec;
    let hardwareFallbackTriggered = false;
    let cacheHits = 0;
    let cacheMisses = 0;
    let totalEncodeSeconds = 0;
    let totalProcessedFrames = 0;
    let weightedFpsSum = 0;

    const totalExpectedSeconds =
      inp.partADuration + inp.songPartBDuration + (inp.hasPartC ? inp.promoDuration : 0);
    const totalExpectedFrames = Math.max(1, Math.round(totalExpectedSeconds * 30));

    // Helper to build all enabled segments pinned to a single consistent `encoderId`
    const buildSegmentsForEncoder = async (
      pinnedEncoderId: EncoderId,
      allowFaultInjection: boolean
    ) => {
      cacheHits = 0;
      cacheMisses = 0;
      totalEncodeSeconds = 0;
      totalProcessedFrames = 0;
      weightedFpsSum = 0;

      // 1. Part C (Global 10m08s Promotional Cache — reused across ALL songs and formats)
      let segC: Awaited<ReturnType<typeof ensureCachedPartCPromoSegment>> | null = null;
      if (inp.hasPartC && inp.promoDuration > 0) {
        const partCFrames = Math.max(1, Math.round(inp.promoDuration * 30));
        segC = await ensureCachedPartCPromoSegment({
          promoVideoPath: inp.promoVideoPath,
          promoDurationSeconds: inp.promoDuration,
          promoHasAudio: inp.promoHasAudio,
          orientation: inp.orientation,
          audioMode: inp.promoAudioMode,
          playbackMode: inp.promoPlaybackMode,
          trimStartSeconds: inp.promoTrimStart,
          trimEndSeconds: inp.promoTrimEnd,
          preferredEncoderId: pinnedEncoderId,
          simulateHardwareEncoderFailure: allowFaultInjection,
          onProgress: (snap, enc) => {
            options.onProgress?.({
              phase: 'part-c',
              percent: Math.min(38, Math.round((snap.frame / partCFrames) * 38)),
              processedFrames: snap.frame,
              totalFrames: totalExpectedFrames,
              fps: snap.fps,
              activeEncoder: enc.shortLabel,
              cacheHits,
              cacheMisses,
            });
          },
        });
        if (segC.fallbackTriggered && segC.encoderUsed.id !== pinnedEncoderId) {
          hardwareFallbackTriggered = true;
          return { restartWithEncoderId: segC.encoderUsed.id as EncoderId };
        }
        if (segC.cacheHit) cacheHits++;
        else {
          cacheMisses++;
          totalEncodeSeconds += segC.encodeSeconds;
          totalProcessedFrames += segC.processedFrames;
          weightedFpsSum += segC.averageFps * segC.encodeSeconds;
        }
        activeEncoderSpec = segC.encoderUsed;
      }

      // 2. Part A (Thumbnail / Opener Cache — reused across Clean & Silent-Intro Lyric masters)
      let segA: Awaited<ReturnType<typeof ensureCachedPartASegment>> | null = null;
      if (inp.hasPartA && inp.partADuration > 0) {
        segA = await ensureCachedPartASegment({
          mediaPath: inp.partAPath,
          isVideo: inp.isPartAVideo,
          hasSourceAudio: inp.partAHasAudio,
          durationSeconds: inp.partADuration,
          orientation: inp.orientation,
          audioPolicy: inp.partAAudioPolicy,
          songAudioPath: inp.songAudioPath,
          songStartOffset: inp.songStartOffset,
          burnedSubtitlePath:
            inp.songStartsAtPartA && options.format === 'lyric_master' ? inp.burnedSubtitlePath : undefined,
          preferredEncoderId: pinnedEncoderId,
          simulateHardwareEncoderFailure: allowFaultInjection && !segC,
          onProgress: (snap, enc) => {
            options.onProgress?.({
              phase: 'part-a',
              percent: 40,
              processedFrames: snap.frame,
              totalFrames: totalExpectedFrames,
              fps: snap.fps,
              activeEncoder: enc.shortLabel,
              cacheHits,
              cacheMisses,
            });
          },
        });
        if (segA.fallbackTriggered && segA.encoderUsed.id !== pinnedEncoderId) {
          hardwareFallbackTriggered = true;
          return { restartWithEncoderId: segA.encoderUsed.id as EncoderId };
        }
        if (segA.cacheHit) cacheHits++;
        else {
          cacheMisses++;
          totalEncodeSeconds += segA.encodeSeconds;
          totalProcessedFrames += segA.processedFrames;
          weightedFpsSum += segA.averageFps * segA.encodeSeconds;
        }
        activeEncoderSpec = segA.encoderUsed;
      }

      // 3. Part B (Song Body using pre-cached 1080p Base Visual Loop)
      const partBFrames = Math.max(1, Math.round(inp.songPartBDuration * 30));
      const segB = await ensureCachedPartBSongSegment({
        visualSourcePath: inp.songVisualPath,
        isVideoVisual: inp.isSongVideoVisual,
        songAudioPath: inp.songAudioPath,
        songTotalDuration: inp.songDuration,
        songStartOffset: inp.songStartOffset,
        songPartBDuration: inp.songPartBDuration,
        playbackMode: inp.songPlaybackMode,
        loopStartSeconds: options.partB?.loopStartSeconds,
        loopEndSeconds: options.partB?.loopEndSeconds,
        sourceDurationSeconds: inp.songSourceDuration,
        orientation: inp.orientation,
        burnedSubtitlePath: options.format === 'lyric_master' ? inp.burnedSubtitlePath : undefined,
        preferredEncoderId: pinnedEncoderId,
        simulateHardwareEncoderFailure: allowFaultInjection && !segC && !segA,
        onProgress: (snap, enc) => {
          const bPct = Math.min(54, Math.round((snap.frame / partBFrames) * 54));
          options.onProgress?.({
            phase: 'part-b',
            percent: Math.min(95, 42 + bPct),
            processedFrames: snap.frame,
            totalFrames: partBFrames,
            fps: snap.fps,
            activeEncoder: enc.shortLabel,
            cacheHits,
            cacheMisses,
          });
        },
      });
      if (segB.fallbackTriggered && segB.encoderUsed.id !== pinnedEncoderId) {
        hardwareFallbackTriggered = true;
        return { restartWithEncoderId: segB.encoderUsed.id as EncoderId };
      }
      if (segB.cacheHit) cacheHits++;
      else {
        cacheMisses++;
        totalEncodeSeconds += segB.encodeSeconds;
        totalProcessedFrames += segB.processedFrames;
        weightedFpsSum += segB.averageFps * segB.encodeSeconds;
      }
      if (segB.baseVisualLoopCacheHit === true) cacheHits++;
      else if (segB.baseVisualLoopCacheHit === false) cacheMisses++;
      activeEncoderSpec = segB.encoderUsed;

      return { segA, segB, segC };
    };

    let built = await buildSegmentsForEncoder(activeEncoderId, Boolean(options.simulateHardwareEncoderFailure));
    if ('restartWithEncoderId' in built && built.restartWithEncoderId) {
      activeEncoderId = built.restartWithEncoderId;
      built = await buildSegmentsForEncoder(activeEncoderId, false);
    }

    if (!('segB' in built) || !built.segB) {
      throw new Error('Failed to build normalized segments for three-part assembly.');
    }

    const { segA, segB, segC } = built;
    const orderedSegments = [segA, segB, segC].filter(
      (s): s is NonNullable<typeof s> => Boolean(s && fs.existsSync(s.filePath))
    );

    // 4. Lossless Segment Stream-Copy Concatenation (WP02)
    const assemblyStart = performance.now();
    options.onProgress?.({
      phase: 'assembly',
      percent: 97,
      processedFrames: totalProcessedFrames,
      totalFrames: totalExpectedFrames,
      fps: totalEncodeSeconds > 0 ? Math.round(weightedFpsSum / totalEncodeSeconds) : 0,
      activeEncoder: activeEncoderSpec.shortLabel,
      cacheHits,
      cacheMisses,
    });

    if (options.simulateStreamCopyFailure) {
      console.warn('[VideoRenderer] Simulated stream-copy verification failure — invoking full single-pass fallback.');
      return await render1080pMusicVideoFullFallback(options, inp);
    }

    if (orderedSegments.length === 1) {
      fs.copyFileSync(orderedSegments[0].filePath, options.outputPath);
    } else {
      const tmpListDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-concat-'));
      const listFile = path.join(tmpListDir, 'segments.txt');
      try {
        const listBody = orderedSegments
          .map((seg) => `file '${seg.filePath.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`)
          .join('\n');
        fs.writeFileSync(listFile, `${listBody}\n`, 'utf8');

        const tmpOut = `${options.outputPath}.concat.${process.pid}.${Date.now()}.mp4`;
        const concatRun = spawnSync(
          getFfmpegPath(),
          [
            '-hide_banner',
            '-loglevel',
            'error',
            '-y',
            '-f',
            'concat',
            '-safe',
            '0',
            '-i',
            listFile,
            '-c',
            'copy',
            '-movflags',
            '+faststart',
            tmpOut,
          ],
          { encoding: 'utf8', timeout: 120_000 }
        );

        if (concatRun.status !== 0 || !fs.existsSync(tmpOut)) {
          try { fs.rmSync(tmpOut, { force: true }); } catch {}
          console.warn(
            `[VideoRenderer] Lossless concat exited ${concatRun.status} (${(concatRun.stderr || '').slice(0, 200)}). Falling back to full single-pass render.`
          );
          return await render1080pMusicVideoFullFallback(options, inp);
        }

        if (fs.existsSync(options.outputPath)) {
          try { fs.rmSync(options.outputPath, { force: true }); } catch {}
        }
        fs.renameSync(tmpOut, options.outputPath);
      } finally {
        try {
          fs.rmSync(tmpListDir, { recursive: true, force: true });
        } catch {}
      }
    }

    const assemblySeconds = Number(((performance.now() - assemblyStart) / 1000).toFixed(2));
    const expectedTotalDuration =
      Math.round(
        ((segA?.durationSeconds || 0) + segB.durationSeconds + (segC?.durationSeconds || 0)) * 100
      ) / 100;
    const seams: number[] = [];
    if (segA) seams.push(segA.durationSeconds);
    if (segC) seams.push((segA?.durationSeconds || 0) + segB.durationSeconds);

    const verification = await verifyConcatenatedOutput(
      options.outputPath,
      inp.targetWidth,
      inp.targetHeight,
      expectedTotalDuration,
      seams
    );
    if (!verification.valid) {
      console.warn(
        `[VideoRenderer] Stream-copy verification flagged "${verification.reason}". Automatically recovering via full single-pass render.`
      );
      return await render1080pMusicVideoFullFallback(options, inp);
    }

    const sha256 = computeMemoizedFileSha256(options.outputPath);
    const avgFps =
      totalEncodeSeconds > 0 ? Number((weightedFpsSum / totalEncodeSeconds).toFixed(1)) : 0;

    options.onProgress?.({
      phase: 'assembly',
      percent: 100,
      processedFrames: totalExpectedFrames,
      totalFrames: totalExpectedFrames,
      fps: avgFps,
      activeEncoder: activeEncoderSpec.shortLabel,
      cacheHits,
      cacheMisses,
    });

    console.log(
      `[VideoRenderer] Completed ${options.format} (${inp.orientation}) via segment_stream_copy: encoder=${activeEncoderSpec.id} cacheHits=${cacheHits} cacheMisses=${cacheMisses} encode=${totalEncodeSeconds.toFixed(1)}s assembly=${assemblySeconds}s avgFps=${avgFps}`
    );

    return {
      outputPath: options.outputPath,
      format: options.format,
      orientation: inp.orientation,
      durationSeconds: verification.probe.durationSeconds,
      partASeconds: segA ? segA.durationSeconds : 0,
      partBSeconds: segB.durationSeconds,
      partCSeconds: segC ? segC.durationSeconds : undefined,
      width: inp.targetWidth,
      height: inp.targetHeight,
      sha256,
      engineUsed: 'ffmpeg',
      hasBurnedSubtitles: options.format === 'lyric_master',
      assemblyMethod: 'segment_stream_copy',
      encoderUsed: activeEncoderSpec.id,
      encoderShortLabel: activeEncoderSpec.shortLabel,
      hardwareFallbackTriggered,
      cacheHits,
      cacheMisses,
      partACacheHit: segA ? segA.cacheHit : undefined,
      partBCacheHit: segB.cacheHit,
      partBBaseCacheHit: segB.baseVisualLoopCacheHit,
      partCCacheHit: segC ? segC.cacheHit : undefined,
      partBSegmentPath: segB.filePath,
      averageFps: avgFps,
      processedFrames: totalProcessedFrames,
      encodeSeconds: Number(totalEncodeSeconds.toFixed(2)),
      assemblySeconds,
    };
  } catch (err: any) {
    throw new Error(`Three-part video render failed: ${err.message}`);
  }
}
