/**
 * server/services/hardware-encoder.ts
 *
 * SufiPulse Hybrid Studio V1.0 — Work Package 03: Hardware Acceleration & Quality-Validated Encoder Selector.
 *
 * Responsibilities:
 *  1. Benchmarks workstation encoders (AMD AMF h264_amf, Intel Quick Sync h264_qsv, CPU libx264)
 *     against a CRF-16 reference render with burned 4-script SCRS v1.5 Urdu Nastaliq captions.
 *  2. Enforces strict quality & compatibility gates before permitting any encoder in production:
 *       - SSIM >= 0.985 (caption edge sharpness & Nastaliq ligature clarity)
 *       - PSNR >= 42.0 dB
 *       - H.264 High@L4.1 yuv420p + 48kHz stereo AAC playback compatibility
 *       - Zero-error lossless `-f concat -c copy` segment join compatibility
 *  3. Automatically selects the fastest encoder meeting all quality standards and caches the
 *     verified workstation profile in `.data/media-cache/encoder-profile.json`.
 *  4. Provides automatic CPU (`libx264`) fallback if a hardware encoder fails at runtime.
 *  5. Enforces workstation concurrency throttling (max 1 heavy encode at a time + reserved CPU cores)
 *     so the Production Cockpit UI, audio playback, and OS remain responsive.
 */

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export type EncoderId = 'h264_amf' | 'h264_qsv' | 'libx264_veryfast' | 'libx264_fast';

export interface EncoderCandidateSpec {
  id: EncoderId;
  displayName: string;
  shortLabel: string;
  isHardware: boolean;
  codecName: string;
  buildVideoArgs: (cpuThreads: number) => string[];
}

export interface EncoderBenchmarkEntry {
  id: EncoderId;
  displayName: string;
  shortLabel: string;
  isHardware: boolean;
  available: boolean;
  encodeSeconds: number;
  fps: number;
  ssim: number | null;
  psnrDb: number | null;
  sizeKB: number;
  bitrateKbps: number;
  audioIntegrityValid: boolean;
  playbackCompatible: boolean;
  concatCompatible: boolean;
  qualityApproved: boolean;
  rejectionReason: string | null;
}

export interface WorkstationEncoderProfile {
  schemaVersion: 'HS-V1.0-ENC-1';
  benchmarkedAt: string;
  cpuModel: string;
  logicalCores: number;
  reservedFreeCores: number;
  encodeThreadLimit: number;
  maxConcurrentVideoEncodes: number;
  qualityThresholds: {
    minSsim: number;
    minPsnrDb: number;
  };
  selectedEncoderId: EncoderId;
  selectedDisplayName: string;
  selectedShortLabel: string;
  fallbackEncoderId: EncoderId;
  candidates: EncoderBenchmarkEntry[];
}

export interface FfmpegProgressSnapshot {
  frame: number;
  fps: number;
  outTimeSeconds: number;
  speedMultiplier: number;
  bitrateKbps: number;
}

const QUALITY_THRESHOLDS = {
  minSsim: 0.985,
  minPsnrDb: 42.0,
} as const;

export function getRecommendedEncodeThreads(): {
  logicalCores: number;
  reservedFreeCores: number;
  encodeThreadLimit: number;
} {
  const logicalCores = Math.max(2, os.cpus()?.length || 8);
  const reservedFreeCores = logicalCores >= 16 ? 6 : logicalCores >= 8 ? 3 : 1;
  const encodeThreadLimit = Math.max(2, logicalCores - reservedFreeCores);
  return { logicalCores, reservedFreeCores, encodeThreadLimit };
}

