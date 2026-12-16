/**
 * server/services/proof-frame-renderer.ts
 *
 * Representative Actual FFmpeg/libass Rendered Proof-Frame Generator.
 *
 * Renders actual 1920x1080 PNG proof frames through the exact FFmpeg + libass + HarfBuzz +
 * Noto Nastaliq Urdu / Nirmala UI / Segoe UI pipeline onto the draft's actual Part B visual frame
 * BEFORE full-length video production begins, so human editors and automated gates can visually
 * inspect real rendered Nastaliq ligatures, Devanagari matras, Roman gold vocal highlight, and
 * contextual English translations in seconds.
 */

import 'server-only';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { getDraftDir, pipelineDraftStorage } from '@/server/storage/pipeline-draft-storage';
import { applyDefaultVideoParts } from '@/server/services/default-video-parts';
import { getFfmpegPath } from '@/server/services/video-renderer';
import { generateMultilingualPackage } from '@/server/services/multilingual-pipeline';
import { compileProgressiveQuadAss, type CaptionRenderMode } from '@/server/services/progressive-caption-engine';

export interface RenderedProofFrameInfo {
  index: number;
  phraseIndex: number;
  timestampSeconds: number;
  fileName: string;
  filePath: string;
  urdu: string;
  roman: string;
  devanagari: string;
  english: string;
}

function escapeAssPathForFfmpeg(p: string): string {
  return p.replace(/\\/g, '/').replace(/:/g, '\\:');
}

/**
 * Render an arbitrary ASS file at specified timestamps onto a 1920x1080 Part B background frame.
 */
export function renderAssFramesWithFfmpeg(params: {
  assPath: string;
  backgroundMediaPath?: string | null;
  targets: Array<{ timestampSeconds: number; outputPath: string }>;
  orientation?: 'landscape' | 'portrait';
}): void {
  const ffmpeg = getFfmpegPath();
  const isPortrait = params.orientation === 'portrait';
  const w = isPortrait ? 1080 : 1920;
  const h = isPortrait ? 1920 : 1080;
  const fontsDir = escapeAssPathForFfmpeg(path.join(process.cwd(), 'public', 'fonts'));
  const escAss = escapeAssPathForFfmpeg(params.assPath);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-proof-bg-'));
  const bgPng = path.join(tmpDir, 'bg.png');

  try {
    let hasBg = false;
    if (params.backgroundMediaPath && fs.existsSync(params.backgroundMediaPath)) {
      const bgProc = spawnSync(
        ffmpeg,
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-y',
          '-i',
          params.backgroundMediaPath,
          '-vf',
          `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h}`,
          '-frames:v',
          '1',
          bgPng,
        ],
        { windowsHide: true }
      );
      hasBg = bgProc.status === 0 && fs.existsSync(bgPng);
    }

    if (!hasBg) {
      spawnSync(
        ffmpeg,
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-y',
          '-f',
          'lavfi',
          '-i',
          `color=c=#0D0B10:s=${w}x${h}:d=1`,
          '-frames:v',
          '1',
          bgPng,
        ],
        { windowsHide: true }
      );
    }

    for (const target of params.targets) {
      fs.mkdirSync(path.dirname(target.outputPath), { recursive: true });
      const ts = Math.max(0.05, Number(target.timestampSeconds.toFixed(3)));
      // Use `-loop 1 -i bgPng` + `-ss ts` before `-vf subtitles`? NOTE: FFmpeg `subtitles` filter uses frame PTS!
      // Keeping PTS aligned with `ts` (by placing `-ss` AFTER `-vf subtitles` or using `setpts=PTS+${ts}/TB`!)
      // guarantees `subtitles` evaluates the exact ASS cue at `ts` without decoding `ts` seconds of video!
      const vf = `setpts=PTS+${ts}/TB,subtitles='${escAss}':fontsdir='${fontsDir}'`;
      const proc = spawnSync(
        ffmpeg,
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-y',
          '-loop',
          '1',
          '-i',
          bgPng,
          '-vf',
          vf,
          '-frames:v',
          '1',
          target.outputPath,
        ],
        { windowsHide: true }
      );
      if (proc.status !== 0 || !fs.existsSync(target.outputPath)) {
        throw new Error(
          `FFmpeg proof-frame render failed at ${ts}s: ${proc.stderr?.toString() || 'unknown error'}`
        );
      }
    }
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }
}

