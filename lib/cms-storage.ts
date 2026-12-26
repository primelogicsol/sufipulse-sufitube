/**
 * CMS Storage Service
 * Manages releases in localStorage with CRUD operations
 * Can be swapped with Supabase when ready
 */

import { sortReleases } from './release-utils';

export type DistributionStatus =
  | 'not_started'
  | 'pending'
  | 'scheduled'
  | 'processing'
  | 'published'
  | 'partially_live'
  | 'unavailable'
  | 'failed'
  | 'archived';

export type GlobalStreamingPlatformId =
  | 'spotify'
  | 'apple_music'
  | 'youtube_music'
  | 'amazon_music'
  | 'tidal'
  | 'deezer'
  | 'tiktok'
  | 'instagram_music';

export const GLOBAL_STREAMING_PLATFORMS: ReadonlyArray<{
  id: GlobalStreamingPlatformId;
  label: string;
}> = [
  { id: 'spotify', label: 'Spotify' },
  { id: 'apple_music', label: 'Apple Music' },
  { id: 'youtube_music', label: 'YouTube Music' },
  { id: 'amazon_music', label: 'Amazon Music' },
  { id: 'tidal', label: 'TIDAL' },
  { id: 'deezer', label: 'Deezer' },
  { id: 'tiktok', label: 'TikTok' },
  { id: 'instagram_music', label: 'Instagram' },
] as const;

export type GlobalDistributionApprovalStatus =
  | 'pending'
  | 'submitted'
  | 'approved'
  | 'scheduled'
  | 'live';

export interface GlobalDistributionDestination {
  platform: GlobalStreamingPlatformId;
  status: 'not_included' | 'scheduled' | 'verified';
  url?: string;
  isVerified?: boolean;
  isVisible?: boolean;
}

export interface GlobalDistributionInfo {
  enabled?: boolean;
  audioPremiereEnabled?: boolean;
  /** Independent 1:1 square cover for SoundOn/Spotify/Apple Music — never replaces 16:9 SufiPulse signature artwork */
  distributionCoverUrl?: string;
  englishTitle?: string;
  primaryArtist?: string;
  recordLabel?: string;
  distributor?: string;
  isrc?: string;
  upc?: string;
  approvalStatus?: GlobalDistributionApprovalStatus;
  globalReleaseAt?: string;
  globalReleaseTimezone?: string;
  territories?: string;
  destinations?: GlobalDistributionDestination[];
}

export function hasActiveGlobalDistribution(gd?: GlobalDistributionInfo | null): boolean {
  if (!gd || gd.enabled === false) return false;
  const hasText = (v: unknown) => typeof v === 'string' && v.trim().length > 0;
  const hasDestinations =
    Array.isArray(gd.destinations) &&
    gd.destinations.some(
      (d) => d && d.isVisible !== false && (d.status === 'scheduled' || d.status === 'verified')
    );
  return (
    hasText(gd.distributor) ||
    hasText(gd.approvalStatus) ||
    hasText(gd.territories) ||
    hasText(gd.globalReleaseAt) ||
    hasText(gd.isrc) ||
    hasText(gd.upc) ||
    hasText(gd.recordLabel) ||
    hasText(gd.primaryArtist) ||
    hasDestinations
  );
}

const TIMEZONE_IANA_MAP: Record<string, string> = {
  EST: 'America/New_York',
  EDT: 'America/New_York',
  ET: 'America/New_York',
  'AMERICA/NEW_YORK': 'America/New_York',
  CST: 'America/Chicago',
  CDT: 'America/Chicago',
  MST: 'America/Denver',
  MDT: 'America/Denver',
  PST: 'America/Los_Angeles',
  PDT: 'America/Los_Angeles',
  UTC: 'UTC',
  GMT: 'UTC',
};

export interface FormattedGlobalReleaseSchedule {
  dateLine: string;
  primaryTime: string;
  kashmirTime: string;
  dualTimeLine: string;
  fullLine: string;
}

