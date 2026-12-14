"use client";
import { ConsumptionCounter, useVerifiedConsumption } from '@/app/components/releases/VerifiedConsumption';
import { YOUTUBE_CANONICAL_PUBLIC_URL } from '@/lib/youtube-identity';
import { PageContainer } from '../../components/layout/PageContainer';
import { FlagshipSpotlight } from '@/app/components/releases/FlagshipSpotlight';
import { Section } from '../../components/layout/Section';
import { PrimaryButton } from '../../components/primitives/PrimaryButton';
import { 
    Music, Filter, Search, Play, Calendar, CalendarDays, AudioLines, Film, Clapperboard, BookOpen, CirclePlay, Globe, Eye, Youtube, Clock, ChevronLeft, 
    ChevronRight, RefreshCw, X, CheckCircle, AlertTriangle, Info, ExternalLink,
    Sparkles, Shield, Radio, ArrowRight, Mic, Feather, Disc3, Layers
} from 'lucide-react';
import { useState, useMemo, useEffect, useRef } from 'react';
import { useAuth } from '@/app/contexts/AuthContext';
import Link from 'next/link';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { buildYouTubeThumbnailCandidates, advanceThumbnailFallback } from '@/lib/youtube-thumbnails';
import GlobalReachStrip from '@/app/components/releases/GlobalReachStrip';
import { getBestReleaseDate, sortReleases, cleanDisplayTitle, getCanonicalTitle, getYoutubeTitle } from '@/lib/release-utils';
import { canAccessAdmin } from '@/app/lib/role-access';
import { StudioGovernancePanel } from '../../components/studio/StudioLayoutComponents';
import { CountUp } from '../../components/ui/CountUp';
import { PlatformCalligraphicSignature, PlatformHeartbeatStyles } from '../../components/ui/PlatformCalligraphicSignature';
import { HeroContributorInvite } from '../../components/home/HeroContributorInvite';

export interface SufiTubeHeroStats {
    publishedVideos: number;
    languagesFeatured: number;
    contributingArtists: number;
    countriesReached: number;
}

type FilterType = 'all' | 'native_governed' | 'legacy_registry';
type FormatFilter = 'all' | 'video' | 'audio' | 'short' | 'live' | 'playlist';
type DurationFilter = 'default' | 'all' | 'short' | 'standard' | 'long';
type SortOrder = 'default' | 'newest' | 'oldest' | 'popular';

/** Minimal shape of a server-injected release, sufficient to initialize the client state. */
export interface InitialRelease {
    id: string;
    slug: string;
    title: string;
    thumbnailUrl: string;
    youtubeId: string;
    format: 'video' | 'audio' | 'short' | 'live' | 'playlist';
    govType: string;
    publishedDate: string;
    durationSeconds: number;
    durationFormatted: string;
    views: number;
    description: string;
    vocalist: string;
    writer: string;
    tags: string;
    rawTitle?: string;
    youtubeTitle?: string;
}


const ITEMS_PER_PAGE = 12;

interface YouTubeRelease {
    id: string;
    title: string;
    slug: string;
    description: string;
    thumbnailUrl: string;
    publishedDate: string;
    durationSeconds: number;
    durationFormatted: string;
    views: number;
    source: string;
    format: 'video' | 'audio' | 'short' | 'live' | 'playlist';
    govType: string;
    // Expanded fields for search and creative chain
    vocalist: string;
    writer: string;
    tags: string;
    youtubeId: string;
    rawTitle?: string;
    youtubeTitle?: string;
}

interface SyncResult {
    message?: string;
    newCount: number;
    updatedCount: number;
    skippedCount: number;
    errorCount: number;
    checkedCount: number;
    registryCount?: number;
    isFallback?: boolean;
    diagnostic?: {
        youtubeId: string;
        title: string;
        publishedAt: string;
        candidateForImport: boolean;
        importAction: string;
        importReason: string;
        existsInDb: boolean;
        publicVisibleAfterSync: boolean;
        reasonHiddenAfterSync: string;
        dbRecordId?: string;
        dbErrorMessage?: string;
        format?: string;
        durationSeconds?: number;
        visibleUnderCurrentFilters?: boolean;
        activeFilters?: string[];
    };
    details?: {
        lookbackDays: number;
        serverInfo?: {
            dataFile: string;
        };
    };
}

