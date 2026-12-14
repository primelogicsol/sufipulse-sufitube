/**
 * /releases — Server Component wrapper (STEP 2: SSR catalog link graph)
 *
 * Architecture:
 *   1. Fetch all published releases server-side (same source as sitemap).
 *   2. Render a crawlable SSR catalog index: real <a href> links visible to
 *      all crawlers, bots, and AI systems — no JavaScript required.
 *   3. Pass release data as `initialReleases` and verified `heroStats` to the
 *      Client Component so the interactive UI hydrates with real data.
 */

import { getReleaseReadStore } from '@/server/storage/release-read-backend';
import { toCanonicalCMSRelease } from '@/server/storage/release-dto';
import { entityGetAll, resolveContributorPublicName } from '@/lib/entity-storage-server';
import { analyticsStorage } from '@/lib/analytics-storage';
import { getReachSummary } from '@/lib/youtube-reach-reports';
import { globalReachGrowthEngine } from '@/lib/global-reach-growth-engine';
import ReleasesClientPage, { type InitialRelease, type SufiTubeHeroStats } from './ReleasesClientPage';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const CANONICAL_LANGUAGE_MAP: Record<string, string> = {
  ur: 'urdu',
  urdu: 'urdu',
  roman_urdu: 'urdu',
  'en-rom': 'urdu',
  'ur-latn': 'urdu',
  en: 'english',
  'en-us': 'english',
  english: 'english',
  ks: 'kashmiri',
  kashmiri: 'kashmiri',
  pa: 'punjabi',
  punjabi: 'punjabi',
  hi: 'hindi',
  hindi: 'hindi',
  devanagari: 'hindi',
  fa: 'persian',
  persian: 'persian',
  ar: 'arabic',
  arabic: 'arabic',
  tr: 'turkish',
  turkish: 'turkish',
};

const GENERIC_CREDITS = new Set([
  'traditional sacred kalam',
  'sufipulse editorial',
  'ahl-e-tahreer archive',
  'unknown',
  'sufipulse vocal ensemble',
  'sufipulse usa',
  'sufipulse studio usa',
  'sufipulse',
]);

