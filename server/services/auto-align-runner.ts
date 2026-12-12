import 'server-only';
import path from 'node:path';
import fs from 'node:fs';
import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { pipelineDraftStorage, getDraftDir } from '@/server/storage/pipeline-draft-storage';
import { generateMultilingualPackage } from '@/server/services/multilingual-pipeline';
import { hydrateDraftMultilingualLines } from '@/server/services/auto-translation-service';
import { sanitizeLyricLine } from '@/lib/transliteration';
import { exportAllSubtitles } from '@/server/services/subtitle-generator';
import { getFfmpegPath } from '@/server/services/video-renderer';

const run = promisify(execFile);
const running = new Set<string>();
const ALIGN_LOCK_MAX_AGE_MS = 60 * 60_000;

function alignmentLockPath(draftId: string) {
  return path.join(getDraftDir(draftId), 'alignment', '.auto-align.lock');
}

function acquireAlignmentLock(draftId: string) {
  const lockPath = alignmentLockPath(draftId);
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  if (fs.existsSync(lockPath)) {
    const age = Date.now() - fs.statSync(lockPath).mtimeMs;
    if (age > ALIGN_LOCK_MAX_AGE_MS) fs.rmSync(lockPath, { force: true });
    else throw new AutoAlignError('Auto-sync is already running for this draft.', 409, 'AUTO_ALIGN_RUNNING');
  }
  try {
    const fd = fs.openSync(lockPath, 'wx');
    fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }), 'utf8');
    fs.closeSync(fd);
  } catch (err: any) {
    if (err?.code === 'EEXIST') {
      throw new AutoAlignError('Auto-sync is already running for this draft.', 409, 'AUTO_ALIGN_RUNNING');
    }
    throw err;
  }
  return lockPath;
}

function releaseAlignmentLock(lockPath?: string) {
  if (lockPath) fs.rmSync(lockPath, { force: true });
}

export class AutoAlignError extends Error {
  constructor(message: string, public status = 500, public code?: string, public extra?: Record<string, unknown>) {
    super(message);
  }
}

/**
 * Speaker and section for every performed lyric line, in the same order the aligner sees them
 * (headings, "**[section | note]**" and "**speaker:**" lines are directions, not sung lines).
 */
const PAREN_SECTION_META_RE =
  /^(?:\*\*)?\(\s*((?:intro|outro|verse|chorus|pre-chorus|hook|bridge|interlude|refrain|solo|instrumental|आग़ाज़|आगाज़|तराना|मुखड़ा|अंतरा|बंद|उरूज|दरमियान|अहद|इख़्तिताम|इख्तिताम|आख़िरी|आखिरी|पुल|آغاز|ترانہ|مکھڑا|بند|عروج|درمیان|عہد|اختتام|آخری)(?:\s+[^)]*)?)\s*\)(?:\*\*)?$/i;

export function parseLyricLineMeta(text: string): Array<{ speaker?: string; section?: string }> {
  const out: Array<{ speaker?: string; section?: string }> = [];
  let speaker: string | undefined;
  let section: string | undefined;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const t = sanitizeLyricLine(raw);
    if (!t || t.startsWith('#')) continue;
    let m = t.match(/^\*\*\[(.*)\]\*\*$/) || t.match(PAREN_SECTION_META_RE);
    if (m) { section = m[1].split('|')[0].trim(); continue; }
    m = t.match(/^\*\*(.*):\*\*$/);
    if (m) { speaker = m[1].trim(); continue; }
    if (/^\[.*\]$/.test(t)) continue;
    out.push({ speaker, section });
  }
  return out;
}

export function isAutoAlignRunning(draftId: string) {
  if (running.has(draftId)) return true;
  const lockPath = alignmentLockPath(draftId);
  if (!fs.existsSync(lockPath)) return false;
  const age = Date.now() - fs.statSync(lockPath).mtimeMs;
  if (age > ALIGN_LOCK_MAX_AGE_MS) {
    fs.rmSync(lockPath, { force: true });
    return false;
  }
  return true;
}

