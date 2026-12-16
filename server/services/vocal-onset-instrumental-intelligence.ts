/**
 * server/services/vocal-onset-instrumental-intelligence.ts
 *
 * SufiPulse Studio — Acoustic Vocal Onset, Syllable Boundary & Instrumental Recognition Service.
 *
 * Analyzes either:
 *  1. The isolated UVR-MDX vocal stem (`alignment/vocals/*Vocals*.wav`), or
 *  2. A voice-band-filtered (`highpass=f=240,lowpass=f=3400`) 16 kHz mono PCM stream decoded from
 *     `draft.masterAudio.filePath` via FFmpeg,
 * to automatically recognize:
 *  - Instrumental Introduction & First Verified Vocal Onset (`firstVocalOnsetSeconds`)
 *  - Acoustic word/syllable boundaries inside an opening unanchored vocal window (e.g. `[15.48s .. 17.02s]`)
 *  - Instrumental Bridges (`>= 3.0s` non-vocal spans) & Vocal Pauses (`1.5s .. 3.0s`)
 *  - Instrumental Ending / Outro (`lastVocalEndSeconds .. masterDurationSeconds`)
 */

import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { getDraftDir } from '@/server/storage/pipeline-draft-storage';
import { getFfmpegPath } from '@/server/services/video-renderer';
import {
  applySurgicalFirstVocalOnsetToTimeline,
  buildInstrumentalMapFromTimeline,
  isLineVerifiedForGoldWordHighlighting,
} from '@/lib/vocal-onset-instrumental';
import type {
  InstrumentalIntervalRecord,
  PipelineDraft,
  VocalOnsetAndInstrumentalConfig,
} from '@/server/types/pipeline-draft';

const FRAME_STEP_SEC = 0.02; // 20ms acoustic resolution (50 frames/sec)
const SAMPLE_RATE = 16000;

export interface AcousticEnvelope {
  frameStepSec: number;
  durationSeconds: number;
  rmsDb: Float32Array;
  sourceKind: 'isolated_vocal_stem' | 'voice_band_master';
}

function findBestVocalStemForDraft(draft: PipelineDraft): string | null {
  try {
    const vocalsDir = path.join(getDraftDir(draft.draftId), 'alignment', 'vocals');
    if (!fs.existsSync(vocalsDir)) return null;
    const files = fs
      .readdirSync(vocalsDir)
      .filter((f) => /vocals/i.test(f) && f.toLowerCase().endsWith('.wav'));
    if (files.length === 0) return null;

    const revTag = `rev${draft.currentRevision}_`;
    const exactRev = files.find((f) => f.includes(revTag));
    if (exactRev) return path.join(vocalsDir, exactRev);

    if (draft.masterAudio?.filePath) {
      const base = path.basename(draft.masterAudio.filePath, path.extname(draft.masterAudio.filePath));
      const byBase = files.find((f) => f.startsWith(base));
      if (byBase) return path.join(vocalsDir, byBase);
    }
    return null;
  } catch {
    return null;
  }
}

export function extractVocalAcousticEnvelope(draft: PipelineDraft): AcousticEnvelope | null {
  const masterPath = draft.masterAudio?.filePath;
  if (!masterPath || !fs.existsSync(masterPath)) return null;

  const vocalStemPath = findBestVocalStemForDraft(draft);
  const inputPath = vocalStemPath || masterPath;
  const sourceKind: AcousticEnvelope['sourceKind'] = vocalStemPath
    ? 'isolated_vocal_stem'
    : 'voice_band_master';

  const args = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    inputPath,
    ...(vocalStemPath ? [] : ['-af', 'highpass=f=240,lowpass=f=3400']),
    '-ac',
    '1',
    '-ar',
    String(SAMPLE_RATE),
    '-f',
    's16le',
    '-',
  ];

  const proc = spawnSync(getFfmpegPath(), args, {
    maxBuffer: 96 * 1024 * 1024,
    timeout: 30_000,
    windowsHide: true,
  });
  const pcm = proc.stdout;
  if (!pcm || pcm.length < SAMPLE_RATE) return null;

  const totalSamples = Math.floor(pcm.length / 2);
  const frameSamples = Math.floor(SAMPLE_RATE * FRAME_STEP_SEC);
  const numFrames = Math.floor(totalSamples / frameSamples);
  if (numFrames <= 4) return null;

  const rmsDb = new Float32Array(numFrames);
  for (let f = 0; f < numFrames; f++) {
    let sumSq = 0;
    const base = f * frameSamples * 2;
    for (let i = 0; i < frameSamples; i++) {
      const s = pcm.readInt16LE(base + i * 2) / 32768;
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / frameSamples);
    rmsDb[f] = rms > 1e-6 ? 20 * Math.log10(rms) : -100;
  }

  return {
    frameStepSec: FRAME_STEP_SEC,
    durationSeconds: Number(((totalSamples / SAMPLE_RATE) || draft.masterAudio?.durationSeconds || 0).toFixed(3)),
    rmsDb,
    sourceKind,
  };
}

