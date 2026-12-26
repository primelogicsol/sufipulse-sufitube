import 'server-only';
import { getReleaseStorageBackend, getReleaseReadStore } from '@/server/storage/release-read-backend';
import { toCanonicalCMSRelease, toPublicPremiereRelease, type PublicPremiereRelease } from '@/server/storage/release-dto';
import { hasActiveGlobalDistribution, type CMSRelease } from '@/lib/cms-storage';
import { cmsServerStorage } from '@/lib/cms-storage-server';
import type { loadCatalogue } from '@/server/home-wave';

async function loadAllCanonicalReleases(): Promise<CMSRelease[]> {
  const backend = getReleaseStorageBackend();
  if (backend === 'postgres') {
    const store = getReleaseReadStore();
    const result = await store.query({ paginate: false });
    return result.items.map(toCanonicalCMSRelease);
  }
  return cmsServerStorage.getAllReleases();
}

export async function getPremieres() {
  const allReleases = await loadAllCanonicalReleases();

  const now = new Date().getTime();
  const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

  const eligibleReleases = allReleases.filter(r => {
    if (r.status !== 'published') return false;
    if (r.visibility !== 'public') return false;
    if (r.premiereVisibility !== 'public') return false;
    // Allow a canonical release to configure SufiWave Audio Premieres independently
    // without prematurely appearing in SufiTube Video Premieres until video premiere is enabled.
    if (r.premiereEnabled === false) return false;

    const lifecycle = r.releaseLifecycle || '';
    const scheduledRaw = !r.premiereDateTba ? (r.officialReleaseAt || r.premiereDate) : undefined;
    const scheduledMs = scheduledRaw ? new Date(scheduledRaw).getTime() : NaN;
    const isPastScheduledDate = Number.isFinite(scheduledMs) && scheduledMs <= now;

    if (lifecycle === 'released' || isPastScheduledDate) {
      // Past-due premieres are only shown in the 30-day "recently premiered" window if actually released with video; never as "Coming Soon"
      if (Number.isFinite(scheduledMs) && Boolean(r.youtubeId || r.youtubeUrl)) {
        const age = now - scheduledMs;
        if (age < 0 || age > THIRTY_DAYS_MS) {
          return false;
        }
      } else {
        return false;
      }
    } else if (!['upcoming', 'teaser_live', 'premiere_scheduled'].includes(lifecycle)) {
      return false;
    }
    return true;
  }).map(r => {
    const scheduledRaw = !r.premiereDateTba ? (r.officialReleaseAt || r.premiereDate) : undefined;
    const scheduledMs = scheduledRaw ? new Date(scheduledRaw).getTime() : NaN;
    if (Number.isFinite(scheduledMs) && scheduledMs <= now) {
      return {
        ...r,
        premiereStatus: 'completed' as const,
        releaseLifecycle: 'released' as const,
      };
    }
    return r;
  });

  let featured: CMSRelease | null = null;
  let upcoming: CMSRelease[] = [];

  const explicitFeatured = eligibleReleases.find(r => r.isFeaturedPremiere);
  if (explicitFeatured) {
    featured = explicitFeatured;
  } else {
    const withLiveTeaser = eligibleReleases.filter(r =>
      r.preReleaseAssets?.some(a => a.type === 'premium_teaser' && a.status === 'live')
    );
    if (withLiveTeaser.length > 0) {
      featured = withLiveTeaser.sort((a, b) => {
        const aDate = a.officialReleaseAt ? new Date(a.officialReleaseAt).getTime() : Infinity;
        const bDate = b.officialReleaseAt ? new Date(b.officialReleaseAt).getTime() : Infinity;
        return aDate - bDate;
      })[0];
    } else {
      featured = eligibleReleases.sort((a, b) => {
        const aDate = a.officialReleaseAt ? new Date(a.officialReleaseAt).getTime() : Infinity;
        const bDate = b.officialReleaseAt ? new Date(b.officialReleaseAt).getTime() : Infinity;
        return aDate - bDate;
      })[0] || null;
    }
  }

  if (featured) {
    upcoming = eligibleReleases.filter(r => r.id !== featured!.id);
  } else {
    upcoming = [...eligibleReleases];
  }

  upcoming.sort((a, b) => {
    const aOfficial = a.officialReleaseAt ? new Date(a.officialReleaseAt).getTime() : Infinity;
    const bOfficial = b.officialReleaseAt ? new Date(b.officialReleaseAt).getTime() : Infinity;
    if (aOfficial !== bOfficial) return aOfficial - bOfficial;

    const aAnnounced = a.premiereAnnouncedAt ? new Date(a.premiereAnnouncedAt).getTime() : Infinity;
    const bAnnounced = b.premiereAnnouncedAt ? new Date(b.premiereAnnouncedAt).getTime() : Infinity;
    if (aAnnounced !== bAnnounced) return aAnnounced - bAnnounced;

    const aCreated = a.createdAt ? new Date(a.createdAt).getTime() : Infinity;
    const bCreated = b.createdAt ? new Date(b.createdAt).getTime() : Infinity;
    return aCreated - bCreated;
  });

  return {
    featured: featured ? toPublicPremiereRelease(featured) : null,
    upcoming: upcoming.map(toPublicPremiereRelease)
  };
}