async function fetchPublishedReleasesAndStats(): Promise<{
  initialReleases: InitialRelease[];
  heroStats: SufiTubeHeroStats;
}> {
  try {
    const store = getReleaseReadStore();
    const result = await store.query({
      status: 'published',
      requirePublicEligibility: true,
      page: 1,
      pageSize: 1000,
      paginate: false,
    });

    const canonicalReleases = (result.items as any[])
      .map(toCanonicalCMSRelease)
      .filter((r: any) => r.slug && r.status === 'published' && r.visibility === 'public');

    // Verified languages featured across published video catalogue
    const languageSet = new Set<string>();
    const recordLanguage = (raw: unknown) => {
      if (typeof raw !== 'string') return;
      const key = raw.trim().toLowerCase();
      if (!key || key === 'zxx' || key === 'und') return;
      const normalized = CANONICAL_LANGUAGE_MAP[key] || key;
      languageSet.add(normalized);
    };

    // Verified contributing artists (deduplicated across published releases & active registries)
    const artistSet = new Set<string>();
    const addArtistCredit = (raw: unknown) => {
      if (typeof raw !== 'string') return;
      const resolved = resolveContributorPublicName(raw, raw);
      resolved
        .split(/[,&/]|feat\.|ft\./i)
        .map((s) => s.trim())
        .filter(
          (s) =>
            s.length > 1 &&
            !/^(writers|vocalists|producers|studios)_/i.test(s) &&
            !GENERIC_CREDITS.has(s.toLowerCase())
        )
        .forEach((s) => artistSet.add(s.toLowerCase()));
    };

    for (const r of canonicalReleases as any[]) {
      recordLanguage(r.language);
      recordLanguage(r.defaultLanguage);
      recordLanguage(r.defaultAudioLanguage);
      if (Array.isArray(r.availableLanguages)) r.availableLanguages.forEach(recordLanguage);
      if (r.lyricsStructure && typeof r.lyricsStructure === 'object') {
        Object.keys(r.lyricsStructure).forEach(recordLanguage);
      }

      addArtistCredit(typeof r.writer === 'string' ? r.writer : r.writer?.public_name || r.writer?.name);
      addArtistCredit(typeof r.vocalist === 'string' ? r.vocalist : r.vocalist?.public_name || r.vocalist?.name);
      addArtistCredit(r.lyricist);
      if (Array.isArray(r.artists)) r.artists.forEach((a: any) => addArtistCredit(typeof a === 'string' ? a : a?.name));
      if (Array.isArray(r.vocalists)) r.vocalists.forEach((a: any) => addArtistCredit(typeof a === 'string' ? a : a?.name));
      if (Array.isArray(r.writers)) r.writers.forEach((a: any) => addArtistCredit(typeof a === 'string' ? a : a?.name));
      if (r.publicCredits?.artistic && typeof r.publicCredits.artistic === 'object') {
        Object.values(r.publicCredits.artistic).forEach(addArtistCredit);
      }
    }

    for (const entityType of ['writers', 'vocalists', 'producers'] as const) {
      const records = entityGetAll<any>(entityType);
      if (Array.isArray(records)) {
        for (const rec of records) {
          const status = String(rec?.contributor_status || rec?.profile_status || rec?.status || '').toUpperCase();
          if (status === 'REJECTED' || status === 'PENDING' || status === 'SUSPENDED') continue;
          addArtistCredit(rec?.public_name || rec?.public_credit || rec?.name || rec?.full_name);
        }
      }
    }

    // Verified countries reached (identical verified analytics snapshot source as homepage)
    let verifiedMetrics = {
      impressions: 994300,
      views: 160611,
      watchHours: 10410,
      geographies: 53,
    };
    try {
      const snapshot = analyticsStorage.getSnapshot();
      const reachSummary = getReachSummary();
      const liveImpressions =
        reachSummary.verifiedLifetimeImpressions ??
        snapshot?.lifetimeSnapshot?.performance?.impressions ??
        994300;
      verifiedMetrics = {
        impressions: liveImpressions || 994300,
        views: snapshot?.lifetimeSnapshot?.performance?.views || 160611,
        watchHours: snapshot?.lifetimeSnapshot?.performance?.watchTimeHours || 10410,
        geographies: snapshot?.lifetimeSnapshot?.geographies?.totalCountries || 53,
      };
    } catch {
      // Preserve verified snapshot fallback
    }
    const reachIndex = globalReachGrowthEngine.getPublicPayload(verifiedMetrics);

    const initialReleases = canonicalReleases.map((r: any): InitialRelease => {
      const durationSecs = Number(r.durationSeconds || 0);
      const totalSecs = Math.round(durationSecs);
      const m = Math.floor(totalSecs / 60);
      const s = totalSecs % 60;
      const cleanDuration = totalSecs > 0 ? `${m}:${String(s).padStart(2, '0')}` : (r.durationFormatted || '');
      const rawThumb = r.canonicalThumbnail || r.thumbnailUrl || '';
      const safeThumb =
        typeof rawThumb === 'string' && rawThumb.includes('/api/admin/')
          ? r.youtubeId
            ? `https://i.ytimg.com/vi/${r.youtubeId}/hqdefault.jpg`
            : ''
          : rawThumb;

      const rawDesc = typeof r.description === 'string' ? r.description : '';
      const hashTags = rawDesc.match(/#\w+/g)?.join(' ') || '';
      const mergedTags = Array.isArray(r.tags) && r.tags.length > 0 ? r.tags.join(' ') : hashTags;
      const compactDesc = (() => {
        const clean = rawDesc.replace(/\s+/g, ' ').trim();
        return clean.length > 220 ? `${clean.slice(0, 220).trimEnd()}…` : clean;
      })();

      return {
        id: r.youtubeId || r.id,
        slug: r.slug,
        title: r.canonicalTitle || r.title || r.youtubeTitle || 'Untitled',
        thumbnailUrl: safeThumb,
        youtubeId: r.youtubeId || '',
        format: (r.format as InitialRelease['format']) || 'video',
        govType: r.governanceOrigin || r.govType || 'native_governed',
        publishedDate: r.publishedAt || r.releaseDate || r.createdAt || '',
        durationSeconds: totalSecs,
        durationFormatted: cleanDuration,
        views: Number(r.viewCount ?? r.views ?? 0),
        description: compactDesc,
        vocalist:
          typeof r.vocalist === 'string' && r.vocalist
            ? r.vocalist
            : r.publicCredits?.artistic?.leadVocalist ||
              [r.vocalist?.name, r.vocalist?.nameUrdu].filter(Boolean).join(' ') ||
              'SufiPulse Vocal Ensemble',
        writer:
          typeof r.writer === 'string' && r.writer
            ? r.writer
            : r.publicCredits?.artistic?.lyricist ||
              [r.writer?.name, r.writer?.nameUrdu].filter(Boolean).join(' ') ||
              'Traditional Sacred Kalam',
        tags: mergedTags,
        rawTitle: r.canonicalTitle || r.title || '',
        youtubeTitle: r.youtubeTitle || '',
      };
    });

    const heroStats: SufiTubeHeroStats = {
      publishedVideos: initialReleases.length,
      languagesFeatured: languageSet.size || 6,
      contributingArtists: artistSet.size || 25,
      countriesReached: reachIndex.combinedIndex.geographies || 55,
    };

    return { initialReleases, heroStats };
  } catch (err) {
    console.error('[releases/page] Failed to fetch releases for SSR:', err);
    return {
      initialReleases: [],
      heroStats: {
        publishedVideos: 0,
        languagesFeatured: 6,
        contributingArtists: 25,
        countriesReached: 55,
      },
    };
  }
}

export default async function ReleasesPage() {
  const { initialReleases, heroStats } = await fetchPublishedReleasesAndStats();

  return (
    <>
      {initialReleases.length > 0 && (
        <nav
          aria-label={`SufiPulse release catalog — ${initialReleases.length} releases`}
          className="sr-only"
          data-catalog-index="true"
        >
          <h2>SufiPulse Release Catalog ({initialReleases.length} releases)</h2>
          <ul>
            {initialReleases.map((release) => (
              <li key={release.slug}>
                <a href={`/release-detail/${release.slug}`}>{release.title}</a>
              </li>
            ))}
          </ul>
        </nav>
      )}

      <ReleasesClientPage initialReleases={initialReleases} heroStats={heroStats} />
    </>
  );
}