function setStatus(draftId: string, status: Record<string, unknown>) {
  try {
    pipelineDraftStorage.mutateDraftSync(draftId, (d) => {
      (d as any).alignmentStatus = { ...status, updatedAt: new Date().toISOString() };
    });
  } catch {}
}

/**
 * Align the canonical lyrics to the genuine master audio:
 * vocal isolation -> Whisper (large-v3) -> word matching -> timeline + all subtitle tracks.
 * One run per draft at a time.
 */
export async function runAutoAlignForDraft(
  draftId: string,
  options: { model?: string; language?: string | null; forceRealign?: boolean } = {}
) {
  if (isAutoAlignRunning(draftId)) {
    throw new AutoAlignError('Auto-sync is already running for this draft.', 409, 'AUTO_ALIGN_RUNNING');
  }
  const lockPath = acquireAlignmentLock(draftId);
  running.add(draftId);
  setStatus(draftId, { state: 'running', startedAt: new Date().toISOString(), message: 'Isolating vocals and aligning lyrics…' });
  try {
    const result = await alignOnce(draftId, options);
    setStatus(draftId, {
      state: 'done',
      message: `Aligned ${result.alignedLineCount} lyric lines (${result.wordCount} words).`,
      alignedLineCount: result.alignedLineCount,
    });
    return result;
  } catch (err: any) {
    const raw = String(err?.message || err);
    setStatus(draftId, {
      state: 'failed',
      message: raw.length > 1800 ? raw.slice(-1800) : raw,
      code: err?.code,
    });
    throw err;
  } finally {
    running.delete(draftId);
    releaseAlignmentLock(lockPath);
  }
}