export function formatGlobalReleaseDualTime(
  iso?: string | null,
  timezone?: string | null
): FormattedGlobalReleaseSchedule | null {
  if (!iso || typeof iso !== 'string' || !iso.trim()) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;

  const rawTz = (timezone || 'America/New_York').trim();
  const ianaTz = TIMEZONE_IANA_MAP[rawTz.toUpperCase()] || rawTz || 'America/New_York';

  try {
    const dateLine = new Intl.DateTimeFormat('en-US', {
      timeZone: ianaTz,
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    }).format(parsed);

    const primaryTime = new Intl.DateTimeFormat('en-US', {
      timeZone: ianaTz,
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
      timeZoneName: 'short',
    }).format(parsed);

    const kashmirClock = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Kolkata',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(parsed);

    const kashmirDate = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Kolkata',
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    }).format(parsed);

    const kashmirTime =
      kashmirDate === dateLine
        ? `${kashmirClock} Kashmir`
        : `${kashmirClock} Kashmir (${kashmirDate})`;

    const dualTimeLine = `${primaryTime} \u00B7 ${kashmirTime}`;
    return {
      dateLine,
      primaryTime,
      kashmirTime,
      dualTimeLine,
      fullLine: `${dateLine}, ${primaryTime}`,
    };
  } catch {
    const fallback = parsed.toUTCString();
    return {
      dateLine: fallback,
      primaryTime: '',
      kashmirTime: '',
      dualTimeLine: '',
      fullLine: fallback,
    };
  }
}

export function formatGlobalReleaseSchedule(
  iso?: string | null,
  timezone?: string | null
): string | null {
  const dual = formatGlobalReleaseDualTime(iso, timezone);
  return dual ? dual.fullLine : null;
}

export interface PlatformDistribution {
  platform: 'sufipulse_radio' | 'youtube' | 'spotify' | 'apple_music' | 'instagram' | 'x' | 'facebook';
  youtubeContentType?: 'SHORTS' | 'VIDEO_ON_DEMAND' | 'LIVE_STREAM' | 'UNSPECIFIED';
  formatClassificationSource?: 'youtube_analytics' | 'youtube_shorts_surface' | 'dashboard' | 'legacy' | 'inferred';
  status: DistributionStatus;
  url?: string;
  publishedAt?: string;
  lastCheckedAt?: string;
  notes?: string;
  isVerified: boolean;
  isVisible: boolean;
}

export type GovernanceOrigin = 'native_governed' | 'legacy_registry' | 'unresolved';

export interface CMSRelease {
  id: string;
  title: string; // Canonical Release Title (Registry Authority)
  canonicalTitle?: string;
  canonicalStatus?: 'verified' | 'inferred' | 'unresolved';
  governanceOrigin?: GovernanceOrigin;
  govType?: GovernanceOrigin;
  metadataStatus?: 'synced' | 'drift_detected' | 'overridden';
  subtitle?: string;
  slug: string;
  youtubeId: string;
  youtubeUrl?: string;
  youtubeChannelId?: string;
  youtubeChannelUrl?: string;
  youtubePlaylistId?: string;
  thumbnailUrl?: string; // Canonical Artwork (Registry Authority)
  canonicalThumbnail?: string;
  youtubeTitle?: string; // Current YouTube packaging title
    titleOverride?: boolean;
    titleOverrideAt?: string | null;
    titleOverrideBy?: string | null;
    descriptionOverride?: boolean;
    descriptionOverrideAt?: string | null;
    descriptionOverrideBy?: string | null;
  youtubeDescription?: string;
  youtubeTitleVariantA?: string;
  youtubeTitleVariantB?: string;
  youtubeTitleVariantC?: string;
  youtubeWinningVariant?: 'A' | 'B' | 'C' | 'pending';
  youtubeTitleLastSyncedAt?: string;
  youtubeContentType?: 'SHORTS' | 'VIDEO_ON_DEMAND' | 'LIVE_STREAM' | 'UNSPECIFIED';
  formatClassificationSource?: 'youtube_analytics' | 'youtube_shorts_surface' | 'dashboard' | 'legacy' | 'inferred';
  youtubeThumbnailUrl?: string; // Current YouTube thumbnail
  posterUrl?: string;
  description: string;
  releaseDate: string;
  durationSeconds: number;
  durationFormatted: string;
  viewCount: number;
  likeCount: number;
  status: 'draft' | 'queued' | 'in_review' | 'approved' | 'published' | 'unpublished' | 'archived';
  contentReadinessState?: 'draft' | 'editorial_ready' | 'web_published' | 'published' | 'youtube_delivery_in_progress' | 'fully_delivered' | 'delivery_attention_required';
  category?: string;
  tags?: string[];
  releaseType?: string;
  format?: 'video' | 'audio' | 'short' | 'live' | 'playlist';
  audioUrl?: string;
  webOnly?: boolean;
  source?: string;
  visibility?: 'public' | 'private' | 'unlisted';
  unpublishedAt?: string | null;
  unpublishedBy?: string | null;
  archivedAt?: string | null;
  archivedBy?: string | null;
  publicationOverride?: boolean;