/**
 * Render representative actual FFmpeg/libass 1920x1080 PNG proof frames for a Studio draft
 * BEFORE initiating full-length video production.
 */
export function renderRepresentativeProofFramesForDraft(
  draftId: string,
  options?: {
    phraseIndices?: number[];
    maxFrames?: number;
    orientation?: 'landscape' | 'portrait';
  }
): {
  frames: RenderedProofFrameInfo[];
  proofDir: string;
  captionValidationPassed: boolean;
  issues: string[];
} {
  const draft = pipelineDraftStorage.getDraft(draftId);
  if (!draft || !draft.masterTimeline?.lines?.length) {
    throw new Error('Draft must have synchronized vocal lines before rendering proof frames.');
  }

  // Resolve Part B background visual without mutating draft if already present
  const workingClone = structuredClone(draft);
  applyDefaultVideoParts(workingClone);
  const bgPath = workingClone.video?.partB?.filePath || null;

  const orientation = options?.orientation || 'landscape';
  const mode = (((draft.video as any)?.captionMode) || 'progressive_word') as CaptionRenderMode;
  const pkg = generateMultilingualPackage(
    structuredClone(draft.masterTimeline),
    draft.canonicalLyrics?.text,
    draft.primaryLanguage,
    (draft as any).multilingualCache
  );
  const compiled = compileProgressiveQuadAss(pkg, {
    orientation,
    mode,
    enablePixelPreflight: true,
    styleOverrides: (draft.video as any)?.captionStyleOverrides,
  });

  const phrases = compiled.phrases;
  if (phrases.length === 0) {
    throw new Error('No performed lyric phrases available to render.');
  }

  let selectedIndices: number[] = [];
  if (Array.isArray(options?.phraseIndices) && options!.phraseIndices.length > 0) {
    selectedIndices = options!.phraseIndices.filter((i) => i >= 0 && i < phrases.length);
  } else {
    const count = Math.min(options?.maxFrames || 6, phrases.length);
    for (let k = 0; k < count; k++) {
      const idx = count === 1 ? 0 : Math.min(phrases.length - 1, Math.round((k * (phrases.length - 1)) / (count - 1)));
      if (!selectedIndices.includes(idx)) selectedIndices.push(idx);
    }
  }

  const draftDir = getDraftDir(draftId);
  const proofDir = path.join(draftDir, 'subtitles', 'proof-frames');
  fs.mkdirSync(proofDir, { recursive: true });
  const tempAssPath = path.join(proofDir, `_proof_master_${orientation}.ass`);
  fs.writeFileSync(tempAssPath, compiled.ass, 'utf8');

  const frames: RenderedProofFrameInfo[] = [];
  const targets: Array<{ timestampSeconds: number; outputPath: string }> = [];

  selectedIndices.forEach((pIdx, outIdx) => {
    const p = phrases[pIdx];
    const midTs =
      p.hasVerifiedWordTimings && p.wordTimings.length > 0
        ? Number(((p.wordTimings[0].startSeconds + p.wordTimings[0].endSeconds) / 2).toFixed(3))
        : Number(((p.startSeconds + p.endSeconds) / 2).toFixed(3));
    const fileName = `proof_${orientation}_phrase_${String(pIdx + 1).padStart(3, '0')}.png`;
    const filePath = path.join(proofDir, fileName);
    targets.push({ timestampSeconds: midTs, outputPath: filePath });
    frames.push({
      index: outIdx + 1,
      phraseIndex: pIdx,
      timestampSeconds: midTs,
      fileName,
      filePath,
      urdu: p.urduWords.join(' '),
      roman: p.romanWords.join(' '),
      devanagari: p.hindiWords.join(' '),
      english: p.englishClause,
    });
  });

  renderAssFramesWithFfmpeg({
    assPath: tempAssPath,
    backgroundMediaPath: bgPath,
    targets,
    orientation,
  });

  return {
    frames,
    proofDir,
    captionValidationPassed: compiled.report.passed,
    issues: compiled.report.issues,
  };
}
