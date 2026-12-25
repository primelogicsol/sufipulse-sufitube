"use client";

import { useEffect, useState } from 'react';
import { PlayCircle, Video, Layers, CheckCircle2, ShieldCheck, RefreshCw } from 'lucide-react';
import { PageContainer } from '../layout/PageContainer';
import type { ConsumptionReport, ReleaseConsumption } from '@/lib/unified-release-intelligence';
import type { consumptionTrends } from '@/lib/release-intelligence-trends';

type Report = ConsumptionReport & {
  trends?: ReturnType<typeof consumptionTrends>;
  observedAt: string | null;
  coverage: string;
  platformStatus: Record<string, string>;
};

function formatObservedDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function useVerifiedConsumption() {
  const [report, setReport] = useState<Report | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'unavailable'>('loading');

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    fetch('/api/public/release-intelligence', { signal: controller.signal })
      .then(async (r) => {
        if (!r.ok) throw Error();
        const data = await r.json();
        if (!data.releases || typeof data.releaseCount !== 'number') throw Error();
        if (active) {
          setReport(data);
          setStatus('ready');
        }
      })
      .catch(() => {
        if (active) setStatus('unavailable');
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, []);

  return { report, status };
}

export function ConsumptionCounter({
  row,
  compact = false,
}: {
  row: ReleaseConsumption | undefined;
  compact?: boolean;
}) {
  return (
    <span
      className="inline-flex min-w-0 flex-wrap items-baseline gap-x-1"
      title={
        row?.observedAt
          ? 'Verified registered-video statistics; external sources not yet connected. Last observed ' +
            formatObservedDate(row.observedAt)
          : 'Verified consumption data not available'
      }
    >
      {row?.total != null ? (
        <>
          <span className="tabular-nums">{row.total.toLocaleString('en-US')}</span>
          <span>{compact ? 'global plays' : 'Global Views & Plays'}</span>
          <span className="text-[10px] text-neutral-400">(YouTube only)</span>
        </>
      ) : (
        <span>Global plays unavailable</span>
      )}
    </span>
  );
}

export function GlobalConsumptionSection() {
  const { report, status } = useVerifiedConsumption();

  const totalDisplay =
    report?.total != null
      ? report.total.toLocaleString('en-US')
      : status === 'loading'
        ? '—'
        : 'Unavailable';

  const youtubeViewsDisplay =
    report?.registeredVideoViews != null
      ? report.registeredVideoViews.toLocaleString('en-US')
      : status === 'loading'
        ? '—'
        : 'Unavailable';

  const promoPlaysDisplay =
    report?.promotionalPlays != null
      ? report.promotionalPlays.toLocaleString('en-US')
      : status === 'loading'
        ? '—'
        : 'Unavailable';

  const coverageDisplay = report
    ? `${report.observedReleaseCount} / ${report.releaseCount}`
    : status === 'loading'
      ? '—'
      : 'Unavailable';

  const coveragePct =
    report && report.releaseCount > 0
      ? `${Math.round((report.observedReleaseCount / report.releaseCount) * 100)}% YouTube verified`
      : 'Catalog verification';

  const isStale = report?.trends?.freshness === 'stale';
  const lastObserved = formatObservedDate(report?.observedAt);

  return (
    <section
      aria-labelledby="verified-consumption-heading"
      className="py-14 bg-gradient-to-b from-[var(--color-midnight)] via-[#0c121e] to-[var(--color-midnight)] border-b border-neutral-800/80"
    >
      <PageContainer>
        <div className="max-w-6xl mx-auto space-y-8">
          {/* Header — matches HomeGlobalReachSection visual grammar */}
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div>
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-400/10 border border-emerald-400/30 text-emerald-300 text-[11px] font-bold uppercase tracking-widest mb-2">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>SufiPulse USA &middot; Verified Consumption</span>
              </div>
              <h2
                id="verified-consumption-heading"
                className="text-2xl sm:text-3xl font-black text-white tracking-tight"
              >
                Global Views &amp; Plays
              </h2>
              <p className="text-xs sm:text-sm text-neutral-400 mt-1 max-w-2xl">
                Verified media views and plays — not unique listeners at our YouTube channel. Channel is maintained separately from the Global Reach Index above.
              </p>
            </div>

            {report && (
              <div
                role="status"
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-semibold self-start md:self-end ${
                  isStale
                    ? 'bg-amber-400/10 border-amber-400/25 text-amber-300'
                    : 'bg-emerald-400/10 border-emerald-400/25 text-emerald-300'
                }`}
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{isStale ? 'Sync scheduled' : 'Verified current'}</span>
              </div>
            )}
          </div>

          {/* 4 Verified Metric Cards — aligned to the 4-column Global Reach grid */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
            {/* 1. Total Verified Views & Plays */}
            <div className="bg-neutral-900/60 border border-neutral-800 hover:border-amber-400/40 rounded-xl p-5 flex flex-col justify-between transition-colors shadow-lg">
              <div className="flex items-center justify-between mb-3">
                <span className="text-[10px] font-bold uppercase tracking-widest text-neutral-400">
                  Global Views &amp; Plays
                </span>
                <PlayCircle className="w-4 h-4 text-amber-400" />
              </div>
              <div>
                <p
                  aria-live="polite"
                  className="text-3xl sm:text-4xl font-black text-amber-400 tabular-nums tracking-tight break-words"
                >
                  {totalDisplay}
                </p>
                <p className="text-[11px] text-amber-400/80 mt-1 font-medium">
                  Direct verified media count
                </p>
              </div>
              <div className="pt-3 mt-3 border-t border-neutral-800/80 text-[10px] text-neutral-500 font-mono">
                Source: YouTube Data API
              </div>
            </div>

            {/* 2. Registered YouTube Video Views */}
            <div className="bg-neutral-900/60 border border-neutral-800 hover:border-amber-400/40 rounded-xl p-5 flex flex-col justify-between transition-colors shadow-lg">
              <div className="flex items-center justify-between mb-3">
                <span className="text-[10px] font-bold uppercase tracking-widest text-neutral-400">
                  Registered YouTube
                </span>
                <Video className="w-4 h-4 text-amber-400" />
              </div>
              <div>
                <p className="text-3xl sm:text-4xl font-black text-white tabular-nums tracking-tight break-words">
                  {youtubeViewsDisplay}
                </p>
                <p className="text-[11px] text-neutral-400 mt-1 font-medium">
                  Canonical full-length masters
                </p>
              </div>
              <div className="pt-3 mt-3 border-t border-neutral-800/80 text-[10px] text-neutral-500 font-mono">
                Source: YouTube Data API
              </div>
            </div>

            {/* 3. Promotional Video Plays */}
            <div className="bg-neutral-900/60 border border-neutral-800 hover:border-teal-400/40 rounded-xl p-5 flex flex-col justify-between transition-colors shadow-lg">
              <div className="flex items-center justify-between mb-3">
                <span className="text-[10px] font-bold uppercase tracking-widest text-neutral-400">
                  Promotional Plays
                </span>
                <Layers className="w-4 h-4 text-teal-300" />
              </div>
              <div>
                <p
                  className={`font-black tabular-nums tracking-tight ${
                    report?.promotionalPlays != null
                      ? 'text-3xl sm:text-4xl text-teal-300'
                      : 'text-2xl sm:text-3xl text-neutral-400'
                  }`}
                >
                  {promoPlaysDisplay}
                </p>
                <p className="text-[11px] text-teal-400/80 mt-1 font-medium">
                  YouTube Shorts &amp; cutdowns
                </p>
              </div>
              <div className="pt-3 mt-3 border-t border-neutral-800/80 text-[10px] text-neutral-500 font-mono">
                Source: YouTube Shorts API
              </div>
            </div>

            {/* 4. Registered Releases Verified */}
            <div className="bg-neutral-900/60 border border-neutral-800 hover:border-blue-400/40 rounded-xl p-5 flex flex-col justify-between transition-colors shadow-lg">
              <div className="flex items-center justify-between mb-3">
                <span className="text-[10px] font-bold uppercase tracking-widest text-neutral-400">
                  Verified Releases
                </span>
                <CheckCircle2 className="w-4 h-4 text-blue-400" />
              </div>
              <div>
                <p className="text-3xl sm:text-4xl font-black text-white tabular-nums tracking-tight">
                  {coverageDisplay}
                </p>
                <p className="text-[11px] text-blue-400/80 mt-1 font-medium">
                  Canonical channel catalog
                </p>
              </div>
              <div className="pt-3 mt-3 border-t border-neutral-800/80 text-[10px] text-neutral-500 font-mono">
                {coveragePct}
              </div>
            </div>
          </div>

          {/* Coverage Footnote Banner — mirrors HomeGlobalReachSection footnote bar */}
          <div className="p-4 rounded-xl border border-neutral-800/80 bg-neutral-950/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-neutral-400">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>
                <strong>Verified Coverage:</strong> Official SufiPulse YouTube channel only — canonical full-length masters and YouTube Shorts fetched directly via YouTube Data API v3.
              </span>
            </div>
            {lastObserved && (
              <span className="font-mono text-[11px] text-neutral-500 shrink-0">
                Last verified: {lastObserved}
              </span>
            )}
          </div>
        </div>
      </PageContainer>
    </section>
  );
}
