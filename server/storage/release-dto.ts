import 'server-only';
import {
  CMSRelease,
  type GlobalDistributionInfo,
  hasActiveGlobalDistribution,
} from '@/lib/cms-storage';
import { resolveContributorPublicName } from '@/lib/entity-storage-server';

function safeResolve(idOrObj: any): string {
  if (!idOrObj) return 'Contributor information unavailable';
  if (typeof idOrObj === 'string') return resolveContributorPublicName(idOrObj, idOrObj);
  return idOrObj.public_name || idOrObj.professional_name || idOrObj.name || idOrObj.full_name || 'Contributor information unavailable';
}

export function toCanonicalCMSRelease(release: any): CMSRelease {
  if (!release) return release;
  
  const canonical = { ...release };
  
  if (canonical.created_at && !canonical.createdAt) canonical.createdAt = canonical.created_at;
  if (canonical.updated_at && !canonical.updatedAt) canonical.updatedAt = canonical.updated_at;
  if (canonical.published_at && !canonical.publishedAt) canonical.publishedAt = canonical.published_at;
  
  canonical.visibility = canonical.visibility || 'public';
  canonical.format = canonical.format || 'video';
  canonical.releaseType = canonical.releaseType || 'studio-release';
  const effectiveDate = canonical.govType === 'native_governed' || canonical.governanceOrigin === 'native_governed'
    ? (canonical.publishedAt || canonical.published_at || canonical.releaseDate || canonical.createdAt || canonical.created_at)
    : (canonical.releaseDate || canonical.publishedAt || canonical.published_at || canonical.createdAt || canonical.created_at);
  
  canonical.publishedAt = effectiveDate;

  if (canonical.youtube_id && !canonical.youtubeId) canonical.youtubeId = canonical.youtube_id;
  if (canonical.youtube_url && !canonical.youtubeUrl) canonical.youtubeUrl = canonical.youtube_url;
  if (canonical.view_count && !canonical.viewCount) canonical.viewCount = canonical.view_count;
  if (canonical.like_count && !canonical.likeCount) canonical.likeCount = canonical.like_count;
  if (canonical.enable_lyrics && canonical.enableLyrics === undefined) canonical.enableLyrics = canonical.enable_lyrics;
  if (canonical.enable_commentary && canonical.enableCommentary === undefined) canonical.enableCommentary = canonical.enable_commentary;
  if (canonical.enable_sponsors && canonical.enableSponsors === undefined) canonical.enableSponsors = canonical.enable_sponsors;
  if (canonical.enable_adoption && canonical.enableAdoption === undefined) canonical.enableAdoption = canonical.enable_adoption;
  if (canonical.enable_credits && canonical.enableCredits === undefined) canonical.enableCredits = canonical.enable_credits;
  if (canonical.show_views && canonical.showViews === undefined) canonical.showViews = canonical.show_views;
  if (canonical.show_likes && canonical.showLikes === undefined) canonical.showLikes = canonical.show_likes;

  // Resolve writer and vocalist from publicCredits if top-level fields are missing
  if (!canonical.writer && canonical.publicCredits?.artistic?.lyricist) {
    canonical.writer = canonical.publicCredits.artistic.lyricist;
  }
  if (!canonical.vocalist && canonical.publicCredits?.artistic?.leadVocalist) {
    canonical.vocalist = canonical.publicCredits.artistic.leadVocalist;
  }

  // Defensive: never expose internal /api/admin/ media URLs to public release objects
  if (typeof canonical.thumbnailUrl === 'string' && canonical.thumbnailUrl.includes('/api/admin/')) {
    canonical.thumbnailUrl = canonical.youtubeId ? `https://i.ytimg.com/vi/${canonical.youtubeId}/hqdefault.jpg` : '';
  }
  if (typeof canonical.canonicalThumbnail === 'string' && (canonical.canonicalThumbnail.includes('/api/admin/') || canonical.canonicalThumbnail.includes('maxresdefault.jpg'))) {
    canonical.canonicalThumbnail = canonical.youtubeId ? `https://i.ytimg.com/vi/${canonical.youtubeId}/hqdefault.jpg` : '';
  }

  delete canonical.created_at;
  delete canonical.updated_at;
  delete canonical.published_at;
  delete canonical.youtube_id;
  delete canonical.youtube_url;
  delete canonical.like_count;
  delete canonical.view_count;
  delete canonical.enable_lyrics;
  delete canonical.enable_commentary;
  delete canonical.enable_sponsors;
  delete canonical.enable_adoption;
  delete canonical.enable_credits;
  delete canonical.show_views;
  delete canonical.show_likes;

  return canonical as CMSRelease;
}

