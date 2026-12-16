/**
 * lib/studio-client-fetch-cache.ts
 *
 * SufiPulse Studio — Phases SC01 (BUG-06) & SC10:
 * Client-Side In-Flight GET Deduplication & Standardized Waveform Cache (`buckets=360`).
 *
 * Eliminates duplicate concurrent API requests on mount and prevents triple FFmpeg
 * Master WAV waveform decodes across Audio, Vocal Sync, and Precision Cutting views.
 */

export const STANDARD_STUDIO_WAVEFORM_BUCKETS = 360;

type CacheEntry<T = any> = {
  value: T;
  expiresAt: number;
};

const inFlightGets = new Map<string, Promise<any>>();
const shortTtlCache = new Map<string, CacheEntry>();
const waveformMemoryCache = new Map<string, any>();

/**
 * Deduplicates concurrent GET JSON requests to the exact same URL and optionally
 * caches the parsed payload for `ttlMs` (default 1,500ms) so sibling Studio panels
 * mounting simultaneously share one network round-trip.
 */
export async function fetchStudioJsonDeduplicated<T = any>(
  url: string,
  options?: {
    ttlMs?: number;
    forceRefresh?: boolean;
  }
): Promise<T> {
  const ttlMs = options?.ttlMs ?? 1500;
  const now = Date.now();

  if (!options?.forceRefresh && ttlMs > 0) {
    const cached = shortTtlCache.get(url);
    if (cached && cached.expiresAt > now) {
      return cached.value as T;
    }
  }

  const existing = inFlightGets.get(url);
  if (existing && !options?.forceRefresh) {
    return existing as Promise<T>;
  }

  const req = fetch(url, { cache: 'no-store' })
    .then(async (res) => {
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        const err: any = new Error(json?.error || `Request failed (${res.status})`);
        err.status = res.status;
        err.payload = json;
        throw err;
      }
      if (ttlMs > 0) {
        shortTtlCache.set(url, { value: json, expiresAt: Date.now() + ttlMs });
      }
      return json as T;
    })
    .finally(() => {
      inFlightGets.delete(url);
    });

  inFlightGets.set(url, req);
  return req;
}

/**
 * Fetches and caches a decoded PCM waveform envelope keyed by `(draftId, target, revisionOrSha, buckets=360)`
 * so Master WAV is decoded once per audio revision across all Studio stages.
 */
export async function fetchStudioWaveformCached<T = any>(params: {
  draftId: string;
  target?: string; // 'master' | variantId
  revisionKey?: string | number | null;
  buckets?: number;
  forceRefresh?: boolean;
}): Promise<T> {
  const target = params.target || 'master';
  const buckets = params.buckets || STANDARD_STUDIO_WAVEFORM_BUCKETS;
  const revKey = String(params.revisionKey ?? 'latest');
  const cacheKey = `${params.draftId}::${target}::${revKey}::${buckets}`;

  if (!params.forceRefresh && waveformMemoryCache.has(cacheKey)) {
    return waveformMemoryCache.get(cacheKey) as T;
  }

  const qs = new URLSearchParams({
    target,
    buckets: String(buckets),
  });
  const url = `/api/admin/pipeline/drafts/${encodeURIComponent(params.draftId)}/waveform?${qs.toString()}`;
  const data = await fetchStudioJsonDeduplicated<T>(url, {
    ttlMs: 30_000,
    forceRefresh: params.forceRefresh,
  });
  waveformMemoryCache.set(cacheKey, data);
  return data;
}

export function invalidateStudioClientCache(draftId?: string): void {
  shortTtlCache.clear();
  if (!draftId) {
    waveformMemoryCache.clear();
    return;
  }
  for (const k of Array.from(waveformMemoryCache.keys())) {
    if (k.startsWith(`${draftId}::`)) {
      waveformMemoryCache.delete(k);
    }
  }
}