  // Premiere Room & Pre-Release Lifecycle fields
  releaseLifecycle?: 'upcoming' | 'teaser_live' | 'premiere_scheduled' | 'released' | 'archived';
  officialReleaseAt?: string;
  premiereAnnouncedAt?: string;
  isFeaturedPremiere?: boolean;

    premiereEnabled?: boolean;
    premiereStatus?: 'coming_soon' | 'scheduled' | 'live' | 'completed';
    premiereOrder?: number;
    premiereDate?: string;
    premiereDateTba?: boolean;
    premiereDescription?: string;
    premiereThumbnail?: string;
    premiereMobileThumbnail?: string;
    premiumTeaserAvailable?: boolean;
    commentaryAvailable?: boolean;
    lyricsTranslationsAvailable?: boolean;
    creditsNotesAvailable?: boolean;
    notifyEnabled?: boolean;
    premiereCtaLabel?: string;

  premiereVisibility?: 'private' | 'public';
  preReleaseAssets?: Array<{
    id: string;
    type: 'premium_teaser' | 'first_listen' | 'trailer' | 'premiere_announcement';
    title?: string;
    youtubeId?: string;
    youtubeUrl?: string;
    thumbnailUrl?: string;
    publishedAt?: string;
    scheduledAt?: string;
    status: 'draft' | 'scheduled' | 'live' | 'archived';
  }>;

  // Distribution state per platform
  distribution?: Record<string, PlatformDistribution>;

  // Verified international audio/DSP distribution metadata (SP-GDI-02)
  globalDistribution?: GlobalDistributionInfo;

  // YouTube Shorts Syndication (Zero local disk footprint)
  youtubeShorts?: Record<string, {
    id: string;
    url: string;
    title: string;
    uploadedAt: string;
    privacyStatus?: string;
  }>;
  
  // Credits
  writer?: string | { name?: string; nameUrdu?: string; public_name?: string; public_credit?: string; pen_name?: string; [key: string]: any };
  lyricist?: string;
  vocalist?: string | { name?: string; nameUrdu?: string; public_name?: string; [key: string]: any };
  chorusVocalists?: string[];
  producer?: { name: string };
  
  // Features
  enableLyrics: boolean;
  enableCommentary: boolean;
  enableSponsors: boolean;
  enableAdoption: boolean;
  enableCredits: boolean;

  // Public page managed content
  publicCommentary?: Array<{
    id: string;
    title: string;
    content: string;
    isPublished?: boolean;
  }>;
  publicSponsorsIntro?: string;
  publicSponsors?: Array<{
    id: string;
    name: string;
    role?: string;
    logoUrl?: string;
    isPublished?: boolean;
  }>;
  videoStructure?: {
    songEndMs?: number | null;
    postSongStartMs?: number | null;
    boundarySource?: 'EDITOR_VERIFIED' | 'PRODUCTION_TIMELINE' | 'IMPORTED';
    boundaryVerifiedAt?: string;
    boundaryVerifiedBy?: string;
    postSongExperienceVersion?: string;
  };
  canonicalLyrics?: {
    text: string;
    primaryLanguage: string;
    languages: string[];
    source: 'YOUTUBE_DESCRIPTION_EXTRACTION' | 'MANUAL' | 'IMPORT' | 'STUDIO_MASTER';
    status: 'DRAFT' | 'REVIEWED' | 'APPROVED';
    reviewedAt?: string;
    reviewedBy?: string;
    approvedAt?: string;
    approvedBy?: string;
    lyricsHashAlgorithm?: 'sha256-utf8-v1';
    editorialOverrideApproved?: boolean;
  };