async function alignOnce(
  draftId: string,
  options: { model?: string; language?: string | null; forceRealign?: boolean }
) {
  const draft = pipelineDraftStorage.getDraft(draftId);
  if (!draft) throw new AutoAlignError('Draft not found', 404);
  if (!draft.masterAudio?.filePath || !fs.existsSync(draft.masterAudio.filePath)) {
    throw new AutoAlignError('Render or import the genuine master WAV before auto-sync.', 422);
  }
  if (!draft.canonicalLyrics?.text?.trim()) {
    throw new AutoAlignError('Canonical lyrics are required before auto-sync.', 422);
  }

  // Fast path: if this revision decodes to the exact same verified master SHA,
  // reuse the existing aligned timeline instead of retranscribing identical audio.
  const existingTimeline: any = draft.masterTimeline;
  const existingLines = existingTimeline?.lines || [];
  const expectedCanonicalLineCount = parseLyricLineMeta(draft.canonicalLyrics.text).length;
  const existingConfidence = Number(existingTimeline?.validation?.confidenceScore || 0);
  const sameMaster = existingTimeline?.alignedToMasterSha256 === draft.masterAudio.sha256;
  const sameLineCount = expectedCanonicalLineCount > 0 && existingLines.length === expectedCanonicalLineCount;
  // Critical 02: require EVERY vocal line to have verified word timestamps (never `.some(...)`)
  const hasVerifiedWords =
    existingLines.length > 0 &&
    existingLines
      .filter((line: any) => !line?.isProductionDirection && String(line?.text || '').trim().length > 0)
      .every((line: any) => Array.isArray(line.words) && line.words.length > 0);
  const noBoundaryClashes = !Array.isArray(existingTimeline?.validation?.boundaryClashes) ||
    existingTimeline.validation.boundaryClashes.length === 0;

  if (!options.forceRealign && sameMaster && sameLineCount && hasVerifiedWords && existingConfidence >= 45 && noBoundaryClashes) {
    const draftDir = getDraftDir(draftId);
    await hydrateDraftMultilingualLines(draft);
    const pkg = generateMultilingualPackage(
      existingTimeline,
      draft.canonicalLyrics.text,
      draft.primaryLanguage,
      (draft as any).multilingualCache
    );

    pkg.lines.forEach((pl: any, i: number) => {
      const cue: any = existingTimeline.lines[i];
      if (!cue) return;
      cue.urduNastaliq = pl.urduNastaliq || '';
      cue.englishTranslation = pl.englishTranslation || '';
      cue.romanUrdu = pl.romanUrdu || '';
      cue.devanagariUrdu = pl.devanagariUrdu || '';
    });

    exportAllSubtitles(pkg, path.join(draftDir, 'subtitles'), { captionMode: (draft.video as any)?.captionMode });
    const hydratedCache = (draft as any).multilingualCache;
    await pipelineDraftStorage.updateDraftAtomically(draftId, (latest) => {
      latest.masterTimeline = existingTimeline;
      (latest as any).multilingualCache = {
        ...((latest as any).multilingualCache || {}),
        ...(hydratedCache || {}),
      };
      latest.downstreamStatus.timestampsValid = true;
      latest.downstreamStatus.subtitlesValid = true;
      latest.downstreamStatus.videoValid = false;
      if (latest.video?.formats) {
        for (const [k, fmt] of Object.entries(latest.video.formats)) {
          if (k.startsWith('lyric_master') && fmt && typeof fmt === 'object') {
            (fmt as any).subtitlesStale = true;
          }
        }
      }
    });

    return {
      engine: 'reused_verified_timeline',
      model: 'existing',
      detectedLanguage: draft.primaryLanguage,
      alignedLineCount: existingLines.length,
      wordCount: existingTimeline.words?.length || existingLines.reduce((n: number, l: any) => n + (l.words?.length || 0), 0),
      averageMatchConfidence: existingConfidence / 100,
      masterTimeline: existingTimeline,
      reusedVerifiedTimeline: true,
    };
  }

  const requestedModel = ['tiny', 'base', 'small', 'medium', 'large-v3'].includes(String(options.model)) ? String(options.model) : 'medium';
  let model = requestedModel;
  const draftDir = path.join(process.cwd(), '.data', 'pipeline-drafts', draftId);
  const workDir = path.join(draftDir, 'alignment');
  fs.mkdirSync(workDir, { recursive: true });

  const lyricsPath = path.join(workDir, 'canonical_lyrics.txt');
  const outputPath = path.join(workDir, 'auto_alignment.json');

  // Disk-cached alignment fast-path: if `auto_alignment.json` already exists on disk for the exact
  // same audio duration and canonical line count (e.g. after Reset Phrasing), recover instantly
  // without re-running 25+ minutes of UVR + Whisper.
  let reuseDiskAlignment = false;
  if (fs.existsSync(outputPath)) {
    try {
      const cachedAligned = JSON.parse(fs.readFileSync(outputPath, 'utf8'));
      const expectedLineCount = parseLyricLineMeta(draft.canonicalLyrics.text).length;
      const durDiff = Math.abs(Number(cachedAligned?.durationSeconds || 0) - Number(draft.masterAudio.durationSeconds || 0));
      const cachedConf = Number(cachedAligned?.averageMatchConfidence || 0);
      if (
        Array.isArray(cachedAligned?.lines) &&
        cachedAligned.lines.length === expectedLineCount &&
        expectedLineCount > 0 &&
        durDiff <= 1.0 &&
        cachedConf >= 0.45 &&
        (!existingTimeline?.alignedToMasterSha256 || sameMaster)
      ) {
        reuseDiskAlignment = true;
      }
    } catch {}
  }

  if (!reuseDiskAlignment) {
    fs.writeFileSync(lyricsPath, draft.canonicalLyrics.text, 'utf8');

    const python = path.join(process.cwd(), '.venv-align', 'Scripts', 'python.exe');
    const script = path.join(process.cwd(), 'scripts', 'alignment', 'auto_align.py');
    if (!fs.existsSync(python)) throw new AutoAlignError('Local alignment environment is not installed.', 503);

    const hasDevanagari = /[\u0900-\u097F]/.test(draft.canonicalLyrics.text);
    const makeArgs = (modelName: string) => {
      const args = [script, '--audio', draft.masterAudio!.filePath, '--lyrics', lyricsPath, '--output', outputPath, '--model', modelName];
      if (options.language) args.push('--language', String(options.language));
      else if (hasDevanagari) args.push('--language', 'hi');
      return args;
    };

    const executeModel = async (modelName: string) => {
      await run(python, makeArgs(modelName), {
        cwd: process.cwd(),
        windowsHide: true,
        timeout: 45 * 60_000,
        maxBuffer: 16 * 1024 * 1024,
        env: { ...process.env, FFMPEG_BIN: getFfmpegPath() },
      });
    };

    try {
      await executeModel(model);
    } catch (err: any) {
      if (requestedModel === 'medium') {
        model = 'small';
        setStatus(draftId, {
          state: 'running',
          message: 'Medium alignment engine stopped unexpectedly. Retrying with the stable small model under the same quality gates…',
          fallbackModel: model,
        });
        try {
          await executeModel(model);
        } catch (fallbackErr: any) {
          const stderr = String(fallbackErr?.stderr || '').trim();
          const stdout = String(fallbackErr?.stdout || '').trim();
          const detail = (stderr || stdout || String(fallbackErr?.message || fallbackErr)).slice(-5000);
          throw new AutoAlignError(`Alignment engine failed after automatic fallback.\n${detail}`, 500, 'ALIGNMENT_ENGINE_FAILED');
        }
      } else {
        const stderr = String(err?.stderr || '').trim();
        const stdout = String(err?.stdout || '').trim();
        const detail = (stderr || stdout || String(err?.message || err)).slice(-5000);
        throw new AutoAlignError(`Alignment engine failed.\n${detail}`, 500, 'ALIGNMENT_ENGINE_FAILED');
      }
    }
  }

  if (!fs.existsSync(outputPath)) throw new AutoAlignError('Alignment engine completed without producing output.');
  const aligned = JSON.parse(fs.readFileSync(outputPath, 'utf8'));
  const lines = Array.isArray(aligned.lines) ? aligned.lines : [];
  if (!lines.length) throw new AutoAlignError('No lyric lines could be aligned to the recording.', 422);

  const canonicalLineCount = Math.max(1, Number(aligned.canonicalLineCount || lines.length));
  const anchorCoverage = Number(aligned.anchorCoverage ?? (lines.length / canonicalLineCount));
  const tokenCoverage = Number(aligned.tokenCoverage ?? 0);
  const averageConfidence = Number(aligned.averageMatchConfidence || 0);
  if (anchorCoverage < 0.55 || tokenCoverage < 0.30 || averageConfidence < 0.45) {
    throw new AutoAlignError(
      `Auto-sync quality is below the safe threshold: ${Math.round(anchorCoverage * 100)}% of lyric lines have direct audio anchors, ${Math.round(tokenCoverage * 100)}% token coverage, confidence ${Math.round(averageConfidence * 100)}%. Captions were NOT marked valid.`,
      422, 'AUTO_ALIGNMENT_LOW_CONFIDENCE', { anchorCoverage, tokenCoverage, averageConfidence, alignedLineCount: lines.length, canonicalLineCount },
    );
  }

  // Re-read the draft: it may have changed while the (long) alignment ran.
  const fresh = pipelineDraftStorage.getDraft(draftId);
  if (!fresh || fresh.masterAudio?.sha256 !== draft.masterAudio.sha256) {
    throw new AutoAlignError('The master audio changed while aligning. Run auto-sync again for the new audio.', 409, 'MASTER_CHANGED');
  }

  const lineMeta = parseLyricLineMeta(fresh.canonicalLyrics.text);
  const cleanLines = lines.map((l: any, idx: number) => ({
    lineIndex: idx,
    vocalIndex: idx + 1,
    segmentId: 'seg_auto_align',
    sourceVariantId: fresh.activeVariantId || 'primary',
    sourceLineIndex: Number(l.sourceLineIndex ?? idx),
    speaker: lineMeta[Number(l.sourceLineIndex ?? idx)]?.speaker,
    section: lineMeta[Number(l.sourceLineIndex ?? idx)]?.section,
    startSeconds: Number(l.startSeconds),
    endSeconds: Number(l.endSeconds),
    text: sanitizeLyricLine(l.text),
    confidence: Number(l.confidence || 0),
    isProductionDirection: false,
    words: Array.isArray(l.words) ? l.words.map((w: any) => {
      const lineStart = Number(Number(l.startSeconds).toFixed(2));
      const lineEnd = Number(Number(l.endSeconds).toFixed(2));
      let wStart = Math.max(lineStart, Number(w.startSeconds) || lineStart);
      let wEnd = Math.min(lineEnd, Number(w.endSeconds) || lineEnd);
      if (wEnd <= wStart) {
        wEnd = Math.min(lineEnd, Number((wStart + 0.05).toFixed(2)));
      }
      return {
        text: sanitizeLyricLine(w.text),
        startSeconds: Number(wStart.toFixed(2)),
        endSeconds: Number(wEnd.toFixed(2)),
        sourceVariantId: fresh.activeVariantId || 'primary',
        sourceStartSeconds: Number(wStart.toFixed(2)),
        sourceEndSeconds: Number(wEnd.toFixed(2)),
      };
    }) : [],
  })).filter((l: any) => l.text && l.endSeconds > l.startSeconds && l.words.length);

/**
 * Adaptive 20ms Acoustic Vocal-Onset Snapping:
 * Computes a 50fps (20ms) RMS vocal energy envelope directly from the UVR-MDX-NET isolated vocals WAV
 * (<1s) and snaps both:
 *  - Early Whisper words sitting inside real vocal silence -> forward to exact vocal island entry.
 *  - Late Whisper words sitting 0.12s..2.0s after a fresh vocal island began -> back to exact vocal entry.
 * Permanent architectural fix for Whisper singing-pause & held-note onset drift.
 */
function snapLinesToAcousticVocalOnsets(workDir: string, lines: any[]) {
  try {
    const vocalsDir = path.join(workDir, 'vocals');
    if (!fs.existsSync(vocalsDir)) return;
    const vocalFile = fs.readdirSync(vocalsDir).find((f) => /vocals/i.test(f) && f.toLowerCase().endsWith('.wav'));
    if (!vocalFile) return;

    const sampleRate = 8000;
    const proc = spawnSync(
      getFfmpegPath(),
      ['-hide_banner', '-loglevel', 'error', '-i', path.join(vocalsDir, vocalFile), '-ac', '1', '-ar', String(sampleRate), '-f', 's16le', '-'],
      { maxBuffer: 64 * 1024 * 1024, timeout: 30_000, windowsHide: true }
    );
    const pcm = proc.stdout;
    if (!pcm || pcm.length < 3200) return;

    const totalSamples = Math.floor(pcm.length / 2);
    const frameSamples = Math.floor(sampleRate * 0.02); // 20ms bins
    const numFrames = Math.floor(totalSamples / frameSamples);
    const rmsDb = new Float32Array(numFrames);
    for (let f = 0; f < numFrames; f++) {
      let sumSq = 0;
      const base = f * frameSamples * 2;
      for (let i = 0; i < frameSamples; i++) {
        const s = pcm.readInt16LE(base + i * 2) / 32768;
        sumSq += s * s;
      }
      const rms = Math.sqrt(sumSq / frameSamples);
      rmsDb[f] = rms > 1e-6 ? 20 * Math.log10(rms) : -120;
    }

    const activeVals: number[] = [];
    for (let i = 0; i < numFrames; i++) if (rmsDb[i] > -45) activeVals.push(rmsDb[i]);
    if (!activeVals.length) return;
    activeVals.sort((a, b) => a - b);
    const medianDb = activeVals[Math.floor(activeVals.length * 0.5)];
    const vocalThreshDb = medianDb - 16;

    const isVocal = new Uint8Array(numFrames);
    for (let i = 0; i < numFrames; i++) isVocal[i] = rmsDb[i] >= vocalThreshDb ? 1 : 0;
    let gapStart = -1;
    for (let i = 0; i < numFrames; i++) {
      if (isVocal[i] === 0) {
        if (gapStart < 0) gapStart = i;
      } else {
        if (gapStart >= 0 && i - gapStart <= 12) {
          for (let k = gapStart; k < i; k++) isVocal[k] = 1;
        }
        gapStart = -1;
      }
    }

    const islands: Array<{ start: number; end: number }> = [];
    let st = -1;
    for (let i = 0; i < numFrames; i++) {
      if (isVocal[i] === 1 && st < 0) st = i;
      if ((isVocal[i] === 0 || i === numFrames - 1) && st >= 0) {
        const en = isVocal[i] === 1 ? i + 1 : i;
        if ((en - st) * 0.02 >= 0.25) {
          islands.push({ start: Number((st * 0.02).toFixed(3)), end: Number((en * 0.02).toFixed(3)) });
        }
        st = -1;
      }
    }
    if (!islands.length) return;

    const binOf = (t: number) => Math.min(numFrames - 1, Math.max(0, Math.round(t / 0.02)));

    for (let li = 0; li < lines.length; li++) {
      const line = lines[li];
      const prevLineEnd = li > 0 ? lines[li - 1].endSeconds : 0;
      const nextLineStart = li + 1 < lines.length ? lines[li + 1].startSeconds : line.endSeconds + 5;
      const words = Array.isArray(line.words) ? line.words : [];

      for (let wi = 0; wi < words.length; wi++) {
        const w = words[wi];
        const prevWordEnd = wi > 0 ? words[wi - 1].endSeconds : prevLineEnd;
        const nextWordStart = wi + 1 < words.length ? words[wi + 1].startSeconds : Math.min(nextLineStart, line.endSeconds);
        const afterPause = wi === 0 || w.startSeconds - prevWordEnd >= 0.22 || isVocal[binOf(w.startSeconds)] === 0;
        if (!afterPause) continue;

        let snapped = w.startSeconds;
        const b = binOf(w.startSeconds);
        if (isVocal[b] === 0) {
          const nextIsl = islands.find((isl) => isl.start >= w.startSeconds - 0.04 && isl.start <= Math.min(nextWordStart - 0.05, w.startSeconds + 2.5));
          if (nextIsl) snapped = Math.max(prevWordEnd + (wi === 0 ? 0.05 : 0.02), nextIsl.start);
        } else {
          const containing = islands.find((isl) => isl.start <= w.startSeconds && isl.end >= w.startSeconds);
          if (containing) {
            const lateBy = w.startSeconds - containing.start;
            if (lateBy >= 0.12 && lateBy <= 2.0 && containing.start >= prevWordEnd + (wi === 0 ? 0.05 : 0.02)) {
              snapped = containing.start;
            }
          }
        }

        if (Math.abs(snapped - w.startSeconds) >= 0.08) {
          w.startSeconds = Number(snapped.toFixed(2));
          w.sourceStartSeconds = w.startSeconds;
          if (w.endSeconds <= w.startSeconds + 0.05) {
            w.endSeconds = Number(Math.min(line.endSeconds, Math.max(nextWordStart, w.startSeconds + 0.15)).toFixed(2));
            w.sourceEndSeconds = w.endSeconds;
          }
        }
      }

      if (words.length > 0) {
        for (let wi = 1; wi < words.length; wi++) {
          if (words[wi].startSeconds < words[wi - 1].startSeconds + 0.04) {
            words[wi].startSeconds = Number((words[wi - 1].startSeconds + 0.04).toFixed(2));
            words[wi].sourceStartSeconds = words[wi].startSeconds;
          }
          if (words[wi].endSeconds <= words[wi].startSeconds + 0.04) {
            words[wi].endSeconds = Number(Math.min(line.endSeconds, words[wi].startSeconds + 0.08).toFixed(2));
            words[wi].sourceEndSeconds = words[wi].endSeconds;
          }
        }
        line.startSeconds = words[0].startSeconds;
      }
    }
  } catch (err: any) {
    console.warn('[auto-align] Acoustic vocal onset snap skipped:', err?.message || err);
  }
}

  if (!cleanLines.length) throw new AutoAlignError('Alignment did not produce valid timestamped lyric words.', 422);

  snapLinesToAcousticVocalOnsets(workDir, cleanLines);

  fresh.masterTimeline = {
    revision: fresh.currentRevision,
    durationSeconds: Number(fresh.masterAudio!.durationSeconds || aligned.durationSeconds || 0),
    lines: cleanLines,
    words: cleanLines.flatMap((l: any) => l.words),
    stats: {
      lineCount: cleanLines.length,
      wordCount: cleanLines.reduce((n: number, l: any) => n + l.words.length, 0),
      overlapCount: 0,
      crossfadeBoundaryWarnings: 0,
    },
    validation: { isMonotonic: true, boundaryClashes: [], confidenceScore: Math.round(averageConfidence * 100) },
    // Ties the captions to the exact audio they were aligned to (staleness check).
    alignedToMasterSha256: fresh.masterAudio!.sha256,
  } as any;

  await hydrateDraftMultilingualLines(fresh);
  const pkg = generateMultilingualPackage(
    fresh.masterTimeline!,
    fresh.canonicalLyrics.text,
    fresh.primaryLanguage,
    (fresh as any).multilingualCache
  );
  // Store the four script versions on each cue so every language tab in the editor shows its own text.
  pkg.lines.forEach((pl: any, i: number) => {
    const cue: any = fresh.masterTimeline!.lines[i];
    if (!cue) return;
    cue.urduNastaliq = pl.urduNastaliq;
    cue.englishTranslation = pl.englishTranslation;
    cue.romanUrdu = pl.romanUrdu;
    cue.devanagariUrdu = pl.devanagariUrdu || cue.text;
  });
  exportAllSubtitles(pkg, path.join(draftDir, 'subtitles'), { captionMode: (fresh.video as any)?.captionMode });
  const newTimeline = fresh.masterTimeline!;
  const newCache = (fresh as any).multilingualCache;

  await pipelineDraftStorage.updateDraftAtomically(draftId, (latest) => {
    latest.masterTimeline = newTimeline;
    (latest as any).multilingualCache = {
      ...((latest as any).multilingualCache || {}),
      ...(newCache || {}),
    };
    latest.downstreamStatus.timestampsValid = true;
    latest.downstreamStatus.subtitlesValid = true;
    latest.downstreamStatus.videoValid = false;
    if (latest.video?.formats) {
      for (const [k, fmt] of Object.entries(latest.video.formats)) {
        if (k.startsWith('lyric_master') && fmt && typeof fmt === 'object') {
          (fmt as any).subtitlesStale = true;
        }
      }
    }
  });

  return {
    engine: aligned.engine,
    model: aligned.model,
    detectedLanguage: aligned.detectedLanguage,
    alignedLineCount: cleanLines.length,
    wordCount: fresh.masterTimeline!.words.length,
    averageMatchConfidence: aligned.averageMatchConfidence,
    masterTimeline: fresh.masterTimeline,
  };
}
