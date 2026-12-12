/**
 * server/services/production-telemetry.ts
 *
 * SufiPulse Hybrid Studio V1.0 — Work Package 08 & Work Package 10:
 * Live Production Intelligence Telemetry & Historical Performance Benchmark Ledger.
 *
 * Persists genuine operational telemetry onto `draft.productionStatus.telemetry` across browser
 * refreshes and application restarts, and records completed benchmark runs in
 * `.data/production-benchmarks.json`.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pipelineDraftStorage } from '@/server/storage/pipeline-draft-storage';
import { getSelectedWorkstationEncoder } from './hardware-encoder';

export type TelemetryStageKey =
  | 'audioIngestion'
  | 'masterWav'
  | 'vocalSync'
  | 'multilingualTracks'
  | 'partCCache'
  | 'partBCache'
  | 'lyricLandscape'
  | 'cleanLandscape'
  | 'lyricPortrait'
  | 'cleanPortrait';

export type TelemetryStageStatus = 'queued' | 'running' | 'complete' | 'cache_hit' | 'failed';

export interface TelemetryStageRecord {
  key: TelemetryStageKey;
  label: string;
  status: TelemetryStageStatus;
  percent: number;
  startedAt?: string;
  completedAt?: string;
  detail?: string;
}

export interface SystemUtilizationSnapshot {
  cpuPercent: number;
  memoryUsedMb: number;
  memoryTotalMb: number;
  gpuStatus: string;
}

export interface ProductionTelemetrySnapshot {
  overallPercent: number;
  stages: Record<TelemetryStageKey, TelemetryStageRecord>;
  startedAt: string;
  updatedAt: string;
  completedAt?: string;
  elapsedSeconds: number;
  estimatedRemainingSeconds: number | null;
  activeEncoder: string;
  encodingFps: number;
  encodingSpeedMultiplier: number;
  processedFrames: number;
  totalFrames: number;
  cacheHits: number;
  cacheMisses: number;
  systemUtilization: SystemUtilizationSnapshot;
  workerHeartbeatAt: string;
  retryCount: number;
  failureReason: string | null;
}

export interface HistoricalBenchmarkRun {
  runId: string;
  recordedAt: string;
  draftId: string;
  songTitle: string;
  songDurationSeconds: number;
  scenario: 'cold_cache_full' | 'warm_cache_full' | 'caption_only_update' | 'segment_assembly' | 'single_master';
  mastersRendered: number;
  totalSeconds: number;
  activeEncoder: string;
  averageFps: number;
  cacheHits: number;
  cacheMisses: number;
  assemblyMethod: string;
  hardwareFallbackTriggered: boolean;
}

interface HistoricalBenchmarkFile {
  schemaVersion: 'HS-V1.0-BENCH-1';
  updatedAt: string;
  runs: HistoricalBenchmarkRun[];
}

const STAGE_LABELS: Record<TelemetryStageKey, string> = {
  audioIngestion: 'Audio ingestion',
  masterWav: 'Master WAV',
  vocalSync: 'Vocal synchronization',
  multilingualTracks: 'Four language tracks',
  partCCache: 'Part C promotional assets',
  partBCache: 'Part B background assets',
  lyricLandscape: 'Landscape Lyric',
  cleanLandscape: 'Landscape Clean',
  lyricPortrait: 'Portrait Lyric',
  cleanPortrait: 'Portrait Clean',
};

const STAGE_WEIGHTS: Record<TelemetryStageKey, number> = {
  audioIngestion: 3,
  masterWav: 4,
  vocalSync: 13,
  multilingualTracks: 6,
  partCCache: 6,
  partBCache: 4,
  lyricLandscape: 18,
  cleanLandscape: 14,
  lyricPortrait: 18,
  cleanPortrait: 14,
};

// Non-blocking CPU delta sampler
let lastCpuSample = sampleRawCpuTotals();

function sampleRawCpuTotals(): { idle: number; total: number } {
  const cpus = os.cpus() || [];
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    const t = cpu.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.irq + t.idle;
  }
  return { idle, total };
}

export function sampleSystemUtilization(activeEncoderLabel: string): SystemUtilizationSnapshot {
  const cur = sampleRawCpuTotals();
  const idleDelta = cur.idle - lastCpuSample.idle;
  const totalDelta = cur.total - lastCpuSample.total;
  let cpuPercent = 0;
  if (totalDelta > 0) {
    cpuPercent = Math.max(1, Math.min(100, Math.round(((totalDelta - idleDelta) / totalDelta) * 100)));
  }
  lastCpuSample = cur;

  const totalMemMb = Math.round(os.totalmem() / (1024 * 1024));
  const freeMemMb = Math.round(os.freemem() / (1024 * 1024));
  const usedMemMb = Math.max(0, totalMemMb - freeMemMb);

  const isGpuActive = /AMF|QSV/i.test(activeEncoderLabel);
  const gpuStatus = isGpuActive ? `Active (${activeEncoderLabel})` : 'Standby (CPU Encode)';

  return {
    cpuPercent,
    memoryUsedMb: usedMemMb,
    memoryTotalMb: totalMemMb,
    gpuStatus,
  };
}

export function createInitialTelemetrySnapshot(options?: {
  previousTelemetry?: ProductionTelemetrySnapshot | null;
  incrementRetry?: boolean;
}): ProductionTelemetrySnapshot {
  const now = new Date().toISOString();
  let defaultEncoder = 'CPU libx264';
  try {
    defaultEncoder = getSelectedWorkstationEncoder().spec.shortLabel;
  } catch {}

  const stages = {} as Record<TelemetryStageKey, TelemetryStageRecord>;
  for (const key of Object.keys(STAGE_LABELS) as TelemetryStageKey[]) {
    stages[key] = {
      key,
      label: STAGE_LABELS[key],
      status: 'queued',
      percent: 0,
    };
  }

  const prevRetries = Number(options?.previousTelemetry?.retryCount || 0);
  const retryCount = options?.incrementRetry ? prevRetries + 1 : prevRetries;

  return {
    overallPercent: 0,
    stages,
    startedAt: now,
    updatedAt: now,
    elapsedSeconds: 0,
    estimatedRemainingSeconds: null,
    activeEncoder: defaultEncoder,
    encodingFps: 0,
    encodingSpeedMultiplier: 0,
    processedFrames: 0,
    totalFrames: 0,
    cacheHits: 0,
    cacheMisses: 0,
    systemUtilization: sampleSystemUtilization(defaultEncoder),
    workerHeartbeatAt: now,
    retryCount,
    failureReason: null,
  };
}

export function recomputeTelemetryAggregates(snap: ProductionTelemetrySnapshot): ProductionTelemetrySnapshot {
  const nowMs = Date.now();
  const startMs = Date.parse(snap.startedAt) || nowMs;
  const elapsedSeconds = Math.max(0, Math.round((nowMs - startMs) / 1000));

  let weightedDone = 0;
  let totalWeight = 0;
  for (const key of Object.keys(STAGE_WEIGHTS) as TelemetryStageKey[]) {
    const w = STAGE_WEIGHTS[key];
    totalWeight += w;
    const st = snap.stages[key];
    if (!st) continue;
    if (st.status === 'complete' || st.status === 'cache_hit') {
      weightedDone += w;
    } else if (st.status === 'running') {
      weightedDone += w * (Math.max(0, Math.min(100, st.percent)) / 100);
    }
  }

  const allTerminal = (Object.keys(STAGE_WEIGHTS) as TelemetryStageKey[]).every(
    (k) => snap.stages[k]?.status === 'complete' || snap.stages[k]?.status === 'cache_hit'
  );
  const overallPercent = allTerminal
    ? 100
    : Math.max(0, Math.min(99, Math.round((weightedDone / Math.max(1, totalWeight)) * 100)));

  let estimatedRemainingSeconds: number | null = null;
  if (allTerminal) {
    estimatedRemainingSeconds = 0;
  } else if (overallPercent >= 4 && elapsedSeconds >= 2) {
    // Blend frame-level throughput ETA (when actively encoding frames) with stage-weight throughput ETA
    const stageThroughputEta = Math.round((elapsedSeconds * (100 - overallPercent)) / Math.max(1, overallPercent));
    if (snap.encodingFps > 5 && snap.totalFrames > snap.processedFrames) {
      const currentStageRem = (snap.totalFrames - snap.processedFrames) / snap.encodingFps;
      // Count remaining queued video masters after the current running one
      const videoKeys: TelemetryStageKey[] = ['lyricLandscape', 'cleanLandscape', 'lyricPortrait', 'cleanPortrait'];
      const queuedVideos = videoKeys.filter((k) => snap.stages[k]?.status === 'queued').length;
      const perVideoFramesEst = Math.max(900, snap.totalFrames);
      const queuedRem = (queuedVideos * perVideoFramesEst) / snap.encodingFps;
      estimatedRemainingSeconds = Math.max(1, Math.round(currentStageRem + queuedRem));
    } else {
      estimatedRemainingSeconds = Math.max(1, stageThroughputEta);
    }
  }

  const nowIso = new Date(nowMs).toISOString();
  snap.overallPercent = overallPercent;
  snap.elapsedSeconds = elapsedSeconds;
  snap.estimatedRemainingSeconds = estimatedRemainingSeconds;
  snap.updatedAt = nowIso;
  snap.workerHeartbeatAt = nowIso;
  snap.systemUtilization = sampleSystemUtilization(snap.activeEncoder);
  return snap;
}

const lastPersistMsByDraft = new Map<string, number>();

/**
 * Persist updated production telemetry onto `draft.productionStatus` atomically.
 * Set `immediate: true` for stage transitions/completion/errors; leave `false` for high-frequency FFmpeg frame ticks.
 */
