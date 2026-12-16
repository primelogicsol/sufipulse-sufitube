import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { assertSafeDraftDeletion, preserveDraftPartC } from '@/server/services/part-c-protection';
import type {
  PipelineDraft,
  AudioAssemblyEDL,
  VariantSource,
  AssemblyRevisionRecord,
  ReconciledMasterTimeline,
  CompositionMode,
} from '@/server/types/pipeline-draft';
import { toRomanUrdu } from '@/lib/transliteration';
import { validateDraftVocalSynchronization } from '@/lib/hybrid-studio-integrity';
import {
  computeAssemblyTimelineMath,
  isAssemblyApprovalRequired,
  isMultiSourceMode,
  resolveCompositionMode,
} from '@/lib/studio-multipart-assembly';
import {
  assertStudioEnvironmentWriteAllowed,
  resolveStudioEnvironmentTier,
} from '@/lib/studio-environment-governance';

export const BASE_DATA_DIR = path.resolve(process.cwd(), '.data', 'pipeline-drafts');

export function getBaseDataDir(): string {
  const tier = resolveStudioEnvironmentTier();
  const stableProdRoot = path.resolve(process.cwd(), '.data');

  if (process.env.SUFIPULSE_DRAFTS_DIR && process.env.SUFIPULSE_DRAFTS_DIR.trim()) {
    const customDir = path.resolve(process.env.SUFIPULSE_DRAFTS_DIR.trim());
    if (tier !== 'stable_production') {
      assertStudioEnvironmentWriteAllowed({
        targetDir: customDir,
        stableProductionRootDir: stableProdRoot,
        operationLabel: 'pipelineDraftStorage.getBaseDataDir',
        tier,
      });
    }
    return customDir;
  }

  if (tier === 'certification') {
    return path.resolve(process.cwd(), '.data-certification', 'pipeline-drafts');
  }
  if (tier === 'development') {
    return path.resolve(process.cwd(), '.data-development', 'pipeline-drafts');
  }

  return BASE_DATA_DIR;
}

export function buildWorkingConfigurationSnapshot(
  draft: PipelineDraft,
  reason = 'Verified Studio baseline'
): NonNullable<PipelineDraft['lastKnownWorkingConfig']> {
  return {
    capturedAt: new Date().toISOString(),
    reason,
    compositionMode: resolveCompositionMode(draft),
    expectedPartCount: draft.expectedPartCount,
    primaryLanguage: draft.primaryLanguage || 'ur',
    availableLanguages: Array.isArray(draft.availableLanguages)
      ? [...draft.availableLanguages]
      : ['ur', 'en', 'en-rom', 'hi'],
    captionMode: draft.video?.captionMode,
    captionStyleOverrides: draft.video?.captionStyleOverrides
      ? JSON.parse(JSON.stringify(draft.video.captionStyleOverrides))
      : undefined,
    partA: draft.video?.partA ? JSON.parse(JSON.stringify(draft.video.partA)) : undefined,
    partB: draft.video?.partB ? JSON.parse(JSON.stringify(draft.video.partB)) : undefined,
    partC: draft.video?.partC ? JSON.parse(JSON.stringify(draft.video.partC)) : undefined,
  };
}

export class DraftConcurrencyConflictError extends Error {
  public readonly status = 409;
  public readonly code = 'DRAFT_CONCURRENCY_CONFLICT';
  constructor(
    public readonly draftId: string,
    public readonly expectedRevision: number,
    public readonly actualRevision: number
  ) {
    super(
      `Draft ${draftId} was modified concurrently (expected storageRevision ${expectedRevision}, found ${actualRevision}). Reload or use atomic field update.`
    );
  }
}

/** Per-draft in-process async write queue to serialize concurrent async mutations in the same Node runtime. */
const draftWriteChains = new Map<string, Promise<unknown>>();
const WRITE_LOCK_STALE_MS = 30_000;

