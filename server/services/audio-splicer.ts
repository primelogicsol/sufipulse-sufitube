/**
 * server/services/audio-splicer.ts
 *
 * Authoritative Lossless Audio Splicing, DSP Processing & Real Decoded Waveform Engine.
 * Features:
 *  - Non-destructive Edit Decision List (EDL) execution: never alters original source files.
 *  - Full segment DSP: source trim, destination timestamp, gain (dB), peak-safe loudness normalization,
 *    fade-in, fade-out, stereo channel balance (pan), crossfade, gapless cut, and intentional silence.
 *  - Native 48kHz / 16-bit Stereo PCM WAV engine (with automatic sample-rate & mono->stereo conformance)
 *    + FFmpeg filter-complex engine for compressed MP3/M4A/FLAC sources.
 *  - Real decoded PCM waveform peak/RMS envelope extractor cached by SHA-256.
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import type { AudioAssemblyEDL, VariantSource } from '@/server/types/pipeline-draft';

export interface SplicerRenderResult {
  outputPath: string;
  durationSeconds: number;
  sampleRate: number;
  bitDepth: number;
  channels: number;
  sha256: string;
  engineUsed: 'ffmpeg' | 'native_pcm_wav';
}

export interface DecodedWaveformData {
  sha256: string;
  durationSeconds: number;
  windowStartSeconds?: number;
  windowEndSeconds?: number;
  sampleRate: number;
  bitDepth: number;
  channels: number;
  peakDb: number;
  integratedRmsDb: number;
  clippedSampleCount: number;
  buckets: number;
  /** Normalized peak amplitude [0..1] per time bucket from actual decoded PCM samples. */
  peaks: number[];
  /** Normalized RMS energy [0..1] per time bucket from actual decoded PCM samples. */
  rms: number[];
  /** Normalized vocal-band presence [0..1] per time bucket (distinguishes vocal vs. instrumental passages). */
  vocalPresence?: number[];
}

export function getAudioFfmpegPath(): string {
  if (process.env.FFMPEG_PATH && fs.existsSync(process.env.FFMPEG_PATH)) {
    return process.env.FFMPEG_PATH;
  }
  const wingetLink = 'C:\\Users\\Fayaz\\AppData\\Local\\Microsoft\\WinGet\\Links\\ffmpeg.exe';
  if (fs.existsSync(wingetLink)) return wingetLink;
  const wingetFfmpeg =
    'C:\\Users\\Fayaz\\AppData\\Local\\Microsoft\\WinGet\\Packages\\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\\ffmpeg-9.0.2-full_build\\bin\\ffmpeg.exe';
  if (fs.existsSync(wingetFfmpeg)) return wingetFfmpeg;
  return 'ffmpeg';
}

function getFfprobePath(): string {
  if (process.env.FFPROBE_PATH && fs.existsSync(process.env.FFPROBE_PATH)) {
    return process.env.FFPROBE_PATH;
  }
  const wingetLink = 'C:\\Users\\Fayaz\\AppData\\Local\\Microsoft\\WinGet\\Links\\ffprobe.exe';
  if (fs.existsSync(wingetLink)) return wingetLink;
  const wingetFfprobe =
    'C:\\Users\\Fayaz\\AppData\\Local\\Microsoft\\WinGet\\Packages\\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\\ffmpeg-9.0.2-full_build\\bin\\ffprobe.exe';
  if (fs.existsSync(wingetFfprobe)) return wingetFfprobe;
  return 'ffprobe';
}

export function isFfmpegAvailable(): Promise<boolean> {
  return new Promise((resolve) => {
    const proc = spawn(getAudioFfmpegPath(), ['-version']);
    proc.on('error', () => resolve(false));
    proc.on('close', (code) => resolve(code === 0));
  });
}

