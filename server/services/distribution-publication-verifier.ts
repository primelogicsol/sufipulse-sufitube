import 'server-only';
import { CANONICAL_CHANNEL_ID, getYouTubeConnection } from '@/lib/youtube-connection';
import { cmsServerStorage } from '@/lib/cms-storage-server';
import { pipelineDraftStorage } from '@/server/storage/pipeline-draft-storage';
import { evaluatePublicationGate, OFFICIAL_VIDEO_ID, type Gate } from '@/lib/distribution-publication-gate';

/** Read-only live proof. Never trusts a URL, title match, or local "published" flag alone. */
export async function verifyDistributionPublication(releaseId: string): Promise<Gate> {
  const release = cmsServerStorage.getRelease(releaseId);
  if (!release) return { ready: false, code: 'RELEASE_NOT_FOUND' };
  const draftId = release.studioProduction?.draftId;
  const draft = draftId ? pipelineDraftStorage.getDraft(draftId) : null;
  const tx = draft?.publishingTx;
  const binding = draft && tx ? {
    draftId: draft.draftId, releaseId: tx.cmsReleaseId, videoId: tx.youtubeVideoId,
    approved: ['approved_for_publishing', 'published'].includes(draft.downstreamStatus?.approvalStatus || ''),
  } : null;
  // Avoid any quota usage until local identity and approval checks pass.
  const preliminary = evaluatePublicationGate(release, binding, null, CANONICAL_CHANNEL_ID);
  if (preliminary.ready || preliminary.code !== 'VIDEO_NOT_VERIFIED') return preliminary;
  if (!OFFICIAL_VIDEO_ID.test(release.youtubeId || '')) return { ready: false, code: 'YOUTUBE_ID_REQUIRED' };
  try {
    const conn = await getYouTubeConnection();
    const url = 'https://www.googleapis.com/youtube/v3/videos?part=id,snippet,status&id=' + encodeURIComponent(release.youtubeId);
    const response = await conn.fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(15000) });
    if (!response.ok) return { ready: false, code: 'YOUTUBE_VERIFICATION_UNAVAILABLE' };
    const payload = await response.json();
    // Recheck CMS and draft identity after async network operation; reject stale observations.
    const latest = cmsServerStorage.getRelease(releaseId);
    const latestDraft = draftId ? pipelineDraftStorage.getDraft(draftId) : null;
    if (!latest || latest.updatedAt !== release.updatedAt || latest.youtubeId !== release.youtubeId ||
        latestDraft?.publishingTx?.youtubeVideoId !== tx?.youtubeVideoId ||
        latestDraft?.publishingTx?.cmsReleaseId !== tx?.cmsReleaseId ||
        latestDraft?.downstreamStatus?.approvalStatus !== draft?.downstreamStatus?.approvalStatus) {
      return { ready: false, code: 'RELEASE_CHANGED_RETRY' };
    }
    return evaluatePublicationGate(latest, binding, Array.isArray(payload.items) ? payload.items.find((v: any) => v.id === release.youtubeId) : null, CANONICAL_CHANNEL_ID);
  } catch {
    return { ready: false, code: 'YOUTUBE_VERIFICATION_UNAVAILABLE' };
  }
}