function isProcessAlive(pid: number): boolean {
  if (!Number.isFinite(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function sleepSync(ms: number): void {
  const sab = new SharedArrayBuffer(4);
  const view = new Int32Array(sab);
  Atomics.wait(view, 0, 0, ms);
}

function acquireDraftWriteLockSync(draftId: string): string {
  const dir = getDraftDir(draftId);
  ensureDir(dir);
  const lockPath = path.join(dir, '.draft.write.lock');
  const deadline = Date.now() + 8_000;

  while (true) {
    try {
      const fd = fs.openSync(lockPath, 'wx');
      fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, ts: Date.now() }), 'utf8');
      fs.closeSync(fd);
      return lockPath;
    } catch (err: any) {
      if (err?.code !== 'EEXIST') throw err;
      try {
        const st = fs.statSync(lockPath);
        const age = Date.now() - st.mtimeMs;
        let lockPid = 0;
        try {
          lockPid = Number(JSON.parse(fs.readFileSync(lockPath, 'utf8'))?.pid || 0);
        } catch {}
        if (age > WRITE_LOCK_STALE_MS || (lockPid > 0 && lockPid !== process.pid && !isProcessAlive(lockPid))) {
          fs.rmSync(lockPath, { force: true });
          continue;
        }
      } catch {
        continue;
      }
      if (Date.now() >= deadline) {
        // Break deadlocked lock after 8s timeout
        fs.rmSync(lockPath, { force: true });
        continue;
      }
      sleepSync(15);
    }
  }
}

function releaseDraftWriteLockSync(lockPath?: string): void {
  if (!lockPath) return;
  try {
    fs.rmSync(lockPath, { force: true });
  } catch {}
}