export type PublicPremiereRelease = Pick<
  CMSRelease,
  | 'id'
  | 'title'
  | 'subtitle'
  | 'description'
  | 'vocalist'
  | 'slug'
  | 'canonicalTitle'
  | 'youtubeTitle'
  | 'thumbnailUrl'
  | 'canonicalThumbnail'
  | 'status'
  | 'visibility'
  | 'premiereVisibility'
  | 'releaseLifecycle'
  | 'officialReleaseAt'
  | 'premiereAnnouncedAt'
  | 'isFeaturedPremiere'
  | 'createdAt'
  | 'premiereEnabled'
  | 'premiereStatus'
  | 'premiereOrder'
  | 'premiereDate'
  | 'premiereDateTba'
  | 'premiereDescription'
  | 'premiereThumbnail'
  | 'premiereMobileThumbnail'
  | 'premiumTeaserAvailable'
  | 'commentaryAvailable'
  | 'lyricsTranslationsAvailable'
  | 'creditsNotesAvailable'
  | 'notifyEnabled'
  | 'premiereCtaLabel'
  | 'globalDistribution'
> & {
  preReleaseAssets?: Array<{
    id: string;
    type: string;
    url?: string;
    title?: string;
    youtubeId?: string;
    youtubeUrl?: string;
    thumbnailUrl?: string;
    publishedAt?: string;
    scheduledAt?: string;
    status: string;
  }>;
};

// Public teaser links are published video links, not production-source URLs.
function publicTeaserUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 2048) return undefined;
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return undefined;
    if (['www.youtube.com','youtube.com','youtu.be','www.youtube-nocookie.com'].includes(u.hostname)) {
      const id = u.hostname === 'youtu.be' ? u.pathname.slice(1) : u.pathname === '/watch' ? u.searchParams.get('v') : /^\/(?:embed|shorts|live)\/([A-Za-z0-9_-]{11})$/.exec(u.pathname)?.[1];
      return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? 'https://www.youtube.com/watch?v='+id : undefined;
    }
  } catch {}
  return undefined;
}
function publicTeaserArtwork(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  if (/^\/(?!\/)[A-Za-z0-9_./-]+\.(?:png|jpe?g|webp|avif)$/i.test(value) && !value.includes('..') && (!value.startsWith('/api/') || value.startsWith('/api/public/release-artwork/'))) return value;
  try {
    const u = new URL(value);
    if (u.protocol==='https:' && !u.username && !u.password && !u.port && ['i.ytimg.com','img.youtube.com'].includes(u.hostname) && /^\/vi(?:_webp)?\/[A-Za-z0-9_-]{11}\/[A-Za-z0-9_.-]+$/.test(u.pathname)) return u.origin+u.pathname;
  } catch {}
  return undefined;
}
function safeVerifiedPlatformUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 500) return undefined;
  try {
    const u = new URL(trimmed);
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return undefined;
    return u.toString();
  } catch {
    return undefined;
  }
}