export async function getAudioDistributionPremieres(): Promise<PublicPremiereRelease[]> {
  const allReleases = await loadAllCanonicalReleases();
  const now = Date.now();
  const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

  const eligible = allReleases.filter((r) => {
    if (r.status !== 'published') return false;
    if (r.visibility !== 'public') return false;
    if (!hasActiveGlobalDistribution(r.globalDistribution)) return false;
    if (r.globalDistribution?.audioPremiereEnabled === false) return false;

    const rawAt = r.globalDistribution?.globalReleaseAt;
    if (rawAt) {
      const ts = new Date(rawAt).getTime();
      if (Number.isFinite(ts) && ts <= now && now - ts > THIRTY_DAYS_MS) {
        return false;
      }
    }
    return true;
  });

  eligible.sort((a, b) => {
    const aTime = a.globalDistribution?.globalReleaseAt
      ? new Date(a.globalDistribution.globalReleaseAt).getTime()
      : Infinity;
    const bTime = b.globalDistribution?.globalReleaseAt
      ? new Date(b.globalDistribution.globalReleaseAt).getTime()
      : Infinity;
    if (aTime !== bTime) return aTime - bTime;
    return String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
  });

  return eligible.map(toPublicPremiereRelease);
}

export function getActivePremieres(result: Awaited<ReturnType<typeof getPremieres>>) {
  return [result.featured, ...result.upcoming].filter(
    (release): release is NonNullable<typeof release> =>
      !!release && release.premiereStatus !== 'completed' && release.releaseLifecycle !== 'released'
  );
}

export function getAudioFirstListens(active: ReturnType<typeof getActivePremieres>, catalogue: Awaited<ReturnType<typeof loadCatalogue>> | null) {
  const ids = new Set(active.map(release => release.id));
  return (catalogue || []).filter(track => ids.has(track.releaseId));
}
export type PublicPremiereGalleryItem = { id: string; title: string; detail: string };
export type PublicPremiereCategory = { items: PublicPremiereGalleryItem[]; channelTag: string; status: string };
export type PublicPremiereGallery = { video: PublicPremiereCategory; audio: PublicPremiereCategory; radio: PublicPremiereCategory; totalAnnounced: number };

// Public radio publication is not enabled. The programme store currently contains only private drafts.
// Future approved broadcast announcements must enter through this shared public-read adapter.
export async function getPublicRadioPremieres(): Promise<PublicPremiereGalleryItem[]> {
  return [];
}

