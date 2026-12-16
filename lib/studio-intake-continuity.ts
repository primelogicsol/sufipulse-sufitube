import type { PipelineDraft } from '@/server/types/pipeline-draft';
import { isAssemblyApprovalRequired } from './studio-multipart-assembly';

/** Automatic handoff is only safe for a single explicitly selected genuine recording (never in Multi-Part mode). */
export function resumableRecording(d: PipelineDraft, expected?: string) {
  if (
    isAssemblyApprovalRequired(d) ||
    d.masterAudio ||
    (d.publishingTx && d.publishingTx.status !== 'NOT_STARTED') ||
    d.publishingTx?.youtubeVideoId ||
    ['approved_for_publishing', 'published'].includes(d.downstreamStatus?.approvalStatus || '')
  ) {
    return null;
  }
  const segments = d.assembly.segments.filter((s) => s.enabled);
  if (
    segments.length !== 1 ||
    segments[0].sourceVariantId !== d.activeVariantId ||
    (expected && expected !== d.activeVariantId)
  ) {
    return null;
  }
  const v = d.variants[d.activeVariantId];
  if (
    !v ||
    v.sourceType !== 'audio_upload' ||
    !v.filePath ||
    !/^[a-f0-9]{64}$/.test(v.sha256 || '') ||
    !Number.isFinite(v.durationSeconds) ||
    v.durationSeconds <= 0
  ) {
    return null;
  }
  return v;
}