function sanitizePublicGlobalDistribution(
  gd: CMSRelease['globalDistribution']
): GlobalDistributionInfo | undefined {
  if (!hasActiveGlobalDistribution(gd) || !gd) return undefined;
  const cleanStr = (v: unknown) =>
    typeof v === 'string' && v.trim().length > 0 ? v.trim() : undefined;

  const destinations = Array.isArray(gd.destinations)
    ? gd.destinations
        .filter(
          (d) =>
            d &&
            d.isVisible !== false &&
            (d.status === 'scheduled' || d.status === 'verified')
        )
        .map((d) => {
          const verifiedUrl =
            d.status === 'verified' && d.isVerified === true
              ? safeVerifiedPlatformUrl(d.url)
              : undefined;
          const effectivelyVerified = Boolean(verifiedUrl);
          return {
            platform: d.platform,
            status: effectivelyVerified ? ('verified' as const) : ('scheduled' as const),
            url: verifiedUrl,
            isVerified: effectivelyVerified,
            isVisible: true,
          };
        })
    : undefined;

  const sanitized: GlobalDistributionInfo = {
    enabled: true,
    audioPremiereEnabled: gd.audioPremiereEnabled,
    distributionCoverUrl: publicTeaserArtwork(gd.distributionCoverUrl),
    englishTitle: cleanStr(gd.englishTitle),
    primaryArtist: cleanStr(gd.primaryArtist),
    recordLabel: cleanStr(gd.recordLabel),
    distributor: cleanStr(gd.distributor),
    isrc: cleanStr(gd.isrc),
    upc: cleanStr(gd.upc),
    approvalStatus: gd.approvalStatus || undefined,
    globalReleaseAt: cleanStr(gd.globalReleaseAt),
    globalReleaseTimezone: cleanStr(gd.globalReleaseTimezone),
    territories: cleanStr(gd.territories),
    destinations: destinations && destinations.length > 0 ? destinations : undefined,
  };

  return hasActiveGlobalDistribution(sanitized) ? sanitized : undefined;
}

export function toPublicPremiereRelease(release: CMSRelease): PublicPremiereRelease {
  const mapped: PublicPremiereRelease = {
    id: release.id,
    title: release.title,
    subtitle: release.subtitle,
    description: release.description,
    vocalist: safeResolve(release.vocalist),
    slug: release.slug,
    canonicalTitle: release.canonicalTitle,
    youtubeTitle: release.youtubeTitle,
    thumbnailUrl: release.thumbnailUrl,
    canonicalThumbnail: release.canonicalThumbnail,
    status: release.status,
    visibility: release.visibility,
    premiereVisibility: release.premiereVisibility,
    releaseLifecycle: release.releaseLifecycle,
    officialReleaseAt: release.officialReleaseAt,
    premiereAnnouncedAt: release.premiereAnnouncedAt,
    isFeaturedPremiere: release.isFeaturedPremiere,
    createdAt: release.createdAt,

    premiereEnabled: release.premiereEnabled,
    premiereStatus: release.premiereStatus,
    premiereOrder: release.premiereOrder,
    premiereDate: release.premiereDate,
    premiereDateTba: release.premiereDateTba,
    premiereDescription: release.premiereDescription,
    premiereThumbnail: release.premiereThumbnail,
    premiereMobileThumbnail: release.premiereMobileThumbnail,
    premiumTeaserAvailable: release.premiumTeaserAvailable,
    commentaryAvailable: release.commentaryAvailable,
    lyricsTranslationsAvailable: release.lyricsTranslationsAvailable,
    creditsNotesAvailable: release.creditsNotesAvailable,
    notifyEnabled: release.notifyEnabled,
    premiereCtaLabel: release.premiereCtaLabel,
    globalDistribution: sanitizePublicGlobalDistribution(release.globalDistribution),

    preReleaseAssets: release.preReleaseAssets?.filter(a => a.status === 'live').map(a => ({
      id: a.id,
      type: a.type,
      title: a.title,
      youtubeId: typeof a.youtubeId === 'string' && /^[A-Za-z0-9_-]{11}$/.test(a.youtubeId) ? a.youtubeId : undefined,
      youtubeUrl: publicTeaserUrl(a.youtubeUrl),
      url: publicTeaserUrl((a as {url?:unknown}).url),
      thumbnailUrl: publicTeaserArtwork(a.thumbnailUrl),
      publishedAt: a.publishedAt,
      scheduledAt: a.scheduledAt,
      status: a.status,
    })),
  };
  return mapped;
}