export function persistDraftTelemetry(
  draftId: string,
  mutator: (telemetry: ProductionTelemetrySnapshot, draft: any) => void,
  options?: {
    immediate?: boolean;
    topLevelPatch?: Record<string, unknown>;
  }
): ProductionTelemetrySnapshot | null {
  const nowMs = Date.now();
  if (!options?.immediate) {
    const lastMs = lastPersistMsByDraft.get(draftId) || 0;
    if (nowMs - lastMs < 1800) {
      return null;
    }
  }
  lastPersistMsByDraft.set(draftId, nowMs);

  let savedSnap: ProductionTelemetrySnapshot | null = null;
  try {
    pipelineDraftStorage.mutateDraftSync(draftId, (d) => {
      const ps = ((d as any).productionStatus || {}) as Record<string, any>;
      const telemetry: ProductionTelemetrySnapshot =
        ps.telemetry && ps.telemetry.stages
          ? ps.telemetry
          : createInitialTelemetrySnapshot();
      mutator(telemetry, d);
      recomputeTelemetryAggregates(telemetry);
      savedSnap = telemetry;
      (d as any).productionStatus = {
        ...ps,
        ...(options?.topLevelPatch || {}),
        telemetry,
        updatedAt: telemetry.updatedAt,
      };
    });
  } catch {}
  return savedSnap;
}

