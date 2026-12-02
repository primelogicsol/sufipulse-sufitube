import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { pipelineDraftStorage } from '@/server/storage/pipeline-draft-storage';
import { runAutoAlignForDraft, isAutoAlignRunning } from '@/server/services/auto-align-runner';
import { renderMasterVideoForDraft } from '@/server/services/master-video-service';

export type ProductionStage =
  | 'align' | 'subtitles' | 'render1' | 'render2' | 'render3' | 'render4' | 'complete' | 'failed';

const RENDER_QUEUE = [
  { format: 'lyric_master', orientation: 'landscape', label: 'Landscape Lyric', stage: 'render1' },
  { format: 'clean_cinematic', orientation: 'landscape', label: 'Landscape Clean', stage: 'render2' },
  { format: 'lyric_master', orientation: 'portrait', label: 'Portrait Lyric', stage: 'render3' },
  { format: 'clean_cinematic', orientation: 'portrait', label: 'Portrait Clean', stage: 'render4' },
] as const;

const running = new Set<string>();
const cancelled = new Set<string>();
const PRODUCTION_LOCK_MAX_AGE_MS = 6 * 60 * 60_000;

function productionLockPath(draftId: string) {
  return path.join(process.cwd(), '.data', 'pipeline-drafts', draftId, '.production.lock');
}

function isPidAlive(pid: number) {
  if (!Number.isFinite(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function readLiveProductionLock(draftId: string) {
  const lockPath = productionLockPath(draftId);
  if (!fs.existsSync(lockPath)) return null;
  try {
    const stat = fs.statSync(lockPath);
    const data = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    const live = isPidAlive(Number(data?.pid));
    const fresh = Date.now() - stat.mtimeMs < PRODUCTION_LOCK_MAX_AGE_MS;
    if (live && fresh) return { lockPath, data };
  } catch {}
  fs.rmSync(lockPath, { force: true });
  return null;
}

function acquireProductionLock(draftId: string) {
  const existing = readLiveProductionLock(draftId);
  if (existing) throw new Error('Production is already running for this draft.');
  const lockPath = productionLockPath(draftId);
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  const fd = fs.openSync(lockPath, 'wx');
  fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }), 'utf8');
  fs.closeSync(fd);
  return lockPath;
}

function releaseProductionLock(lockPath?: string) {
  if (lockPath) fs.rmSync(lockPath, { force: true });
}

export function isProductionRunning(draftId: string) {
  return running.has(draftId) || Boolean(readLiveProductionLock(draftId));
}

function killDraftFfmpeg(draftId: string) {
  if (process.platform !== 'win32') return;
  const safeId = draftId.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeId) return;
  try {
    execSync(
      `powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'ffmpeg.exe' -and $_.CommandLine -match '${safeId}' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"`,
      { stdio: 'ignore', timeout: 8000 }
    );
  } catch {}
}

export function cancelProductionChain(draftId: string) {
  cancelled.add(draftId);
  killDraftFfmpeg(draftId);
  running.delete(draftId);
  releaseProductionLock(productionLockPath(draftId));
  setProduction(draftId, {
    state: 'cancelled',
    stage: 'failed',
    failedStage: null,
    error: 'Production stopped by admin.',
    message: 'Stopped. Click Produce All 4 Masters whenever you are ready to render.',
  });
  return pipelineDraftStorage.getDraft(draftId);
}

function setProduction(draftId: string, patch: Record<string, unknown>) {
  const d = pipelineDraftStorage.getDraft(draftId);
  if (!d) return;
  (d as any).productionStatus = { ...((d as any).productionStatus || {}), ...patch, updatedAt: new Date().toISOString() };
  pipelineDraftStorage.saveDraft(d);
}

function hasWordTiming(draft: any) {
  return Boolean(draft?.masterTimeline?.lines?.some((l: any) => l.words?.length)) &&
    draft.downstreamStatus?.timestampsValid && draft.downstreamStatus?.subtitlesValid &&
    (!draft.masterTimeline.alignedToMasterSha256 || draft.masterTimeline.alignedToMasterSha256 === draft.masterAudio?.sha256);
}