function SyncResultModal({ 
    open, 
    onClose, 
    result, 
    error,
    onRefresh,
    onClearFilters
}: { 
    open: boolean; 
    onClose: () => void; 
    result: SyncResult | null; 
    error: string | null;
    onRefresh: () => void;
    onClearFilters?: () => void;
}) {
    if (!open) return null;

    return (
        <div className="fixed inset-0 z-[var(--z-modal)] flex items-center justify-center p-4">
            <div 
                className="absolute inset-0 bg-[var(--color-midnight)]/80 backdrop-blur-sm transition-opacity"
                onClick={onClose}
            />
            
            <div className="relative w-full max-w-2xl bg-[var(--color-slate)] border border-white/10 rounded-3xl shadow-2xl overflow-hidden animate-fade-in">
                {/* Header */}
                <div className="flex items-center justify-between p-6 border-b border-white/5 bg-[var(--color-midnight)]/20">
                    <div className="flex items-center gap-3">
                        <div className={`w-1.5 h-8 rounded-full ${error ? 'bg-red-500' : 'bg-[var(--color-gold)]'}`} />
                        <div>
                            <h2 className="text-xl font-bold text-[var(--color-text-primary)]">
                                {error ? 'Sync Failed' : 'Sync Registry Complete'}
                            </h2>
                            {!error && (
                                <p className="text-xs text-[var(--color-text-tertiary)] uppercase tracking-widest font-medium mt-0.5">
                                    Official YouTube channel synchronized
                                </p>
                            )}
                        </div>
                    </div>
                    <button 
                        onClick={onClose}
                        className="p-2 text-[var(--color-text-tertiary)] hover:text-white transition-colors rounded-full hover:bg-white/5"
                    >
                        <X size={20} />
                    </button>
                </div>

                {/* Content */}
                <div className="p-8 max-h-[70vh] overflow-y-auto custom-scrollbar">
                    {error ? (
                        <div className="flex flex-col items-center py-8 text-center">
                            <div className="w-16 h-16 bg-red-500/10 rounded-full flex items-center justify-center mb-4">
                                <AlertTriangle className="w-8 h-8 text-red-500" />
                            </div>
                            <h3 className="text-lg font-bold text-white mb-2">Something went wrong</h3>
                            <p className="text-[var(--color-text-secondary)] max-w-sm mb-6">
                                {error}
                            </p>
                            <button 
                                onClick={onRefresh}
                                className="px-8 py-3 bg-red-500 text-white rounded-xl font-bold hover:bg-red-600 transition-all flex items-center gap-2"
                            >
                                <RefreshCw className="w-4 h-4" />
                                Try Again
                            </button>
                        </div>
                    ) : result ? (
                        <div className="space-y-8">
                            {/* Summary Chips */}
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                                {[
                                    { label: 'Checked', value: result.checkedCount, color: 'text-blue-400' },
                                    { label: 'New', value: result.newCount, color: 'text-emerald-400' },
                                    { label: 'Updated', value: result.updatedCount, color: 'text-amber-400' },
                                    { label: 'Skipped', value: result.skippedCount, color: 'text-[var(--color-text-tertiary)]' }
                                ].map(chip => (
                                    <div key={chip.label} className="p-3 bg-[var(--color-midnight)]/40 border border-white/5 rounded-2xl text-center">
                                        <p className="text-[10px] text-[var(--color-text-tertiary)] uppercase tracking-tighter font-bold mb-1">{chip.label}</p>
                                        <p className={`text-xl font-black ${chip.color}`}>{chip.value}</p>
                                    </div>
                                ))}
                            </div>

                            {/* Lookback Info */}
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div className="p-4 bg-blue-500/5 border border-blue-500/10 rounded-2xl flex items-start gap-3">
                                    <Info className="w-5 h-5 text-blue-400 shrink-0 mt-0.5" />
                                    <div>
                                        <p className="text-[10px] text-blue-400 uppercase font-black mb-1">Sync window</p>
                                        <p className="text-xs text-blue-100/70 leading-relaxed">
                                            Registry updated from last <strong>{result.details?.lookbackDays || 90} days</strong>.
                                        </p>
                                    </div>
                                </div>
                                <div className="p-4 bg-emerald-500/5 border border-emerald-500/10 rounded-2xl flex items-start gap-3">
                                    <CheckCircle className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                                    <div>
                                        <p className="text-[10px] text-emerald-400 uppercase font-black mb-1">Registry Parity</p>
                                        <p className="text-xs text-emerald-100/70 leading-relaxed">
                                            Total stored releases: <strong>{result.registryCount || 'Calculating...'}</strong>
                                        </p>
                                    </div>
                                </div>
                            </div>

                            {/* Storage Proof (Admin only) */}
                            {result.details?.serverInfo && (
                                <div className="p-4 bg-[var(--color-midnight)]/60 border border-white/5 rounded-2xl">
                                    <div className="flex items-center gap-2 mb-2">
                                        <ExternalLink className="w-3 h-3 text-[var(--color-text-tertiary)]" />
                                        <p className="text-[10px] text-[var(--color-text-tertiary)] uppercase font-black">Storage Proof (Absolute Path)</p>
                                    </div>
                                    <code className="text-[9px] text-zinc-500 break-all font-mono">
                                        {result.details.serverInfo.dataFile}
                                    </code>
                                </div>
                            )}

                            {/* Latest Upload Card */}
                            {result.diagnostic && (
                                <div className="space-y-4">
                                    <h3 className="text-xs font-black text-[var(--color-gold)] uppercase tracking-[0.2em] ml-1">
                                        Latest YouTube Upload
                                    </h3>
                                    
                                    <div className="bg-[var(--color-midnight)]/60 border border-white/5 rounded-2xl p-6 space-y-6">
                                        <div className="flex flex-col gap-2">
                                            <h4 className="text-lg font-bold text-white leading-tight">
                                                {result.diagnostic.title}
                                            </h4>
                                            <div className="flex items-center gap-3 text-[10px] text-[var(--color-text-tertiary)] font-bold uppercase tracking-widest">
                                                <span>Published {new Date(result.diagnostic.publishedAt).toLocaleDateString()}</span>
                                                <span className="text-white/10">•</span>
                                                <span className="flex items-center gap-1">
                                                    ID: {result.diagnostic.youtubeId}
                                                    <a href={`https://youtube.com/watch?v=${result.diagnostic.youtubeId}`} target="_blank" rel="noopener noreferrer" className="hover:text-[var(--color-gold)] transition-colors">
                                                        <ExternalLink className="w-3 h-3" />
                                                    </a>
                                                </span>
                                            </div>
                                        </div>

                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 border-t border-white/5 pt-6">
                                            <div className="space-y-1">
                                                <p className="text-[10px] text-[var(--color-text-tertiary)] uppercase tracking-widest font-bold">Import Status</p>
                                                <div className="flex items-center gap-2">
                                                    <span className={`px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-tighter ${
                                                        result.diagnostic.importAction === 'created' ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20' :
                                                        result.diagnostic.importAction === 'updated' ? 'bg-amber-500/10 text-amber-400 border border-amber-500/20' :
                                                        'bg-zinc-500/10 text-zinc-400 border border-zinc-500/20'
                                                    }`}>
                                                        {result.diagnostic.importAction}
                                                    </span>
                                                    <span className="text-xs text-[var(--color-text-secondary)] font-medium">
                                                        Candidate: {result.diagnostic.candidateForImport ? 'Yes' : 'No'}
                                                    </span>
                                                </div>
                                            </div>

                                            <div className="space-y-1">
                                                <p className="text-[10px] text-[var(--color-text-tertiary)] uppercase tracking-widest font-bold">Registry Status</p>
                                                <div className="flex flex-wrap gap-2">
                                                    {[
                                                        { label: 'In Registry', active: result.diagnostic.existsInDb },
                                                        { label: 'Public Visible', active: result.diagnostic.publicVisibleAfterSync },
                                                        { label: 'UI Filter Pass', active: result.diagnostic.visibleUnderCurrentFilters }
                                                    ].map(status => (
                                                        <div key={status.label} className="flex items-center gap-1 text-[10px] font-bold">
                                                            {status.active ? (
                                                                <CheckCircle className="w-3 h-3 text-emerald-500" />
                                                            ) : (
                                                                <AlertTriangle className="w-3 h-3 text-red-500" />
                                                            )}
                                                            <span className={status.active ? 'text-emerald-500/80' : 'text-red-500/80'}>
                                                                {status.label}
                                                            </span>
                                                        </div>
                                                    ))}
                                                </div>
                                            </div>
                                        </div>

                                        {/* Final Visibility Context */}
                                        <div className={`p-4 rounded-xl border ${
                                            result.diagnostic.publicVisibleAfterSync && result.diagnostic.visibleUnderCurrentFilters
                                                ? 'bg-emerald-500/5 border-emerald-500/10'
                                                : 'bg-amber-500/5 border-amber-500/10'
                                        }`}>
                                            <p className="text-xs font-medium leading-relaxed">
                                                {result.diagnostic.publicVisibleAfterSync && result.diagnostic.visibleUnderCurrentFilters ? (
                                                    <span className="text-emerald-200/70">✓ Latest upload is imported and visible on this page.</span>
                                                ) : !result.diagnostic.publicVisibleAfterSync ? (
                                                    <span className="text-amber-200/70">⚠ Imported successfully, but restricted. Reason: {result.diagnostic.reasonHiddenAfterSync}.</span>
                                                ) : (
                                                    <span className="text-amber-200/70">⚠ Imported successfully, but hidden by active UI filters: {result.diagnostic.activeFilters?.length ? result.diagnostic.activeFilters.join(', ') : 'None'}.</span>
                                                )}
                                            </p>
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>
                    ) : null}
                </div>

                {/* Footer Actions */}
                <div className="p-6 border-t border-white/5 bg-[var(--color-midnight)]/20 flex flex-wrap items-center justify-end gap-3">
                    {result?.diagnostic?.visibleUnderCurrentFilters === false && onClearFilters && (
                        <button 
                            onClick={() => { onClearFilters(); onRefresh(); }}
                            className="px-6 py-2.5 bg-amber-500/10 border border-amber-500/20 text-amber-400 rounded-xl text-xs font-bold hover:bg-amber-500/20 transition-all"
                        >
                            Clear Filters
                        </button>
                    )}
                    {result?.diagnostic?.youtubeId && (
                        <Link 
                            href={`/release-detail/${result.diagnostic.youtubeId}`}
                            className="px-6 py-2.5 bg-white/5 border border-white/10 rounded-xl text-xs font-bold text-white hover:bg-white/10 transition-all"
                            onClick={onClose}
                        >
                            View Release
                        </Link>
                    )}
                    <button 
                        onClick={onRefresh}
                        className="px-6 py-2.5 bg-[var(--color-gold)] text-[var(--color-midnight)] rounded-xl text-xs font-bold hover:bg-[var(--color-gold)]/90 transition-all"
                    >
                        Refresh List
                    </button>
                    <button 
                        onClick={onClose}
                        className="px-6 py-2.5 bg-[var(--color-midnight)] border border-white/10 rounded-xl text-xs font-bold text-zinc-400 hover:text-white transition-all"
                    >
                        Close
                    </button>
                </div>
            </div>
        </div>
    );
}

function formatReleaseMonthYear(dateStr?: string): string {
    if (!dateStr) return '2026';
    const match = dateStr.match(/^(\d{4})-(\d{2})/);
    if (!match) {
        const yearMatch = dateStr.match(/^(\d{4})/);
        return yearMatch ? yearMatch[1] : '2026';
    }
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const monthIdx = parseInt(match[2], 10) - 1;
    if (monthIdx >= 0 && monthIdx < 12) {
        return `${months[monthIdx]} ${match[1]}`;
    }
    return match[1];
}

export default function Releases({
    initialReleases,
    heroStats,
}: {
    initialReleases?: InitialRelease[];
    heroStats?: SufiTubeHeroStats;
}) {
    const { user } = useAuth();
    const {report: consumption} = useVerifiedConsumption();
    const router = useRouter();
    const [isMounted, setIsMounted] = useState(false);
    useEffect(() => {
        setIsMounted(true);
    }, []);
    // Seed from SSR-injected initialReleases when provided — eliminates skeleton on first render.
    // The mount useEffect will re-fetch to get the full paginated/filtered view.
    const [releases, setReleases] = useState<YouTubeRelease[]>(
        initialReleases ? (initialReleases as unknown as YouTubeRelease[]) : []
    );
    const [loading, setLoading] = useState(!initialReleases);
    const [syncing, setSyncing] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [knowledgeData, setKnowledgeData] = useState<any>(null);

    const [syncModalOpen, setSyncModalOpen] = useState(false);
    const [syncResult, setSyncResult] = useState<SyncResult | null>(null);
    const [syncError, setSyncError] = useState<string | null>(null);

    const [filterType, setFilterType] = useState<FilterType>('all');
    const [filterFormat, setFilterFormat] = useState<FormatFilter>('all');
    const [durationFilter, setDurationFilter] = useState<DurationFilter>('long');
    const [yearFilter, setYearFilter] = useState<string>('all');
    const [sortOrder, setSortOrder] = useState<SortOrder>('newest');
    const [searchQuery, setSearchQuery] = useState('');
    const [currentPage, setCurrentPage] = useState(1);
    const [serverTotalPages, setServerTotalPages] = useState(1);
    const [serverCount, setServerCount] = useState(0);
    // Server-returned year facets — covers full filtered catalogue, not just current page
    const [facetYears, setFacetYears] = useState<number[]>([]);

    // Hydrate search (?q= from WebSite SearchAction JSON-LD or ?search=) and pagination (?page=) from URL
    useEffect(() => {
        if (typeof window === 'undefined') return;
        const params = new URLSearchParams(window.location.search);
        const urlQuery = (params.get('q') || params.get('search') || '').trim();
        const urlPage = parseInt(params.get('page') || '1', 10);
        if (urlQuery) {
            setSearchQuery(urlQuery);
            setDurationFilter('all');
        }
        if (!Number.isNaN(urlPage) && urlPage > 1) {
            setCurrentPage(urlPage);
        }
    }, []);




    const formatSeconds = (totalSeconds: number): string => {
        if (!totalSeconds) return '0:00';
        const total = Math.round(totalSeconds);
        const h = Math.floor(total / 3600);
        const m = Math.floor((total % 3600) / 60);
        const s = total % 60;
        if (h > 0) return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
        return `${m}:${s.toString().padStart(2, '0')}`;
    };

    /**
     * Builds the API query URL from filter state and fetches paginated results.
     * ALL filtering, sorting, and pagination happen server-side.
     * Server applies: status → governance → search → format → duration → year → sort → THEN paginate.
     * Count and totalPages reflect the filtered total, not the full registry.
     */
    const fetchVideos = async (
        overrides: {
            filterType?: FilterType;
            filterFormat?: FormatFilter;
            durationFilter?: DurationFilter;
            yearFilter?: string;
            sortOrder?: SortOrder;
            searchQuery?: string;
            page?: number;
        } = {},
        silent = false
    ) => {
        if (!silent) setLoading(true);
        try {
            const ft = overrides.filterType !== undefined ? overrides.filterType : filterType;
            const ff = overrides.filterFormat !== undefined ? overrides.filterFormat : filterFormat;
            const df = overrides.durationFilter !== undefined ? overrides.durationFilter : durationFilter;
            const yf = overrides.yearFilter !== undefined ? overrides.yearFilter : yearFilter;
            const so = overrides.sortOrder !== undefined ? overrides.sortOrder : sortOrder;
            const sq = overrides.searchQuery !== undefined ? overrides.searchQuery : searchQuery;
            const pg = overrides.page !== undefined ? overrides.page : currentPage;

            const params = new URLSearchParams();
            params.set('status', 'published');
            params.set('publicOnly', '1');
            params.set('page', String(pg));
            params.set('pageSize', String(ITEMS_PER_PAGE));

            if (ft && ft !== 'all') params.set('governance', ft);
            if (ff && ff !== 'all') params.set('format', ff);
            if (ff !== 'short' && df && df !== 'all') params.set('duration', df);
            if (yf && yf !== 'all') params.set('year', yf);
            if (so && so !== 'default') params.set('sort', so);
            if (sq && sq.trim()) params.set('search', sq.trim());

            const cmsRes = await fetch(`/api/releases?${params.toString()}`);
            if (!cmsRes.ok) throw new Error('Failed to fetch releases');
            const responseData = await cmsRes.json();

            const cmsData: any[] = Array.isArray(responseData)
                ? responseData
                : (responseData.items || []);

            const mappedData = cmsData.map((r: any) => {
                const source = r.source || 'native';
                const durationSecs = Number(r.durationSeconds || r.youtubeStats?.durationSeconds || 0);
                const rawDuration = r.durationFormatted || r.duration;
                const durationFormatted = (rawDuration && /^\d+:\d{2}$/.test(rawDuration))
                    ? rawDuration
                    : (rawDuration && /^00:\d{2}:\d{2}$/.test(rawDuration) ? rawDuration.slice(3) : formatSeconds(durationSecs));
                const canonicalTitle = r.canonicalTitle || r.title || 'Untitled Release';
                const youtubeTitle = r.youtubeTitle || r.youtubeStats?.title || '';
                const govType = r.governanceOrigin || (r.source === 'native' ? 'native_governed' : (r.govType || 'native_governed'));
                const rawThumb = r.canonicalThumbnail || r.thumbnail || r.thumbnailUrl || '';
                const safeThumb = (typeof rawThumb === 'string' && rawThumb.includes('/api/admin/'))
                    ? (r.youtubeId ? `https://i.ytimg.com/vi/${r.youtubeId}/hqdefault.jpg` : '')
                    : rawThumb;
                return {
                    id: r.youtubeId || r.id,
                    slug: r.slug,
                    title: canonicalTitle,
                    canonicalTitle: canonicalTitle,
                    subtitle: r.subtitle || '',
                    rawTitle: canonicalTitle,
                    youtubeTitle: youtubeTitle,
                    description: r.description || '',
                    thumbnailUrl: safeThumb,
                    publishedAt: r.publishedAt || r.releaseDate || r.createdAt,
                    publishedDate: r.publishedAt || r.releaseDate || r.createdAt,
                    durationSeconds: durationSecs,
                    durationFormatted: durationFormatted,
                    views: Number(r.viewCount ?? r.views ?? 0),
                    source: source,
                    format: r.format || 'video',
                    govType: govType,
                    vocalist: typeof r.vocalist === 'string' && r.vocalist
                        ? r.vocalist
                        : (r.publicCredits?.artistic?.leadVocalist || [r.vocalist?.name, r.vocalist?.nameUrdu].filter(Boolean).join(' ') || 'SufiPulse Vocal Ensemble'),
                    writer: typeof r.writer === 'string' && r.writer
                        ? r.writer
                        : (r.publicCredits?.artistic?.lyricist || [r.writer?.name, r.writer?.nameUrdu].filter(Boolean).join(' ') || 'Traditional Sacred Kalam'),
                    tags: Array.isArray(r.tags) ? r.tags.join(' ') : (r.description?.match(/#\w+/g)?.join(' ') || ''),
                    youtubeId: r.youtubeId || '',
                    lastYoutubeSyncAt: r.lastYoutubeSyncAt
                };
            });

            setReleases(mappedData);

            // Capture server-reported totals and facets from paginated response
            if (!Array.isArray(responseData) && responseData.count !== undefined) {
                setServerTotalPages(responseData.totalPages ?? 1);
                // Use server-computed year facets (full filtered catalogue, not just this page)
                if (Array.isArray(responseData.facets?.years)) {
                    setFacetYears(responseData.facets.years as number[]);
                }
            } else {
                setServerTotalPages(1);
            }

            setError(null);
        } catch (err: any) {
            console.error("Error fetching releases:", err);
            setError(err.message || "Failed to load releases");
        } finally {
            if (!silent) setLoading(false);
        }
    };

    const handleSync = async () => {
        setSyncing(true);
        setSyncError(null);
        try {
            const res = await fetch('/api/releases/import-youtube', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ videoIds: [], lookbackDays: 1000 })
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Sync failed');
            // import-youtube route calls revalidatePath('/releases') — re-fetch via normal GET
            await fetchVideos({}, true);
            setSyncResult(data);
            setSyncModalOpen(true);
        } catch (err: any) {
            console.error("Sync error:", err);
            setSyncError(err.message);
            setSyncModalOpen(true);
        } finally {
            setSyncing(false);
        }
    };

    // Knowledge data — loaded once on mount, independent of release fetching
    useEffect(() => {
        fetch('/api/knowledge')
            .then(res => res.json())
            .then(data => setKnowledgeData(data))
            .catch(err => console.error('Failed to load knowledge data:', err));
    }, []);

    // ── SINGLE consolidated fetch effect ──────────────────────────────────────
    // Replaces three separate effects (initial-load, filter-change, page-change).
    // React 18 automatic batching ensures that filter-change handlers calling
    // both setFilter(x) AND setCurrentPage(1) in the same event cause only one
    // render and therefore only one effect invocation → one fetch.
    //
    // Search changes are debounced 350ms. All other dependency changes are immediate.
    // Initial mount naturally triggers one fetch with the default filter state.
    useEffect(() => {
        const isSearchActive = searchQuery.length > 0;
        const delay = isSearchActive ? 350 : 0;

        const timer = setTimeout(() => {
            fetchVideos(
                { filterType, filterFormat, durationFilter, yearFilter, sortOrder, searchQuery, page: currentPage },
                /* silent = */ loading === false
            );
        }, delay);

        return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [filterType, filterFormat, durationFilter, yearFilter, sortOrder, searchQuery, currentPage]);

    // Server-driven: paginatedReleases is exactly what the server returned for this page
    // Deduplicate by id to guard against duplicate registry entries producing React key conflicts
    const paginatedReleases = releases
      ? Array.from(new Map(releases.map((r: any) => [r.id, r])).values())
      : [];
    const totalPages = serverTotalPages;

    // Featured flagship: first governed release from current page
    const featuredRelease = useMemo(() => {
        if (!releases || releases.length === 0) return null;
        return releases.find(r => r.govType === 'native_governed') || releases[0];
    }, [releases]);

    // Year options: sourced from server facets (full filtered catalogue, not just current page)
    // Falls back to extracting from current page only if server has not yet returned facets
    const years = useMemo(() => {
        if (facetYears.length > 0) return facetYears;
        // Fallback: derive from current page (pre-facet or non-paginated response)
        const yearSet = new Set<number>();
        releases.forEach(r => {
            const year = new Date(r.publishedDate).getFullYear();
            if (!isNaN(year)) yearSet.add(year);
        });
        return Array.from(yearSet).sort((a, b) => b - a);
    }, [facetYears, releases]);





    const cataloguePrinciples = [
        {
            icon: Shield,
            title: 'Governed Production',
            description: 'Produced under strict lyrical, musical, and spiritual protocol.'
        },
        {
            icon: Feather,
            title: 'Linguistic Precision',
            description: 'Preservation of authentic Kashmiri, Urdu, Punjabi, Persian, and Arabic Kalam.'
        },
        {
            icon: Disc3,
            title: 'Archival Permanence',
            description: 'Documented registry records with immutable authorship provenance.'
        },
        {
            icon: Radio,
            title: 'Global Broadcast',
            description: 'High-fidelity multi-platform distribution across world streaming endpoints.'
        }
    ];

    const stats: SufiTubeHeroStats = {
        publishedVideos: heroStats?.publishedVideos ?? (initialReleases?.length || 98),
        languagesFeatured: heroStats?.languagesFeatured ?? 8,
        contributingArtists: heroStats?.contributingArtists ?? 25,
        countriesReached: heroStats?.countriesReached ?? 56,
    };

    const latestWatchHref = useMemo(() => {
        const source = initialReleases && initialReleases.length > 0 ? initialReleases : releases;
        if (!source || source.length === 0) return '#browse-releases';
        const sortedByDate = [...source].sort(
            (a, b) => (Date.parse(b.publishedDate || '') || 0) - (Date.parse(a.publishedDate || '') || 0)
        );
        const latest = sortedByDate[0];
        const slug = latest?.slug || latest?.youtubeId || latest?.id;
        return slug ? `/release-detail/${slug}` : '#browse-releases';
    }, [initialReleases, releases]);

    return (
        <>
            {/* ── 01. SufiTube Cinematic Hero with banner28.png ── */}
            <section className="relative w-full min-h-[85vh] md:min-h-[90vh] flex flex-col justify-center overflow-hidden bg-[var(--color-midnight)] pb-16 md:pb-24 border-b border-[var(--color-border)] hero-bleed">
                <PlatformHeartbeatStyles glowRgb="255, 0, 0" />
                {/* Cinematic Background Banner — matched to SufiWave visibility & depth */}
                <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-0 overflow-hidden">
                    <Image
                        src="/banner28.png"
                        alt="SufiPulse Master Release Room and Completed Audio Catalogue"
                        fill
                        priority
                        sizes="100vw"
                        quality={95}
                        className="object-cover object-center scale-105 transform motion-safe:animate-fade-in"
                    />
                    {/* Primary vertical studio gradient aligned with SufiWave */}
                    <div
                        className="absolute inset-0"
                        style={{
                            background:
                                'linear-gradient(180deg, rgba(11,17,30,.80) 0%, rgba(11,17,30,.64) 48%, rgba(15,23,42,.95) 100%)',
                        }}
                    />
                    {/* Light peripheral vignette aligned with SufiWave */}
                    <div
                        className="absolute inset-0"
                        style={{
                            background:
                                'radial-gradient(ellipse at center, rgba(11,17,30,.10) 0%, rgba(11,17,30,.14) 56%, rgba(15,23,42,.66) 100%)',
                        }}
                    />
                    {/* Localized soft center text scrim for accessible foreground contrast over bright video screens */}
                    <div
                        className="absolute inset-0"
                        style={{
                            background:
                                'radial-gradient(ellipse 46% 30% at 50% 44%, rgba(6,10,19,.52) 0%, rgba(6,10,19,.26) 66%, transparent 100%)',
                        }}
                    />
                    {/* Bottom section transition matching SufiWave */}
                    <div
                        className="absolute inset-x-0 bottom-0 h-1/4"
                        style={{ background: 'linear-gradient(transparent, #0F172A)' }}
                    />
                </div>

                {/* Hero Content */}
                <div className="relative z-10 pt-20 md:pt-32">
                    <PageContainer>
                        <div className="max-w-5xl mx-auto text-center">
                            <div className="mb-6 inline-flex items-center gap-2 px-4 py-1 border border-[#FF0000]/40 rounded-full bg-[#050811]/92 backdrop-blur-md shadow-lg shadow-[#FF0000]/10">
                                <span className="w-2 h-2 rounded-full bg-[#FF0000] animate-pulse shrink-0" />
                                <span className="text-[11px] md:text-xs text-[#FF0000] uppercase tracking-widest font-semibold">
                                    Official Video Platform · A SufiPulse USA Experience
                                </span>
                            </div>

                            <h1 className="mb-2.5">
                                <span className="flex flex-col md:flex-row items-center md:items-baseline justify-center gap-1.5 md:gap-4 lg:gap-5">
                                    <span className="font-serif text-5xl sm:text-6xl md:text-6xl lg:text-7xl font-bold text-[var(--color-text-primary)] leading-tight tracking-tight drop-shadow-md">
                                        SufiTube
                                    </span>
                                    <PlatformCalligraphicSignature
                                        variant="nazar-se-dil-tak"
                                        heartbeatColor="#FF0000"
                                    />
                                </span>
                                <span className="block mt-3 md:mt-3.5 font-sans text-2xl sm:text-3xl md:text-4xl font-medium text-[#FF0000] leading-snug tracking-normal drop-shadow-[0_2px_10px_rgba(0,0,0,0.85)]">
                                    Where Sacred Poetry Comes Alive on Screen
                                </span>
                            </h1>

                            <p className="font-serif italic text-lg sm:text-xl text-[#E8C77D] mb-3 tracking-wide drop-shadow">
                                Diwan-e-Saut-o-Tasveer
                            </p>

                            <p className="text-base sm:text-lg md:text-xl text-[var(--color-text-secondary)] leading-[var(--leading-relaxed)] font-light max-w-3xl mx-auto mb-3.5 drop-shadow">
                                Discover original Sufi music videos, cinematic interpretations of sacred Kalam, mystical poetry and exclusive visual premieres from SufiPulse USA.
                            </p>

                            <p className="text-xs sm:text-sm text-[var(--color-text-tertiary)] max-w-3xl mx-auto mb-7 leading-relaxed tracking-wide">
                                <Link href="/official-identity" className="hover:text-[var(--color-gold)] transition-colors">
                                    SufiPulse USA
                                </Link>{' '}
                                ·{' '}
                                <Link href="/studio" className="hover:text-[var(--color-gold)] transition-colors">
                                    SufiPulse Studio USA
                                </Link>{' '}
                                · Managed by Dr. Kumar Foundation USA
                            </p>

                            {/* Five Compact Platform & Video CTAs */}
                            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 sm:gap-3 max-w-sm sm:max-w-3xl mx-auto mb-3.5">
                                <Link
                                    href={latestWatchHref}
                                    className="col-span-2 sm:col-span-1 inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-transparent px-3.5 py-2.5 text-sm font-semibold shadow-md transition-colors bg-[#FF0000] hover:bg-[#CC0000] !text-white hover:!text-white focus-visible:!text-white visited:!text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#0F172A]"
                                >
                                    <Play size={16} aria-hidden="true" className="shrink-0" />
                                    Watch Latest
                                </Link>
                                <a
                                    href="#browse-releases"
                                    className="inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-transparent px-3.5 py-2.5 text-sm font-semibold shadow-md transition-colors bg-[#FF0000] hover:bg-[#CC0000] !text-white hover:!text-white focus-visible:!text-white visited:!text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#0F172A]"
                                >
                                    <Film size={16} aria-hidden="true" className="shrink-0" />
                                    Explore Videos
                                </a>
                                <Link
                                    href="/sufiwave"
                                    className="inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-transparent px-3.5 py-2.5 text-sm font-semibold shadow-md transition-colors bg-[#B89958] hover:bg-[#CEB477] !text-[#101010] hover:!text-[#101010] focus-visible:!text-[#101010] visited:!text-[#101010] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#0F172A]"
                                >
                                    <AudioLines size={16} aria-hidden="true" className="shrink-0" />
                                    SufiWave
                                </Link>
                                <Link
                                    href="/sufi-fm"
                                    className="inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-transparent px-3.5 py-2.5 text-sm font-semibold shadow-md transition-colors bg-[#1D4ED8] hover:bg-[#1E40AF] !text-white hover:!text-white focus-visible:!text-white visited:!text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#0F172A]"
                                >
                                    <Radio size={16} aria-hidden="true" className="shrink-0" />
                                    Sufi FM
                                </Link>
                                <Link
                                    href="/release-premieres"
                                    className="inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-white/10 px-3.5 py-2.5 text-sm font-semibold shadow-md transition-colors bg-[#25354D] hover:bg-[#344963] !text-white hover:!text-white focus-visible:!text-white visited:!text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#0F172A]"
                                >
                                    <CalendarDays size={16} aria-hidden="true" className="shrink-0" />
                                    Premieres
                                </Link>
                            </div>

                            {/* Secondary Contributor Invitation CTA */}
                            <div className="mb-12 md:mb-14 flex justify-center">
                                <HeroContributorInvite />
                            </div>

                            {/* Four SufiTube Feature Cards (matched to SufiWave reference architecture) */}
                            <div className="grid grid-cols-2 gap-4 rounded-2xl border border-white/5 border-t-[var(--color-border-strong)] bg-[var(--color-midnight)]/60 p-6 shadow-2xl backdrop-blur-md md:grid-cols-4 md:gap-6">
                                {[
                                    {
                                        icon: Clapperboard,
                                        title: 'Original Productions',
                                        description: 'Discover original Sufi music videos and cinematic storytelling.',
                                        href: '#browse-releases',
                                    },
                                    {
                                        icon: BookOpen,
                                        title: 'Multilingual Lyrics',
                                        description: 'Explore Urdu, Roman Urdu, Devanagari and English lyrics.',
                                        href: '#browse-releases',
                                    },
                                    {
                                        icon: CirclePlay,
                                        title: 'On-Demand Viewing',
                                        description: 'Watch your favourite Sufi music videos anytime, anywhere.',
                                        href: '#browse-releases',
                                    },
                                    {
                                        icon: Globe,
                                        title: 'Global Viewing',
                                        description: 'Experience mystical poetry and music across borders and cultures.',
                                        href: '#sufitube-global-reach',
                                    },
                                ].map(({ icon: Icon, title, description, href }) => (
                                    <a
                                        key={title}
                                        href={href}
                                        className="group block rounded-xl p-2 text-center transition-colors hover:bg-white/[0.03]"
                                    >
                                        <Icon
                                            aria-hidden="true"
                                            className="mx-auto mb-2 h-6 w-6 text-[#FF0000] transition-transform group-hover:scale-105"
                                        />
                                        <h2 className="mb-1 font-sans text-sm font-bold text-slate-100 md:text-base">
                                            {title}
                                        </h2>
                                        <p className="text-xs leading-snug text-slate-400">{description}</p>
                                    </a>
                                ))}
                            </div>
                        </div>
                    </PageContainer>
                </div>
            </section>

            {/* ── 02. Featured Release Spotlight ── */}
            {featuredRelease && (
                <FlagshipSpotlight featuredRelease={featuredRelease} compactGovernanceBadge />
            )}

            {/* ── 04. Browse the Archive (Search + Filters Toolbar) ── */}
            <div id="browse-releases">
                <Section background="midnight" spacing="normal">
                    <PageContainer>
                        <div className="mb-10">
                            <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-8">
                                <div>
                                    <div className="inline-block px-3 py-1 bg-[var(--color-gold)]/10 border border-[var(--color-gold)]/30 rounded text-[10px] text-[var(--color-gold)] uppercase tracking-widest font-bold mb-3">
                                        Catalogue Control
                                    </div>
                                    <h2 className="text-3xl md:text-4xl font-bold text-[var(--color-text-primary)] mb-3 tracking-tight">
                                        Browse the Archive
                                    </h2>
                                    <p className="text-[var(--text-base)] md:text-lg text-[var(--color-text-secondary)] max-w-2xl leading-relaxed">
                                        Filter and discover recordings by spiritual lineage, vocal contributors, musical format, and production protocol.
                                    </p>
                                </div>
                            </div>

                            {/* Refined Premium Catalogue Toolbar */}
                            <div className="p-6 md:p-8 elite-card border-white/5 shadow-2xl">
                                <div className="flex flex-col gap-6">
                                    {/* Prominent Search Bar */}
                                    <div className="flex flex-col md:flex-row gap-4">
                                        <div className="relative flex-1">
                                            <Search className="absolute left-5 top-1/2 -translate-y-1/2 text-[var(--color-gold)] w-5 h-5 opacity-80" />
                                            <input 
                                                type="text" 
                                                placeholder="Search by song title, poet/writer, vocalist, theme, or tags..."
                                                className="w-full bg-[var(--color-midnight)]/90 border border-white/10 rounded-2xl py-4 pl-14 pr-12 text-sm md:text-base text-[var(--color-text-primary)] focus:border-[var(--color-gold)]/60 outline-none transition-all placeholder:text-[var(--color-text-tertiary)] shadow-inner"
                                                value={searchQuery}
                                                onChange={(e) => {
                                                    setSearchQuery(e.target.value);
                                                    setCurrentPage(1);
                                                }}
                                            />
                                            {searchQuery && (
                                                <button 
                                                    onClick={() => setSearchQuery('')}
                                                    className="absolute right-4 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-white p-1"
                                                >
                                                    <X size={18} />
                                                </button>
                                            )}
                                        </div>
                                        {isMounted && user?.role === 'admin' && (
                                            <div className="flex flex-col gap-1">
                                                <button
                                                    onClick={handleSync}
                                                    disabled={syncing}
                                                    className="flex items-center justify-center gap-2 px-6 py-4 bg-[var(--color-gold)]/10 border border-[var(--color-gold)]/30 rounded-2xl text-xs font-black uppercase tracking-widest text-[var(--color-gold)] hover:bg-[var(--color-gold)]/20 transition-all disabled:opacity-50 whitespace-nowrap h-[56px]"
                                                >
                                                    <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
                                                    {syncing ? 'Syncing...' : 'Sync YouTube'}
                                                </button>
                                            </div>
                                        )}
                                    </div>

                                    {/* Secondary Filter Dropdowns */}
                                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-4 pt-4 border-t border-white/5">
                                        {/* Governance */}
                                        <div className="flex flex-col gap-1.5">
                                            <label className="text-[10px] text-[var(--color-text-tertiary)] uppercase tracking-widest font-bold ml-1">Governance</label>
                                            <select 
                                                value={filterType} 
                                                onChange={(e) => { setFilterType(e.target.value as FilterType); setCurrentPage(1); }}
                                                className="bg-[var(--color-midnight)] border border-white/10 text-xs rounded-xl px-3 py-3 outline-none focus:border-[var(--color-gold)]/50 transition-colors cursor-pointer w-full text-[var(--color-text-primary)]"
                                            >
                                                <option value="all">All Releases</option>
                                                <option value="native_governed">Governed Release</option>
                                                <option value="legacy_registry">Legacy Registry</option>
                                            </select>
                                        </div>

                                        {/* Format */}
                                        <div className="flex flex-col gap-1.5">
                                            <label className="text-[10px] text-[var(--color-text-tertiary)] uppercase tracking-widest font-bold ml-1">Format</label>
                                            <select 
                                                value={filterFormat} 
                                                onChange={(e) => { 
                                                    const val = e.target.value as FormatFilter;
                                                    setFilterFormat(val); 
                                                    if (val === 'short') setDurationFilter('all');
                                                    setCurrentPage(1); 
                                                }}
                                                className="bg-[var(--color-midnight)] border border-white/10 text-xs rounded-xl px-3 py-3 outline-none focus:border-[var(--color-gold)]/50 transition-colors cursor-pointer w-full text-[var(--color-text-primary)]"
                                            >
                                                <option value="all">All Formats</option>
                                                <option value="video">Videos</option>
                                                <option value="audio">Audios</option>
                                                <option value="short">Shorts</option>
                                                <option value="live">Live</option>
                                            </select>
                                        </div>

                                        {/* Duration */}
                                        <div className="flex flex-col gap-1.5">
                                            <label className="text-[10px] text-[var(--color-text-tertiary)] uppercase tracking-widest font-bold ml-1">Duration</label>
                                            <select 
                                                value={filterFormat === 'short' ? 'not_applicable' : durationFilter} 
                                                onChange={(e) => { setDurationFilter(e.target.value as DurationFilter); setCurrentPage(1); }}
                                                className={`bg-[var(--color-midnight)] border border-white/10 text-xs rounded-xl px-3 py-3 outline-none focus:border-[var(--color-gold)]/50 transition-colors cursor-pointer w-full text-[var(--color-text-primary)] ${filterFormat === 'short' ? 'opacity-50 cursor-not-allowed' : ''}`}
                                                disabled={filterFormat === 'short'}
                                            >
                                                <option value="default">Default (Standard/Long)</option>
                                                <option value="all">Any Duration</option>
                                                <option value="short">Brief (&lt; 3m)</option>
                                                <option value="standard">Standard (3-8m)</option>
                                                <option value="long">Long (&gt; 8m)</option>
                                                {filterFormat === 'short' && (
                                                    <option value="not_applicable" hidden>Not applicable to Shorts</option>
                                                )}
                                            </select>
                                        </div>

                                        {/* Year */}
                                        <div className="flex flex-col gap-1.5">
                                            <label className="text-[10px] text-[var(--color-text-tertiary)] uppercase tracking-widest font-bold ml-1">Year</label>
                                            <select 
                                                value={yearFilter} 
                                                onChange={(e) => { setYearFilter(e.target.value); setCurrentPage(1); }}
                                                className="bg-[var(--color-midnight)] border border-white/10 text-xs rounded-xl px-3 py-3 outline-none focus:border-[var(--color-gold)]/50 transition-colors cursor-pointer w-full text-[var(--color-text-primary)]"
                                            >
                                                <option value="all">All Years</option>
                                                {years.map(y => <option key={y} value={y}>{y}</option>)}
                                            </select>
                                        </div>

                                        {/* Sort */}
                                        <div className="flex flex-col gap-1.5">
                                            <label className="text-[10px] text-[var(--color-text-tertiary)] uppercase tracking-widest font-bold ml-1">Order</label>
                                            <select 
                                                value={sortOrder} 
                                                onChange={(e) => { setSortOrder(e.target.value as SortOrder); setCurrentPage(1); }}
                                                className="bg-[var(--color-midnight)] border border-white/10 text-xs rounded-xl px-3 py-3 outline-none focus:border-[var(--color-gold)]/50 transition-colors cursor-pointer w-full text-[var(--color-text-primary)]"
                                            >
                                                <option value="default">Default</option>
                                                <option value="newest">Newest First</option>
                                                <option value="oldest">Oldest First</option>
                                                <option value="popular">Most Popular</option>
                                            </select>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>

                        {/* ── 05. Release Catalogue Grid ── */}
                        {loading ? (
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
                                {[...Array(8)].map((_, i) => (
                                    <div key={i} className="flex flex-col bg-[#101a33]/40 border border-white/5 rounded-2xl overflow-hidden h-[420px] animate-pulse">
                                        <div className="aspect-video bg-[var(--color-midnight)]/50"></div>
                                        <div className="p-5 flex flex-col gap-4">
                                            <div className="h-3 w-24 bg-[var(--color-midnight)]/50 rounded"></div>
                                            <div className="h-6 w-full bg-[var(--color-midnight)]/50 rounded"></div>
                                            <div className="h-6 w-3/4 bg-[var(--color-midnight)]/50 rounded"></div>
                                            <div className="mt-auto h-4 w-full bg-[var(--color-midnight)]/50 rounded"></div>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        ) : error ? (
                            <div className="py-24 text-center">
                                <p className="text-red-400 mb-4">{error}</p>
                                <button 
                                    onClick={() => fetchVideos()}
                                    className="px-6 py-2 bg-[var(--color-gold)] text-[var(--color-midnight)] rounded font-bold"
                                >
                                    Retry
                                </button>
                            </div>
                        ) : releases.length === 0 ? (
                            <div className="py-24 text-center">
                                <Music className="w-16 h-16 text-[var(--color-border)] mx-auto mb-4" />
                                <p className="text-[var(--color-text-secondary)] text-xl mb-4">No releases found matching your criteria.</p>
                                <button 
                                    onClick={() => {
                                        setFilterType('all');
                                        setFilterFormat('all');
                                        setDurationFilter('long');
                                        setYearFilter('all');
                                        setSearchQuery('');
                                        setSortOrder('newest');
                                        setCurrentPage(1);
                                    }}
                                    className="px-6 py-2.5 bg-amber-400 text-black font-black uppercase text-xs tracking-widest rounded-xl hover:bg-amber-500 transition-all shadow-xl"
                                >
                                    Reset Filters
                                </button>
                            </div>
                        ) : (
                            <>
                                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
                                    {paginatedReleases.map((release: any, idx: number) => {
                                        const thumbCandidates = buildYouTubeThumbnailCandidates(release.youtubeId || release.id, [release.thumbnailUrl]);
                                        const releaseYear = release.publishedDate ? new Date(release.publishedDate).getFullYear() : 2026;
                                        return (
                                            <Link 
                                                key={`${release.id || release.slug || release.title}-${idx}`}
                                                href={`/release-detail/${release.slug || release.youtubeId || release.id}`}
                                                className="group flex flex-col bg-[#101a33] border border-white/5 rounded-2xl overflow-hidden hover:border-[var(--color-gold)]/40 transition-all duration-300 shadow-xl"
                                            >
                                                <div className="relative aspect-video overflow-hidden bg-black">
                                                    <img 
                                                        src={thumbCandidates[0]} 
                                                        alt={release.title}
                                                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                                                        onError={(e) => advanceThumbnailFallback(e.currentTarget, thumbCandidates)}
                                                    />
                                                    <div className="absolute inset-0 bg-black/10 group-hover:bg-black/30 transition-colors flex items-center justify-center">
                                                        <div className="w-12 h-12 rounded-full bg-[#FF0000] group-hover:bg-[#CC0000] flex items-center justify-center opacity-0 group-hover:opacity-100 transform scale-90 group-hover:scale-100 transition-all duration-300 shadow-xl">
                                                            <Play className="w-6 h-6 text-white ml-0.5" fill="currentColor" />
                                                        </div>
                                                    </div>
                                                    <div className="absolute bottom-2 right-2 bg-black/80 px-2 py-0.5 rounded text-[10px] font-bold text-white backdrop-blur-sm">
                                                        {release.durationFormatted}
                                                    </div>
                                                    {release.format === 'live' && (
                                                        <div className="absolute top-2 left-2 bg-red-600 px-2 py-0.5 rounded text-[10px] font-bold text-white uppercase tracking-wider">
                                                            Live
                                                        </div>
                                                    )}
                                                </div>
                                                
                                                <div className="p-5 flex flex-col gap-5">
                                                    <div className="flex justify-between items-center shrink-0">
                                                        <span className={`text-[10px] font-black uppercase tracking-[0.2em] px-2.5 py-1 rounded-full ${
                                                            release.govType === 'native_governed' 
                                                                ? 'text-[var(--color-gold)] border border-[var(--color-gold)]/40' 
                                                                : 'text-zinc-400 border border-white/20'
                                                        }`}>
                                                            {release.govType === 'native_governed' ? 'Governed Release' : 'Legacy Registry'}
                                                        </span>
                                                        <span className="text-[11px] font-bold text-white/40 uppercase tracking-[0.2em]">
                                                            {release.format}
                                                        </span>
                                                    </div>
                                                    
                                                    <h3 className="text-base font-bold text-white/95 group-hover:text-[var(--color-gold)] transition-colors line-clamp-2 leading-snug">
                                                        {release.title}
                                                    </h3>

                                                    <div className="flex items-center justify-between text-[11px] text-white/40 font-bold uppercase tracking-wider mt-1">
                                                        <div className="flex items-center gap-4">
                                                            <span suppressHydrationWarning>
                                                                {formatReleaseMonthYear(release.publishedDate)}
                                                            </span>
                                                            <div className="flex items-center gap-1.5">
                                                                <div className="w-1 h-1 rounded-full bg-[var(--color-gold)]" />
                                                                <ConsumptionCounter row={consumption?.releases[release.youtubeId || release.id]} compact />
                                                            </div>
                                                        </div>
                                                        {Boolean(release.youtubeId) && (
                                                            <Youtube className="w-4 h-4 text-red-500/60" />
                                                        )}
                                                    </div>
                                                </div>
                                            </Link>
                                        );
                                    })}
                                </div>

                                {/* Pagination */}
                                {totalPages > 1 && (
                                    <div className="mt-16 flex items-center justify-center gap-4">
                                        <button 
                                            onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
                                            disabled={currentPage === 1}
                                            className="w-10 h-10 rounded-full border border-[var(--color-border)] flex items-center justify-center text-[var(--color-text-secondary)] hover:border-[var(--color-gold)] hover:text-[var(--color-gold)] disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                                        >
                                            <ChevronLeft className="w-5 h-5" />
                                        </button>
                                        
                                        <div className="flex items-center gap-2">
                                            {Array.from({ length: totalPages }, (_, i) => i + 1).map(page => (
                                                <button
                                                    key={page}
                                                    onClick={() => setCurrentPage(page)}
                                                    className={`w-10 h-10 rounded-full text-sm font-bold transition-all ${
                                                        currentPage === page 
                                                            ? 'bg-[#FF0000] text-white'
                                                            : 'text-[var(--color-text-secondary)] hover:text-[var(--color-gold)]'
                                                    }`}
                                                >
                                                    {page}
                                                </button>
                                            ))}
                                        </div>

                                        <button 
                                            onClick={() => setCurrentPage(prev => Math.min(totalPages, prev + 1))}
                                            disabled={currentPage === totalPages}
                                            className="w-10 h-10 rounded-full border border-[var(--color-border)] flex items-center justify-center text-[var(--color-text-secondary)] hover:border-[var(--color-gold)] hover:text-[var(--color-gold)] disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                                        >
                                            <ChevronRight className="w-5 h-5" />
                                        </button>
                                    </div>
                                )}
                            </>
                        )}
                    </PageContainer>
                </Section>
            </div>

            {/* ── 06. Archive & Governance Explanation (Relocated Lower on Page) ── */}
            <Section background="slate" spacing="normal">
                <PageContainer>
                    <div className="max-w-6xl mx-auto space-y-8">
                        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 md:gap-6 bg-[var(--color-midnight)]/50 rounded-2xl p-6 border border-white/5">
                            {cataloguePrinciples.map((item, idx) => (
                                <div key={idx} className="text-center p-2">
                                    <item.icon className="w-6 h-6 text-[var(--color-gold)] mx-auto mb-2 opacity-90" />
                                    <div className="text-sm md:text-base font-bold text-[var(--color-text-primary)] mb-1">
                                        {item.title}
                                    </div>
                                    <div className="text-xs text-[var(--color-text-tertiary)] leading-snug">
                                        {item.description}
                                    </div>
                                </div>
                            ))}
                        </div>
                        <div className="grid md:grid-cols-2 gap-8">
                            <div className="elite-card p-10 space-y-4">
                                <div className="flex items-center gap-3">
                                    <div className="w-3 h-3 rounded-full bg-amber-400" />
                                    <h3 className="text-xl font-bold text-white tracking-tight">Governed Releases</h3>
                                </div>
                                <p className="text-neutral-400 text-sm leading-relaxed">
                                    Original studio productions recorded, mixed, mastered, and cleared under the SufiPulse institutional charter. Every release satisfies strict linguistic oversight, verified attribution, and non-commercial sacred reverence.
                                </p>
                            </div>

                            <div className="elite-card p-10 space-y-4">
                                <div className="flex items-center gap-3">
                                    <div className="w-3 h-3 rounded-full bg-zinc-400" />
                                    <h3 className="text-xl font-bold text-white tracking-tight">Legacy Registry</h3>
                                </div>
                                <p className="text-neutral-400 text-sm leading-relaxed">
                                    Historical recordings, devotional archives, and regional audio captures indexed into the Diwan-e-Amanat registry for cultural preservation, scholarly citation, and global audience discovery.
                                </p>
                            </div>
                        </div>
                    </div>
                </PageContainer>
            </Section>

            {/* ── 07. SufiPulse Global Reach Intelligence Strip ── */}
            <div id="sufitube-global-reach" className="scroll-mt-24 bg-[var(--color-midnight)] border-t border-b border-white/5 py-12">
                <PageContainer>
                    <GlobalReachStrip />
                </PageContainer>
            </div>

            {/* ── 08. Official Listening Destinations Panel ── */}
            <StudioGovernancePanel 
                title="Official Broadcast Endpoints"
                description="Stream authentic SufiPulse master releases 24/7 across our verified streaming platforms, continuous radio service, and official YouTube channel."
                primaryCTA={{ label: "Access SufiPulse Radio", href: "/official-channels" }}
                secondaryCTA={{ label: "YouTube Channel", href: YOUTUBE_CANONICAL_PUBLIC_URL, variant: "red" }}
                tertiaryCTA={{ label: "Explore SufiWave", href: "/sufiwave" }}
                shieldText="Governed Broadcast Framework"
                background="midnight"
            />

            <SyncResultModal 
                open={syncModalOpen} 
                onClose={() => setSyncModalOpen(false)}
                result={syncResult}
                error={syncError}
                onRefresh={() => {
                    fetchVideos({}, true);
                    setSyncModalOpen(false);
                }}
            />

            <style jsx global>{`
                .elite-card {
                    background: rgba(18, 18, 18, 0.4);
                    backdrop-filter: blur(12px);
                    border: 1px solid rgba(255, 255, 255, 0.04);
                    border-radius: 32px;
                    box-shadow: 
                        0 20px 40px rgba(0,0,0,0.4),
                        inset 0 1px 1px rgba(255,255,255,0.02);
                }
            `}</style>
        </>
    );
}
