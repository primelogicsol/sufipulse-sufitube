/** YouTube-first policy for new Studio releases; no network or storage side effects. */
export const DISTRIBUTION_EFFECTIVE_AT = '2026-12-12T05:00:00.000Z';
export const OFFICIAL_VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
export type Candidate = {
  id: string; slug: string; title: string; youtubeId?: string;
  status?: string; visibility?: string; publishedAt?: string;
  studioProduction?: { draftId: string; approvedAt: string };
};
export type UploadBinding = { draftId: string; releaseId?: string; videoId?: string; approved?: boolean };
export type RemoteVideo = {
  id?: string;
  snippet?: { channelId?: string; publishedAt?: string; liveBroadcastContent?: string };
  status?: { privacyStatus?: string; uploadStatus?: string; embeddable?: boolean };
};
export type Gate = { ready: false; code: string } | {
  ready: true; videoId: string; youtubeUrl: string; releaseUrl: string; youtubePublishedAt: string;
  websitePublished: boolean;
};
export function evaluatePublicationGate(
  release: Candidate, binding: UploadBinding | null, video: RemoteVideo | null,
  channelId: string, now = Date.now()
): Gate {
  const deny = (code: string): Gate => ({ ready: false, code });
  const cutoff = Date.parse(DISTRIBUTION_EFFECTIVE_AT);
  const published = release.status === 'published' && release.visibility === 'public';
  if (release.status !== 'approved' && !published) return deny('RELEASE_NOT_ELIGIBLE');
  if (!release.id || !release.title?.trim() || !/^[a-z0-9][a-z0-9-]*$/i.test(release.slug || '')) return deny('INVALID_RELEASE_IDENTITY');
  if (release.publishedAt && (!Number.isFinite(Date.parse(release.publishedAt)) || Date.parse(release.publishedAt) < cutoff)) return deny('HISTORICAL_RELEASE');
  if (!release.studioProduction?.draftId || !Number.isFinite(Date.parse(release.studioProduction.approvedAt))) return deny('STUDIO_APPROVAL_REQUIRED');
  if (!OFFICIAL_VIDEO_ID.test(release.youtubeId || '')) return deny('YOUTUBE_ID_REQUIRED');
  if (!binding?.approved || binding.draftId !== release.studioProduction.draftId ||
      binding.releaseId !== release.id || binding.videoId !== release.youtubeId) return deny('UPLOAD_BINDING_MISMATCH');
  if (!video || video.id !== release.youtubeId) return deny('VIDEO_NOT_VERIFIED');
  if (video.snippet?.channelId !== channelId) return deny('WRONG_CHANNEL');
  if (video.status?.privacyStatus !== 'public' || video.status?.uploadStatus !== 'processed') return deny('VIDEO_NOT_PUBLIC_PROCESSED');
  if (video.status?.embeddable !== true) return deny('EMBEDDING_NOT_AVAILABLE');
  if (video.snippet?.liveBroadcastContent !== 'none') return deny('LIVE_OR_UPCOMING_VIDEO');
  const publishedAt = video.snippet?.publishedAt || '';
  const timestamp = Date.parse(publishedAt);
  if (!Number.isFinite(timestamp) || timestamp > now) return deny('PUBLICATION_DATE_UNVERIFIED');
  if (timestamp < cutoff) return deny('HISTORICAL_YOUTUBE_VIDEO');
  return { ready: true, videoId: release.youtubeId!, youtubeUrl: 'https://www.youtube.com/watch?v=' + release.youtubeId,
    releaseUrl: 'https://sufipulse.com/release-detail/' + release.slug,
    youtubePublishedAt: publishedAt, websitePublished: published };
}