function atomicWriteJsonSync(targetPath: string, payload: unknown): void {
  const tmpPath = `${targetPath}.tmp_${process.pid}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
  let lastErr: any;
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      fs.renameSync(tmpPath, targetPath);
      return;
    } catch (err: any) {
      lastErr = err;
      if (err?.code === 'EPERM' || err?.code === 'EBUSY' || err?.code === 'EACCES') {
        sleepSync(20 * (attempt + 1));
        continue;
      }
      break;
    }
  }
  try {
    fs.rmSync(tmpPath, { force: true });
  } catch {}
  throw lastErr;
}

export function isValidDraftId(draftId: string): boolean {
  if (!draftId || typeof draftId !== 'string') return false;
  return /^draft_\d+_[a-f0-9]+$/i.test(draftId.trim());
}

function ensureDir(dirPath: string) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

export function getDraftDir(draftId: string): string {
  return path.join(getBaseDataDir(), draftId);
}

export function getDraftJsonPath(draftId: string): string {
  return path.join(getDraftDir(draftId), 'draft.json');
}

export function getDraftAudioDir(draftId: string): string {
  const dir = path.join(getDraftDir(draftId), 'audio');
  ensureDir(dir);
  return dir;
}

export function computeFileSha256(filePath: string): string {
  const buffer = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export const pipelineDraftStorage = {
  createDraft(params: {
    title: string;
    slug?: string;
    lyricsText?: string;
    primaryLanguage?: string;
    initialSourceAssetId?: string;
    compositionMode?: CompositionMode;
    expectedPartCount?: number;
  }): PipelineDraft {
    ensureDir(getBaseDataDir());
    const draftId = `draft_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;

    // Clean and validate title: prevent raw Suno URLs or fragmented UUIDs from being the title
    let rawTitle = String(params.title || '').trim();
    const uuidMatch = rawTitle.match(/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i);
    const isUrl = rawTitle.includes('suno.com') || rawTitle.startsWith('http://') || rawTitle.startsWith('https://');

    let cleanTitle = rawTitle;
    if (isUrl || (uuidMatch && rawTitle.length <= 42) || !rawTitle) {
      const assetSnippet = uuidMatch ? uuidMatch[0].slice(0, 8) : (params.initialSourceAssetId ? params.initialSourceAssetId.slice(0, 8) : 'new');
      cleanTitle = `Suno Release (${assetSnippet})`;
    }

    const slugCandidate = toRomanUrdu(params.slug || cleanTitle) || (params.slug || cleanTitle);
    const slug = slugCandidate
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || `release-${draftId}`;

    const now = new Date().toISOString();
    const draft: PipelineDraft = {
      draftId,
      ...(params.initialSourceAssetId ? {initialSourceAssetId: params.initialSourceAssetId} : {}),
      slug,
      title: cleanTitle,
      primaryLanguage: params.primaryLanguage || 'ur',
      availableLanguages: ['ur', 'en', 'en-rom', 'hi'],
      canonicalLyrics: {
        text: params.lyricsText || '',
        language: params.primaryLanguage || 'ur',
        status: 'DRAFT',
      },
      compositionMode: params.compositionMode || 'single',
      compositionModeConfirmed: Boolean(params.compositionMode),
      expectedPartCount:
        params.compositionMode && isMultiSourceMode(params.compositionMode)
          ? Math.max(2, Number(params.expectedPartCount || 2))
          : 1,
      ...(params.compositionMode && isMultiSourceMode(params.compositionMode)
        ? { assemblyApproval: { status: 'pending' as const } }
        : {}),
      variants: {},
      activeVariantId: '',
      assembly: {
        version: 1,
        updatedAt: now,
        segments: [],
      },
      currentRevision: 1,
      assemblyRevisions: [],
      masterAudio: null,
      masterTimeline: null,
      stems: {
        hasSeparateStems: false,
      },
      qualityAnomalies: [],
      downstreamStatus: {
        timestampsValid: false,
        subtitlesValid: false,
        videoValid: false,
        approvalStatus: 'draft',
      },
      video: {
        status: 'PENDING',
        renderedAt: now,
        partA: {
          enabled: true,
          durationSeconds: 5.0,
          sourceType: 'uploaded_image',
          audioPolicy: 'suno_starts_at_part_b',
        },
        partB: {
          enabled: true,
          canvaDesignId: 'DAHa7St5CYs',
          canvaUrl: 'https://canva.link/ezqj8ymddv6yl2d',
          title: 'Part B Background Theme',
          sourceDurationSeconds: 4.0,
          targetDurationSeconds: 285.16,
          playbackMode: 'seamless_loop',
          hasBurnedSubtitles: true,
        },
        partC: {
          enabled: true,
          canvaDesignId: 'DAHa7eJOcbI',
          canvaUrl: 'https://canva.link/qvmwwc830dm623g',
          title: 'Part 2',
          sceneCount: 19,
          durationSeconds: 608.0,
          formattedDuration: '10:08',
          width: 1920,
          height: 1080,
          hasAudio: true,
          validationStatus: 'VALID',
          audioMode: 'preserve_canva_audio',
          playbackMode: 'full_19_scenes',
        },
        formats: {},
      },
      publishingTx: null,
      storageRevision: 0,
      createdAt: now,
      updatedAt: now,
    };

    this.saveDraft(draft);
    console.log(`[pipelineDraftStorage] Created draft ${draftId} ("${cleanTitle}") in ${getDraftDir(draftId)}`);
    return draft;
  },

  getDraft(draftId: string): PipelineDraft | null {
    if (!isValidDraftId(draftId)) {
      console.warn(`[pipelineDraftStorage] Rejected lookup for invalid draftId format: "${draftId}"`);
      return null;
    }
    const jsonPath = getDraftJsonPath(draftId);
    const exists = fs.existsSync(jsonPath);
    console.log(`[pipelineDraftStorage] getDraft("${draftId}") -> exists: ${exists} (${jsonPath})`);
    if (!exists) return null;

    try {
      const raw = fs.readFileSync(jsonPath, 'utf8');
      const draft = JSON.parse(raw) as PipelineDraft;

      // Invariant: Ensure Part A background theme and Part B Canva video are always present
      if (!draft.video) {
        draft.video = {
          status: 'PENDING',
          renderedAt: draft.updatedAt || new Date().toISOString(),
          formats: {},
        };
      }
      if (!draft.video.partA) {
        draft.video.partA = {
          enabled: true,
          durationSeconds: 5.0,
          sourceType: 'uploaded_image',
          audioPolicy: 'suno_starts_at_part_b',
        };
      }
      if (!draft.video.partB) {
        draft.video.partB = {
          enabled: true,
          canvaDesignId: 'DAHa7St5CYs',
          canvaUrl: 'https://canva.link/ezqj8ymddv6yl2d',
          title: 'Part B Background Theme',
          sourceDurationSeconds: 4.0,
          targetDurationSeconds: 285.16,
          playbackMode: 'seamless_loop',
          hasBurnedSubtitles: true,
        };
      }
      if (!draft.video.partC) {
        draft.video.partC = {
          enabled: true,
          canvaDesignId: 'DAHa7eJOcbI',
          canvaUrl: 'https://canva.link/qvmwwc830dm623g',
          title: 'Part 2',
          sceneCount: 19,
          durationSeconds: 608.0,
          formattedDuration: '10:08',
          width: 1920,
          height: 1080,
          hasAudio: true,
          validationStatus: 'VALID',
          audioMode: 'preserve_canva_audio',
          playbackMode: 'full_19_scenes',
        };
      }

      if (typeof draft.storageRevision !== 'number' || !Number.isFinite(draft.storageRevision)) {
        draft.storageRevision = 1;
      }

      return draft;
    } catch (err) {
      console.error(`[pipelineDraftStorage] Error reading draft ${draftId}:`, err);
      return null;
    }
  },

  saveDraft(draft: PipelineDraft, options?: { expectedStorageRevision?: number }): void {
    const draftDir = getDraftDir(draft.draftId);
    ensureDir(draftDir);
    const targetPath = getDraftJsonPath(draft.draftId);
    const lockPath = acquireDraftWriteLockSync(draft.draftId);

    try {
      let diskRevision = 0;
      if (fs.existsSync(targetPath)) {
        try {
          const existing = JSON.parse(fs.readFileSync(targetPath, 'utf8'));
          diskRevision = Number(existing?.storageRevision || 1);
        } catch {}
      }
      if (
        options?.expectedStorageRevision !== undefined &&
        diskRevision > 0 &&
        diskRevision !== options.expectedStorageRevision
      ) {
        throw new DraftConcurrencyConflictError(
          draft.draftId,
          options.expectedStorageRevision,
          diskRevision
        );
      }

      draft.storageRevision = Math.max(diskRevision, Number(draft.storageRevision || 0)) + 1;
      draft.updatedAt = new Date().toISOString();
      // Never persist transient server-computed integritySummary snapshot into draft.json
      const toWrite: any = { ...draft };
      delete toWrite.integritySummary;

      atomicWriteJsonSync(targetPath, toWrite);
      console.log(`[pipelineDraftStorage] Persisted draft ${draft.draftId} (rev=${draft.storageRevision}) to disk.`);
    } finally {
      releaseDraftWriteLockSync(lockPath);
    }
  },

  /**
   * Synchronous atomic read-modify-write under exclusive per-draft OS file lock.
   * Ensures concurrent field updates never clobber changes written by another request.
   */
  mutateDraftSync<T = void>(
    draftId: string,
    mutator: (latest: PipelineDraft) => T,
    options?: { expectedStorageRevision?: number }
  ): { draft: PipelineDraft; result: T } {
    if (!isValidDraftId(draftId)) {
      throw new Error(`Invalid draftId format: "${draftId}"`);
    }
    const lockPath = acquireDraftWriteLockSync(draftId);
    try {
      const latest = this.getDraft(draftId);
      if (!latest) throw new Error(`Draft ${draftId} not found`);
      const currentRev = Number(latest.storageRevision || 1);
      if (
        options?.expectedStorageRevision !== undefined &&
        currentRev !== options.expectedStorageRevision
      ) {
        throw new DraftConcurrencyConflictError(draftId, options.expectedStorageRevision, currentRev);
      }

      const result = mutator(latest);
      latest.storageRevision = currentRev + 1;
      latest.updatedAt = new Date().toISOString();

      const targetPath = getDraftJsonPath(draftId);
      const toWrite: any = { ...latest };
      delete toWrite.integritySummary;
      atomicWriteJsonSync(targetPath, toWrite);
      console.log(`[pipelineDraftStorage] Atomically mutated draft ${draftId} (rev=${latest.storageRevision}).`);
      return { draft: latest, result };
    } finally {
      releaseDraftWriteLockSync(lockPath);
    }
  },

  /**
   * Async serialized atomic read-modify-write for post-render / post-alignment commits (Critical 01 — HS-14).
   * Always re-reads the freshest draft from disk inside the serialized queue before applying field-specific updates.
   */
  async updateDraftAtomically<T = void>(
    draftId: string,
    mutator: (latest: PipelineDraft) => T | Promise<T>,
    options?: { expectedStorageRevision?: number }
  ): Promise<{ draft: PipelineDraft; result: T }> {
    const prev = draftWriteChains.get(draftId) || Promise.resolve();
    let releaseChain!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseChain = resolve;
    });
    const nextChain = prev.then(() => gate, () => gate);
    draftWriteChains.set(draftId, nextChain);

    await prev.catch(() => {});
    try {
      // If mutator is synchronous, run inside a single OS lock span; if async, lock around read+commit
      const initial = this.getDraft(draftId);
      if (!initial) throw new Error(`Draft ${draftId} not found`);
      const snapshotRev = Number(initial.storageRevision || 1);
      if (
        options?.expectedStorageRevision !== undefined &&
        snapshotRev !== options.expectedStorageRevision
      ) {
        throw new DraftConcurrencyConflictError(draftId, options.expectedStorageRevision, snapshotRev);
      }

      // Fast path for sync mutators (99% of post-render commits): 100% atomic under OS lock
      if (mutator.constructor.name !== 'AsyncFunction') {
        return this.mutateDraftSync(draftId, mutator as (latest: PipelineDraft) => T, options);
      }

      // Async mutator inside serialized per-draft chain
      const working = this.getDraft(draftId);
      if (!working) throw new Error(`Draft ${draftId} not found`);
      const baseRev = Number(working.storageRevision || 1);
      const result = await mutator(working);
      this.saveDraft(working, { expectedStorageRevision: baseRev });
      return { draft: working, result };
    } finally {
      releaseChain();
      if (draftWriteChains.get(draftId) === nextChain) {
        draftWriteChains.delete(draftId);
      }
    }
  },

  listDrafts(): PipelineDraft[] {
    const baseDir = getBaseDataDir();
    ensureDir(baseDir);
    const dirs = fs.readdirSync(baseDir);
    const drafts: PipelineDraft[] = [];

    for (const dir of dirs) {
      const draftPath = path.join(baseDir, dir, 'draft.json');
      if (fs.existsSync(draftPath)) {
        try {
          const raw = fs.readFileSync(draftPath, 'utf8');
          drafts.push(JSON.parse(raw));
        } catch {}
      }
    }

    return drafts.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  },

  addVariant(draftId: string, variant: VariantSource): PipelineDraft {
    const draft = this.getDraft(draftId);
    if (!draft) throw new Error(`Draft ${draftId} not found`);

    draft.variants[variant.variantId] = variant;
    if (!draft.activeVariantId) {
      draft.activeVariantId = variant.variantId;
    }

    // If assembly is empty, seed it with this initial variant
    if (draft.assembly.segments.length === 0) {
      draft.assembly.segments = [
        {
          segmentId: `seg_1_${variant.variantId}`,
          sourceVariantId: variant.variantId,
          sourceInSeconds: 0,
          sourceOutSeconds: variant.durationSeconds,
          destinationStartSeconds: 0,
          transition: { type: 'cut' },
          trackType: 'full_mix',
          enabled: true,
        },
      ];
      draft.assembly.updatedAt = new Date().toISOString();
    }

    this.saveDraft(draft);
    return draft;
  },

  updateAssembly(
    draftId: string,
    newEDL: AudioAssemblyEDL,
    changeNote: string = 'Assembly updated'
  ): PipelineDraft {
    const draft = this.getDraft(draftId);
    if (!draft) throw new Error(`Draft ${draftId} not found`);

    const now = new Date().toISOString();

    // Snapshot current revision for rollback
    const revisionRecord: AssemblyRevisionRecord = {
      revision: draft.currentRevision,
      updatedAt: now,
      changeNote,
      edl: JSON.parse(JSON.stringify(draft.assembly)),
      timelineSnapshot: draft.masterTimeline ? JSON.parse(JSON.stringify(draft.masterTimeline)) : undefined,
      excludedCanonicalVocalIndicesSnapshot: Array.isArray(draft.excludedCanonicalVocalIndices)
        ? [...draft.excludedCanonicalVocalIndices]
        : undefined,
      masterWavPath: draft.masterAudio?.filePath,
      masterDurationSeconds: draft.masterAudio?.durationSeconds,
      masterSha256: draft.masterAudio?.sha256,
    };

    draft.assemblyRevisions.push(revisionRecord);
    draft.currentRevision += 1;
    const math = computeAssemblyTimelineMath(
      newEDL.segments || [],
      draft.variants || {},
      newEDL.loudnessNormalizationTargetDb
    );
    newEDL.segments = math.normalizedSegments;
    newEDL.removedSegments = Array.isArray(newEDL.removedSegments)
      ? newEDL.removedSegments
      : draft.assembly?.removedSegments || [];
    newEDL.removedRegions = Array.isArray(newEDL.removedRegions)
      ? newEDL.removedRegions
      : draft.assembly?.removedRegions || [];
    newEDL.previewAudio = null;
    newEDL.version = draft.currentRevision;
    newEDL.updatedAt = now;
    draft.assembly = newEDL;
    // Section 02 Invariant: Only auto-promote to `multi_part` when >1 DISTINCT audio sources are combined,
    // NEVER when cutting or splitting a Single Recording into multiple segments from 1 source!
    if (math.uniqueSourceCount > 1 && (!draft.compositionMode || (draft.compositionMode === 'single' && !draft.compositionModeConfirmed))) {
      draft.compositionMode = 'multi_part';
    }
    if (isAssemblyApprovalRequired(draft)) {
      draft.assemblyApproval = { status: 'pending', continuityReviewed: false };
    }

    // Purge stale generated .vtt / .srt / .ass / caption_layout_* disk caches so removed lyrics NEVER reappear (Sections 15 & 17),
    // while strictly preserving `draft.multilingualCache` approved editorial translations!
    try {
      const subDir = path.join(getDraftDir(draftId), 'subtitles');
      if (fs.existsSync(subDir)) {
        for (const f of fs.readdirSync(subDir)) {
          if (
            f.endsWith('.vtt') ||
            f.endsWith('.srt') ||
            f.endsWith('.ass') ||
            f.startsWith('caption_layout_')
          ) {
            fs.rmSync(path.join(subDir, f), { force: true });
          }
        }
      }
    } catch {}

    // INVALIDATION CASCADE (Sections 07 & 15): Invalidate previous master audio, vocal timestamps,
    // multilingual subtitle timestamps, Video Part B duration, and all 4 previously rendered video masters
    // while preserving historical revisions in `assemblyRevisions` and approved translations in `multilingualCache`.
    draft.masterAudio = null;
    draft.masterTimeline = null;
    draft.downstreamStatus.timestampsValid = false;
    draft.downstreamStatus.subtitlesValid = false;
    draft.downstreamStatus.videoValid = false;
    draft.downstreamStatus.approvalStatus = 'assembly_pending_review';
    if (draft.video) {
      draft.video.status = 'PENDING';
      if (draft.video.partB && math.assembledDurationSeconds > 0) {
        draft.video.partB.targetDurationSeconds = math.assembledDurationSeconds;
      }
      if (draft.video.formats) {
        for (const fmt of Object.values(draft.video.formats)) {
          if (fmt && typeof fmt === 'object') {
            fmt.dependencyStale = true;
            fmt.subtitlesStale = true;
            fmt.verified = false;
          }
        }
      }
    }

    this.saveDraft(draft);
    return draft;
  },

  rollbackAssembly(draftId: string, targetRevision: number): PipelineDraft {
    const draft = this.getDraft(draftId);
    if (!draft) throw new Error(`Draft ${draftId} not found`);

    const target = draft.assemblyRevisions.find((r) => r.revision === targetRevision);
    if (!target) throw new Error(`Revision ${targetRevision} not found`);

    const now = new Date().toISOString();

    // Snapshot current before rolling back
    draft.assemblyRevisions.push({
      revision: draft.currentRevision,
      updatedAt: now,
      changeNote: `Rollback to revision ${targetRevision}`,
      edl: JSON.parse(JSON.stringify(draft.assembly)),
      timelineSnapshot: draft.masterTimeline ? JSON.parse(JSON.stringify(draft.masterTimeline)) : undefined,
      excludedCanonicalVocalIndicesSnapshot: Array.isArray(draft.excludedCanonicalVocalIndices)
        ? [...draft.excludedCanonicalVocalIndices]
        : undefined,
      masterWavPath: draft.masterAudio?.filePath,
      masterDurationSeconds: draft.masterAudio?.durationSeconds,
      masterSha256: draft.masterAudio?.sha256,
    });

    draft.currentRevision += 1;
    draft.assembly = {
      ...JSON.parse(JSON.stringify(target.edl)),
      version: draft.currentRevision,
      updatedAt: now,
    };
    draft.excludedCanonicalVocalIndices = Array.isArray(target.excludedCanonicalVocalIndicesSnapshot)
      ? [...target.excludedCanonicalVocalIndicesSnapshot]
      : undefined;

    if (target.timelineSnapshot) {
      draft.masterTimeline = JSON.parse(JSON.stringify(target.timelineSnapshot));
      draft.downstreamStatus.timestampsValid = true;
    } else {
      draft.masterTimeline = null;
      draft.downstreamStatus.timestampsValid = false;
    }

    const restoredMath = computeAssemblyTimelineMath(
      draft.assembly?.segments || [],
      draft.variants || {},
      draft.assembly?.loudnessNormalizationTargetDb
    );
    draft.assembly.segments = restoredMath.normalizedSegments;

    if (target.masterWavPath && fs.existsSync(target.masterWavPath)) {
      const restoredDur =
        Number(target.masterDurationSeconds || 0) || restoredMath.assembledDurationSeconds;
      const sourceChecksums: Record<string, string> = {};
      for (const seg of restoredMath.normalizedSegments) {
        if (!seg.enabled) continue;
        const v = draft.variants?.[seg.sourceVariantId];
        if (v?.sha256) sourceChecksums[v.variantId] = v.sha256;
      }
      draft.masterAudio = {
        format: 'wav',
        sampleRate: 48000,
        bitDepth: 16,
        channels: 2,
        durationSeconds: restoredDur,
        filePath: target.masterWavPath,
        sha256: target.masterSha256 || computeFileSha256(target.masterWavPath),
        renderedAt: now,
        assemblyRevision: draft.currentRevision,
        edlFingerprint: restoredMath.edlFingerprint,
        sourceChecksums,
        chapters: restoredMath.chapters,
        provenance: {
          compositionMode: resolveCompositionMode(draft),
          segmentCount: restoredMath.enabledSegmentCount,
          uniqueSourceCount: restoredMath.uniqueSourceCount,
          engineUsed: 'native_pcm_wav',
        },
      };
      if (draft.video?.partB && restoredDur > 0) {
        draft.video.partB.targetDurationSeconds = restoredDur;
      }
      if (draft.video?.partA && restoredDur > 0) {
        draft.video.partA.playbackDurationSeconds = restoredDur;
      }
    } else {
      draft.masterAudio = null;
    }

    draft.downstreamStatus.subtitlesValid = false;
    draft.downstreamStatus.videoValid = false;
    draft.downstreamStatus.approvalStatus = 'assembly_pending_review';
    if (isAssemblyApprovalRequired(draft)) {
      draft.assemblyApproval = { status: 'pending' };
    }

    this.saveDraft(draft);
    return draft;
  },

  commitMasterRender(
    draftId: string,
    masterWavPath: string,
    durationSeconds: number,
    timeline: ReconciledMasterTimeline,
    engineUsed: 'native_pcm_wav' | 'ffmpeg' = 'native_pcm_wav'
  ): PipelineDraft {
    const draft = this.getDraft(draftId);
    if (!draft) throw new Error(`Draft ${draftId} not found`);

    const now = new Date().toISOString();
    const math = computeAssemblyTimelineMath(
      draft.assembly?.segments || [],
      draft.variants || {},
      draft.assembly?.loudnessNormalizationTargetDb
    );
    const sourceChecksums: Record<string, string> = {};
    for (const seg of math.normalizedSegments) {
      if (!seg.enabled) continue;
      const v = draft.variants?.[seg.sourceVariantId];
      if (v?.sha256) sourceChecksums[v.variantId] = v.sha256;
    }
    const masterSha = computeFileSha256(masterWavPath);
    const mode = resolveCompositionMode(draft);

    draft.masterAudio = {
      format: 'wav',
      sampleRate: 48000,
      bitDepth: 16,
      channels: 2,
      durationSeconds,
      filePath: masterWavPath,
      sha256: masterSha,
      renderedAt: now,
      assemblyRevision: draft.currentRevision,
      edlFingerprint: math.edlFingerprint,
      sourceChecksums,
      chapters: math.chapters,
      provenance: {
        compositionMode: mode,
        segmentCount: math.enabledSegmentCount,
        uniqueSourceCount: math.uniqueSourceCount,
        engineUsed,
        approvedAt: draft.assemblyApproval?.approvedAt,
        approvedBy: draft.assemblyApproval?.approvedBy,
      },
    };

    // Bind approvedMasterSha256 when rendering directly from an approved EDL fingerprint
    if (
      draft.assemblyApproval?.status === 'approved' &&
      (!draft.assemblyApproval.approvedEdlFingerprint ||
        draft.assemblyApproval.approvedEdlFingerprint === math.edlFingerprint)
    ) {
      draft.assemblyApproval.approvedMasterSha256 = masterSha;
      draft.assemblyApproval.approvedRevision = draft.currentRevision;
      draft.assemblyApproval.approvedDurationSeconds = durationSeconds;
    }

    draft.masterTimeline = timeline;
    const syncCheck = validateDraftVocalSynchronization(draft);
    draft.downstreamStatus.timestampsValid = syncCheck.wordSyncComplete;
    if (!syncCheck.wordSyncComplete) {
      draft.downstreamStatus.subtitlesValid = false;
      draft.downstreamStatus.videoValid = false;
    }
    draft.downstreamStatus.approvalStatus = 'assembly_pending_review';

    // Dynamic duration matching: Part B background duration automatically matches approved master audio
    if (draft.video?.partB) {
      draft.video.partB.targetDurationSeconds = durationSeconds;
    }
    if (draft.video?.partA) {
      draft.video.partA.playbackDurationSeconds = durationSeconds;
    }
    if (draft.video?.formats) {
      for (const fmt of Object.values(draft.video.formats)) {
        if (fmt && typeof fmt === 'object') {
          fmt.dependencyStale = true;
          fmt.verified = false;
        }
      }
    }

    draft.lastKnownWorkingConfig = buildWorkingConfigurationSnapshot(
      draft,
      `Master WAV rev #${draft.currentRevision} verified (${durationSeconds.toFixed(2)}s)`
    );

    this.saveDraft(draft);
    return draft;
  },

  snapshotWorkingConfiguration(draftId: string, reason = 'Manual configuration checkpoint'): PipelineDraft {
    const { draft } = this.mutateDraftSync(draftId, (latest) => {
      latest.lastKnownWorkingConfig = buildWorkingConfigurationSnapshot(latest, reason);
    });
    return draft;
  },

  restoreLastKnownWorkingConfiguration(draftId: string): PipelineDraft {
    const { draft } = this.mutateDraftSync(draftId, (latest) => {
      const snap = latest.lastKnownWorkingConfig;
      if (!snap) {
        // Reconstruct safe default working configuration when no explicit snapshot exists yet
        latest.compositionMode =
          Object.values(latest.variants || {}).filter((v) => v.sourceType === 'audio_upload').length > 1
            ? 'multi_part'
            : 'single';
        if (latest.video?.partC) {
          latest.video.partC.enabled = true;
        }
        if (latest.video?.partB && latest.masterAudio?.durationSeconds) {
          latest.video.partB.targetDurationSeconds = latest.masterAudio.durationSeconds;
        }
        if (latest.video) {
          latest.video.captionStyleOverrides = undefined;
        }
        return;
      }

      latest.compositionMode = snap.compositionMode;
      if (snap.expectedPartCount !== undefined) {
        latest.expectedPartCount = snap.expectedPartCount;
      }
      latest.primaryLanguage = snap.primaryLanguage;
      latest.availableLanguages = [...snap.availableLanguages];
      if (latest.video) {
        if (snap.captionMode !== undefined) latest.video.captionMode = snap.captionMode;
        latest.video.captionStyleOverrides = snap.captionStyleOverrides
          ? JSON.parse(JSON.stringify(snap.captionStyleOverrides))
          : undefined;
        if (snap.partA) latest.video.partA = JSON.parse(JSON.stringify(snap.partA));
        if (snap.partB) {
          latest.video.partB = JSON.parse(JSON.stringify(snap.partB));
          if (latest.video.partB && latest.masterAudio?.durationSeconds) {
            latest.video.partB.targetDurationSeconds = latest.masterAudio.durationSeconds;
          }
        }
        if (snap.partC) latest.video.partC = JSON.parse(JSON.stringify(snap.partC));
      }
    });
    return draft;
  },

  deleteDraft(draftId: string): boolean {
    if (!isValidDraftId(draftId)) throw new Error('Invalid draft ID');
    const dir = getDraftDir(draftId);
    assertSafeDraftDeletion(dir);
    if (!fs.existsSync(dir)) {
      return false;
    }

    const draft = this.getDraft(draftId);
    if (!draft) throw new Error('Draft metadata unavailable; deletion blocked to protect Part C.');
    preserveDraftPartC(dir, draft.video?.partC?.filePath);
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
      return true;
    } catch (err: any) {
      // Secondary fallback on Windows using PowerShell Remove-Item
      try {
        const { execSync } = require('node:child_process');
        execSync(`powershell -NoProfile -Command "Remove-Item -LiteralPath '${dir.replace(/'/g, "''")}' -Force -Recurse"`);
        if (!fs.existsSync(dir)) {
          return true;
        }
      } catch {}

      throw new Error(
        `Failed to delete draft ${draftId}: Files inside the draft directory may be locked by an active video render, preview stream, or playback process. Please stop any active render and try again. Details: ${err.message}`
      );
    }
  },

  clearAllDrafts(): number {
    const baseDir = getBaseDataDir();
    ensureDir(baseDir);
    assertSafeDraftDeletion(baseDir);
    const dirs = fs.readdirSync(baseDir, { withFileTypes: true }).filter(d => d.isDirectory() && isValidDraftId(d.name));
    // Preflight every draft before removing any, so an archive failure stops bulk deletion.
    for (const d of dirs) {
      const draft = this.getDraft(d.name);
      if (!draft) throw new Error('Draft metadata unavailable; bulk deletion blocked.');
      preserveDraftPartC(getDraftDir(d.name), draft.video?.partC?.filePath);
    }
    let count = 0;
    for (const d of dirs) if (this.deleteDraft(d.name)) count++;
    return count;
  },
};