function isMasterCurrent(draft: any, key: string) {
  const f = draft?.video?.formats?.[key];
  if (!f?.verified || !f?.outputPath || !fs.existsSync(f.outputPath)) return false;

  // Re-render if Part A thumbnail/opener was uploaded after this video was rendered
  const renderedMs = Date.parse(f.renderedAt || draft?.video?.renderedAt || '');
  const partAMs = Date.parse(draft?.video?.partA?.uploadedAt || '');
  if (Number.isFinite(renderedMs) && Number.isFinite(partAMs) && partAMs > renderedMs) {
    return false;
  }

  // Re-render if master audio was re-rendered after this video
  const masterMs = Date.parse(draft?.masterAudio?.renderedAt || '');
  if (Number.isFinite(renderedMs) && Number.isFinite(masterMs) && masterMs > renderedMs) {
    return false;
  }

  // Subtitle edits only invalidate burned-in Lyric Masters, never Clean Cinematic masters
  const isLyricMaster = key.startsWith('lyric_master');
  if (isLyricMaster) {
    if (f.subtitlesStale === true || draft.downstreamStatus?.videoValid === false) return false;
  }

  return true;
}

/**
 * One server-owned production chain (does not depend on an open browser tab):
 *   genuine master WAV  ->  vocal isolation + auto-sync  ->  subtitles (4 tracks)  ->  4 verified masters.
 * Safe to call repeatedly: it skips finished steps and never runs twice at once.
 */
export async function runProductionChain(draftId: string) {
  if (isProductionRunning(draftId)) return { alreadyRunning: true };
  cancelled.delete(draftId);
  const lockPath = acquireProductionLock(draftId);
  running.add(draftId);
  const startedAt = new Date().toISOString();
  const completed: string[] = [];
  let activeStage: ProductionStage = 'align';
  try {
    let draft: any = pipelineDraftStorage.getDraft(draftId);
    if (!draft) throw new Error('Draft not found');
    if (!draft.masterAudio?.filePath) {
      throw new Error('No master WAV yet. Fetch or upload the genuine Suno audio and render the master first.');
    }
    activeStage = 'align';
    setProduction(draftId, { state: 'running', stage: 'align', failedStage: null, startedAt, completed: [], error: null, message: 'Aligning lyrics to the recording…' });

    // 1. Auto-sync (+ subtitles are exported by the aligner)
    if (isAutoAlignRunning(draftId)) {
      while (isAutoAlignRunning(draftId)) {
        if (cancelled.has(draftId)) return { alreadyRunning: false, cancelled: true, completed };
        await new Promise((r) => setTimeout(r, 4000));
      }
    }
    if (cancelled.has(draftId)) return { alreadyRunning: false, cancelled: true, completed };

    draft = pipelineDraftStorage.getDraft(draftId);
    if (!hasWordTiming(draft)) {
      await runAutoAlignForDraft(draftId);
    }
    if (cancelled.has(draftId)) return { alreadyRunning: false, cancelled: true, completed };

    activeStage = 'subtitles';
    setProduction(draftId, { state: 'running', error: null, stage: 'subtitles', failedStage: null, message: 'Subtitles ready (Urdu, English, Roman Urdu, Hindi).' });

    // 2. Four masters, strictly one after another (skips any already-current master)
    for (const target of RENDER_QUEUE) {
      if (cancelled.has(draftId)) return { alreadyRunning: false, cancelled: true, completed };
      const key = `${target.format}_${target.orientation}`;
      draft = pipelineDraftStorage.getDraft(draftId);
      if (isMasterCurrent(draft, key)) {
        completed.push(target.label);
        continue;
      }
      activeStage = target.stage;
      setProduction(draftId, { state: 'running', error: null, stage: target.stage, failedStage: null, completed: [...completed], message: `Rendering ${target.label}…` });
      try {
        await renderMasterVideoForDraft(draftId, { format: target.format, orientation: target.orientation });
      } catch (e: any) {
        if (cancelled.has(draftId)) return { alreadyRunning: false, cancelled: true, completed };
        throw new Error(`${target.label} failed after ${completed.length}/4 masters: ${e?.message || e}`);
      }
      completed.push(target.label);
    }

    if (cancelled.has(draftId)) return { alreadyRunning: false, cancelled: true, completed };
    setProduction(draftId, { state: 'done', stage: 'complete', failedStage: null, completed, message: 'All four verified masters are ready.', error: null });
    return { alreadyRunning: false, completed };
  } catch (err: any) {
    if (!cancelled.has(draftId)) {
      setProduction(draftId, { state: 'failed', stage: 'failed', failedStage: activeStage, completed, error: String(err?.message || err).slice(0, 800), message: undefined });
    }
    throw err;
  } finally {
    running.delete(draftId);
    cancelled.delete(draftId);
    releaseProductionLock(lockPath);
  }
}
