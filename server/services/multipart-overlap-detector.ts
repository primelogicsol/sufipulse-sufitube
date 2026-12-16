/**
 * server/services/multipart-overlap-detector.ts
 *
 * SufiPulse Studio — Intelligent Musical Continuity & Acoustic/Lyrical DSP Analyzer (Section 05 & 08).
 *
 * Analyzes source recordings and adjacent EDL segments for:
 *  - Unintended leading/trailing silence
 *  - Instrumental introductions & extended outros
 *  - Integrated loudness (RMS dBFS), peak headroom (dBFS), and inter-segment loudness differences
 *  - Tempo (BPM via onset-flux autocorrelation) and tempo differences
 *  - Musical key / tonal center (12-pitch-class Goertzel chroma + Krumhansl key correlation) & key compatibility
 *  - Vocal continuity & abrupt changes in vocal delivery (mid-band vocal energy & crest factor)
 *  - Abrupt rhythmic transitions
 *  - Duplicate verses vs. intentional chorus/refrain repetitions
 *  - Per-source performed lyric identification
 *
 * Strictly advisory: generates actionable boundary & gain proposals that NEVER modify recordings,
 * delete lyrics, alter tempo, or modify pitch without explicit administrator approval.
 */

import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readWavHeader, getAudioFfmpegPath } from './audio-splicer';
import { getDraftDir, pipelineDraftStorage } from '@/server/storage/pipeline-draft-storage';
import type {
  AssemblySegmentEDL,
  PerformedSourceLyricsRecord,
  PipelineDraft,
  VariantSource,
} from '@/server/types/pipeline-draft';
import {
  detectLyricOverlapsAndCoverage,
  diceBigramSimilarity,
  extractComparableVocalLines,
  type CanonicalCoverageSummary,
} from '@/lib/studio-multipart-assembly';

const execFileAsync = promisify(execFile);

const PITCH_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'] as const;
// Krumhansl-Kessler major & minor key profiles
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

export interface VariantAcousticBounds {
  variantId: string;
  label: string;
  durationSeconds: number;
  sampleRate: number;
  bitDepth: number;
  channels: number;
  leadingSilenceEndSeconds: number;
  trailingSilenceStartSeconds: number;
  instrumentalIntroEndSeconds: number;
  extendedOutroStartSeconds: number;
  headRmsDb: number;
  tailRmsDb: number;
  integratedRmsDb: number;
  peakDb: number;
  estimatedBpm: number;
  estimatedKey: string;
  chromaVector: number[];
  vocalPresenceRatio: number;
  crestFactorDb: number;
  endsHot: boolean;
  startsHot: boolean;
}

export interface ContinuityFinding {
  category:
    | 'duplicate_verse'
    | 'intentional_chorus'
    | 'unintended_silence'
    | 'instrumental_intro_outro'
    | 'loudness_difference'
    | 'tempo_difference'
    | 'key_difference'
    | 'abrupt_rhythmic_transition'
    | 'vocal_delivery_change';
  severity: 'good' | 'info' | 'warning';
  summary: string;
}

export interface TransitionAcousticAdvice {
  boundaryIndex: number;
  fromSegmentId?: string;
  toSegmentId?: string;
  fromVariantId: string;
  toVariantId: string;
  fromLabel: string;
  toLabel: string;
  recommendedTransition: 'cut' | 'gapless' | 'crossfade' | 'intentional_silence';
  recommendedCrossfadeSeconds: number;
  recommendedFromOutSeconds: number;
  recommendedToInSeconds: number;
  recommendedToGainDeltaDb: number;
  loudnessDiffDb: number;
  bpmDiff: number;
  keyCompatibilityScore: number; // 0..1
  fromKey: string;
  toKey: string;
  fromBpm: number;
  toBpm: number;
  vocalDeliveryDelta: number;
  findings: ContinuityFinding[];
  rationale: string;
}

function estimateBpmFromEnvelope(env50Hz: Float32Array): number {
  if (env50Hz.length < 60) return 92;
  // Compute positive first-order onset flux at 50 Hz (20ms hop)
  const flux = new Float32Array(env50Hz.length);
  let meanFlux = 0;
  for (let i = 1; i < env50Hz.length; i++) {
    const d = Math.max(0, env50Hz[i] - env50Hz[i - 1]);
    flux[i] = d;
    meanFlux += d;
  }
  meanFlux /= env50Hz.length;
  for (let i = 0; i < flux.length; i++) flux[i] = Math.max(0, flux[i] - meanFlux);

  // Autocorrelation across lags for 68..160 BPM (50 Hz / (BPM/60) = 3000 / BPM frames)
  const minLag = Math.round(3000 / 160); // ~19 frames
  const maxLag = Math.round(3000 / 68);  // ~44 frames
  let bestLag = 25;
  let bestCorr = -1;

  const limit = Math.min(flux.length, 1500); // up to 30s active window
  for (let lag = minLag; lag <= maxLag; lag++) {
    let corr = 0;
    for (let i = 0; i + lag < limit; i++) {
      corr += flux[i] * flux[i + lag];
    }
    // Mild perceptual prior centered near 96 BPM for Sufi/Qawwali mid-tempo stability
    const bpm = 3000 / lag;
    const prior = 1 - 0.08 * Math.abs(bpm - 96) / 60;
    const weighted = corr * prior;
    if (weighted > bestCorr) {
      bestCorr = weighted;
      bestLag = lag;
    }
  }

  return bestCorr > 0 ? Math.round(3000 / bestLag) : 92;
}