/**
 * Segments `wordCount` words inside `[windowStartSec, windowEndSec]` using actual consonant dips
 * (local energy troughs) in the 20ms vocal envelope so golden word highlighting tracks real sung syllables!
 */
export function segmentWordsAcousticallyInWindow(
  env: AcousticEnvelope | null,
  windowStartSec: number,
  windowEndSec: number,
  words: string[]
): Array<{ startSeconds: number; endSeconds: number }> {
  const n = words.length;
  if (n === 0) return [];
  const span = Math.max(0.06 * n, windowEndSec - windowStartSec);
  if (n === 1) {
    return [
      {
        startSeconds: Number(windowStartSec.toFixed(3)),
        endSeconds: Number(windowEndSec.toFixed(3)),
      },
    ];
  }

  const weights = words.map((w) =>
    Math.max(2, w.replace(/[^\p{L}\p{N}]/gu, '').length || w.length)
  );
  const totalWeight = Math.max(1, weights.reduce((a, b) => a + b, 0));

  // Ideal proportional split timestamps (`n - 1` internal boundaries)
  const splitPoints: number[] = [];
  let acc = 0;
  for (let i = 0; i < n - 1; i++) {
    acc += weights[i];
    const idealT = windowStartSec + (span * acc) / totalWeight;
    splitPoints.push(idealT);
  }

  if (env && env.rmsDb.length > 10 && span >= 0.35) {
    const maxRadiusSec = Math.min(0.28, span / (n * 2.1));
    let prevBoundary = windowStartSec + 0.08;
    for (let i = 0; i < splitPoints.length; i++) {
      const ideal = splitPoints[i];
      const nextCeiling =
        i + 1 < splitPoints.length ? splitPoints[i + 1] - 0.08 : windowEndSec - 0.08;
      const searchLo = Math.max(prevBoundary, ideal - maxRadiusSec);
      const searchHi = Math.min(nextCeiling, ideal + maxRadiusSec);

      if (searchHi > searchLo + 0.04) {
        const fLo = Math.max(1, Math.round(searchLo / env.frameStepSec));
        const fHi = Math.min(env.rmsDb.length - 2, Math.round(searchHi / env.frameStepSec));
        let bestFrame = Math.round(ideal / env.frameStepSec);
        let bestScore = Infinity;
        for (let f = fLo; f <= fHi; f++) {
          const smoothedDb = (env.rmsDb[f - 1] + env.rmsDb[f] * 2 + env.rmsDb[f + 1]) / 4;
          const distPenalty = Math.abs(f * env.frameStepSec - ideal) * 8.0; // slight preference near natural syllable ratio
          const score = smoothedDb + distPenalty;
          if (score < bestScore) {
            bestScore = score;
            bestFrame = f;
          }
        }
        splitPoints[i] = Number((bestFrame * env.frameStepSec).toFixed(3));
      }
      prevBoundary = splitPoints[i] + 0.08;
    }
  }

  const out: Array<{ startSeconds: number; endSeconds: number }> = [];
  for (let i = 0; i < n; i++) {
    const ws = i === 0 ? windowStartSec : splitPoints[i - 1];
    const we = i === n - 1 ? windowEndSec : splitPoints[i];
    out.push({
      startSeconds: Number(ws.toFixed(3)),
      endSeconds: Number(Math.max(ws + 0.03, we).toFixed(3)),
    });
  }
  return out;
}