export type PublicRelease = Omit<Pick<
  CMSRelease,
  | 'id'
  | 'title'
  | 'description'
  | 'vocalist'
  | 'slug'
  | 'canonicalTitle'
  | 'youtubeTitle'
  | 'thumbnailUrl'
  | 'canonicalThumbnail'
  | 'status'
  | 'visibility'
  | 'youtubeId'
  | 'durationSeconds'
  | 'durationFormatted'
  | 'viewCount'
  | 'source'
  | 'format'
  | 'govType'
  | 'governanceOrigin'
  | 'publishedAt'
  | 'releaseDate'
  | 'writer'
>, 'viewCount'> & {
  viewCount?: number;
  lyricist?: string;
  composer?: string;
  musicDirector?: string;
  producer?: string;
  publicCredits?: CMSRelease['publicCredits'];
  canonicalLyrics?: CMSRelease['canonicalLyrics'];
  lyrics?: CMSRelease['lyrics'];
  lyricsStructure?: CMSRelease['lyricsStructure'];
  subtitleCues?: CMSRelease['subtitleCues'];
  subtitleTranslations?: CMSRelease['subtitleTranslations'];
  publicCommentary?: CMSRelease['publicCommentary'];
  enableLyrics?: boolean;
  enableCommentary?: boolean;
  enableCredits?: boolean;
  enableSponsors?: boolean;
  enableAdoption?: boolean;
  writerId?: string;
  lyricistId?: string;
  tags?: string[];
  publishedDate?: string;
} & Partial<Pick<CMSRelease,
  'availableLanguages' | 'defaultLanguage' | 'subtitleCueMetadata' |
  'subtitleStylePacks' | 'languageStyleOverrides' | 'publicSponsorsIntro' |
  'publicSponsors' | 'targetRegions' | 'targetDiaspora' |
  'targetLanguages' | 'sufiConcepts' | 'themes' | 'moods' | 'seoKeywords' |
  'relatedReleases' | 'relatedPlaylists' | 'intelligenceStatus' | 'intelligenceUpdatedAt' |
  'globalDistribution'
>>;