  publicCredits?: {
    artistic?: {
      leadVocalist?: string;
      lyricist?: string;
      composer?: string;
      musicProducer?: string;
      backgroundVocals?: string;
    };
    production?: {
      recordedAt?: string;
      recordingEngineer?: string;
      mixMaster?: string;
      soundDesign?: string;
      productionSupervision?: string;
    };
    visual?: {
      videoDirection?: string;
      editing?: string;
      thumbnailDesign?: string;
      artwork?: string;
    };
    literary?: {
      romanTransliteration?: string;
      englishTranslation?: string;
      thematicInterpretation?: string;
      proofreading?: string;
    };
    rights?: {
      publishedBy?: string;
      platform?: string;
      registeredReleaseId?: string;
      releaseDateText?: string;
      copyrightHolder?: string;
      licensingText?: string;
      licensingUrl?: string;
    };
  };
  
  // YouTube Operational Metadata (Cached)
  youtubeStats?: {
    viewCount: number;
    likeCount: number;
    commentCount: number;
    duration: string;
    durationSeconds: number;
    publishedAt: string;
    thumbnailUrl: string;
    title: string;
    liveBroadcastContent: string;
  };
  lastYoutubeSyncAt?: string;

  // Metadata
  availableLanguages: string[];
  defaultLanguage: string;
  lyrics: Record<string, Array<{
    urdu: string;
    transliteration: string;
    translation: string;
    timestamp: string;
  }>>;
  lyricsStructure?: Record<string, Array<{
    id: string;
    type: 'intro' | 'verse' | 'chorus' | 'bridge' | 'hook' | 'refrain' | 'outro' | 'other';
    heading?: string;
    lines: string[];
    order?: number;
    isPublished?: boolean;
  }>>;

  // Subtitle CMS model (master timing + per-language cue text)
  masterTimingVersion?: number;
  subtitleCues?: Array<{
    id: string;
    cueNumber: number;
    startTime: string; // HH:MM:SS.mmm
    endTime: string; // HH:MM:SS.mmm
    lineRef?: string;
    sourceType?: 'manual' | 'srt' | 'vtt' | 'ass' | 'youtube_captions' | 'video_ocr';
    active?: boolean;
  }>;
  subtitleTranslations?: Record<string, Record<string, string>>;
  subtitleLanguageStatuses?: Record<string, 'draft' | 'in_translation' | 'under_review' | 'verified' | 'published' | 'archived'>;
  subtitleLanguageAssignments?: Record<string, { translator?: string; reviewer?: string }>;
  masterAssSource?: string;
  subtitleCueMetadata?: Record<string, {
    stanzaId?: string;
    lineRole?: 'verse' | 'refrain' | 'chorus' | 'bridge' | 'hook' | 'other';
    toneTag?: string;
    emphasisTag?: string;
    styleName?: string;
    alignment?: number;
    positionX?: number;
    positionY?: number;
    marginL?: number;
    marginR?: number;
    marginV?: number;
    karaokeEffect?: 'none' | 'k' | 'kf' | 'ko';
    karaokeDurationsMs?: string;
    meaningNote?: string;
    glossaryTerms?: string[];
  }>;
  subtitleStylePacks?: Record<string, {
    fontFamily?: string;
    fontSize?: number;
    primaryColor?: string;
    secondaryColor?: string;
    outlineColor?: string;
    backColor?: string;
    bold?: boolean;
    italic?: boolean;
    underline?: boolean;
    scaleX?: number;
    scaleY?: number;
    spacing?: number;
    angle?: number;
    outline?: number;
    shadow?: number;
    alignment?: number;
    marginL?: number;
    marginR?: number;
    marginV?: number;
    maxWidthPercent?: number;
  }>;
  // Custom / extended language definitions beyond the 17 presets
  customLanguages?: Array<{code: string; label: string}>;
  // Label overrides for any language (preset or custom)
  languageLabels?: Record<string, string>;
  // Per-language translation tone preference
  translationTone?: Record<string, string>;
  // Per-language, per-cue review status after auto-translation
  translationReviewStatus?: Record<string, Record<string, 'ai' | 'manual' | 'accepted'>>;