/**
 * Automatically detects the first verified vocal onset, instrumental introduction,
 * instrumental bridges, vocal pauses, and instrumental ending for a draft.
 */
export function detectVocalOnsetAndInstrumentalsForDraft(draft: PipelineDraft): {
  detectedFirstVocalOnsetSeconds: number;
  detectedLastVocalEndSeconds: number;
  config: VocalOnsetAndInstrumentalConfig;
  openingAcousticWordTimings?: Array<{ startSeconds: number; endSeconds: number }>;
  envelopeSource: 'isolated_vocal_stem' | 'voice_band_master' | 'timeline_anchors';
} {
  const duration = Number(
    draft.masterAudio?.durationSeconds || draft.masterTimeline?.durationSeconds || 0
  );
  const lines = (draft.masterTimeline?.lines || []).filter(
    (l) => !l.isProductionDirection && String(l.text || '').trim()
  );

  const env = extractVocalAcousticEnvelope(draft);

  // Median active vocal level in dB
  let vocalThreshDb = -34;
  if (env) {
    const active: number[] = [];
    for (let i = 0; i < env.rmsDb.length; i++) {
      if (env.rmsDb[i] > -46) active.push(env.rmsDb[i]);
    }
    if (active.length > 0) {
      active.sort((a, b) => a - b);
      const median = active[Math.floor(active.length * 0.5)];
      vocalThreshDb = median - 14;
    }
  }

  let detectedFirstOnset = 0;

  if (lines.length > 0) {
    const firstLine = lines[0];
    const firstVerified = isLineVerifiedForGoldWordHighlighting(firstLine);

    if (firstVerified) {
      detectedFirstOnset = Math.max(0, firstLine.startSeconds);
      // Refine exact onset up to 0.35s earlier if vocal stem already crossed threshold cleanly
      if (env && detectedFirstOnset > 0.2) {
        const fAnchor = Math.min(
          env.rmsDb.length - 1,
          Math.round(detectedFirstOnset / env.frameStepSec)
        );
        const fMin = Math.max(0, Math.round((detectedFirstOnset - 0.35) / env.frameStepSec));
        let fCur = fAnchor;
        while (fCur > fMin && env.rmsDb[fCur - 1] >= vocalThreshDb) {
          fCur--;
        }
        detectedFirstOnset = Number((fCur * env.frameStepSec).toFixed(3));
      }
    } else {
      // Opening line(s) are unanchored (`confidence === 0`) before the first ASR-anchored line!
      const firstAnchored = lines.find((l) => isLineVerifiedForGoldWordHighlighting(l));
      const anchorStart = firstAnchored ? firstAnchored.startSeconds : Math.min(duration, 4.0);
      const unanchoredOpeningLines = firstAnchored
        ? lines.filter((l) => l.endSeconds <= anchorStart + 0.06)
        : [firstLine];
      const wordCount = unanchoredOpeningLines.reduce(
        (s, l) => s + Math.max(1, l.text.trim().split(/\s+/).filter(Boolean).length),
        0
      );
      // Physical singing window for the unanchored opening phrase immediately before `anchorStart`
      const maxLookbackSec = Math.min(4.2, Math.max(1.25, wordCount * 0.68));
      const minPhraseSec = Math.min(maxLookbackSec, Math.max(0.75, wordCount * 0.34));
      const searchStartSec = Math.max(0, anchorStart - maxLookbackSec);
      const searchEndSec = Math.max(searchStartSec + 0.1, anchorStart - minPhraseSec);

      if (env && searchEndSec > searchStartSec + 0.08) {
        const fLo = Math.max(1, Math.round(searchStartSec / env.frameStepSec));
        const fHi = Math.min(env.rmsDb.length - 3, Math.round(searchEndSec / env.frameStepSec));
        // Find the cleanest pre-vocal trough followed by sustained vocal rise (`>= vocalThreshDb`)
        let bestFrame = Math.round((anchorStart - Math.min(maxLookbackSec, wordCount * 0.52)) / env.frameStepSec);
        let bestTroughScore = -Infinity;
        for (let f = fLo; f <= fHi; f++) {
          const troughDb = (env.rmsDb[f - 1] + env.rmsDb[f]) / 2;
          const riseAfterDb =
            (env.rmsDb[Math.min(env.rmsDb.length - 1, f + 3)] +
              env.rmsDb[Math.min(env.rmsDb.length - 1, f + 6)] +
              env.rmsDb[Math.min(env.rmsDb.length - 1, f + 10)]) /
            3;
          if (riseAfterDb < vocalThreshDb - 3) continue;
          const contrast = riseAfterDb - troughDb;
          if (contrast > bestTroughScore) {
            bestTroughScore = contrast;
            bestFrame = f + 1;
          }
        }
        detectedFirstOnset = Number(Math.max(0, bestFrame * env.frameStepSec).toFixed(3));
      } else {
        detectedFirstOnset = Number(
          Math.max(0, anchorStart - Math.min(3.5, Math.max(1.1, wordCount * 0.52))).toFixed(3)
        );
      }
    }
  } else if (env) {
    // No lyric lines aligned yet: scan envelope for first sustained >= 0.45s vocal island
    const minConsecutiveFrames = Math.ceil(0.45 / env.frameStepSec);
    let run = 0;
    for (let f = 0; f < env.rmsDb.length; f++) {
      if (env.rmsDb[f] >= vocalThreshDb) {
        run++;
        if (run >= minConsecutiveFrames) {
          detectedFirstOnset = Number(((f - run + 1) * env.frameStepSec).toFixed(3));
          break;
        }
      } else {
        run = 0;
      }
    }
  }

  // Detect Last Vocal End
  const inBoundsLines = lines.filter((l) => l.startSeconds < duration - 0.05);
  let detectedLastVocalEnd =
    inBoundsLines.length > 0
      ? Math.min(duration, inBoundsLines[inBoundsLines.length - 1].endSeconds)
      : duration;

  if (env && inBoundsLines.length === 0) {
    for (let f = env.rmsDb.length - 1; f >= 0; f--) {
      if (env.rmsDb[f] >= vocalThreshDb) {
        detectedLastVocalEnd = Number(Math.min(duration, (f + 1) * env.frameStepSec).toFixed(3));
        break;
      }
    }
  }

  const baseConfig = buildInstrumentalMapFromTimeline({
    lines,
    durationSeconds: duration,
    existingConfig:
      draft.vocalOnsetConfig?.masterSha256 === draft.masterAudio?.sha256
        ? draft.vocalOnsetConfig
        : null,
    acousticFirstVocalOnsetSeconds: detectedFirstOnset,
    acousticLastVocalEndSeconds: detectedLastVocalEnd,
  });
  baseConfig.masterSha256 = draft.masterAudio?.sha256;

  // Also scan acoustic silence inside long multi-second lyric gaps to discover additional instrumental bridges
  if (env && inBoundsLines.length > 1) {
    const extraBridges: InstrumentalIntervalRecord[] = [];
    for (let i = 1; i < inBoundsLines.length; i++) {
      const prevEnd = Math.max(baseConfig.firstVocalOnsetSeconds, inBoundsLines[i - 1].endSeconds);
      const nextStart = inBoundsLines[i].startSeconds;
      if (nextStart - prevEnd >= 3.0) {
        const f0 = Math.max(0, Math.round((prevEnd + 0.25) / env.frameStepSec));
        const f1 = Math.min(env.rmsDb.length - 1, Math.round((nextStart - 0.25) / env.frameStepSec));
        if (f1 > f0 + 10) {
          let quietFrames = 0;
          for (let f = f0; f <= f1; f++) {
            if (env.rmsDb[f] < vocalThreshDb) quietFrames++;
          }
          if (quietFrames / (f1 - f0 + 1) >= 0.55) {
            extraBridges.push({
              id: `inst_acoustic_bridge_${i}`,
              kind: 'bridge',
              startSeconds: Number(prevEnd.toFixed(3)),
              endSeconds: Number(nextStart.toFixed(3)),
              source: 'auto_detected',
              label: `Instrumental bridge (${(nextStart - prevEnd).toFixed(2)}s)`,
            });
          }
        }
      }
    }
    for (const br of extraBridges) {
      const already = baseConfig.instrumentalIntervals.some(
        (x) =>
          Math.abs(x.startSeconds - br.startSeconds) < 0.35 &&
          Math.abs(x.endSeconds - br.endSeconds) < 0.35
      );
      if (!already) baseConfig.instrumentalIntervals.push(br);
    }
    baseConfig.instrumentalIntervals.sort((a, b) => a.startSeconds - b.startSeconds);
  }

  // Compute acoustic syllable timings for Line #1 inside `[effectiveOnset .. line1End]`
  let openingAcousticWordTimings: Array<{ startSeconds: number; endSeconds: number }> | undefined;
  if (lines.length > 0) {
    const l0 = lines[0];
    const nextStart = lines[1]?.startSeconds ?? l0.endSeconds;
    const winStart = baseConfig.firstVocalOnsetSeconds;
    const winEnd = Math.max(winStart + 0.24, Math.min(nextStart, Math.max(l0.endSeconds, winStart + 0.6)));
    const tokens =
      Array.isArray(l0.words) && l0.words.length > 0
        ? l0.words.map((w) => w.text)
        : l0.text.trim().split(/\s+/).filter(Boolean);
    if (tokens.length > 0 && winEnd > winStart + 0.15) {
      openingAcousticWordTimings = segmentWordsAcousticallyInWindow(env, winStart, winEnd, tokens);
    }
  }

  return {
    detectedFirstVocalOnsetSeconds: detectedFirstOnset,
    detectedLastVocalEndSeconds: detectedLastVocalEnd,
    config: baseConfig,
    openingAcousticWordTimings,
    envelopeSource: env ? env.sourceKind : 'timeline_anchors',
  };
}

