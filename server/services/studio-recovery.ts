import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import {
  pipelineDraftStorage,
  getDraftDir,
  computeFileSha256,
} from '@/server/storage/pipeline-draft-storage';
import { computeDiskBackedIntegritySummary } from './hybrid-studio-disk-verifier';
import { observeWorkerLock } from './studio-worker-observation';
import { planStudioRecovery } from '@/lib/studio-recovery';
import { resumableRecording } from '@/lib/studio-intake-continuity';
import {
  computeUnifiedCockpitReadiness,
  diagnoseDraftOperationalHealth,
} from '@/lib/studio-human-diagnostics';
import { validateTimestampStructuralIntegrity } from '@/lib/hybrid-studio-integrity';
import type { PipelineDraft } from '@/server/types/pipeline-draft';

const DRAFT_WORKER_LOCK_FILES = [
  '.production.lock',
  'alignment/.auto-align.lock',
  '.master-handoff.lock',
  '.draft.write.lock',
  'youtube-upload-session.json.lock',
];

function safeFile(root: string, p: string | undefined) {
  if (!p) return false;
  try {
    const s = fs.lstatSync(p);
    const rel = path.relative(fs.realpathSync(root), fs.realpathSync(p));
    return (
      s.isFile() &&
      !s.isSymbolicLink() &&
      s.size > 0 &&
      !!rel &&
      !rel.startsWith('..') &&
      !path.isAbsolute(rel)
    );
  } catch {
    return false;
  }
}

export function inspectStudioRecovery(d: PipelineDraft) {
  const root = getDraftDir(d.draftId);
  const locks = DRAFT_WORKER_LOCK_FILES.slice(0, 4);
  const workers = locks.map((p) => observeWorkerLock(path.join(root, p)));
  for (const p of locks.slice(0, 3)) {
    const claim = observeWorkerLock(path.join(root, p + '.claim.lock'));
    if (claim !== 'absent') workers.push(claim === 'live' ? 'live' : 'unknown');
  }

  let mastersReady = false;
  if (d.productionStatus?.state === 'done') {
    try {
      mastersReady = computeDiskBackedIntegritySummary(d).allFourMastersReady;
    } catch {}
  }

  const masterPresent = safeFile(root, d.masterAudio?.filePath);
  const plan = planStudioRecovery(d, {
    workers,
    masterPresent,
    mastersReady,
  });

  const hasDeadWorkerLock =
    workers.includes('dead') ||
    (!workers.includes('live') &&
      (d.productionStatus?.state === 'running' || d.alignmentStatus?.state === 'running'));

  const diagnostics = diagnoseDraftOperationalHealth(d, {
    hasDeadWorkerLock,
    masterExistsOnDisk: masterPresent,
  });
  const readiness = computeUnifiedCockpitReadiness(d);
  const structural = validateTimestampStructuralIntegrity(d);

  // SC07 Consolidated Job States + SC06 Provenance Trace
  const mapJobState = (raw?: string, hasDeadLock?: boolean) => {
    if (hasDeadLock && raw === 'running') return 'Recoverable';
    if (raw === 'running') return 'Running';
    if (raw === 'queued') return 'Queued';
    if (raw === 'done' || raw === 'completed' || raw === 'RENDERED') return 'Completed';
    if (raw === 'cancelled') return 'Cancelled';
    if (raw === 'retrying') return 'Retrying';
    if (raw === 'failed') return 'Failed';
    return 'Idle';
  };

  const syncVerifiedNow = Boolean(d.downstreamStatus?.timestampsValid && structural.passed);
  const prodErrorSuperseded =
    syncVerifiedNow &&
    d.productionStatus?.state === 'failed' &&
    /Gate 04|Timestamp Structural Integrity/i.test(String(d.productionStatus?.error || ''));

  const consolidatedJobs = [
    {
      id: 'master_audio',
      label: 'Authoritative 48kHz Master WAV',
      state: masterPresent ? 'Completed' : 'Idle',
      detail: d.masterAudio
        ? `${Number(d.masterAudio.durationSeconds || 0).toFixed(2)}s · SHA ${String(d.masterAudio.sha256 || '').slice(0, 12)}`
        : 'Awaiting audio assembly',
    },
    {
      id: 'vocal_sync',
      label: 'Vocal Synchronization',
      state: syncVerifiedNow
        ? 'Completed'
        : mapJobState(d.alignmentStatus?.state, hasDeadWorkerLock),
      detail: syncVerifiedNow
        ? `${d.masterTimeline?.lines?.length || 0} verified lines (Gate 04 PASS)`
        : d.alignmentStatus?.message || 'Not yet synchronized',
    },
    {
      id: 'video_production',
      label: 'Four-Format Video Production',
      state: prodErrorSuperseded
        ? 'Idle'
        : mapJobState(d.productionStatus?.state, hasDeadWorkerLock),
      detail: prodErrorSuperseded
        ? 'Ready when 4-language editorial sign-off is approved'
        : d.productionStatus?.error ||
          (mastersReady
            ? 'All 4 video masters verified on disk'
            : d.productionStatus?.stage
            ? `Stage: ${d.productionStatus.stage}`
            : 'Ready when dependencies pass'),
    },
    {
      id: 'youtube_publish',
      label: 'Private-First YouTube Upload',
      state:
        d.publishingTx?.status === 'FAILED'
          ? 'Recoverable'
          : d.publishingTx?.youtubeVideoId
          ? 'Completed'
          : 'Idle',
      detail: d.publishingTx?.youtubeVideoId
        ? `Video ID: ${d.publishingTx.youtubeVideoId} (${d.publishingTx.status})`
        : 'Not started (Private-first only)',
    },
  ];

  const provenance = {
    draftId: d.draftId,
    revision: d.currentRevision,
    storageRevision: d.storageRevision ?? 0,
    masterAudioSha256: d.masterAudio?.sha256 || null,
    timelineAlignedToMasterSha256: d.masterTimeline?.alignedToMasterSha256 || null,
    editorialApprovedFingerprint: d.multilingualApproval?.approvedLinesFingerprint || null,
    videoPartBSha256: (d.video?.partB as any)?.sha256 || null,
  };

  return {
    ...plan,
    workers,
    stage: d.productionStatus?.failedStage || d.productionStatus?.stage || null,
    hasDeadWorkerLock,
    masterExistsOnDisk: masterPresent,
    hasWorkingConfigSnapshot: Boolean(d.lastKnownWorkingConfig),
    lastWorkingConfigReason: d.lastKnownWorkingConfig?.reason || null,
    consolidatedJobs,
    provenance,
    structuralIntegrity: structural,
    diagnostics,
    readiness,
  };
}