export function probeAudioFile(
  filePath: string
): Promise<{ durationSeconds: number; sampleRate: number; channels: number; bitDepth?: number } | null> {
  return new Promise((resolve) => {
    const proc = spawn(getFfprobePath(), [
      '-v',
      'quiet',
      '-print_format',
      'json',
      '-show_format',
      '-show_streams',
      filePath,
    ]);

    let stdout = '';
    proc.stdout.on('data', (d) => {
      stdout += d.toString();
    });
    proc.on('error', () => resolve(null));
    proc.on('close', (code) => {
      if (code !== 0) return resolve(null);
      try {
        const data = JSON.parse(stdout);
        const audioStream = data.streams?.find((s: any) => s.codec_type === 'audio');
        const duration = parseFloat(data.format?.duration || audioStream?.duration || '0');
        const sampleRate = parseInt(audioStream?.sample_rate || '48000', 10);
        const channels = parseInt(audioStream?.channels || '2', 10);
        const bitDepth = parseInt(audioStream?.bits_per_raw_sample || audioStream?.bits_per_sample || '16', 10) || 16;
        if (duration > 0) {
          return resolve({ durationSeconds: duration, sampleRate, channels, bitDepth });
        }
        resolve(null);
      } catch {
        resolve(null);
      }
    });
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Native Lossless PCM WAV Helper (48kHz, 16-bit, Stereo)
// ─────────────────────────────────────────────────────────────────────────────

export interface WavMetadata {
  audioFormat: number; // 1 = PCM, 3 = IEEE Float
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  dataLengthBytes: number;
  durationSeconds: number;
  dataOffset: number;
}

export function readWavHeader(buffer: Buffer): WavMetadata {
  if (buffer.length < 44) throw new Error('File too small to be a valid WAV file');
  const riff = buffer.toString('ascii', 0, 4);
  const wave = buffer.toString('ascii', 8, 12);
  if (riff !== 'RIFF' || wave !== 'WAVE') throw new Error('Not a valid RIFF/WAVE file');

  let offset = 12;
  let audioFormat = 1;
  let channels = 2;
  let sampleRate = 48000;
  let bitsPerSample = 16;
  let dataOffset = 44;
  let dataLengthBytes = 0;

  while (offset + 8 <= buffer.length) {
    const chunkId = buffer.toString('ascii', offset, offset + 4);
    const chunkSize = buffer.readUInt32LE(offset + 4);
    offset += 8;

    if (chunkId === 'fmt ') {
      audioFormat = buffer.readUInt16LE(offset);
      channels = buffer.readUInt16LE(offset + 2);
      sampleRate = buffer.readUInt32LE(offset + 4);
      bitsPerSample = buffer.readUInt16LE(offset + 14);
    } else if (chunkId === 'data') {
      dataOffset = offset;
      dataLengthBytes = chunkSize;
      break;
    }
    offset += chunkSize + (chunkSize % 2);
  }

  const bytesPerSample = (bitsPerSample / 8) * channels;
  const durationSeconds = bytesPerSample > 0 ? dataLengthBytes / (sampleRate * bytesPerSample) : 0;

  return {
    audioFormat,
    sampleRate,
    channels,
    bitsPerSample,
    dataLengthBytes,
    durationSeconds: Number(durationSeconds.toFixed(3)),
    dataOffset,
  };
}

/** Read a single normalized float sample [-1..1] from 16-bit, 24-bit, or 32-bit PCM/Float WAV buffer. */
function readNormalizedWavSample(buf: Buffer, bytePos: number, bitsPerSample: number, audioFormat: number): number {
  if (bitsPerSample === 16) {
    return buf.readInt16LE(bytePos) / 32768;
  }
  if (bitsPerSample === 24) {
    const b0 = buf[bytePos];
    const b1 = buf[bytePos + 1];
    const b2 = buf[bytePos + 2];
    let val = b0 | (b1 << 8) | (b2 << 16);
    if (val & 0x800000) val |= ~0xffffff;
    return val / 8388608;
  }
  if (bitsPerSample === 32) {
    if (audioFormat === 3) {
      return Math.max(-1, Math.min(1, buf.readFloatLE(bytePos)));
    }
    return buf.readInt32LE(bytePos) / 2147483648;
  }
  if (bitsPerSample === 8) {
    return (buf.readUInt8(bytePos) - 128) / 128;
  }
  return 0;
}

export function createEmptyWavBuffer(
  durationSeconds: number,
  sampleRate = 48000,
  channels = 2,
  bitsPerSample = 16,
  synthesizeWarmPulse = false
): Buffer {
  const totalSamples = Math.max(1, Math.floor(durationSeconds * sampleRate));
  const bytesPerSample = bitsPerSample / 8;
  const dataSize = totalSamples * channels * bytesPerSample;
  const buffer = Buffer.alloc(44 + dataSize);

  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);

  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(channels, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * channels * bytesPerSample, 28);
  buffer.writeUInt16LE(channels * bytesPerSample, 32);
  buffer.writeUInt16LE(bitsPerSample, 34);

  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);

  if (synthesizeWarmPulse && bitsPerSample === 16) {
    let offset = 44;
    const fadeSamples = Math.min(sampleRate * 2, Math.floor(totalSamples * 0.1));
    for (let i = 0; i < totalSamples; i++) {
      const t = i / sampleRate;
      let env = 1.0;
      if (i < fadeSamples) env = i / fadeSamples;
      else if (i > totalSamples - fadeSamples) env = Math.max(0, (totalSamples - i) / fadeSamples);

      const pulse = 0.85 + 0.15 * Math.sin(2 * Math.PI * 0.5 * t);
      const wave =
        0.55 * Math.sin(2 * Math.PI * 216 * t) +
        0.3 * Math.sin(2 * Math.PI * 432 * t) +
        0.15 * Math.sin(2 * Math.PI * 648 * t);

      const sampleVal = Math.max(-32767, Math.min(32767, Math.round(wave * env * pulse * 4500)));
      for (let c = 0; c < channels; c++) {
        buffer.writeInt16LE(sampleVal, offset);
        offset += 2;
      }
    }
  }

  return buffer;
}

/** Compute segment RMS & peak in linear [0..1] to support peak-safe loudness normalization. */
function measureWavSegmentLoudness(
  srcBuf: Buffer,
  srcMeta: WavMetadata,
  srcInSec: number,
  srcOutSec: number
): { rmsDb: number; peakDb: number } {
  const bytesPerChan = srcMeta.bitsPerSample / 8;
  const bytesPerFrame = bytesPerChan * srcMeta.channels;
  const totalFrames = Math.floor(Math.min(srcMeta.dataLengthBytes, srcBuf.length - srcMeta.dataOffset) / bytesPerFrame);
  const startF = Math.max(0, Math.min(totalFrames, Math.floor(srcInSec * srcMeta.sampleRate)));
  const endF = Math.max(startF + 1, Math.min(totalFrames, Math.floor(srcOutSec * srcMeta.sampleRate)));

  // Stride by ~16 frames for O(1) ~3ms measurement even on 10-minute files
  const stride = Math.max(1, Math.floor((endF - startF) / 48000));
  let sumSq = 0;
  let count = 0;
  let peak = 0;

  for (let f = startF; f < endF; f += stride) {
    const pos = srcMeta.dataOffset + f * bytesPerFrame;
    if (pos + bytesPerFrame > srcBuf.length) break;
    const sL = readNormalizedWavSample(srcBuf, pos, srcMeta.bitsPerSample, srcMeta.audioFormat);
    const sR =
      srcMeta.channels > 1
        ? readNormalizedWavSample(srcBuf, pos + bytesPerChan, srcMeta.bitsPerSample, srcMeta.audioFormat)
        : sL;
    const absMax = Math.max(Math.abs(sL), Math.abs(sR));
    if (absMax > peak) peak = absMax;
    sumSq += 0.5 * (sL * sL + sR * sR);
    count++;
  }

  const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
  const rmsDb = rms > 1e-5 ? 20 * Math.log10(rms) : -96;
  const peakDb = peak > 1e-5 ? 20 * Math.log10(peak) : -96;
  return { rmsDb, peakDb };
}

/**
 * Find the nearest stereo-sum zero-crossing frame within `±searchRadiusFrames` (e.g. ±12ms)
 * so `zero_crossing` cuts join without DC or waveform step clicks.
 */
export function findNearestWavZeroCrossingFrame(
  srcBuf: Buffer,
  srcMeta: WavMetadata,
  targetFrame: number,
  searchRadiusFrames: number = Math.floor(srcMeta.sampleRate * 0.012)
): number {
  const bytesPerChan = srcMeta.bitsPerSample / 8;
  const bytesPerFrame = Math.max(1, bytesPerChan * srcMeta.channels);
  const totalFrames = Math.floor(
    Math.min(srcMeta.dataLengthBytes, srcBuf.length - srcMeta.dataOffset) / bytesPerFrame
  );
  const center = Math.max(1, Math.min(totalFrames - 2, Math.floor(targetFrame)));
  const lo = Math.max(1, center - searchRadiusFrames);
  const hi = Math.min(totalFrames - 2, center + searchRadiusFrames);

  const monoAt = (f: number) => {
    const pos = srcMeta.dataOffset + f * bytesPerFrame;
    if (pos + bytesPerFrame > srcBuf.length) return 0;
    const sL = readNormalizedWavSample(srcBuf, pos, srcMeta.bitsPerSample, srcMeta.audioFormat);
    const sR =
      srcMeta.channels > 1
        ? readNormalizedWavSample(srcBuf, pos + bytesPerChan, srcMeta.bitsPerSample, srcMeta.audioFormat)
        : sL;
    return 0.5 * (sL + sR);
  };

  let bestFrame = center;
  let bestScore = Math.abs(monoAt(center)) + 10;

  for (let dist = 0; dist <= searchRadiusFrames; dist++) {
    for (const cand of dist === 0 ? [center] : [center - dist, center + dist]) {
      if (cand < lo || cand > hi) continue;
      const v0 = monoAt(cand - 1);
      const v1 = monoAt(cand);
      const crossesZero = (v0 <= 0 && v1 >= 0) || (v0 >= 0 && v1 <= 0);
      const amp = Math.abs(v1);
      const score = (crossesZero ? 0 : 0.25) + amp + (dist / Math.max(1, searchRadiusFrames)) * 0.015;
      if (score < bestScore) {
        bestScore = score;
        bestFrame = cand;
        if (crossesZero && amp < 0.004) return cand;
      }
    }
  }
  return bestFrame;
}
/** Soft-knee limiter above -0.5 dBFS (0.944) so gain boosts never hard-clip digital samples. */
function softLimitNormalized(x: number): number {
  const abs = Math.abs(x);
  if (abs <= 0.94) return x;
  const sign = x < 0 ? -1 : 1;
  const excess = abs - 0.94;
  return sign * (0.94 + 0.059 * Math.tanh(excess / 0.059));
}

/**
 * Native PCM WAV Assembly (48 kHz, 16-bit, Stereo)
 * Performs sample-accurate splicing, resampling if needed, gain, peak-safe loudness normalization,
 * fade-in/out, stereo pan balance, intentional silence gaps, and smooth crossfades.
 */
export function spliceWavNative(
  edl: AudioAssemblyEDL,
  variants: Record<string, VariantSource>,
  outputPath: string
): SplicerRenderResult {
  const enabledSegments = (edl.segments || [])
    .filter((s) => s.enabled)
    .sort((a, b) => a.destinationStartSeconds - b.destinationStartSeconds);

  if (enabledSegments.length === 0) {
    throw new Error('Cannot render assembly: no enabled segments');
  }

  const targetRmsDb = typeof edl.loudnessNormalizationTargetDb === 'number' ? edl.loudnessNormalizationTargetDb : -14.0;

  let masterDuration = 0;
  for (const seg of enabledSegments) {
    const v = variants[seg.sourceVariantId];
    if (!v) throw new Error(`Missing source variant: ${seg.sourceVariantId}`);
    const segOut = seg.sourceOutSeconds || v.durationSeconds;
    const silenceAfter = Math.max(0, Number(seg.intentionalSilenceAfterSeconds || 0));
    const end = seg.destinationStartSeconds + Math.max(0, segOut - seg.sourceInSeconds) + silenceAfter;
    if (end > masterDuration) masterDuration = end;
  }

  const sampleRate = 48000;
  const channels = 2;
  const bitsPerSample = 16;
  const bytesPerSample = (bitsPerSample / 8) * channels; // 4 bytes per stereo frame

  const masterBuf = createEmptyWavBuffer(masterDuration, sampleRate, channels, bitsPerSample);
  const masterDataOffset = 44;

  // Track where previous segment audio ended on the destination buffer to apply crossfade only when actually overlapping
  let maxWrittenDestFrame = 0;

  for (let sIdx = 0; sIdx < enabledSegments.length; sIdx++) {
    const seg = enabledSegments[sIdx];
    const variant = variants[seg.sourceVariantId];
    const srcBuf = fs.readFileSync(variant.filePath);
    const srcMeta = readWavHeader(srcBuf);
    const srcBytesPerChan = srcMeta.bitsPerSample / 8;
    const srcBytesPerFrame = srcBytesPerChan * srcMeta.channels;
    const totalSrcFrames = Math.floor(
      Math.min(srcMeta.dataLengthBytes, srcBuf.length - srcMeta.dataOffset) / srcBytesPerFrame
    );

    let srcInSec = Math.max(0, seg.sourceInSeconds);
    let srcOutSec = Math.min(srcMeta.durationSeconds, seg.sourceOutSeconds || srcMeta.durationSeconds);

    // Zero-crossing sample snap when segment head or outgoing tail requests `zero_crossing`
    const nextEnabledSeg = enabledSegments[sIdx + 1];
    if (seg.transition?.type === 'zero_crossing' && sIdx > 0 && srcInSec > 0.015) {
      const snappedInFrame = findNearestWavZeroCrossingFrame(
        srcBuf,
        srcMeta,
        Math.floor(srcInSec * srcMeta.sampleRate)
      );
      srcInSec = snappedInFrame / srcMeta.sampleRate;
    }
    if (nextEnabledSeg?.transition?.type === 'zero_crossing' && srcOutSec < srcMeta.durationSeconds - 0.015) {
      const snappedOutFrame = findNearestWavZeroCrossingFrame(
        srcBuf,
        srcMeta,
        Math.floor(srcOutSec * srcMeta.sampleRate)
      );
      if (snappedOutFrame / srcMeta.sampleRate > srcInSec + 0.02) {
        srcOutSec = snappedOutFrame / srcMeta.sampleRate;
      }
    }

    const clipDurationSec = Math.max(0, srcOutSec - srcInSec);
    if (clipDurationSec <= 0) continue;

    const destStartSec = Math.max(0, seg.destinationStartSeconds);
    const destStartFrame = Math.floor(destStartSec * sampleRate);
    const outFrameCount = Math.floor(clipDurationSec * sampleRate);

    // Gain + optional loudness normalization
    let totalGainDb = Number(seg.gainDb || 0);
    if (seg.normalizeLoudness) {
      const { rmsDb, peakDb } = measureWavSegmentLoudness(srcBuf, srcMeta, srcInSec, srcOutSec);
      if (rmsDb > -70) {
        const desiredBoost = targetRmsDb - rmsDb;
        const maxSafeBoost = -0.4 - peakDb - totalGainDb;
        totalGainDb += Math.max(-14, Math.min(12, desiredBoost, maxSafeBoost));
      }
    }
    const linearGain = Math.pow(10, totalGainDb / 20);

    // Stereo balance pan (-1.0 Left .. 0.0 Center .. +1.0 Right)
    const pan = Math.max(-1, Math.min(1, Number(seg.pan || 0)));
    const leftPanGain = pan > 0 ? Math.cos((pan * Math.PI) / 2) : 1.0;
    const rightPanGain = pan < 0 ? Math.cos((Math.abs(pan) * Math.PI) / 2) : 1.0;

    // Micro-fade (25ms) / custom-fade transition de-click envelope
    const trMicroInSec =
      sIdx > 0 && (seg.transition?.type === 'micro_fade' || seg.transition?.type === 'custom_fade')
        ? Number(seg.transition.durationSeconds || (seg.transition.type === 'micro_fade' ? 0.025 : 0.25))
        : 0;
    const trMicroOutSec =
      nextEnabledSeg &&
      (nextEnabledSeg.transition?.type === 'micro_fade' || nextEnabledSeg.transition?.type === 'custom_fade')
        ? Number(
            nextEnabledSeg.transition.durationSeconds ||
              (nextEnabledSeg.transition.type === 'micro_fade' ? 0.025 : 0.25)
          )
        : 0;

    const fadeInFrames = Math.max(
      0,
      Math.floor(Math.max(Number(seg.fadeInSeconds || 0), trMicroInSec) * sampleRate)
    );
    const fadeOutFrames = Math.max(
      0,
      Math.floor(Math.max(Number(seg.fadeOutSeconds || 0), trMicroOutSec) * sampleRate)
    );

    const requestedXfadeFrames =
      seg.transition?.type === 'crossfade' && seg.transition.durationSeconds
        ? Math.floor(seg.transition.durationSeconds * sampleRate)
        : 0;
    const actualOverlapFrames = Math.max(0, maxWrittenDestFrame - destStartFrame);
    const crossfadeFrames = Math.max(requestedXfadeFrames, actualOverlapFrames > 0 && sIdx > 0 ? actualOverlapFrames : 0);

    const sameRate = srcMeta.sampleRate === sampleRate;
    const srcStartFrameExact = srcInSec * srcMeta.sampleRate;

    for (let f = 0; f < outFrameCount; f++) {
      const destFrameIdx = destStartFrame + f;
      const destBytePos = masterDataOffset + destFrameIdx * bytesPerSample;
      if (destBytePos + bytesPerSample > masterBuf.length) break;

      let normL = 0;
      let normR = 0;

      if (sameRate) {
        const sf = Math.floor(srcStartFrameExact) + f;
        if (sf >= totalSrcFrames) break;
        const srcPos = srcMeta.dataOffset + sf * srcBytesPerFrame;
        normL = readNormalizedWavSample(srcBuf, srcPos, srcMeta.bitsPerSample, srcMeta.audioFormat);
        normR =
          srcMeta.channels > 1
            ? readNormalizedWavSample(srcBuf, srcPos + srcBytesPerChan, srcMeta.bitsPerSample, srcMeta.audioFormat)
            : normL;
      } else {
        // Linear interpolation resampling to 48kHz
        const srcPosFloat = srcStartFrameExact + (f * srcMeta.sampleRate) / sampleRate;
        const sf0 = Math.floor(srcPosFloat);
        if (sf0 >= totalSrcFrames) break;
        const sf1 = Math.min(totalSrcFrames - 1, sf0 + 1);
        const frac = srcPosFloat - sf0;
        const p0 = srcMeta.dataOffset + sf0 * srcBytesPerFrame;
        const p1 = srcMeta.dataOffset + sf1 * srcBytesPerFrame;

        const l0 = readNormalizedWavSample(srcBuf, p0, srcMeta.bitsPerSample, srcMeta.audioFormat);
        const l1 = readNormalizedWavSample(srcBuf, p1, srcMeta.bitsPerSample, srcMeta.audioFormat);
        normL = l0 + (l1 - l0) * frac;

        if (srcMeta.channels > 1) {
          const r0 = readNormalizedWavSample(srcBuf, p0 + srcBytesPerChan, srcMeta.bitsPerSample, srcMeta.audioFormat);
          const r1 = readNormalizedWavSample(srcBuf, p1 + srcBytesPerChan, srcMeta.bitsPerSample, srcMeta.audioFormat);
          normR = r0 + (r1 - r0) * frac;
        } else {
          normR = normL;
        }
      }

      // Apply segment fade-in / fade-out envelope (raised-cosine S-curve for click-free fades)
      let env = 1.0;
      if (fadeInFrames > 0 && f < fadeInFrames) {
        env *= 0.5 * (1 - Math.cos((Math.PI * f) / fadeInFrames));
      }
      if (fadeOutFrames > 0 && f >= outFrameCount - fadeOutFrames) {
        const rem = outFrameCount - 1 - f;
        env *= 0.5 * (1 - Math.cos((Math.PI * Math.max(0, rem)) / fadeOutFrames));
      }

      let procL = softLimitNormalized(normL * linearGain * leftPanGain * env);
      let procR = softLimitNormalized(normR * linearGain * rightPanGain * env);

      const existingL = masterBuf.readInt16LE(destBytePos) / 32768;
      const existingR = masterBuf.readInt16LE(destBytePos + 2) / 32768;

      if (crossfadeFrames > 0 && f < crossfadeFrames && destFrameIdx < maxWrittenDestFrame) {
        // Equal-power / smooth linear crossfade across overlapping region
        const alpha = f / crossfadeFrames;
        const fadeInGain = Math.sin((alpha * Math.PI) / 2);
        const fadeOutGain = Math.cos((alpha * Math.PI) / 2);
        procL = softLimitNormalized(existingL * fadeOutGain + procL * fadeInGain);
        procR = softLimitNormalized(existingR * fadeOutGain + procR * fadeInGain);
      } else if (existingL !== 0 || existingR !== 0) {
        procL = softLimitNormalized(existingL + procL);
        procR = softLimitNormalized(existingR + procR);
      }

      const outIntL = Math.max(-32768, Math.min(32767, Math.round(procL * 32767)));
      const outIntR = Math.max(-32768, Math.min(32767, Math.round(procR * 32767)));

      masterBuf.writeInt16LE(outIntL, destBytePos);
      masterBuf.writeInt16LE(outIntR, destBytePos + 2);
    }

    if (destStartFrame + outFrameCount > maxWrittenDestFrame) {
      maxWrittenDestFrame = destStartFrame + outFrameCount;
    }
  }

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, masterBuf);

  const sha256 = crypto.createHash('sha256').update(masterBuf).digest('hex');

  return {
    outputPath,
    durationSeconds: Number(masterDuration.toFixed(3)),
    sampleRate,
    bitDepth: bitsPerSample,
    channels,
    sha256,
    engineUsed: 'native_pcm_wav',
  };
}