/**
 * Applies a verified `firstVocalOnsetSeconds` (either auto-detected or administrator-set from
 * playhead / waveform / time input) to a draft's timeline using acoustic syllable segmentation
 * on the opening cue and ZERO global shift on subsequent cues!
 */
export function buildSurgicallyAdjustedTimelineForOnset(
  draft: PipelineDraft,
  firstVocalOnsetSeconds: number,
  source: VocalOnsetAndInstrumentalConfig['firstVocalOnsetSource'],
  updatedBy?: string
) {
  if (!draft.masterTimeline) {
    throw new Error('Master timeline is not initialized yet.');
  }
  const env = extractVocalAcousticEnvelope(draft);
  const vocalLines = (draft.masterTimeline.lines || []).filter(
    (l) => !l.isProductionDirection && String(l.text || '').trim()
  );

  let openingAcousticWordTimings: Array<{ startSeconds: number; endSeconds: number }> | undefined;
  if (vocalLines.length > 0) {
    const first = vocalLines[0];
    const second = vocalLines[1];
    if (first.startSeconds < firstVocalOnsetSeconds - 0.005 || !isLineVerifiedForGoldWordHighlighting(first)) {
      const tokens =
        Array.isArray(first.words) && first.words.length > 0
          ? first.words.map((w) => w.text)
          : first.text.trim().split(/\s+/).filter(Boolean);
      const naturalMin = Math.max(0.45, tokens.length * 0.28);
      let winEnd = Math.max(first.endSeconds, firstVocalOnsetSeconds + naturalMin);
      if (second && second.startSeconds > firstVocalOnsetSeconds + 0.35) {
        winEnd = Math.min(winEnd, second.startSeconds);
      }
      if (tokens.length > 0 && winEnd > firstVocalOnsetSeconds + 0.12) {
        openingAcousticWordTimings = segmentWordsAcousticallyInWindow(
          env,
          firstVocalOnsetSeconds,
          winEnd,
          tokens
        );
      }
    }
  }

  return applySurgicalFirstVocalOnsetToTimeline(draft.masterTimeline, firstVocalOnsetSeconds, {
    source,
    masterSha256: draft.masterAudio?.sha256,
    updatedBy,
    openingAcousticWordTimings,
  });
}