export function toPublicRelease(release: any): PublicRelease {

  const rawViews = release.viewCount || release.views || release.youtubeDetails?.viewCount || release.youtube_details?.viewCount || release.statistics?.viewCount;
  const parsedViews = Number(rawViews);
  const finalViewCount = (!isNaN(parsedViews) && parsedViews > 0) ? parsedViews : undefined;

  return {
    id: release.id,
    title: release.title,
    description: release.description,
    vocalist: safeResolve(release.vocalist),
    slug: release.slug,
    canonicalTitle: release.canonicalTitle,
    youtubeTitle: release.youtubeTitle,
    thumbnailUrl: release.thumbnailUrl,
    canonicalThumbnail: release.canonicalThumbnail,
    status: release.status,
    visibility: release.visibility,
    youtubeId: release.youtubeId,
    durationSeconds: release.durationSeconds,
    durationFormatted: release.durationFormatted,
    viewCount: finalViewCount,
    source: release.source,
    format: release.format,
    govType: release.govType,
    governanceOrigin: release.governanceOrigin,
    publishedAt: release.publishedAt,
    publishedDate: release.publishedDate || release.publishedAt,
    releaseDate: release.releaseDate,
    writer: safeResolve(release.writer),
    lyricist: safeResolve(release.lyricist),
    composer: safeResolve(release.composer),
    musicDirector: safeResolve(release.musicDirector),
    producer: safeResolve(release.producer),
    publicCredits: release.enableCredits !== false ? release.publicCredits : undefined,
    canonicalLyrics: release.enableLyrics !== false && release.canonicalLyrics?.status === 'APPROVED' ? release.canonicalLyrics : undefined,
    lyrics: (() => {
      if (release.enableLyrics === false || !release.lyrics || typeof release.lyrics !== 'object') return undefined;
      const statuses = release.subtitleLanguageStatuses || {};
      const unapproved = new Set(['draft', 'in_translation', 'under_review', 'archived']);
      const filtered: Record<string, any> = {};
      for (const [lang, val] of Object.entries(release.lyrics)) {
        if (!unapproved.has(String(statuses[lang] || '').toLowerCase())) {
          filtered[lang] = val;
        }
      }
      return Object.keys(filtered).length > 0 ? filtered : undefined;
    })(),
    lyricsStructure: (() => {
      if (release.enableLyrics === false || !release.lyricsStructure || typeof release.lyricsStructure !== 'object') return undefined;
      const statuses = release.subtitleLanguageStatuses || {};
      const unapproved = new Set(['draft', 'in_translation', 'under_review', 'archived']);
      const filtered: Record<string, any> = {};
      for (const [lang, blocks] of Object.entries(release.lyricsStructure)) {
        if (unapproved.has(String(statuses[lang] || '').toLowerCase())) continue;
        if (Array.isArray(blocks)) {
          const pubBlocks = blocks.filter((b: any) => b?.isPublished !== false);
          if (pubBlocks.length > 0) filtered[lang] = pubBlocks;
        }
      }
      return Object.keys(filtered).length > 0 ? filtered : undefined;
    })(),
    subtitleCues: release.enableLyrics !== false ? release.subtitleCues : undefined,
    subtitleTranslations: (() => {
      if (release.enableLyrics === false || !release.subtitleTranslations || typeof release.subtitleTranslations !== 'object') return undefined;
      const statuses = release.subtitleLanguageStatuses || {};
      const unapproved = new Set(['draft', 'in_translation', 'under_review', 'archived']);
      const filtered: Record<string, any> = {};
      for (const [lang, cues] of Object.entries(release.subtitleTranslations)) {
        if (!unapproved.has(String(statuses[lang] || '').toLowerCase())) {
          filtered[lang] = cues;
        }
      }
      return Object.keys(filtered).length > 0 ? filtered : undefined;
    })(),
    subtitleCueMetadata: release.enableLyrics !== false ? release.subtitleCueMetadata : undefined,
    subtitleStylePacks: release.enableLyrics !== false ? release.subtitleStylePacks : undefined,
    languageStyleOverrides: release.enableLyrics !== false ? release.languageStyleOverrides : undefined,
    availableLanguages: release.availableLanguages || [],
    defaultLanguage: release.defaultLanguage,
    publicSponsorsIntro: release.enableSponsors ? release.publicSponsorsIntro : undefined,
    publicSponsors: release.enableSponsors ? release.publicSponsors?.filter((s: any) => s.isPublished !== false && String(s.name || '').trim()) : [],
    targetRegions: release.targetRegions,
    targetDiaspora: release.targetDiaspora,
    targetLanguages: release.targetLanguages,
    sufiConcepts: release.sufiConcepts,
    themes: release.themes,
    moods: release.moods,
    seoKeywords: release.seoKeywords,
    relatedReleases: release.relatedReleases,
    relatedPlaylists: release.relatedPlaylists,
    intelligenceStatus: release.intelligenceStatus,
    intelligenceUpdatedAt: release.intelligenceUpdatedAt,
    globalDistribution: sanitizePublicGlobalDistribution(release.globalDistribution),
    publicCommentary: release.enableCommentary !== false ? release.publicCommentary?.filter((c: any) => c.isPublished === true && String(c.content || '').trim()) : undefined,
    enableLyrics: release.enableLyrics,
    enableCommentary: release.enableCommentary,
    enableCredits: release.enableCredits,
    enableSponsors: release.enableSponsors,
    enableAdoption: release.enableAdoption,
    writerId: safeResolve(release.writerId),
    lyricistId: safeResolve(release.lyricistId),
    tags: release.tags,
  };
}