  languageStyleOverrides?: Record<string, {
    rtl?: boolean;
    scriptType?: string;
    stylePack?: string;
  }>;
  translationPolicy?: {
    globalToneRules?: string[];
    languageProfiles?: Record<string, string>;
    glossary?: Record<string, {
      mode: 'keep' | 'transliterate' | 'literal' | 'interpretive' | 'annotate';
      note?: string;
    }>;
  };
  subtitleReviewLogs?: Array<{
    id: string;
    language: string;
    status: 'draft' | 'in_translation' | 'under_review' | 'verified' | 'published' | 'archived';
    comment?: string;
    actor?: string;
    createdAt: string;
  }>;

  // YouTube captions sync state
  youtubeSubtitleAutoSync?: boolean;
  
  youtubeCategory?: {
    id?: string;
    name?: string;
  };
  youtubeLicense?: string;
  privacyStatus?: string;
  embeddable?: boolean;
  regionRestriction?: any;
  licensedContent?: boolean;
  recordingDate?: string;
  recordingLocation?: string;
  defaultAudioLanguage?: string;

  youtubeCaptionTracks?: Record<string, {
    captionCertification?: {
      youtubeStatus: string;
      youtubeTrackKind: string;
      sufipulseStatus: 'unreviewed' | 'verified' | 'needs_revision';
      verifiedBy?: string;
      verifiedAt?: string;
    };
    captionId?: string;
    language?: string;
    lastSyncHash?: string;
    lastSyncAttemptAt?: string;
    lastUploadedAt?: string;
    lastExportedAt?: string;
    lastFormat?: 'srt' | 'vtt';
    lastStatus?: 'synced' | 'unchanged' | 'failed';
    deliveryState?: 'web_only' | 'synced_to_youtube' | 'manual_upload_pending' | 'manual_upload_completed' | 'sync_failed';
    manualUploadActor?: string;
    manualUploadAt?: string;
    manualUploadNotes?: string;
    lastError?: string;
  }>;
  
  socialShareKit?: {
    generatedAt: string;
    whatsapp: string;
    facebook: string;
    instagram: string;
    twitter: string;
    linkedin: string;
    telegram: string;
  };

  // Release Intelligence Fields
  targetRegions?: string[];
  targetDiaspora?: string[];
  targetLanguages?: string[];
  sufiConcepts?: string[];
  themes?: string[];
  moods?: string[];
  seoKeywords?: string[];
  relatedReleases?: string[];
  relatedPlaylists?: string[];
  intelligenceStatus?: 'draft' | 'reviewed' | 'approved';
  intelligenceUpdatedAt?: string;

  // Hybrid Studio Pipeline Integration
  studioProduction?: {
    draftId: string;
    approvedAt: string;
    audioTakeId?: string;
    videoMasterPath?: string;
    subtitlesMasterPath?: string;
    languageTracks?: string[];
  };

  createdAt: string;
  updatedAt: string;
  publishedAt?: string;
}

export interface LyricsRequest {
  id: string;
  releaseId: string;
  releaseSlug: string;
  releaseTitle: string;
  youtubeId?: string;
  languageCode: string;
  languageName: string;
  requestType: 'lyrics_translation';
  requesterName?: string;
  requesterEmail?: string;
  userId?: string;
  status: 'submitted' | 'under_review' | 'approved' | 'in_translation' | 'published' | 'rejected' | 'archived';
  priority: 'normal' | 'high' | 'urgent';
  requestedMessage?: string;
  adminNotes?: string;
  translatedLyrics?: string;
  translationNotes?: string;
  completedBy?: string;
  completedAt?: string;
  sentToUser: boolean;
  sentToUserAt?: string;
  notifyWhenPublished?: boolean;
  notificationSentAt?: string;
  publishedToRelease: boolean;
  publishedAt?: string;
  sourceUrl?: string;
  createdAt: string;
  updatedAt: string;
}