export const ENCODER_CANDIDATES: Record<EncoderId, EncoderCandidateSpec> = {
  h264_amf: {
    id: 'h264_amf',
    displayName: 'AMD AMF (Radeon RX 580 Hardware)',
    shortLabel: 'AMD AMF',
    isHardware: true,
    codecName: 'h264_amf',
    buildVideoArgs: () => [
      '-c:v', 'h264_amf',
      '-quality', 'balanced',
      '-rc', 'cqp',
      '-qp_i', '18',
      '-qp_p', '19',
      '-bf', '0',
      '-g', '60',
      '-profile:v', 'high',
      '-level', '4.1',
      '-pix_fmt', 'yuv420p',
    ],
  },
  h264_qsv: {
    id: 'h264_qsv',
    displayName: 'Intel Quick Sync (UHD Graphics 770 Hardware)',
    shortLabel: 'Intel QSV',
    isHardware: true,
    codecName: 'h264_qsv',
    buildVideoArgs: () => [
      '-c:v', 'h264_qsv',
      '-preset', 'fast',
      '-global_quality', '19',
      '-bf', '0',
      '-g', '60',
      '-profile:v', 'high',
      '-level', '4.1',
      '-pix_fmt', 'nv12',
    ],
  },
  libx264_veryfast: {
    id: 'libx264_veryfast',
    displayName: 'CPU libx264 (Intel Core i7-12700K High-Throughput)',
    shortLabel: 'CPU libx264',
    isHardware: false,
    codecName: 'libx264',
    buildVideoArgs: (cpuThreads: number) => [
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-crf', '18',
      '-threads', String(cpuThreads),
      '-bf', '0',
      '-g', '60',
      '-sc_threshold', '0',
      '-flags', '+cgop',
      '-profile:v', 'high',
      '-level', '4.1',
      '-pix_fmt', 'yuv420p',
    ],
  },
  libx264_fast: {
    id: 'libx264_fast',
    displayName: 'CPU libx264 (Reference Fallback CRF 19)',
    shortLabel: 'CPU libx264 (Fallback)',
    isHardware: false,
    codecName: 'libx264',
    buildVideoArgs: (cpuThreads: number) => [
      '-c:v', 'libx264',
      '-preset', 'fast',
      '-crf', '19',
      '-threads', String(cpuThreads),
      '-bf', '0',
      '-g', '60',
      '-sc_threshold', '0',
      '-flags', '+cgop',
      '-profile:v', 'high',
      '-level', '4.1',
      '-pix_fmt', 'yuv420p',
    ],
  },
};

export function getMediaCacheRoot(): string {
  if (process.env.SUFIPULSE_MEDIA_CACHE_DIR) {
    return path.resolve(process.env.SUFIPULSE_MEDIA_CACHE_DIR);
  }
  return path.join(process.cwd(), '.data', 'media-cache');
}

function getEncoderProfilePath(): string {
  return path.join(getMediaCacheRoot(), 'encoder-profile.json');
}