export function buildPublicPremiereGallery(
  result: Awaited<ReturnType<typeof getPremieres>> | null,
  catalogue: Awaited<ReturnType<typeof loadCatalogue>> | null,
  radioItems: PublicPremiereGalleryItem[],
  audioDistributionPremieres: PublicPremiereRelease[] = [],
): PublicPremiereGallery {
  const active = result ? getActivePremieres(result) : [];
  const all = result ? [result.featured, ...result.upcoming].filter((r): r is NonNullable<typeof r> => !!r) : [];
  const activeIds = new Set(active.map(r => r.id));
  const recent = all.filter(r => !activeIds.has(r.id)).sort((a,b) =>
    (Date.parse(b.officialReleaseAt || b.premiereDate || '') || 0) - (Date.parse(a.officialReleaseAt || a.premiereDate || '') || 0));
  const audio = getAudioFirstListens(active, catalogue);
  const now = Date.now();
  const upcomingAudioReleases = audioDistributionPremieres.filter((r) => {
    const ts = r.globalDistribution?.globalReleaseAt
      ? new Date(r.globalDistribution.globalReleaseAt).getTime()
      : Infinity;
    return !Number.isFinite(ts) || ts > now;
  });
  const count = (n: number, singular: string, plural: string) => n + ' ' + (n === 1 ? singular : plural);
  const videoStatus = [
    active.length ? count(active.length, 'announced premiere', 'announced premieres') : '',
    recent.length ? count(recent.length, 'recent premiere', 'recent premieres') : '',
  ].filter(Boolean).join(' / ');

  const audioStatusParts = [
    upcomingAudioReleases.length
      ? count(upcomingAudioReleases.length, 'upcoming release', 'upcoming releases')
      : '',
    audio.length
      ? count(audio.length, 'authorized first listen', 'authorized first listens')
      : '',
  ].filter(Boolean);

  const seenAudioIds = new Set<string>();
  const audioGalleryItems: PublicPremiereGalleryItem[] = [];
  for (const r of upcomingAudioReleases) {
    seenAudioIds.add(r.id);
    audioGalleryItems.push({
      id: r.id,
      title: r.canonicalTitle || r.title,
      detail: 'Upcoming global audio release',
    });
  }
  for (const r of audio) {
    if (!seenAudioIds.has(r.releaseId)) {
      audioGalleryItems.push({
        id: r.releaseId,
        title: r.title,
        detail: 'Authorized first listen',
      });
    }
  }

  return {
    video: {
      items: [...active, ...recent].map(r => ({
        id: r.id, title: r.title,
        detail: !activeIds.has(r.id) ? 'Recently premiered' : r.premiereStatus === 'live' ? 'Live premiere' : 'Announced premiere',
      })),
      channelTag: active.length ? count(active.length, 'Active', 'Active') : recent.length ? count(recent.length, 'Recent', 'Recent') : 'Visual Screenings',
      status: !result ? 'Premiere information temporarily unavailable.' : videoStatus || 'Upcoming visual premieres will appear here.',
    },
    audio: {
      items: audioGalleryItems,
      channelTag: upcomingAudioReleases.length
        ? count(upcomingAudioReleases.length, 'Upcoming', 'Upcoming')
        : audio.length
          ? count(audio.length, 'First Listen', 'First Listens')
          : 'First-Listen Audio',
      status:
        !result && catalogue === null && audioDistributionPremieres.length === 0
          ? 'First-listen information temporarily unavailable.'
          : audioStatusParts.length > 0
            ? audioStatusParts.join(' / ')
            : 'The next first-listen experience will be announced here.',
    },
    radio: {
      items: radioItems,
      channelTag: radioItems.length ? count(radioItems.length, 'Broadcast', 'Broadcasts') : 'Pre-Launch',
      status: radioItems.length ? count(radioItems.length, 'announced broadcast', 'announced broadcasts') : 'Broadcast premieres will appear here once public launch begins.',
    },
    totalAnnounced: active.length + audioGalleryItems.length + radioItems.length,
  };
}