export const PLATFORMS = [
  { id: 'sufipulse_radio', label: 'SufiPulse Radio' },
  { id: 'youtube', label: 'YouTube' },
  { id: 'spotify', label: 'Spotify' },
  { id: 'apple_music', label: 'Apple Music' },
  { id: 'instagram', label: 'Instagram' },
  { id: 'x', label: 'X' },
  { id: 'facebook', label: 'Facebook' },
] as const;

export function getDefaultDistribution(): Record<string, PlatformDistribution> {
  const dist: Record<string, PlatformDistribution> = {};
  PLATFORMS.forEach(p => {
    if (p.id === 'instagram') {
      dist[p.id] = {
        platform: 'instagram',
        status: 'published',
        url: 'https://www.instagram.com/sufipulseusa/',
        isVerified: true,
        isVisible: true,
        lastCheckedAt: new Date().toISOString(),
      };
    } else if (p.id === 'facebook') {
      dist[p.id] = {
        platform: 'facebook',
        status: 'published',
        url: 'https://www.facebook.com/profile.php?id=61591758150138',
        isVerified: true,
        isVisible: true,
        lastCheckedAt: new Date().toISOString(),
      };
    } else {
      dist[p.id] = {
        platform: p.id as any,
        status: 'not_started',
        isVerified: false,
        isVisible: true,
      };
    }
  });
  return dist;
}

const STORAGE_KEY = 'sufipulse_cms_releases';
const REQUESTS_STORAGE_KEY = 'sufipulse_lyrics_requests';

// Server-side in-memory storage for when localStorage isn't available
let serverSideReleases: Array<[string, CMSRelease]> | null = null;
let serverSideRequests: Array<[string, LyricsRequest]> | null = null;

class CMSStorage {
  private releases: Map<string, CMSRelease> = new Map();
  private requests: Map<string, LyricsRequest> = new Map();
  private isServerSide: boolean = typeof window === 'undefined';

  constructor() {
    this.loadFromStorage();
  }

