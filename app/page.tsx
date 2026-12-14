import { GlobalConsumptionSection } from '@/app/components/releases/VerifiedConsumption';
import type { Metadata } from 'next';
import { loadCatalogue } from '@/server/home-wave';
import { getPremieres, buildPublicPremiereGallery, getPublicRadioPremieres } from '@/server/public-premieres';
import { ListeningRoom } from './components/home/ListeningRoom';
import { RadioFeature } from './components/home/RadioFeature';
import { Layout } from './components/layout/Layout';
import { literaryArticles } from './data/literary-articles';
import { getBestReleaseDate, resolveFlagshipRelease, resolveRegistryHighlights, resolveRecentRegistryEntries } from '@/lib/release-utils';
import { cmsServerStorage } from '@/lib/cms-storage-server';
import { entityGetAll, resolveContributorPublicName } from '@/lib/entity-storage-server';

// Home components
import { HeroSection } from './components/home/HeroSection';
import { GovernanceSection } from './components/home/GovernanceSection';
import { ArchitectureSection } from './components/home/ArchitectureSection';
import { PipelineSection } from './components/home/PipelineSection';
import { RegistrySection } from './components/home/RegistrySection';
import { ArticlesSection } from './components/home/ArticlesSection';
import { NetworkSection } from './components/home/NetworkSection';
import { KnowledgeSection } from './components/home/KnowledgeSection';
import { FlagshipSpotlight } from './components/releases/FlagshipSpotlight';
import { PremiereRoomHomeSection } from './components/home/PremiereRoomHomeSection';
import { PlatformDiscovery } from './components/home/PlatformDiscovery';
import { HomeMusicDiscoveryStrip } from './components/home/HomeMusicDiscoveryStrip';
import { HomeGlobalReachSection } from './components/home/HomeGlobalReachSection';
import { globalReachGrowthEngine } from '@/lib/global-reach-growth-engine';
import { analyticsStorage } from '@/lib/analytics-storage';
import { youtubeAnalyticsService } from '@/lib/youtube-analytics-service';
import { getReachSummary, syncYouTubeReachReports } from '@/lib/youtube-reach-reports';

const BG_ANALYTICS_REFRESH_INTERVAL_MS = 30 * 60 * 1000;
let lastBgAnalyticsRefreshMs = 0;
let bgAnalyticsRefreshInFlight = false;

function triggerBackgroundAnalyticsRefresh() {
  const now = Date.now();
  if (bgAnalyticsRefreshInFlight || now - lastBgAnalyticsRefreshMs < BG_ANALYTICS_REFRESH_INTERVAL_MS) {
    return;
  }
  bgAnalyticsRefreshInFlight = true;
  lastBgAnalyticsRefreshMs = now;
  Promise.allSettled([
    youtubeAnalyticsService.getLifetimeGlobalReachAnalytics(false),
    syncYouTubeReachReports(false),
  ]).finally(() => {
    bgAnalyticsRefreshInFlight = false;
  });
}

function slimText(value: unknown, maxChars = 240): string {
  if (typeof value !== 'string' || !value) return '';
  const clean = value.replace(/\s+/g, ' ').trim();
  return clean.length > maxChars ? `${clean.slice(0, maxChars).trimEnd()}…` : clean;
}

function homeDisplayTitle(value: unknown): string {
  if (typeof value !== 'string' || !value) return '';
  return value.replace(
    /\bPANI GAWAH HAI\s*\|\s*KASHMIR WATER BEARS WITNESS(?:\s*\|\s*Sufi\s*Pulse\s+USA)?/i,
    'PANI GAWAH HAI'
  );
}

export const metadata: Metadata = {
  title: {
    absolute: "SufiPulse (Sufi Pulse) — Official Website | SufiPulse USA & SufiTube Sacred Music",
  },
  description:
    "SufiPulse.com is the official website of SufiPulse (Sufi Pulse), SufiPulse USA, SufiPulse Studio USA, and SufiTube (Sufi Tube). Explore original full-length Sufi music, sacred kalam, mystical poetry, and verified releases.",
  keywords: [
    "SufiPulse",
    "Sufi Pulse",
    "SufiPulse.com",
    "SufiPulse USA",
    "SufiPulse Studio USA",
    "SufiTube",
    "Sufi Tube",
    "SufiPulse official website",
    "Sufi Pulse music",
  ],
  alternates: {
    canonical: "https://sufipulse.com",
  },
  openGraph: {
    title: "SufiPulse (Sufi Pulse) — Official Website | SufiPulse USA & SufiTube",
    description:
      "Official home of SufiPulse (Sufi Pulse), SufiPulse USA, SufiPulse Studio USA, and SufiTube (Sufi Tube) — original full-length Sufi music, sacred kalam, and mystical poetry.",
    url: "https://sufipulse.com",
    siteName: "SufiPulse",
    images: [
      {
        url: "/banner1.png",
        width: 1672,
        height: 941,
        alt: "SufiPulse Studio — Sacred Music & Recording Sessions",
      },
    ],
  },
};