/**
 * FFmpeg Audio Assembly Execution (supports compressed MP3 / M4A / FLAC / AAC sources -> 48kHz 16-bit PCM WAV)
 */
export async function spliceWavFfmpeg(
  edl: AudioAssemblyEDL,
  variants: Record<string, VariantSource>,
  outputPath: string
): Promise<SplicerRenderResult> {
  const enabledSegments = (edl.segments || [])
    .filter((s) => s.enabled)
    .sort((a, b) => a.destinationStartSeconds - b.destinationStartSeconds);

  if (enabledSegments.length === 0) {
    throw new Error('No enabled segments to render');
  }

  const inputVariantIds = Array.from(new Set(enabledSegments.map((s) => s.sourceVariantId)));
  const variantIndexMap = new Map<string, number>();
  const inputArgs: string[] = [];

  inputVariantIds.forEach((id, idx) => {
    variantIndexMap.set(id, idx);
    inputArgs.push('-i', variants[id].filePath);
  });

  let masterDuration = 0;
  for (const seg of enabledSegments) {
    const v = variants[seg.sourceVariantId];
    const segOut = seg.sourceOutSeconds || v.durationSeconds;
    const end =
      seg.destinationStartSeconds +
      Math.max(0, segOut - seg.sourceInSeconds) +
      Math.max(0, Number(seg.intentionalSilenceAfterSeconds || 0));
    if (end > masterDuration) masterDuration = end;
  }

  const filterParts: string[] = [];
  const mixLabels: string[] = [];

  enabledSegments.forEach((seg, idx) => {
    const inputIdx = variantIndexMap.get(seg.sourceVariantId)!;
    const inSec = Math.max(0, seg.sourceInSeconds);
    const outSec = Math.max(inSec + 0.05, seg.sourceOutSeconds || variants[seg.sourceVariantId].durationSeconds);
    const clipLen = outSec - inSec;
    const label = `a${idx}`;

    const chain: string[] = [
      `atrim=start=${inSec.toFixed(3)}:end=${outSec.toFixed(3)}`,
      'asetpts=PTS-STARTPTS',
      'aresample=48000',
      'aformat=sample_fmts=fltp:channel_layouts=stereo',
    ];

    if (seg.normalizeLoudness) {
      chain.push('dynaudnorm=f=250:g=15:p=0.92');
    }
    const gainDb = Number(seg.gainDb || 0);
    if (Math.abs(gainDb) >= 0.05) {
      chain.push(`volume=${gainDb.toFixed(2)}dB`);
    }
    const pan = Math.max(-1, Math.min(1, Number(seg.pan || 0)));
    if (Math.abs(pan) >= 0.02) {
      const lGain = (pan > 0 ? Math.cos((pan * Math.PI) / 2) : 1).toFixed(3);
      const rGain = (pan < 0 ? Math.cos((Math.abs(pan) * Math.PI) / 2) : 1).toFixed(3);
      chain.push(`pan=stereo|c0=${lGain}*c0|c1=${rGain}*c1`);
    }

    const xfadeIn =
      idx > 0 && seg.transition?.type === 'crossfade' ? Number(seg.transition.durationSeconds || 0) : 0;
    const fi = Math.max(xfadeIn, Number(seg.fadeInSeconds || 0));
    if (fi >= 0.02) {
      chain.push(`afade=t=in:st=0:d=${Math.min(clipLen * 0.5, fi).toFixed(3)}:curve=qsin`);
    }

    const nextSeg = enabledSegments[idx + 1];
    const nextXfadeOut =
      nextSeg && nextSeg.transition?.type === 'crossfade'
        ? Number(nextSeg.transition.durationSeconds || 0)
        : 0;
    const fo = Math.max(nextXfadeOut, Number(seg.fadeOutSeconds || 0));
    if (fo >= 0.02 && clipLen > fo) {
      chain.push(`afade=t=out:st=${Math.max(0, clipLen - fo).toFixed(3)}:d=${fo.toFixed(3)}:curve=qsin`);
    }

    const delayMs = Math.max(0, Math.round(seg.destinationStartSeconds * 1000));
    if (delayMs > 0) {
      chain.push(`adelay=${delayMs}|${delayMs}`);
    }

    filterParts.push(`[${inputIdx}:a]${chain.join(',')}[${label}]`);
    mixLabels.push(`[${label}]`);
  });

  // Add silent bed of exact masterDuration so trailing intentional silence is preserved
  filterParts.push(`anullsrc=r=48000:cl=stereo:d=${Math.max(0.1, masterDuration).toFixed(3)}[bed]`);
  const allInputs = ['[bed]', ...mixLabels];
  const outLabel = 'masterout';
  filterParts.push(
    `${allInputs.join('')}amix=inputs=${allInputs.length}:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.97[${outLabel}]`
  );

  const filterComplex = filterParts.join(';');
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });

  const ffmpegArgs = [
    ...inputArgs,
    '-filter_complex',
    filterComplex,
    '-map',
    `[${outLabel}]`,
    '-c:a',
    'pcm_s16le',
    '-ar',
    '48000',
    '-ac',
    '2',
    '-y',
    outputPath,
  ];

  await new Promise<void>((resolve, reject) => {
    const proc = spawn(getAudioFfmpegPath(), ffmpegArgs);
    let stderr = '';
    proc.stderr.on('data', (d) => {
      stderr += d.toString();
    });
    proc.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`FFmpeg audio splice exited with code ${code}. Stderr: ${stderr.slice(-500)}`));
    });
    proc.on('error', reject);
  });

  const buffer = fs.readFileSync(outputPath);
  const meta = readWavHeader(buffer);
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');

  return {
    outputPath,
    durationSeconds: meta.durationSeconds,
    sampleRate: meta.sampleRate,
    bitDepth: meta.bitsPerSample,
    channels: meta.channels,
    sha256,
    engineUsed: 'ffmpeg',
  };
}