// ─── Historical Production Performance Benchmark Ledger (WP08 & WP10) ────────

export function getProductionBenchmarksPath(): string {
  if (process.env.SUFIPULSE_BENCHMARKS_FILE) {
    return path.resolve(process.env.SUFIPULSE_BENCHMARKS_FILE);
  }
  return path.join(process.cwd(), '.data', 'production-benchmarks.json');
}

export function loadHistoricalBenchmarks(): HistoricalBenchmarkRun[] {
  const p = getProductionBenchmarksPath();
  if (!fs.existsSync(p)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(p, 'utf8')) as HistoricalBenchmarkFile;
    return Array.isArray(parsed?.runs) ? parsed.runs : [];
  } catch {
    return [];
  }
}

export function recordHistoricalProductionRun(
  entry: Omit<HistoricalBenchmarkRun, 'runId' | 'recordedAt'>
): HistoricalBenchmarkRun {
  const filePath = getProductionBenchmarksPath();
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const existing = loadHistoricalBenchmarks();
  const fullEntry: HistoricalBenchmarkRun = {
    runId: `bench_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    recordedAt: new Date().toISOString(),
    ...entry,
  };
  const updated: HistoricalBenchmarkFile = {
    schemaVersion: 'HS-V1.0-BENCH-1',
    updatedAt: fullEntry.recordedAt,
    runs: [...existing.slice(-199), fullEntry],
  };
  const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(updated, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
  return fullEntry;
}

export function summarizeBenchmarksByScenario(runs?: HistoricalBenchmarkRun[]): Record<
  HistoricalBenchmarkRun['scenario'],
  { count: number; medianSeconds: number | null; worstCaseSeconds: number | null; averageFps: number | null }
> {
  const list = runs || loadHistoricalBenchmarks();
  const scenarios: HistoricalBenchmarkRun['scenario'][] = [
    'cold_cache_full',
    'warm_cache_full',
    'caption_only_update',
    'segment_assembly',
    'single_master',
  ];
  const out = {} as Record<
    HistoricalBenchmarkRun['scenario'],
    { count: number; medianSeconds: number | null; worstCaseSeconds: number | null; averageFps: number | null }
  >;

  for (const sc of scenarios) {
    const matching = list.filter((r) => r.scenario === sc);
    if (matching.length === 0) {
      out[sc] = { count: 0, medianSeconds: null, worstCaseSeconds: null, averageFps: null };
      continue;
    }
    const sorted = matching.map((r) => r.totalSeconds).sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    const median =
      sorted.length % 2 === 1 ? sorted[mid] : Number(((sorted[mid - 1] + sorted[mid]) / 2).toFixed(2));
    const worst = sorted[sorted.length - 1];
    const fpsVals = matching.map((r) => r.averageFps).filter((v) => v > 0);
    const avgFps =
      fpsVals.length > 0
        ? Number((fpsVals.reduce((s, v) => s + v, 0) / fpsVals.length).toFixed(1))
        : null;
    out[sc] = {
      count: matching.length,
      medianSeconds: Number(median.toFixed(2)),
      worstCaseSeconds: Number(worst.toFixed(2)),
      averageFps: avgFps,
    };
  }
  return out;
}