// Dynamic rendering ensures CMS publish/unpublish/visibility changes reflect immediately on `/`
export const dynamic = 'force-dynamic';
export const revalidate = 0;

export default async function Home() {
  // 1. Strictly published + public CMS releases only
  const rawReleases = cmsServerStorage.getPublicReleases().filter(
    (r) => r.status === 'published' && (r.visibility || 'public') === 'public'
  );
  const writers = entityGetAll('writers');
  const partnerships = entityGetAll('partnerships');

  let verifiedMetrics = {
    impressions: 994300,
    views: 160611,
    watchHours: 10410,
    geographies: 53,
  };
  try {
    // Read persisted verified snapshots synchronously (< 1ms) so homepage HTML never blocks on external Google APIs.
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
    // Refresh YouTube Analytics asynchronously in the background (stale-while-revalidate).
    triggerBackgroundAnalyticsRefresh();
  } catch {
    // Preserve verified snapshot fallback if analytics storage is temporarily unavailable
  }
  const reachIndex = globalReachGrowthEngine.getPublicPayload(verifiedMetrics);

  // Deduplicated active writers across approved Kalam Writers registry, Ahl-e-Tahreer Literary Journal, and published CMS release credits
  const GENERIC_WRITER_CREDITS = new Set([
    'traditional sacred kalam',
    'sufipulse editorial',
    'ahl-e-tahreer archive',
    'unknown',
  ]);
  const activeWriterNames = new Set<string>();
  const addWriterCredit = (raw: unknown) => {
    if (typeof raw !== 'string') return;
    raw
      .split(/[,&/]|feat\.|ft\./i)
      .map((s) => s.trim())
      .filter((s) => s.length > 1 && !s.startsWith('writers_') && !GENERIC_WRITER_CREDITS.has(s.toLowerCase()))
      .forEach((s) => activeWriterNames.add(s.toLowerCase()));
  };

  if (Array.isArray(writers)) {
    for (const w of writers as any[]) {
      if (w?.contributor_status === 'REJECTED' || w?.profile_status === 'rejected') continue;
      addWriterCredit(w?.public_name || w?.public_credit || w?.name || w?.full_name);
    }
  }
  for (const article of literaryArticles) {
    addWriterCredit(article.author_name);
  }
  for (const r of rawReleases as any[]) {
    const rawWriter = typeof r?.writer === 'string'
      ? resolveContributorPublicName(r.writer, r.writer)
      : (r?.writer?.public_name || r?.writer?.name || '');
    addWriterCredit(rawWriter);
  }

  const kpiStats = {
    releases: Array.isArray(rawReleases) ? rawReleases.length : 0,
    writers: activeWriterNames.size,
    institutions: Array.isArray(partnerships) && partnerships.length > 0 ? partnerships.length : 4,
    globalReachImpressions: reachIndex.combinedIndex.impressions,
    countriesCount: reachIndex.combinedIndex.geographies,
  };

  const safeRawReleases = Array.isArray(rawReleases) ? rawReleases : [];

  // 2. Data Partitioning
  const rawFlagship = resolveFlagshipRelease(safeRawReleases);
  const rawViews = rawFlagship?.viewCount || rawFlagship?.views || rawFlagship?.youtubeDetails?.viewCount || rawFlagship?.youtube_details?.viewCount || rawFlagship?.statistics?.viewCount;
  const parsedViews = Number(rawViews);
  const finalViewCount = (!isNaN(parsedViews) && parsedViews > 0) ? parsedViews : undefined;

  const flagshipRelease = rawFlagship ? {
    id: rawFlagship.id,
    slug: rawFlagship.slug || rawFlagship.youtubeId || rawFlagship.id,
    title: homeDisplayTitle(rawFlagship.title),
    canonicalTitle: homeDisplayTitle(rawFlagship.canonicalTitle || rawFlagship.title),
    youtubeId: rawFlagship.youtubeId || rawFlagship.youtube_video_id || rawFlagship.videoId || '',
    canonicalThumbnail: rawFlagship.canonicalThumbnail,
    thumbnailUrl: rawFlagship.thumbnailUrl || rawFlagship.thumbnail,
    durationSeconds: rawFlagship.durationSeconds,
    durationFormatted: rawFlagship.durationFormatted,
    govType: rawFlagship.governanceOrigin || rawFlagship.govType,
    publishedDate: rawFlagship.publishedAt || rawFlagship.releaseDate || rawFlagship.createdAt,
    format: rawFlagship.format,
    description: slimText(rawFlagship.description, 260),
    writer: resolveContributorPublicName(rawFlagship.writer, rawFlagship.writer),
    viewCount: finalViewCount
  } : null;

  const registryHighlights = resolveRegistryHighlights(safeRawReleases, 5);
  const recentRegistryEntries = resolveRecentRegistryEntries(safeRawReleases, 8);

  // 3. Featured Articles
  const featuredArticles = literaryArticles
    .filter(a => a.featured)
    .slice(0, 3)
    .map(a => ({
      ...a,
      author_name: a.author_name || 'Ahl-e-Tahreer Archive'
    }));

  // Map to publication format for the RegistrySection
  const toPublication = (r: any) => {
    const videoId = r.youtubeId || r.youtube_video_id || r.videoId || '';
    return {
      id: r.id || videoId,
      type: 'music' as const,
      title: homeDisplayTitle(r.title),
      slug: r.slug || videoId,
      published_at: getBestReleaseDate(r),
      description: slimText(r.description, 220),
      artwork_url: r.thumbnail || r.thumbnail_url || r.thumbnailUrl || (videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : ''),
      youtube_video_id: videoId,
    };
  };

  const featuredReleases = registryHighlights.map(toPublication);
  const recentReleases = recentRegistryEntries.map(toPublication);

  const [catalogue, premiereResult, radioPremieres] = await Promise.all([
    loadCatalogue().catch(() => null),
    getPremieres().catch(() => null),
    getPublicRadioPremieres(),
  ]);
  const premiereGallery = buildPublicPremiereGallery(premiereResult, catalogue, radioPremieres);
  const waveTracks = (catalogue || []).sort((a,b)=>Date.parse(b.published)-Date.parse(a.published)).slice(0,6)
    .map(({slug,title,duration})=>({slug,title:homeDisplayTitle(title),duration}));
  const featured: Record<string,string> = {};
  const publicCredits = new Set(discoveryCredits());
  function discoveryCredits() {
    return safeRawReleases.flatMap((r:any)=>[r.writer,r.producer])
      .map((v:any)=>typeof v==='string'?resolveContributorPublicName(v,v):v?.public_name)
      .filter((name:any)=>typeof name==='string' && name.length>1);
  }
  for (const [href,entity,role] of [['/writers','writers','writer'],['/producers','producers','producer'],['/radio-hosts','radio_hosts','radio_host']]) {
    const profile = entityGetAll<{id:string;public_name?:string;profile_status?:string;contributor_status?:string;visibility?:string}>(entity)
      .find(p=>p.profile_status==='approved_as_'+role && p.contributor_status==='ACTIVE' && !!p.public_name &&
        (p.visibility==='public' || (!p.visibility && publicCredits.has(p.public_name))));
    if (profile?.public_name) featured[href]=profile.public_name;
  }
  const author = featuredArticles.find(a=>a.author_name && a.author_name!=='Ahl-e-Tahreer Archive');
  if (author) featured['/literary-contributors']=author.author_name;

  const discoveryReleases = safeRawReleases.map((r: any) => ({
    waveAvailable: waveTracks.some(track=>track.slug===r.slug),
    id: r.id,
    slug: r.slug || r.youtubeId || r.id,
    title: homeDisplayTitle(r.title),
    canonicalTitle: homeDisplayTitle(r.canonicalTitle || r.title),
    youtubeId: r.youtubeId || r.youtube_video_id || r.videoId || '',
    thumbnailUrl: r.thumbnailUrl || r.thumbnail,
    canonicalThumbnail: r.canonicalThumbnail,
    durationFormatted: r.durationFormatted,
    writer: typeof r.writer === 'string' ? resolveContributorPublicName(r.writer, r.writer) : (r.writer?.name || r.writer?.public_name || ''),
    tags: Array.isArray(r.tags) ? r.tags : [],
    themes: Array.isArray(r.themes) ? r.themes : [],
    description: slimText(r.description, 180),
  }));

  return (
    <Layout>
      <HeroSection kpiStats={kpiStats} />
      
      <PlatformDiscovery />
      <HomeMusicDiscoveryStrip releases={discoveryReleases} />

      <FlagshipSpotlight homeRed hideVocalist featuredRelease={flagshipRelease} />

      <ListeningRoom tracks={waveTracks} failed={catalogue===null} />
      <PremiereRoomHomeSection gallery={premiereGallery} />
      <RadioFeature />
      <NetworkSection featured={featured} />
      
      <RegistrySection 
        featuredReleases={featuredReleases} 
        recentReleases={recentReleases} 
        loading={false} 
      />

      <HomeGlobalReachSection reachIndex={reachIndex} />
      <GlobalConsumptionSection />

      <GovernanceSection />
      
      <ArchitectureSection />
      
      <PipelineSection />
      
      <KnowledgeSection />
      
      <ArticlesSection 
        featuredArticles={featuredArticles as any} 
        loading={false} 
      />
    </Layout>
  );
}