/**
 * Universal Splicer: Uses Native PCM WAV splicer for WAV sources, FFmpeg for compressed MP3/M4A/FLAC sources.
 */
export async function renderMasterWav(
  edl: AudioAssemblyEDL,
  variants: Record<string, VariantSource>,
  outputPath: string
): Promise<SplicerRenderResult> {
  const enabledVariantIds = Array.from(
    new Set((edl.segments || []).filter((s) => s.enabled).map((s) => s.sourceVariantId))
  );
  const allWav = enabledVariantIds.every((id) => {
    const v = variants[id];
    return v && (v.format === 'wav' || v.filePath.toLowerCase().endsWith('.wav'));
  });

  if (allWav) {
    try {
      return spliceWavNative(edl, variants, outputPath);
    } catch (err) {
      console.warn('[AudioSplicer] Native PCM WAV splice failed, trying FFmpeg:', err);
    }
  }

  const hasFfmpeg = await isFfmpegAvailable();
  if (hasFfmpeg) {
    try {
      return await spliceWavFfmpeg(edl, variants, outputPath);
    } catch (err) {
      console.warn('[AudioSplicer] FFmpeg render failed, falling back to Native PCM WAV:', err);
    }
  }

  return spliceWavNative(edl, variants, outputPath);
}

// ─────────────────────────────────────────────────────────────────────────────
// Real Decoded Audio Waveform Extractor (Cached by SHA-256)
// ─────────────────────────────────────────────────────────────────────────────