function estimateChromaAndKey(monoSamples: Float32Array, sampleRate: number): { key: string; chroma: number[] } {
  const chroma = new Array(12).fill(0);
  const N = Math.min(monoSamples.length, Math.floor(sampleRate * 4)); // 4-second harmonic slice
  if (N < 1024) return { key: 'Unknown', chroma: new Array(12).fill(1 / 12) };

  // Goertzel energy across octaves 2, 3, 4 (C2 = 65.41Hz .. B4 = 493.88Hz)
  // Downsample stride to ~4000 Hz effective rate for <4ms execution
  const decim = Math.max(1, Math.floor(sampleRate / 4000));
  const effRate = sampleRate / decim;
  const M = Math.min(4096, Math.floor(N / decim));

  for (let pc = 0; pc < 12; pc++) {
    let pcEnergy = 0;
    for (const octave of [2, 3, 4]) {
      const midi = 12 * (octave + 1) + pc;
      const freq = 440 * Math.pow(2, (midi - 69) / 12);
      if (freq >= effRate * 0.45) continue;
      const k = Math.round((M * freq) / effRate);
      const omega = (2 * Math.PI * k) / M;
      const coeff = 2 * Math.cos(omega);
      let s1 = 0;
      let s2 = 0;
      for (let i = 0; i < M; i++) {
        const s0 = monoSamples[i * decim] + coeff * s1 - s2;
        s2 = s1;
        s1 = s0;
      }
      const power = s1 * s1 + s2 * s2 - coeff * s1 * s2;
      pcEnergy += Math.max(0, power);
    }
    chroma[pc] = Math.sqrt(pcEnergy);
  }

  const norm = Math.sqrt(chroma.reduce((acc, v) => acc + v * v, 0)) || 1;
  const normalized = chroma.map((v) => Number((v / norm).toFixed(4)));

  // Correlate against 12 major and 12 minor Krumhansl profiles
  let bestKey = 'C minor';
  let bestScore = -Infinity;
  for (let root = 0; root < 12; root++) {
    let maj = 0;
    let min = 0;
    for (let i = 0; i < 12; i++) {
      const val = normalized[(root + i) % 12];
      maj += val * MAJOR_PROFILE[i];
      min += val * MINOR_PROFILE[i];
    }
    if (maj > bestScore) {
      bestScore = maj;
      bestKey = `${PITCH_NAMES[root]} major`;
    }
    if (min > bestScore) {
      bestScore = min;
      bestKey = `${PITCH_NAMES[root]} minor`;
    }
  }

  return { key: bestKey, chroma: normalized };
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (!a?.length || !b?.length || a.length !== b.length) return 0.8;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na <= 1e-9 || nb <= 1e-9) return 0.8;
  return Math.max(0, Math.min(1, dot / (Math.sqrt(na) * Math.sqrt(nb))));
}

/**
 * Fast DSP probe of a WAV source (cached in memory by `sha256:mtime`).
 */
const acousticProbeCache = new Map<string, VariantAcousticBounds>();

