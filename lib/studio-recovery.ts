import type { PipelineDraft } from '@/server/types/pipeline-draft';
import { resumableRecording } from './studio-intake-continuity';
import {
  getAssemblyApprovalBlockReason,
  isAssemblyApprovalRequired,
} from './studio-multipart-assembly';

export type WorkerState = 'absent' | 'live' | 'dead' | 'unknown';
export type RecoveryFacts = { workers: WorkerState[]; masterPresent: boolean; mastersReady: boolean };

export function planStudioRecovery(d: PipelineDraft, f: RecoveryFacts) {
  const result = (code: string, message: string, retry = false) => ({
    code,
    message,
    retry,
    revision: Number(d.storageRevision || 1),
  });
  if (
    (d.publishingTx && d.publishingTx.status !== 'NOT_STARTED') ||
    d.publishingTx?.youtubeVideoId ||
    ['approved_for_publishing', 'published'].includes(d.downstreamStatus?.approvalStatus || '')
  ) {
    return result(
      'EDITORIAL_OR_RELEASE_HOLD',
      'Approved or publishing release. Use the existing release controls; recovery will not modify it.'
    );
  }
  if (f.workers.includes('unknown')) {
    return result(
      'WORKER_OWNERSHIP_UNKNOWN',
      'Worker ownership cannot be verified. Refresh and inspect the worker before attempting recovery.'
    );
  }
  if (f.workers.includes('live')) {
    return result('WORKER_ACTIVE', 'A worker still owns this draft. Do not restart it until it finishes.');
  }
  if (d.productionStatus?.state === 'cancelled') {
    return result(
      'OPERATOR_STOPPED',
      'Production was intentionally stopped. Use the normal Produce control when ready.'
    );
  }

  // Mandatory Multi-Part Assembly Approval Gate (prevents checkpoint resume on incomplete Part-1-only masters)
  if (isAssemblyApprovalRequired(d)) {
    const blockReason = getAssemblyApprovalBlockReason(d);
    if (blockReason) {
      return result('ASSEMBLY_APPROVAL_REQUIRED', blockReason, false);
    }
  }

  if (!d.masterAudio) {
    if (resumableRecording(d)) {
      return result(
        'RECORDING_SAVED',
        'The selected recording is saved locally (no extra Suno credit needed). Resume master preparation without another download.',
        true
      );
    }
    const imported = Object.values(d.variants || {}).filter((v) => v.sourceType === 'audio_upload');
    if (imported.length) {
      return result(
        'ASSEMBLY_REVIEW_REQUIRED',
        'Imported recordings are saved locally. Review and render the assembly before continuing.'
      );
    }
    return result(
      'IMPORT_REQUIRED',
      d.initialSourceAssetId
        ? 'Source saved. Audio has not been imported. Select Fetch from Suno, confirm your rights and approve a download credit only if requested.'
        : 'No recording has been imported. Enter a source link or upload the genuine recording.'
    );
  }
  if (!f.masterPresent) {
    return result('MASTER_MISSING', 'The saved master is missing or unsafe. Review the recording and re-render the master.');
  }
  if (!d.canonicalLyrics?.text?.trim()) {
    return result('LYRICS_REQUIRED', 'Paste and save the canonical lyrics before continuing.');
  }
  if (f.mastersReady && d.productionStatus?.state === 'done') {
    return result('MASTERS_READY', 'All four masters pass the current local readiness checks. Review and approve the release.');
  }
  if (d.productionStatus?.state === 'running' || d.alignmentStatus?.state === 'running' || f.workers.includes('dead')) {
    return result(
      'INTERRUPTED',
      'A saved production checkpoint has no active worker. Resume from verified local audio/ASR checkpoints (zero Suno credit spend).',
      true
    );
  }
  if (d.productionStatus?.state === 'failed' || d.alignmentStatus?.state === 'failed') {
    return result(
      'RETRY_REQUIRED',
      'Production stopped at a failed stage. Review Studio diagnostics and retry from verified local checkpoints (zero Suno credit spend).',
      true
    );
  }
  return result('PRODUCTION_REQUIRED', 'The recording and lyrics are saved. Continue production when ready.', true);
}