  private loadFromStorage(): void {
    if (typeof window === 'undefined') {
      // Server-side: use in-memory storage if available
      if (serverSideReleases) {
        this.releases = new Map(serverSideReleases);
      }
      if (serverSideRequests) {
        this.requests = new Map(serverSideRequests);
      }
      return;
    }
    
    // Client-side: use localStorage
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored) {
        const data = JSON.parse(stored);
        this.releases = new Map(data);
      }
      const storedReq = localStorage.getItem(REQUESTS_STORAGE_KEY);
      if (storedReq) {
        const data = JSON.parse(storedReq);
        this.requests = new Map(data);
      }
    } catch (error) {
      console.error('Failed to load CMS data from storage:', error);
    }
  }

  private saveToStorage(): void {
    const data = Array.from(this.releases.entries());
    const reqData = Array.from(this.requests.entries());
    
    if (typeof window === 'undefined') {
      // Server-side: save to in-memory storage
      serverSideReleases = data;
      serverSideRequests = reqData;
      return;
    }
    
    // Client-side: save to localStorage
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      localStorage.setItem(REQUESTS_STORAGE_KEY, JSON.stringify(reqData));
    } catch (error) {
      console.error('Failed to save CMS data to storage:', error);
    }
  }

  // Lyrics Requests
  saveLyricsRequest(request: LyricsRequest): LyricsRequest {
    const now = new Date().toISOString();
    const reqData: LyricsRequest = {
      ...request,
      updatedAt: now,
      createdAt: request.createdAt || now
    };

    this.requests.set(request.id, reqData);
    this.saveToStorage();
    return reqData;
  }

  getLyricsRequest(id: string): LyricsRequest | null {
    return this.requests.get(id) || null;
  }

  getAllLyricsRequests(): LyricsRequest[] {
    return Array.from(this.requests.values()).sort((a, b) => 
      new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }

  deleteLyricsRequest(id: string): boolean {
    const deleted = this.requests.delete(id);
    if (deleted) {
      this.saveToStorage();
    }
    return deleted;
  }

  importLyricsRequests(reqs: LyricsRequest[]): void {
    for (const req of reqs) {
      this.requests.set(req.id, req);
    }
    this.saveToStorage();
  }

  exportLyricsRequests(): LyricsRequest[] {
    return Array.from(this.requests.values());
  }

  // Create or Update
  saveRelease(release: CMSRelease): CMSRelease {
    const now = new Date().toISOString();

    // ── YouTube ID validation ─────────────────────────────────────────────────
    // Rule: YouTube ID is required ONLY when a YouTube-backed asset is scheduled or live.
    // A release in any Premiere lifecycle (upcoming, teaser_live, premiere_scheduled)
    // is a valid public announcement WITHOUT a YouTube ID.
    // The presence of youtubeId controls whether a player renders — not whether the
    // record is allowed to be public. This is the SufiPulse editorial-first model.
    //
    // The old rule (YouTube ID required for any published release) is REMOVED.
    // It was wrong for the Premiere Room workflow.

    // Premiere announcement lifecycles — never require a YouTube ID
    const PREMIERE_ANNOUNCEMENT_LIFECYCLES = new Set([
      'upcoming', 'teaser_live', 'premiere_scheduled'
    ]);

    // Check if any pre-release asset requires a YouTube ID it doesn't have
    const invalidYouTubeAssets = (release.preReleaseAssets ?? []).filter(
      (a: any) =>
        a.source === 'youtube' &&
        ['scheduled', 'live'].includes(a.status ?? '') &&
        !a.youtubeId
    );
    if (invalidYouTubeAssets.length > 0) {
      const assetLabels = invalidYouTubeAssets.map((a: any) => a.type || 'asset').join(', ');
      throw new Error(
        `YouTube ID is required for scheduled/live YouTube-backed assets: ${assetLabels}. ` +
        `Add a YouTube ID or set the asset to draft status.`
      );
    }


    // Ensure distribution is initialized
    const distribution = release.distribution || getDefaultDistribution();
    
    // Sync YouTube if it's new or was legacy
    if (release.youtubeId && distribution.youtube && distribution.youtube.status === 'not_started') {
      distribution.youtube = {
        ...distribution.youtube,
        status: 'published',
        url: release.youtubeUrl || `https://www.youtube.com/watch?v=${release.youtubeId}`,
        publishedAt: release.publishedAt || release.releaseDate,
        isVerified: true
      };
    }

    const releaseData: CMSRelease = {
      ...release,
      distribution,
      updatedAt: release.updatedAt || (release as any).updated_at || now, // Keep existing updatedAt or set once
      ...(release.createdAt && { createdAt: release.createdAt }),
      ...(release.status === 'published' && release.publishedAt && { publishedAt: release.publishedAt })
    };

    this.releases.set(release.id, releaseData);
    this.saveToStorage();
    return releaseData;
  }

  // Read
  getRelease(id: string): CMSRelease | null {
    return this.releases.get(id) || null;
  }

  getReleaseBySlug(slug: string): CMSRelease | null {
    for (const release of this.releases.values()) {
      if (release.slug === slug) {
        return release;
      }
    }
    return null;
  }

  getReleaseByYoutubeId(youtubeId: string): CMSRelease | null {
    for (const release of this.releases.values()) {
      if (release.youtubeId === youtubeId) {
        return release;
      }
    }
    return null;
  }

  getAllReleases(filter?: { status?: string; category?: string }): CMSRelease[] {
    let releases = Array.from(this.releases.values());
    
    // Normalize fields for consistent filtering/rendering
    const normalized = releases.map((r, index) => ({
      ...r,
      status: r.status || 'published',
      visibility: r.visibility || 'public',
      format: r.format || 'video',
      releaseType: r.releaseType || 'studio-release',
      publishedAt: r.publishedAt || r.releaseDate || r.createdAt,
      registryOrder: index
    }));

    let filtered = normalized;

    if (filter?.status) {
      filtered = filtered.filter(r => r.status === filter.status);
    }
    if (filter?.category) {
      filtered = filtered.filter(r => r.category === filter.category);
    }

    return sortReleases(filtered, 'all');
  }

  getPublishedReleases(limit?: number): CMSRelease[] {
    return this.getPublicReleases(limit);
  }

  getPublicReleases(limit?: number): CMSRelease[] {
    const publicReleases = Array.from(this.releases.values())
      .map((r, index) => ({
        ...r,
        status: r.status || 'published',
        visibility: r.visibility || 'public',
        format: r.format || 'video',
        releaseType: r.releaseType || 'studio-release',
        // Ensure we have a valid date for sorting
        publishedAt: r.publishedAt || r.releaseDate || r.createdAt,
        registryOrder: index
      }))
      .filter(r => r.status === 'published' && r.visibility === 'public');

    const sorted = sortReleases(publicReleases, 'all');
    return limit ? sorted.slice(0, limit) : sorted;
  }

  // Delete
  deleteRelease(id: string): boolean {
    const deleted = this.releases.delete(id);
    if (deleted) {
      this.saveToStorage();
    }
    return deleted;
  }

  // Archive
  archiveRelease(id: string): CMSRelease | null {
    const release = this.releases.get(id);
    if (!release) return null;

    const now = new Date().toISOString();
    const archived: CMSRelease = {
      ...release,
      status: 'archived',
      visibility: 'private',
      archivedAt: now,
      publicationOverride: true,
      updatedAt: now
    };

    this.releases.set(id, archived);
    this.saveToStorage();
    return archived;
  }

  // Publish
  publishRelease(id: string): CMSRelease | null {
    const release = this.releases.get(id);
    if (!release) return null;

    const isPremiereAnnouncement = ['upcoming', 'teaser_live', 'premiere_scheduled'].includes(release.releaseLifecycle || '');
    if (!release.youtubeId && !isPremiereAnnouncement && release.format !== 'audio' && release.format !== 'playlist' && !release.webOnly) {
      throw new Error('Cannot publish an official governed release without a valid YouTube ID.');
    }

    const now = new Date().toISOString();
    const published: CMSRelease = {
      ...release,
      status: 'published',
      visibility: 'public',
      publishedAt: release.publishedAt || now,
      unpublishedAt: null,
      unpublishedBy: null,
      updatedAt: now
    };

    this.releases.set(id, published);
    this.saveToStorage();
    return published;
  }

  // Unpublish
  unpublishRelease(id: string): CMSRelease | null {
    const release = this.releases.get(id);
    if (!release) return null;

    const now = new Date().toISOString();
    const unpublished: CMSRelease = {
      ...release,
      status: 'unpublished',
      visibility: 'private',
      unpublishedAt: now,
      publicationOverride: true,
      updatedAt: now
    };

    this.releases.set(id, unpublished);
    this.saveToStorage();
    return unpublished;
  }

  // Bulk operations
  importReleases(releases: CMSRelease[]): CMSRelease[] {
    const imported: CMSRelease[] = [];
    for (const release of releases) {
      imported.push(this.saveRelease(release));
    }
    return imported;
  }

  exportReleases(): CMSRelease[] {
    return Array.from(this.releases.values());
  }

  clearAll(): void {
    this.releases.clear();
    if (typeof window !== 'undefined') {
      localStorage.removeItem(STORAGE_KEY);
    }
  }

  getStats(): { total: number; published: number; draft: number; archived: number } {
    const releases = Array.from(this.releases.values());
    return {
      total: releases.length,
      published: releases.filter(r => r.status === 'published').length,
      draft: releases.filter(r => r.status === 'draft').length,
      archived: releases.filter(r => r.status === 'archived').length
    };
  }
}

// Export singleton
export const cmsStorage = new CMSStorage();

export function getWriterDisplayName(writer: CMSRelease['writer']): string | null {
  if (!writer) return null;
  if (typeof writer === 'string') {
    if (writer.startsWith('writers_')) return 'Dr. Zarf-e-Noori'; // Temporary fallback for unhydrated canonical ID
    return writer;
  }
  return writer.public_credit || writer.public_name || writer.name || writer.pen_name || null;
}

export function getVocalistDisplayName(vocalist: CMSRelease['vocalist']): string | null {
  if (!vocalist) return null;
  if (typeof vocalist === 'string') return vocalist;
  return vocalist.public_credit || vocalist.public_name || vocalist.name || null;
}