export function probeWavSilenceBounds(variant: VariantSource): VariantAcousticBounds | null {
  if (!variant?.filePath || !fs.existsSync(variant.filePath)) return null;
  if (variant.format !== 'wav' && !variant.filePath.toLowerCase().endsWith('.wav')) return null;

  try {
    const stat = fs.statSync(variant.filePath);
    if (stat.size < 1024) return null;

    const cacheKey = `${variant.sha256 || variant.filePath}:${stat.size}:${Math.floor(stat.mtimeMs)}`;
    const cached = acousticProbeCache.get(cacheKey);
    if (cached) return { ...cached, variantId: variant.variantId, label: variant.label };

    const fd = fs.openSync(variant.filePath, 'r');
    try {
      const headerBuf = Buffer.alloc(Math.min(4096, stat.size));
      fs.readSync(fd, headerBuf, 0, headerBuf.length, 0);
      const meta = readWavHeader(headerBuf);
      if (meta.bitsPerSample !== 16 || meta.sampleRate <= 0 || meta.channels <= 0) return null;

      const bytesPerFrame = (meta.bitsPerSample / 8) * meta.channels;
      const totalFrames = Math.floor(
        Math.min(meta.dataLengthBytes, stat.size - meta.dataOffset) / bytesPerFrame
      );
      const durationSeconds = totalFrames / meta.sampleRate;
      const windowSeconds = Math.min(20.0, durationSeconds / 2);
      const windowFrames = Math.max(1, Math.floor(windowSeconds * meta.sampleRate));
      const chunkFrames = Math.max(1, Math.floor(0.02 * meta.sampleRate)); // 20ms (50Hz) bins
      const silenceThresholdLinear = 32768 * Math.pow(10, -44 / 20); // -44 dBFS

      // 1. Head 20s window
      const headBuf = Buffer.alloc(windowFrames * bytesPerFrame);
      fs.readSync(fd, headBuf, 0, headBuf.length, meta.dataOffset);

      let leadingSilenceEndSeconds = 0;
      let foundHeadSound = false;
      let headEnergySum = 0;
      let headSampleCount = 0;
      const headFirst2sFrames = Math.min(windowFrames, Math.floor(2.0 * meta.sampleRate));

      const headEnvBins = Math.floor(windowFrames / chunkFrames);
      const headEnv = new Float32Array(headEnvBins);
      const headMidBandRatio = new Float32Array(headEnvBins);

      for (let b = 0; b < headEnvBins; b++) {
        const f = b * chunkFrames;
        const endF = Math.min(windowFrames, f + chunkFrames);
        let sq = 0;
        let diffSq = 0;
        let count = 0;
        let prevMid = 0;
        for (let k = f; k < endF; k++) {
          const bytePos = k * bytesPerFrame;
          if (bytePos + 2 > headBuf.length) break;
          const sL = headBuf.readInt16LE(bytePos);
          const sR = meta.channels > 1 && bytePos + 4 <= headBuf.length ? headBuf.readInt16LE(bytePos + 2) : sL;
          const mono = (sL + sR) * 0.5;
          sq += mono * mono;
          const d = mono - prevMid;
          diffSq += d * d;
          prevMid = mono;
          count++;
          if (k < headFirst2sFrames) {
            headEnergySum += mono * mono;
            headSampleCount++;
          }
        }
        const rms = count > 0 ? Math.sqrt(sq / count) : 0;
        headEnv[b] = rms / 32768;
        headMidBandRatio[b] = sq > 1 ? Math.min(1, Math.sqrt(diffSq / sq)) : 0;
        if (!foundHeadSound && rms >= silenceThresholdLinear) {
          leadingSilenceEndSeconds = Number((f / meta.sampleRate).toFixed(2));
          foundHeadSound = true;
        }
      }

      // Estimate where instrumental intro gives way to vocal presence (sustained mid-band vocal energy surge)
      let instrumentalIntroEndSeconds = leadingSilenceEndSeconds;
      const startBin = Math.floor((leadingSilenceEndSeconds / windowSeconds) * headEnvBins);
      for (let b = startBin; b < headEnvBins - 15; b++) {
        if (headEnv[b] > 0.035 && headMidBandRatio[b] > 0.14) {
          instrumentalIntroEndSeconds = Number(((b * chunkFrames) / meta.sampleRate).toFixed(2));
          break;
        }
      }

      // 2. Tail 20s window
      const tailStartFrame = Math.max(0, totalFrames - windowFrames);
      const tailFrames = totalFrames - tailStartFrame;
      const tailBuf = Buffer.alloc(tailFrames * bytesPerFrame);
      fs.readSync(fd, tailBuf, 0, tailBuf.length, meta.dataOffset + tailStartFrame * bytesPerFrame);

      let trailingSilenceStartSeconds = Number(durationSeconds.toFixed(2));
      let extendedOutroStartSeconds = trailingSilenceStartSeconds;
      let tailEnergySum = 0;
      let tailSampleCount = 0;
      const tailLast2sStart = Math.max(0, tailFrames - Math.floor(2.0 * meta.sampleRate));

      for (let k = tailLast2sStart; k < tailFrames; k++) {
        const bytePos = k * bytesPerFrame;
        if (bytePos + 2 > tailBuf.length) break;
        const sL = tailBuf.readInt16LE(bytePos);
        const sR = meta.channels > 1 && bytePos + 4 <= tailBuf.length ? tailBuf.readInt16LE(bytePos + 2) : sL;
        const mono = (sL + sR) * 0.5;
        tailEnergySum += mono * mono;
        tailSampleCount++;
      }

      for (let f = tailFrames; f > 0; f -= chunkFrames) {
        const startF = Math.max(0, f - chunkFrames);
        let sq = 0;
        let count = 0;
        for (let k = startF; k < f; k++) {
          const bytePos = k * bytesPerFrame;
          if (bytePos + 2 > tailBuf.length) break;
          const sL = tailBuf.readInt16LE(bytePos);
          const sR = meta.channels > 1 && bytePos + 4 <= tailBuf.length ? tailBuf.readInt16LE(bytePos + 2) : sL;
          const mono = (sL + sR) * 0.5;
          sq += mono * mono;
          count++;
        }
        const rms = count > 0 ? Math.sqrt(sq / count) : 0;
        if (rms >= silenceThresholdLinear) {
          trailingSilenceStartSeconds = Number(((tailStartFrame + f) / meta.sampleRate).toFixed(2));
          break;
        }
      }

      // Detect extended fading outro (where RMS drops >9 dB below body level before trailing silence)
      for (let f = tailFrames; f > 0; f -= chunkFrames * 5) {
        const startF = Math.max(0, f - chunkFrames * 5);
        let sq = 0;
        let count = 0;
        for (let k = startF; k < f; k += 4) {
          const bytePos = k * bytesPerFrame;
          if (bytePos + 2 > tailBuf.length) break;
          const sL = tailBuf.readInt16LE(bytePos);
          sq += sL * sL;
          count++;
        }
        const rmsNorm = count > 0 ? Math.sqrt(sq / count) / 32768 : 0;
        if (rmsNorm > 0.055) {
          extendedOutroStartSeconds = Number(
            Math.min(trailingSilenceStartSeconds, (tailStartFrame + f) / meta.sampleRate).toFixed(2)
          );
          break;
        }
      }

      // 3. Body sample scan (integrated loudness, peak headroom, BPM, key chroma, vocal ratio)
      const midStartFrame = Math.floor(totalFrames * 0.25);
      const midFrames = Math.min(totalFrames - midStartFrame, Math.floor(Math.min(24, durationSeconds * 0.5) * meta.sampleRate));
      const midBuf = Buffer.alloc(Math.max(4, midFrames * bytesPerFrame));
      fs.readSync(fd, midBuf, 0, midBuf.length, meta.dataOffset + midStartFrame * bytesPerFrame);

      let bodySq = 0;
      let bodyDiffSq = 0;
      let bodyPeak = 0;
      let bodyCount = 0;
      let prevS = 0;
      const monoSlice = new Float32Array(Math.min(midFrames, Math.floor(meta.sampleRate * 4)));
      const midEnvBins = Math.max(1, Math.floor(midFrames / chunkFrames));
      const midEnv = new Float32Array(midEnvBins);

      for (let b = 0; b < midEnvBins; b++) {
        const f0 = b * chunkFrames;
        const f1 = Math.min(midFrames, f0 + chunkFrames);
        let bSq = 0;
        let bCnt = 0;
        for (let k = f0; k < f1; k += 2) {
          const pos = k * bytesPerFrame;
          if (pos + 2 > midBuf.length) break;
          const sL = midBuf.readInt16LE(pos) / 32768;
          const sR = meta.channels > 1 && pos + 4 <= midBuf.length ? midBuf.readInt16LE(pos + 2) / 32768 : sL;
          const mono = 0.5 * (sL + sR);
          if (k < monoSlice.length) monoSlice[k] = mono;
          const absMax = Math.max(Math.abs(sL), Math.abs(sR));
          if (absMax > bodyPeak) bodyPeak = absMax;
          bodySq += mono * mono;
          bSq += mono * mono;
          const diff = mono - prevS;
          bodyDiffSq += diff * diff;
          prevS = mono;
          bodyCount++;
          bCnt++;
        }
        midEnv[b] = bCnt > 0 ? Math.sqrt(bSq / bCnt) : 0;
      }

      const integratedRms = bodyCount > 0 ? Math.sqrt(bodySq / bodyCount) : 0;
      const integratedRmsDb = integratedRms > 1e-5 ? Number((20 * Math.log10(integratedRms)).toFixed(1)) : -96;
      const peakDb = bodyPeak > 1e-5 ? Number((20 * Math.log10(bodyPeak)).toFixed(1)) : -96;
      const crestFactorDb = Number(Math.max(0, peakDb - integratedRmsDb).toFixed(1));
      const vocalPresenceRatio = bodySq > 1e-6 ? Number(Math.min(1, Math.sqrt(bodyDiffSq / bodySq)).toFixed(3)) : 0;

      const estimatedBpm = estimateBpmFromEnvelope(midEnv.length >= 150 ? midEnv : headEnv);
      const { key: estimatedKey, chroma: chromaVector } = estimateChromaAndKey(monoSlice, meta.sampleRate);

      const toDb = (rmsLin32k: number) =>
        rmsLin32k <= 1 ? -96 : Number((20 * Math.log10(rmsLin32k / 32768)).toFixed(1));

      const headRmsDb = toDb(headSampleCount > 0 ? Math.sqrt(headEnergySum / headSampleCount) : 0);
      const tailRmsDb = toDb(tailSampleCount > 0 ? Math.sqrt(tailEnergySum / tailSampleCount) : 0);

      const result: VariantAcousticBounds = {
        variantId: variant.variantId,
        label: variant.label,
        durationSeconds: Number(durationSeconds.toFixed(2)),
        sampleRate: meta.sampleRate,
        bitDepth: meta.bitsPerSample,
        channels: meta.channels,
        leadingSilenceEndSeconds,
        trailingSilenceStartSeconds,
        instrumentalIntroEndSeconds,
        extendedOutroStartSeconds,
        headRmsDb,
        tailRmsDb,
        integratedRmsDb,
        peakDb,
        estimatedBpm,
        estimatedKey,
        chromaVector,
        vocalPresenceRatio,
        crestFactorDb,
        startsHot: headRmsDb > -28 && leadingSilenceEndSeconds < 0.35,
        endsHot: tailRmsDb > -28 && durationSeconds - trailingSilenceStartSeconds < 0.35,
      };

      acousticProbeCache.set(cacheKey, result);
      return result;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
}

/** Build comprehensive musical continuity advice across adjacent EDL segments + lyric overlap diagnostics. */
export function analyzeMultiPartAssemblyDiagnostics(
  draft: PipelineDraft,
  orderedVariants: VariantSource[]
): {
  acousticBounds: Record<string, VariantAcousticBounds>;
  transitionAdvice: TransitionAcousticAdvice[];
  overlapSummary: CanonicalCoverageSummary;
} {
  const acousticBounds: Record<string, VariantAcousticBounds> = {};
  for (const v of orderedVariants) {
    const probed = probeWavSilenceBounds(v);
    if (probed) acousticBounds[v.variantId] = probed;
  }

  // Enrich variants temporarily with cached ASR transcript lines if part lyrics weren't stored yet
  const asrPath = path.join(getDraftDir(draft.draftId), 'alignment', 'auto_alignment.asr.json');
  let cachedAsrDuration = 0;
  let cachedAsrPseudoLines = '';
  if (fs.existsSync(asrPath)) {
    try {
      const asr = JSON.parse(fs.readFileSync(asrPath, 'utf8'));
      cachedAsrDuration = Number(asr?.durationSeconds || 0);
      if (Array.isArray(asr?.asrWords) && asr.asrWords.length > 0) {
        const lines: string[] = [];
        let bucket: string[] = [];
        let prevEnd = 0;
        for (const w of asr.asrWords) {
          const txt = String(w?.text || '').trim();
          if (!txt) continue;
          const st = Number(w?.start || 0);
          if (bucket.length > 0 && (st - prevEnd >= 0.45 || bucket.length >= 8)) {
            lines.push(bucket.join(' '));
            bucket = [];
          }
          bucket.push(txt);
          prevEnd = Number(w?.end || st);
        }
        if (bucket.length > 0) lines.push(bucket.join(' '));
        cachedAsrPseudoLines = lines.join('\n');
      }
    } catch {}
  }

  // Evaluate continuity across actual enabled assembly segments (supports Composite repeated variants & Medley!)
  const enabledSegments: AssemblySegmentEDL[] = (draft.assembly?.segments || []).filter(
    (s) => s.enabled && draft.variants?.[s.sourceVariantId]?.sourceType === 'audio_upload'
  );
  const sequenceVariants: VariantSource[] =
    enabledSegments.length >= 2
      ? enabledSegments.map((s) => ({
          ...draft.variants[s.sourceVariantId],
          label: s.label || draft.variants[s.sourceVariantId].label,
        }))
      : orderedVariants;

  const enrichedVariants = sequenceVariants.map((v) => {
    if (
      !v.performedLyrics &&
      !v.extractedLyrics &&
      !v.lyricsText &&
      cachedAsrPseudoLines &&
      Math.abs(v.durationSeconds - cachedAsrDuration) <= 1.5
    ) {
      return { ...v, extractedLyrics: cachedAsrPseudoLines };
    }
    return v;
  });

  const overlapSummary = detectLyricOverlapsAndCoverage(
    enrichedVariants,
    draft.canonicalLyrics?.text || ''
  );

  const transitionAdvice: TransitionAcousticAdvice[] = [];
  for (let i = 0; i < sequenceVariants.length - 1; i++) {
    const left = sequenceVariants[i];
    const right = sequenceVariants[i + 1];
    const leftSeg = enabledSegments[i];
    const rightSeg = enabledSegments[i + 1];
    const lb = acousticBounds[left.variantId];
    const rb = acousticBounds[right.variantId];
    const findings: ContinuityFinding[] = [];

    const fromOut = lb ? lb.trailingSilenceStartSeconds : left.durationSeconds;
    const toIn = rb ? rb.leadingSilenceEndSeconds : 0;

    // 1. Unintended silence check
    const tailSilence = lb ? Math.max(0, left.durationSeconds - lb.trailingSilenceStartSeconds) : 0;
    const headSilence = rb ? rb.leadingSilenceEndSeconds : 0;
    if (tailSilence + headSilence >= 0.8) {
      findings.push({
        category: 'unintended_silence',
        severity: 'warning',
        summary: `Detected ${(tailSilence + headSilence).toFixed(2)}s dead air at boundary (${tailSilence.toFixed(2)}s tail on ${left.label} + ${headSilence.toFixed(2)}s lead-in on ${right.label}).`,
      });
    }

    // 2. Instrumental intro / extended outro detection
    const extOutro = lb ? Math.max(0, lb.trailingSilenceStartSeconds - lb.extendedOutroStartSeconds) : 0;
    const instIntro = rb ? Math.max(0, rb.instrumentalIntroEndSeconds - rb.leadingSilenceEndSeconds) : 0;
    if (extOutro >= 4.0 || instIntro >= 4.0) {
      findings.push({
        category: 'instrumental_intro_outro',
        severity: 'info',
        summary: `${extOutro >= 4 ? `${left.label} has a ${extOutro.toFixed(1)}s instrumental outro (${lb?.extendedOutroStartSeconds}s–${lb?.trailingSilenceStartSeconds}s). ` : ''}${instIntro >= 4 ? `${right.label} opens with a ${instIntro.toFixed(1)}s instrumental intro (${rb?.leadingSilenceEndSeconds}s–${rb?.instrumentalIntroEndSeconds}s).` : ''}`.trim(),
      });
    }

    // 3. Loudness difference
    const loudnessDiffDb =
      lb && rb ? Number((lb.integratedRmsDb - rb.integratedRmsDb).toFixed(1)) : 0;
    const recommendedToGainDeltaDb = Math.abs(loudnessDiffDb) >= 1.5 ? loudnessDiffDb : 0;
    if (Math.abs(loudnessDiffDb) >= 2.0) {
      findings.push({
        category: 'loudness_difference',
        severity: 'warning',
        summary: `Loudness mismatch of ${Math.abs(loudnessDiffDb).toFixed(1)} dB (${left.label}: ${lb?.integratedRmsDb} dBFS vs ${right.label}: ${rb?.integratedRmsDb} dBFS). Proposing ${loudnessDiffDb > 0 ? '+' : ''}${loudnessDiffDb.toFixed(1)} dB gain match or Loudness Normalization.`,
      });
    } else {
      findings.push({
        category: 'loudness_difference',
        severity: 'good',
        summary: `Balanced loudness (${left.label}: ${lb?.integratedRmsDb ?? -14} dBFS, ${right.label}: ${rb?.integratedRmsDb ?? -14} dBFS).`,
      });
    }

    // 4. Tempo difference
    const fromBpm = lb?.estimatedBpm || 92;
    const toBpm = rb?.estimatedBpm || 92;
    const bpmDiff = Math.abs(fromBpm - toBpm);
    // Check half/double tempo equivalence
    const octaveNormalizedDiff = Math.min(bpmDiff, Math.abs(fromBpm * 2 - toBpm), Math.abs(fromBpm - toBpm * 2));
    if (octaveNormalizedDiff >= 9) {
      findings.push({
        category: 'tempo_difference',
        severity: 'warning',
        summary: `Tempo shift detected (~${fromBpm} BPM -> ~${toBpm} BPM, Δ${octaveNormalizedDiff} BPM). A 1.5s–2.5s crossfade or brief intentional breath pause is recommended (tempo is never altered automatically).`,
      });
    } else {
      findings.push({
        category: 'tempo_difference',
        severity: 'good',
        summary: `Consistent rhythmic pulse (~${fromBpm} BPM -> ~${toBpm} BPM).`,
      });
    }

    // 5. Musical key / harmonic compatibility
    const fromKey = lb?.estimatedKey || 'Unknown';
    const toKey = rb?.estimatedKey || 'Unknown';
    const keyCompatibilityScore =
      lb && rb ? Number(cosineSimilarity(lb.chromaVector, rb.chromaVector).toFixed(3)) : 0.9;
    if (keyCompatibilityScore < 0.72) {
      findings.push({
        category: 'key_difference',
        severity: 'warning',
        summary: `Harmonic key shift (${fromKey} -> ${toKey}, tonal correlation ${Math.round(keyCompatibilityScore * 100)}%). Use a clean cadence cut or brief 1.0s breath pause rather than a long overlapping crossfade (pitch is never altered automatically).`,
      });
    } else {
      findings.push({
        category: 'key_difference',
        severity: 'good',
        summary: `Compatible harmonic center (${fromKey} -> ${toKey}, ${Math.round(keyCompatibilityScore * 100)}% chroma match).`,
      });
    }

    // 6. Vocal delivery & timbre continuity
    const vocalDeliveryDelta =
      lb && rb ? Number(Math.abs(lb.vocalPresenceRatio - rb.vocalPresenceRatio).toFixed(3)) : 0;
    const crestDelta = lb && rb ? Math.abs(lb.crestFactorDb - rb.crestFactorDb) : 0;
    if (vocalDeliveryDelta > 0.14 || crestDelta > 4.5) {
      findings.push({
        category: 'vocal_delivery_change',
        severity: 'info',
        summary: `Noticeable shift in vocal timbre / dynamic crest (Δ${crestDelta.toFixed(1)} dB crest). Smooth with a 1.2s–2.0s crossfade at an instrumental breath.`,
      });
    }

    // 7. Abrupt rhythmic transition check
    const needsCrossfade = Boolean(
      (lb?.endsHot || rb?.startsHot || octaveNormalizedDiff >= 9) && keyCompatibilityScore >= 0.72
    );
    if (lb?.endsHot || rb?.startsHot) {
      findings.push({
        category: 'abrupt_rhythmic_transition',
        severity: 'warning',
        summary: `Hot waveform boundary (${left.label} tail ${lb?.tailRmsDb} dBFS, ${right.label} head ${rb?.headRmsDb} dBFS). Direct zero-fade cut may click.`,
      });
    }

    // 8. Duplicate verse vs intentional chorus overlap finding
    const lyrOv = overlapSummary.adjacentOverlaps.find(
      (o) => o.fromVariantId === left.variantId && o.toVariantId === right.variantId
    );
    if (lyrOv) {
      findings.push({
        category: lyrOv.isIntentionalChorusRepetition ? 'intentional_chorus' : 'duplicate_verse',
        severity: lyrOv.isIntentionalChorusRepetition ? 'info' : 'warning',
        summary: lyrOv.suggestedAction,
      });
    }

    const recommendedTransition: TransitionAcousticAdvice['recommendedTransition'] =
      keyCompatibilityScore < 0.72 && !lb?.endsHot
        ? 'intentional_silence'
        : needsCrossfade
        ? 'crossfade'
        : 'gapless';
    const xfadeSec =
      recommendedTransition === 'crossfade'
        ? octaveNormalizedDiff >= 9
          ? 2.0
          : 1.5
        : recommendedTransition === 'intentional_silence'
        ? 0.8
        : 0;

    transitionAdvice.push({
      boundaryIndex: i + 1,
      fromSegmentId: leftSeg?.segmentId,
      toSegmentId: rightSeg?.segmentId,
      fromVariantId: left.variantId,
      toVariantId: right.variantId,
      fromLabel: left.label,
      toLabel: right.label,
      recommendedTransition,
      recommendedCrossfadeSeconds: xfadeSec,
      recommendedFromOutSeconds: Number(fromOut.toFixed(2)),
      recommendedToInSeconds: Number(toIn.toFixed(2)),
      recommendedToGainDeltaDb,
      loudnessDiffDb,
      bpmDiff: octaveNormalizedDiff,
      keyCompatibilityScore,
      fromKey,
      toKey,
      fromBpm,
      toBpm,
      vocalDeliveryDelta,
      findings,
      rationale:
        recommendedTransition === 'crossfade'
          ? `Proposing ${xfadeSec.toFixed(1)}s crossfade + silence trim (${left.label} out @ ${fromOut.toFixed(2)}s, ${right.label} in @ ${toIn.toFixed(2)}s).`
          : recommendedTransition === 'intentional_silence'
          ? `Key shift (${fromKey} -> ${toKey}): proposing clean trim + ${xfadeSec.toFixed(1)}s intentional breath pause.`
          : `Clean silence boundary (${fromKey}, ~${fromBpm} BPM): proposing gapless trim (${left.label} out @ ${fromOut.toFixed(2)}s, ${right.label} in @ ${toIn.toFixed(2)}s).`,
    });
  }

  return {
    acousticBounds,
    transitionAdvice,
    overlapSummary,
  };
}

/**
 * Per-Source Performed Lyric Identification (Section 08):
 * Runs (or reuses cached) vocal isolation + language-aware Whisper transcription on a specific
 * imported source recording and maps its actually sung lines against the draft's canonical lyrics!
 */
export async function identifyPerformedLyricsForVariant(
  draftId: string,
  variantId: string,
  options?: { model?: string; language?: string }
): Promise<PerformedSourceLyricsRecord> {
  const draft = pipelineDraftStorage.getDraft(draftId);
  if (!draft) throw new Error('Draft not found');
  const variant = draft.variants?.[variantId];
  if (!variant || variant.sourceType !== 'audio_upload' || !fs.existsSync(variant.filePath)) {
    throw new Error('Genuine audio recording not found on disk');
  }

  const draftDir = getDraftDir(draftId);
  const perSourceDir = path.join(draftDir, 'alignment', 'sources', variantId);
  fs.mkdirSync(perSourceDir, { recursive: true });

  const canonicalText =
    draft.canonicalLyrics?.text?.trim() ||
    variant.extractedLyrics?.trim() ||
    variant.lyricsText?.trim() ||
    draft.title;
  const lyricsFile = path.join(perSourceDir, 'source_probe_lyrics.txt');
  const outputFile = path.join(perSourceDir, 'source_alignment.json');
  fs.writeFileSync(lyricsFile, canonicalText, 'utf8');

  // Reuse existing root `.asr.json` if its duration matches this variant within 0.5s so zero CPU is wasted!
  const rootAsr = path.join(draftDir, 'alignment', 'auto_alignment.asr.json');
  const targetAsr = path.join(perSourceDir, 'source_alignment.asr.json');
  if (!fs.existsSync(targetAsr) && fs.existsSync(rootAsr)) {
    try {
      const parsedRoot = JSON.parse(fs.readFileSync(rootAsr, 'utf8'));
      if (Math.abs(Number(parsedRoot?.durationSeconds || 0) - variant.durationSeconds) <= 0.6) {
        fs.copyFileSync(rootAsr, targetAsr);
      }
    } catch {}
  }

  const python = path.join(process.cwd(), '.venv-align', 'Scripts', 'python.exe');
  const script = path.join(process.cwd(), 'scripts', 'alignment', 'auto_align.py');
  if (!fs.existsSync(python)) {
    throw new Error('Local Python alignment environment (.venv-align) is not installed');
  }

  const chosenLang =
    options?.language ||
    (/[\u0900-\u097F]/.test(canonicalText)
      ? 'hi'
      : String(draft.primaryLanguage || 'ur').startsWith('ur')
      ? 'ur'
      : undefined);

  const args = [
    script,
    '--audio',
    variant.filePath,
    '--lyrics',
    lyricsFile,
    '--output',
    outputFile,
    '--model',
    options?.model || 'medium',
  ];
  if (chosenLang) args.push('--language', chosenLang);

  await execFileAsync(python, args, {
    cwd: process.cwd(),
    windowsHide: true,
    timeout: 30 * 60_000,
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, FFMPEG_BIN: getAudioFfmpegPath() },
  });

  const aligned = JSON.parse(fs.readFileSync(outputFile, 'utf8'));
  const anchoredLines = (Array.isArray(aligned.lines) ? aligned.lines : []).filter(
    (l: any) => l.alignmentMode === 'asr_anchor' && Number(l.confidence || 0) >= 0.42
  );

  const canonicalComparable = extractComparableVocalLines(draft.canonicalLyrics?.text || '');
  const matchedIndices = new Set<number>();

  const mappedLines = anchoredLines.map((l: any, idx: number) => {
    const srcIdx = Number(l.sourceLineIndex ?? idx);
    if (canonicalComparable[srcIdx]) matchedIndices.add(srcIdx + 1);
    else {
      // Fallback phonetic search
      const lComp = extractComparableVocalLines(String(l.matchedAsrText || l.text || ''))[0];
      if (lComp) {
        for (let ci = 0; ci < canonicalComparable.length; ci++) {
          if (diceBigramSimilarity(lComp.phonetic, canonicalComparable[ci].phonetic) >= 0.78) {
            matchedIndices.add(ci + 1);
            break;
          }
        }
      }
    }
    return {
      index: idx + 1,
      text: String(l.matchedAsrText || l.text || '').trim(),
      matchedCanonicalText: String(l.text || '').trim(),
      matchedCanonicalIndex: srcIdx + 1,
      startSeconds: Number(l.startSeconds || 0),
      endSeconds: Number(l.endSeconds || 0),
      confidence: Number(l.confidence || 0),
    };
  });

  const record: PerformedSourceLyricsRecord = {
    identifiedAt: new Date().toISOString(),
    detectedLanguage: String(aligned.detectedLanguage || chosenLang || 'ur'),
    transcript: String(aligned.transcript || '').trim(),
    wordCount: Number(aligned.asrWordCount || 0),
    matchedCanonicalLineIndices: Array.from(matchedIndices).sort((a, b) => a - b),
    lines: mappedLines,
  };

  pipelineDraftStorage.mutateDraftSync(draftId, (latest) => {
    if (latest.variants?.[variantId]) {
      latest.variants[variantId].performedLyrics = record;
    }
  });

  return record;
}