/**
 * Safely reclaims worker lock files whose owning OS PID is confirmed dead (e.g. after a server restart)
 * and marks any orphaned `running` state as recoverable without touching live processes.
 */
export function reclaimDeadDraftWorkerLocks(draftId: string): {
  reclaimedLockCount: number;
  resetOrphanedRunState: boolean;
} {
  const root = getDraftDir(draftId);
  let reclaimedLockCount = 0;
  let anyLive = false;

  for (const rel of DRAFT_WORKER_LOCK_FILES) {
    for (const candidate of [rel, `${rel}.claim.lock`]) {
      const fullPath = path.join(root, candidate);
      const st = observeWorkerLock(fullPath);
      if (st === 'live') {
        anyLive = true;
      } else if (st === 'dead') {
        try {
          fs.rmSync(fullPath, { force: true });
          reclaimedLockCount += 1;
        } catch {}
      }
    }
  }

  let resetOrphanedRunState = false;
  if (!anyLive) {
    const draft = pipelineDraftStorage.getDraft(draftId);
    if (
      draft &&
      (draft.productionStatus?.state === 'running' || draft.alignmentStatus?.state === 'running')
    ) {
      pipelineDraftStorage.mutateDraftSync(draftId, (latest) => {
        const now = new Date().toISOString();
        if (latest.productionStatus?.state === 'running') {
          latest.productionStatus = {
            ...latest.productionStatus,
            state: 'failed',
            failedStage: latest.productionStatus.stage || 'render',
            error: 'Server restarted while production was running. Verified checkpoints were preserved.',
            updatedAt: now,
          };
          resetOrphanedRunState = true;
        }
        if (latest.alignmentStatus?.state === 'running') {
          latest.alignmentStatus = {
            ...latest.alignmentStatus,
            state: 'failed',
            code: 'SERVER_RESTART_INTERRUPTED',
            message: 'Vocal synchronization paused during server restart. Ready to resume.',
            updatedAt: now,
          };
          resetOrphanedRunState = true;
        }
      });
    }
  }

  return { reclaimedLockCount, resetOrphanedRunState };
}

export function verifyStudioRetrySource(d: PipelineDraft) {
  const root = getDraftDir(d.draftId);
  const v = resumableRecording(d);
  const p = d.masterAudio?.filePath || v?.filePath;
  const sha = d.masterAudio?.sha256 || v?.sha256;
  try {
    return (
      !!p &&
      !!sha &&
      /^[a-f0-9]{64}$/.test(sha) &&
      safeFile(root, p) &&
      computeFileSha256(p) === sha
    );
  } catch {
    return false;
  }
}

export function listStudioRecovery() {
  return pipelineDraftStorage.listDrafts().map((d) => ({
    draftId: d.draftId,
    title: d.title,
    ...inspectStudioRecovery(d),
  }));
}