export function decodeRealAudioWaveformPeaks(
  filePath: string,
  knownSha256?: string,
  buckets: number = 320,
  cacheDir?: string,
  windowRange?: { startSeconds?: number; endSeconds?: number }
): DecodedWaveformData {
  if (!filePath || !fs.existsSync(filePath)) {
    throw new Error('Audio file unavailable for waveform decoding');
  }

  const safeBuckets = Math.max(48, Math.min(2400, Math.floor(buckets || 320)));
  const sha =
    knownSha256 && /^[a-f0-9]{64}$/i.test(knownSha256)
      ? knownSha256
      : crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');

  const hasSubWindow =
    typeof windowRange?.startSeconds === 'number' || typeof windowRange?.endSeconds === 'number';
  const winKey = hasSubWindow
    ? `_${Number(windowRange?.startSeconds || 0).toFixed(2)}_${Number(windowRange?.endSeconds || 0).toFixed(2)}`
    : '';
  const dir = cacheDir || path.dirname(filePath);
  const cacheFile = path.join(dir, `.waveform_v2_${sha.slice(0, 20)}_${safeBuckets}${winKey}.json`);
  if (fs.existsSync(cacheFile)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      if (Array.isArray(parsed?.peaks) && parsed.peaks.length === safeBuckets) {
        return parsed as DecodedWaveformData;
      }
    } catch {}
  }

  let pcmBuf: Buffer;
  let sampleRate = 48000;
  let bitDepth = 16;
  let channels = 2;
  let audioFormat = 1;
  let dataOffset = 0;
  let dataBytes = 0;

  const isWav = filePath.toLowerCase().endsWith('.wav');
  if (isWav) {
    const raw = fs.readFileSync(filePath);
    const meta = readWavHeader(raw);
    pcmBuf = raw;
    sampleRate = meta.sampleRate;
    bitDepth = meta.bitsPerSample;
    channels = meta.channels;
    audioFormat = meta.audioFormat;
    dataOffset = meta.dataOffset;
    dataBytes = Math.min(meta.dataLengthBytes, raw.length - meta.dataOffset);
  } else {
    // Decode compressed MP3/M4A/FLAC via FFmpeg to raw 16-bit stereo 16kHz PCM
    const proc = spawnSync(
      getAudioFfmpegPath(),
      ['-hide_banner', '-loglevel', 'error', '-i', filePath, '-ac', '2', '-ar', '16000', '-f', 's16le', '-'],
      { maxBuffer: 128 * 1024 * 1024, timeout: 25_000, windowsHide: true }
    );
    if (proc.status !== 0 || !proc.stdout || proc.stdout.length < 64) {
      throw new Error('Failed to decode compressed audio stream for waveform');
    }
    pcmBuf = proc.stdout;
    sampleRate = 16000;
    bitDepth = 16;
    channels = 2;
    audioFormat = 1;
    dataOffset = 0;
    dataBytes = pcmBuf.length;
  }

  const bytesPerChan = bitDepth / 8;
  const bytesPerFrame = Math.max(1, bytesPerChan * channels);
  const totalFrames = Math.max(1, Math.floor(dataBytes / bytesPerFrame));
  const durationSeconds = Number((totalFrames / sampleRate).toFixed(3));

  const winStartSec = Math.max(
    0,
    Math.min(durationSeconds, Number(windowRange?.startSeconds ?? 0) || 0)
  );
  const winEndSec =
    typeof windowRange?.endSeconds === 'number' && windowRange.endSeconds > winStartSec + 0.05
      ? Math.min(durationSeconds, windowRange.endSeconds)
      : durationSeconds;

  const winStartFrame = Math.max(0, Math.min(totalFrames - 1, Math.floor(winStartSec * sampleRate)));
  const winEndFrame = Math.max(
    winStartFrame + 1,
    Math.min(totalFrames, Math.floor(winEndSec * sampleRate))
  );
  const windowFrames = Math.max(1, winEndFrame - winStartFrame);

  const peaks: number[] = new Array(safeBuckets).fill(0);
  const rms: number[] = new Array(safeBuckets).fill(0);
  const vocalPresence: number[] = new Array(safeBuckets).fill(0);

  let globalPeak = 0;
  let globalSqSum = 0;
  let globalCount = 0;
  let clippedSampleCount = 0;

  for (let b = 0; b < safeBuckets; b++) {
    const fStart = winStartFrame + Math.floor((b * windowFrames) / safeBuckets);
    const fEnd = Math.max(
      fStart + 1,
      winStartFrame + Math.floor(((b + 1) * windowFrames) / safeBuckets)
    );
    const span = fEnd - fStart;
    // Sample up to 640 evenly-spaced frames per bucket so 15-minute WAVs decode in <18ms while capturing real transients & vocal presence
    const stride = Math.max(1, Math.floor(span / 640));

    let bPeak = 0;
    let bSq = 0;
    let bMidSq = 0;
    let bSideSq = 0;
    let bDiffSq = 0;
    let prevMid = 0;
    let bCount = 0;

    for (let f = fStart; f < fEnd; f += stride) {
      const pos = dataOffset + f * bytesPerFrame;
      if (pos + bytesPerFrame > pcmBuf.length) break;
      const sL = readNormalizedWavSample(pcmBuf, pos, bitDepth, audioFormat);
      const sR =
        channels > 1
          ? readNormalizedWavSample(pcmBuf, pos + bytesPerChan, bitDepth, audioFormat)
          : sL;
      const absMax = Math.max(Math.abs(sL), Math.abs(sR));
      if (absMax > bPeak) bPeak = absMax;
      if (absMax >= 0.999) clippedSampleCount++;
      const energy = 0.5 * (sL * sL + sR * sR);
      const mid = 0.5 * (sL + sR);
      const side = 0.5 * (sL - sR);
      if (bCount > 0) {
        const diff = mid - prevMid;
        bDiffSq += diff * diff;
      }
      prevMid = mid;
      bMidSq += mid * mid;
      bSideSq += side * side;
      bSq += energy;
      bCount++;
    }

    const bRms = bCount > 0 ? Math.sqrt(bSq / bCount) : 0;
    peaks[b] = Number(Math.min(1, bPeak).toFixed(4));
    rms[b] = Number(Math.min(1, bRms).toFixed(4));

    // Estimate lead-vocal presence [0..1]: lead vocals in studio mixes are strongly center-panned (high mid vs side energy)
    // with sustained mid-band energy above the noise floor (-36 dBFS).
    if (bRms > 0.016 && bCount > 2) {
      const centerFocus = bMidSq / Math.max(1e-7, bMidSq + 1.8 * bSideSq);
      const hfRatio = bDiffSq / Math.max(1e-7, bMidSq);
      // Vocal formants typically exhibit moderate first-difference slope (neither sub-bass drone nor pure hi-hat hiss)
      const bandWeight = hfRatio > 0.015 && hfRatio < 1.35 ? 1.0 : 0.55;
      const levelWeight = Math.min(1, (bRms - 0.015) / 0.14);
      vocalPresence[b] = Number(Math.max(0, Math.min(1, centerFocus * bandWeight * levelWeight)).toFixed(3));
    } else {
      vocalPresence[b] = 0;
    }

    if (bPeak > globalPeak) globalPeak = bPeak;
    globalSqSum += bSq;
    globalCount += bCount;
  }

  const globalRms = globalCount > 0 ? Math.sqrt(globalSqSum / globalCount) : 0;
  const peakDb = globalPeak > 1e-5 ? Number((20 * Math.log10(globalPeak)).toFixed(2)) : -96;
  const integratedRmsDb = globalRms > 1e-5 ? Number((20 * Math.log10(globalRms)).toFixed(2)) : -96;

  const payload: DecodedWaveformData = {
    sha256: sha,
    durationSeconds,
    windowStartSeconds: Number(winStartSec.toFixed(3)),
    windowEndSeconds: Number(winEndSec.toFixed(3)),
    sampleRate,
    bitDepth,
    channels,
    peakDb,
    integratedRmsDb,
    clippedSampleCount,
    buckets: safeBuckets,
    peaks,
    rms,
    vocalPresence,
  };

  try {
    fs.writeFileSync(cacheFile, JSON.stringify(payload), 'utf8');
  } catch {}

  return payload;
}