function resolveFfmpegBin(): string {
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

function resolveFfprobeBin(): string {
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

// ─── Workstation Video Concurrency Semaphore ─────────────────────────────────
// Serializes heavy 1080p video encodes so parallel requests never saturate all 20 CPU threads or GPU VRAM.
let activeEncodeCount = 0;
const MAX_CONCURRENT_VIDEO_ENCODES = 1;
const encodeWaitQueue: Array<() => void> = [];

export async function withWorkstationEncodeSlot<T>(task: () => Promise<T>): Promise<T> {
  if (activeEncodeCount >= MAX_CONCURRENT_VIDEO_ENCODES) {
    await new Promise<void>((resolve) => encodeWaitQueue.push(resolve));
  }
  activeEncodeCount++;
  try {
    return await task();
  } finally {
    activeEncodeCount = Math.max(0, activeEncodeCount - 1);
    const next = encodeWaitQueue.shift();
    if (next) next();
  }
}

export function getActiveWorkstationEncodeCount(): number {
  return activeEncodeCount;
}

/**
 * Build a temporary representative 4-language SCRS v1.5 ASS file for encoder quality benchmarking
 * (used when benchmarking without touching any specific song draft).
 */
function writeRepresentativeBenchmarkAss(assPath: string): void {
  const ass = [
    '[Script Info]',
    'Title: SufiPulse Encoder Quality Benchmark (SCRS v1.5)',
    'ScriptType: v4.00+',
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    'YCbCr Matrix: TV.709',
    'PlayResX: 1920',
    'PlayResY: 1080',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    'Style: Urdu,Noto Nastaliq Urdu,82,&H00FFFFFF,&H00FFFFFF,&H000C0C0E,&H78000000,-1,0,0,0,100,100,0,0,1,2.9,1.2,5,315,315,0,1',
    'Style: RomanUrdu,Segoe UI,50,&H00FFFFFF,&H003DC8FF,&H000C0C0E,&H78000000,0,0,0,0,100,100,0.25,0,1,2.2,1.0,5,315,315,0,1',
    'Style: Hindi,Nirmala UI,50,&H00FFFFFF,&H00FFFFFF,&H000C0C0E,&H78000000,0,0,0,0,100,100,0,0,1,2.6,1.0,5,315,315,0,1',
    'Style: English,Segoe UI,42,&H00FFFFFF,&H00FFFFFF,&H000C0C0E,&H78000000,0,0,0,0,100,100,0.2,0,1,2.2,1.0,5,315,315,0,1',
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    'Dialogue: 0,0:00:00.20,0:00:14.80,Urdu,,0,0,0,,{\\an5\\pos(959,465)\\fs82}یہ حقیقت ہے یا کوئی خواب',
    'Dialogue: 1,0:00:00.20,0:00:07.50,RomanUrdu,,0,0,0,,{\\an5\\pos(959,605)\\fs50}Ye {\\c&H003DC8FF&}haqeeqat{\\c&H00FFFFFF&} hai ya koi khwaab',
    'Dialogue: 1,0:00:07.50,0:00:14.80,RomanUrdu,,0,0,0,,{\\an5\\pos(959,605)\\fs50}Ye haqeeqat hai ya koi {\\c&H003DC8FF&}khwaab{\\c&H00FFFFFF&}',
    'Dialogue: 2,0:00:00.20,0:00:14.80,Hindi,,0,0,0,,{\\an5\\pos(959,690)\\fs50}ये हक़ीक़त है या कोई ख़्वाब',
    'Dialogue: 3,0:00:00.20,0:00:14.80,English,,0,0,0,,{\\an5\\pos(959,772)\\fs42}Is this reality or merely a dream',
  ].join('\n');
  fs.writeFileSync(assPath, ass, 'utf8');
}

function findRepresentativeBackgroundSource(): string | null {
  const candidates = [
    path.join(process.cwd(), '.data', 'shared-assets', 'canva_part_b_original_4s.mp4'),
    path.join(process.cwd(), '.data', 'pipeline-drafts', 'draft_1797038874746_09c69b73', 'video', 'canva_part_b_original_4s.mp4'),
    path.join(process.cwd(), '.data', 'shared-assets', 'canva_part_c_fixed_608s.mp4'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

/**
 * Benchmark all candidate encoders on representative 1080p 30fps burned-caption footage
 * and persist the certified profile in `.data/media-cache/encoder-profile.json`.
 */
export function benchmarkAndSelectWorkstationEncoder(options?: {
  forceRefresh?: boolean;
  durationSeconds?: number;
}): WorkstationEncoderProfile {
  const profilePath = getEncoderProfilePath();
  if (!options?.forceRefresh && fs.existsSync(profilePath)) {
    try {
      const existing = JSON.parse(fs.readFileSync(profilePath, 'utf8')) as WorkstationEncoderProfile;
      if (
        existing?.schemaVersion === 'HS-V1.0-ENC-1' &&
        existing.selectedEncoderId &&
        ENCODER_CANDIDATES[existing.selectedEncoderId]
      ) {
        return existing;
      }
    } catch {}
  }

  const ffmpeg = resolveFfmpegBin();
  const ffprobe = resolveFfprobeBin();
  const { logicalCores, reservedFreeCores, encodeThreadLimit } = getRecommendedEncodeThreads();
  const cpuModel = os.cpus()?.[0]?.model?.trim() || 'Unknown CPU';
  const durSec = Math.max(6, Math.min(20, options?.durationSeconds ?? 12)); // 360 frames at 30fps

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-hw-bench-'));
  try {
    const assPath = path.join(tmpDir, 'bench_scrs_v15.ass');
    writeRepresentativeBenchmarkAss(assPath);
    const escAss = assPath.replace(/\\/g, '/').replace(/:/g, '\\:');
    const fontsDir = path.join(process.cwd(), 'public', 'fonts').replace(/\\/g, '/').replace(/:/g, '\\:');

    // Prepare a normalized 1920x1080 30fps CFR source clip (matching our cached Part B 1080p loop)
    const src1080 = path.join(tmpDir, 'src_1080p.mp4');
    const bgSource = findRepresentativeBackgroundSource();
    if (bgSource) {
      spawnSync(ffmpeg, [
        '-hide_banner', '-loglevel', 'error', '-y',
        '-stream_loop', '-1', '-t', '4', '-i', bgSource,
        '-vf', 'scale=1920:1080:force_original_aspect_ratio=increase,crop=1920:1080,setsar=1,fps=30',
        '-an', '-c:v', 'libx264', '-preset', 'fast', '-crf', '14', '-pix_fmt', 'yuv420p',
        src1080,
      ], { timeout: 45_000 });
    } else {
      spawnSync(ffmpeg, [
        '-hide_banner', '-loglevel', 'error', '-y',
        '-f', 'lavfi', '-t', '4', '-i', 'testsrc2=size=1920x1080:rate=30',
        '-c:v', 'libx264', '-preset', 'fast', '-crf', '14', '-pix_fmt', 'yuv420p',
        src1080,
      ], { timeout: 30_000 });
    }

    // Build CRF-16 reference master with burned SCRS v1.5 Nastaliq + 48kHz stereo sine audio
    const refMp4 = path.join(tmpDir, 'ref_crf16.mp4');
    const vf = `subtitles='${escAss}':fontsdir='${fontsDir}',fps=30`;
    spawnSync(ffmpeg, [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-stream_loop', '-1', '-t', String(durSec), '-i', src1080,
      '-f', 'lavfi', '-t', String(durSec), '-i', 'sine=frequency=440:sample_rate=48000',
      '-vf', vf,
      '-af', `aformat=sample_rates=48000:channel_layouts=stereo,atrim=0:${durSec},asetpts=PTS-STARTPTS`,
      '-r', '30',
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '16', '-pix_fmt', 'yuv420p',
      '-video_track_timescale', '15360',
      '-c:a', 'aac', '-b:a', '320k', '-ar', '48000', '-ac', '2',
      refMp4,
    ], { timeout: 90_000 });

    const orderedIds: EncoderId[] = ['h264_amf', 'h264_qsv', 'libx264_veryfast', 'libx264_fast'];
    const results: EncoderBenchmarkEntry[] = [];

    for (const id of orderedIds) {
      const spec = ENCODER_CANDIDATES[id];
      const outMp4 = path.join(tmpDir, `cand_${id}.mp4`);
      const outPart2 = path.join(tmpDir, `cand_${id}_p2.mp4`);
      const vArgs = spec.buildVideoArgs(encodeThreadLimit);

      const t0 = performance.now();
      const encRun = spawnSync(ffmpeg, [
        '-hide_banner', '-loglevel', 'error', '-y',
        '-stream_loop', '-1', '-t', String(durSec), '-i', src1080,
        '-f', 'lavfi', '-t', String(durSec), '-i', 'sine=frequency=440:sample_rate=48000',
        '-vf', vf,
        '-af', `aformat=sample_rates=48000:channel_layouts=stereo,atrim=0:${durSec},asetpts=PTS-STARTPTS`,
        '-r', '30',
        ...vArgs,
        '-video_track_timescale', '15360',
        '-c:a', 'aac', '-b:a', '320k', '-ar', '48000', '-ac', '2',
        '-movflags', '+faststart',
        outMp4,
      ], { encoding: 'utf8', timeout: 90_000 });
      const encodeSeconds = Math.max(0.05, (performance.now() - t0) / 1000);

      if (encRun.status !== 0 || !fs.existsSync(outMp4) || fs.statSync(outMp4).size < 10_000) {
        results.push({
          id,
          displayName: spec.displayName,
          shortLabel: spec.shortLabel,
          isHardware: spec.isHardware,
          available: false,
          encodeSeconds: Number(encodeSeconds.toFixed(2)),
          fps: 0,
          ssim: null,
          psnrDb: null,
          sizeKB: 0,
          bitrateKbps: 0,
          audioIntegrityValid: false,
          playbackCompatible: false,
          concatCompatible: false,
          qualityApproved: false,
          rejectionReason: `Encoder unavailable or failed: ${(encRun.stderr || '').trim().slice(0, 160) || `exit ${encRun.status}`}`,
        });
        continue;
      }

      const sizeBytes = fs.statSync(outMp4).size;
      const sizeKB = Math.round(sizeBytes / 1024);
      const fps = (durSec * 30) / encodeSeconds;
      const bitrateKbps = Math.round(((sizeBytes * 8) / durSec) / 1000);

      // Probe playback & audio integrity
      let playbackCompatible = false;
      let audioIntegrityValid = false;
      const probeRun = spawnSync(ffprobe, [
        '-v', 'error', '-show_streams', '-show_format', '-of', 'json', outMp4,
      ], { encoding: 'utf8', timeout: 15_000 });
      if (probeRun.status === 0) {
        try {
          const info = JSON.parse(probeRun.stdout || '{}');
          const streams: any[] = Array.isArray(info.streams) ? info.streams : [];
          const vs = streams.find((s) => s.codec_type === 'video');
          const as = streams.find((s) => s.codec_type === 'audio');
          playbackCompatible = Boolean(
            vs &&
              vs.codec_name === 'h264' &&
              vs.pix_fmt === 'yuv420p' &&
              Number(vs.width) === 1920 &&
              Number(vs.height) === 1080
          );
          audioIntegrityValid = Boolean(
            as &&
              as.codec_name === 'aac' &&
              Number(as.sample_rate) === 48000 &&
              Number(as.channels) === 2
          );
        } catch {}
      }

      // Measure SSIM & PSNR against CRF-16 reference
      const qRun = spawnSync(ffmpeg, [
        '-hide_banner', '-i', outMp4, '-i', refMp4,
        '-lavfi', '[0:v][1:v]ssim;[0:v][1:v]psnr',
        '-f', 'null', '-',
      ], { encoding: 'utf8', timeout: 45_000 });
      const qLog = `${qRun.stderr || ''}\n${qRun.stdout || ''}`;
      const ssimMatch = qLog.match(/All:([0-9.]+)/);
      const psnrMatch = qLog.match(/average:([0-9.]+)/);
      const ssim = ssimMatch ? Number(ssimMatch[1]) : null;
      const psnrDb = psnrMatch ? Number(psnrMatch[1]) : null;

      // Test lossless 2-segment `-f concat -c copy` compatibility
      spawnSync(ffmpeg, [
        '-hide_banner', '-loglevel', 'error', '-y',
        '-t', '2', '-i', src1080,
        '-f', 'lavfi', '-t', '2', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000',
        '-vf', 'fps=30',
        '-af', 'aformat=sample_rates=48000:channel_layouts=stereo,atrim=0:2,asetpts=PTS-STARTPTS',
        '-r', '30',
        ...vArgs,
        '-video_track_timescale', '15360',
        '-c:a', 'aac', '-b:a', '320k', '-ar', '48000', '-ac', '2',
        outPart2,
      ], { timeout: 30_000 });

      let concatCompatible = false;
      if (fs.existsSync(outPart2)) {
        const listTxt = path.join(tmpDir, `list_${id}.txt`);
        const joinedMp4 = path.join(tmpDir, `joined_${id}.mp4`);
        fs.writeFileSync(
          listTxt,
          `file '${outPart2.replace(/\\/g, '/')}'\nfile '${outMp4.replace(/\\/g, '/')}'\n`,
          'utf8'
        );
        const cRun = spawnSync(ffmpeg, [
          '-hide_banner', '-loglevel', 'error', '-y',
          '-f', 'concat', '-safe', '0', '-i', listTxt,
          '-c', 'copy', '-movflags', '+faststart',
          joinedMp4,
        ], { encoding: 'utf8', timeout: 20_000 });
        if (cRun.status === 0 && fs.existsSync(joinedMp4)) {
          const decRun = spawnSync(ffmpeg, [
            '-hide_banner', '-v', 'error', '-i', joinedMp4, '-f', 'null', '-',
          ], { encoding: 'utf8', timeout: 30_000 });
          concatCompatible = decRun.status === 0 && !(decRun.stderr || '').trim();
        }
      }

      const reasons: string[] = [];
      if (!playbackCompatible) reasons.push('Playback stream format did not match H.264 yuv420p 1920x1080');
      if (!audioIntegrityValid) reasons.push('Audio stream did not match AAC 48kHz stereo');
      if (!concatCompatible) reasons.push('Failed lossless -c copy segment concatenation decode check');
      if (ssim === null || ssim < QUALITY_THRESHOLDS.minSsim) {
        reasons.push(`SSIM ${ssim ?? 'null'} < ${QUALITY_THRESHOLDS.minSsim}`);
      }
      if (psnrDb === null || psnrDb < QUALITY_THRESHOLDS.minPsnrDb) {
        reasons.push(`PSNR ${psnrDb ?? 'null'} dB < ${QUALITY_THRESHOLDS.minPsnrDb} dB`);
      }

      results.push({
        id,
        displayName: spec.displayName,
        shortLabel: spec.shortLabel,
        isHardware: spec.isHardware,
        available: true,
        encodeSeconds: Number(encodeSeconds.toFixed(2)),
        fps: Number(fps.toFixed(1)),
        ssim: ssim !== null ? Number(ssim.toFixed(6)) : null,
        psnrDb: psnrDb !== null ? Number(psnrDb.toFixed(2)) : null,
        sizeKB,
        bitrateKbps,
        audioIntegrityValid,
        playbackCompatible,
        concatCompatible,
        qualityApproved: reasons.length === 0,
        rejectionReason: reasons.length > 0 ? reasons.join('; ') : null,
      });
    }

    // Automatically select the fastest encoder passing all quality & concat gates
    const approved = results.filter((r) => r.qualityApproved).sort((a, b) => b.fps - a.fps);
    const winner = approved[0] || results.find((r) => r.id === 'libx264_fast' && r.available);
    const selectedId: EncoderId = winner?.id || 'libx264_fast';
    const selectedSpec = ENCODER_CANDIDATES[selectedId];

    const profile: WorkstationEncoderProfile = {
      schemaVersion: 'HS-V1.0-ENC-1',
      benchmarkedAt: new Date().toISOString(),
      cpuModel,
      logicalCores,
      reservedFreeCores,
      encodeThreadLimit,
      maxConcurrentVideoEncodes: MAX_CONCURRENT_VIDEO_ENCODES,
      qualityThresholds: { ...QUALITY_THRESHOLDS },
      selectedEncoderId: selectedId,
      selectedDisplayName: selectedSpec.displayName,
      selectedShortLabel: selectedSpec.shortLabel,
      fallbackEncoderId: 'libx264_veryfast',
      candidates: results,
    };

    fs.mkdirSync(path.dirname(profilePath), { recursive: true });
    fs.writeFileSync(profilePath, JSON.stringify(profile, null, 2), 'utf8');
    return profile;
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }
}

export function getSelectedWorkstationEncoder(preferredEncoderId?: EncoderId): {
  profile: WorkstationEncoderProfile;
  spec: EncoderCandidateSpec;
  videoArgs: string[];
} {
  const profile = benchmarkAndSelectWorkstationEncoder();
  const id = preferredEncoderId && ENCODER_CANDIDATES[preferredEncoderId]
    ? preferredEncoderId
    : profile.selectedEncoderId;
  const spec = ENCODER_CANDIDATES[id];
  return {
    profile,
    spec,
    videoArgs: spec.buildVideoArgs(profile.encodeThreadLimit),
  };
}

/**
 * Spawn FFmpeg asynchronously with structured `-progress pipe:1` telemetry parsing
 * and automatic CPU (`libx264`) fallback when a hardware encoder fails.
 */
export async function runFfmpegEncodeWithFallback(params: {
  buildArgsForEncoder: (videoArgs: string[], encoderSpec: EncoderCandidateSpec) => string[];
  outputPath: string;
  preferredEncoderId?: EncoderId;
  /** Test-only hook for WP09 hardware failure & CPU fallback regression verification */
  simulateHardwareEncoderFailure?: boolean;
  onProgress?: (snap: FfmpegProgressSnapshot, activeEncoder: EncoderCandidateSpec) => void;
}): Promise<{
  encoderUsed: EncoderCandidateSpec;
  fallbackTriggered: boolean;
  fallbackReason?: string;
  averageFps: number;
  processedFrames: number;
  elapsedSeconds: number;
}> {
  const ffmpeg = resolveFfmpegBin();
  const primary = getSelectedWorkstationEncoder(params.preferredEncoderId);

  const runOnce = async (spec: EncoderCandidateSpec, videoArgs: string[], injectFault: boolean) => {
    const t0 = performance.now();
    let lastFrame = 0;
    let lastFps = 0;

    if (injectFault) {
      throw new Error(`Simulated hardware encoder fault on ${spec.id} (${spec.displayName})`);
    }

    const rawArgs = params.buildArgsForEncoder(videoArgs, spec);
    const fullArgs = ['-hide_banner', '-loglevel', 'error', '-progress', 'pipe:1', '-nostats', ...rawArgs];

    await new Promise<void>((resolve, reject) => {
      const proc = spawn(ffmpeg, fullArgs);
      let stderr = '';
      let stdoutBuf = '';
      const progressBlock: Record<string, string> = {};

      proc.stdout.on('data', (chunk) => {
        stdoutBuf += chunk.toString();
        const lines = stdoutBuf.split(/\r?\n/);
        stdoutBuf = lines.pop() || '';
        for (const line of lines) {
          const eq = line.indexOf('=');
          if (eq <= 0) continue;
          const k = line.slice(0, eq).trim();
          const v = line.slice(eq + 1).trim();
          progressBlock[k] = v;
          if (k === 'progress') {
            const frame = parseInt(progressBlock.frame || '0', 10) || 0;
            const fps = parseFloat(progressBlock.fps || '0') || 0;
            const outUs = parseInt(progressBlock.out_time_us || progressBlock.out_time_ms || '0', 10) || 0;
            const speedStr = (progressBlock.speed || '0').replace(/x$/i, '');
            const speed = parseFloat(speedStr) || 0;
            const bitrateStr = (progressBlock.bitrate || '0').replace(/kbits\/s$/i, '');
            const bitrate = parseFloat(bitrateStr) || 0;
            if (frame > 0) lastFrame = frame;
            if (fps > 0) lastFps = fps;
            params.onProgress?.(
              {
                frame,
                fps,
                outTimeSeconds: outUs / 1_000_000,
                speedMultiplier: speed,
                bitrateKbps: bitrate,
              },
              spec
            );
          }
        }
      });

      proc.stderr.on('data', (d) => {
        stderr += d.toString();
      });
      proc.on('error', reject);
      proc.on('close', (code) => {
        if (code === 0 && fs.existsSync(params.outputPath) && fs.statSync(params.outputPath).size > 512) {
          resolve();
        } else {
          reject(
            new Error(
              `FFmpeg encode (${spec.id}) exited with code ${code}. Stderr: ${stderr.trim().slice(-500)}`
            )
          );
        }
      });
    });

    const elapsedSeconds = Math.max(0.05, (performance.now() - t0) / 1000);
    const averageFps = lastFrame > 0 ? lastFrame / elapsedSeconds : lastFps;
    return {
      elapsedSeconds: Number(elapsedSeconds.toFixed(2)),
      averageFps: Number(averageFps.toFixed(1)),
      processedFrames: lastFrame,
    };
  };

  return withWorkstationEncodeSlot(async () => {
    const shouldInjectFault = Boolean(params.simulateHardwareEncoderFailure && primary.spec.isHardware);
    try {
      const stats = await runOnce(primary.spec, primary.videoArgs, shouldInjectFault);
      return {
        encoderUsed: primary.spec,
        fallbackTriggered: false,
        ...stats,
      };
    } catch (primaryErr: any) {
      // Automatic CPU Fallback when hardware encoder fails or when libx264_veryfast needs libx264_fast retry
      const fallbackId: EncoderId = primary.spec.isHardware ? 'libx264_veryfast' : 'libx264_fast';
      if (fallbackId === primary.spec.id) {
        throw primaryErr;
      }
      const fbSpec = ENCODER_CANDIDATES[fallbackId];
      const fbArgs = fbSpec.buildVideoArgs(primary.profile.encodeThreadLimit);
      const reason = String(primaryErr?.message || primaryErr).slice(0, 300);
      console.warn(
        `[HardwareEncoder] Primary encoder ${primary.spec.id} failed (${reason}). Automatically falling back to ${fbSpec.id}...`
      );
      try {
        if (fs.existsSync(params.outputPath)) fs.rmSync(params.outputPath, { force: true });
      } catch {}
      const stats = await runOnce(fbSpec, fbArgs, false);
      return {
        encoderUsed: fbSpec,
        fallbackTriggered: true,
        fallbackReason: reason,
        ...stats,
      };
    }
  });
}
