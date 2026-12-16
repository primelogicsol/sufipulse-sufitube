'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import DashboardLayout from '../../../components/layout/DashboardLayout';
import {
  ArrowLeft,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  ShieldCheck,
  Wrench,
  Activity,
  ExternalLink,
  Layers,
} from 'lucide-react';
import type {
  StudioHealthCenterActionId,
  StudioHealthReport,
} from '@/server/services/studio-health-center';

export default function StudioOperationalHealthPage() {
  const [report, setReport] = useState<StudioHealthReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadHealth = async (fresh = false) => {
    try {
      setLoading(true);
      setError(null);
      const res = await fetch(
        `/api/admin/pipeline/health${fresh ? '?fresh=1' : ''}`,
        { cache: 'no-store' }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Unable to load Studio Operational Health.');
      }
      setReport(data);
    } catch (err: any) {
      setError(err?.message || 'Unable to load Studio Operational Health.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadHealth(false);
  }, []);

  const runAction = async (actionId: StudioHealthCenterActionId) => {
    try {
      setBusyAction(actionId);
      setNotice(null);
      setError(null);
      const res = await fetch('/api/admin/pipeline/health', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actionId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Health action could not be completed.');
      }
      if (data.report) setReport(data.report);
      setNotice(data.humanNotice || 'Completed guided diagnostic action.');
    } catch (err: any) {
      setError(err?.message || 'Guided recovery action paused.');
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <DashboardLayout>
      <div
        data-testid="studio-operational-health-center"
        className="mx-auto max-w-[1400px] space-y-8 px-4 sm:px-6 py-8 text-white"
      >
        {/* Top Bar */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-white/10 pb-6">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <Link
                href="/admin/pipeline"
                className="inline-flex items-center gap-1.5 text-xs text-white/60 hover:text-white transition-colors"
              >
                <ArrowLeft className="w-4 h-4" /> Back to Studio Pipeline
              </Link>
              <span className="text-white/20">•</span>
              <span
                data-testid="health-center-edition-badge"
                className="rounded border border-emerald-500/35 bg-emerald-500/15 px-2.5 py-0.5 font-mono text-[10px] font-bold text-emerald-300"
              >
                {report?.environment?.badgeLabel || 'V1.0 STABLE PRODUCTION EDITION'}
              </span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
              Studio Operational Health
            </h1>
            <p className="text-sm text-white/65 max-w-3xl">
              Autonomous 24×7 monitoring, plain-English diagnostics, and one-click administrator recovery across all 12 SufiPulse Studio subsystems — zero terminal commands or developer dependency.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={loading || Boolean(busyAction)}
              data-testid="health-center-verify-all-btn"
              onClick={() => void runAction('run_full_health_verification')}
              className="inline-flex items-center gap-2 rounded-xl bg-amber-500 hover:bg-amber-400 px-4 py-2.5 text-xs font-extrabold text-black shadow-lg transition-colors disabled:opacity-50"
            >
              <RefreshCw
                className={`w-4 h-4 ${
                  loading || busyAction === 'run_full_health_verification' ? 'animate-spin' : ''
                }`}
              />
              <span>Verify All 12 Subsystems</span>
            </button>
          </div>
        </div>

        {notice && (
          <div
            role="status"
            className="rounded-xl border border-emerald-400/40 bg-emerald-950/50 px-4 py-3 text-xs text-emerald-200 flex items-center gap-2.5"
          >
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{notice}</span>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-xl border border-rose-400/40 bg-rose-950/50 px-4 py-3 text-xs text-rose-200 flex items-center gap-2.5"
          >
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Overall Summary Banner */}
        {report && (
          <div className="rounded-2xl border border-white/15 bg-white/[0.03] p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div
                className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 border ${
                  report.overallStatus === 'healthy'
                    ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
                    : report.overallStatus === 'attention'
                    ? 'bg-amber-500/15 border-amber-400/40 text-amber-300'
                    : 'bg-rose-500/15 border-rose-400/40 text-rose-300'
                }`}
              >
                <Activity className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-bold text-white">{report.overallHeadline}</h2>
                  <span className="rounded-full bg-white/10 px-2.5 py-0.5 font-mono text-[11px] text-white/80">
                    {report.healthyCount} / {report.totalSubsystems} Healthy
                  </span>
                </div>
                <p className="text-xs text-white/55">
                  Last checked: {new Date(report.checkedAt).toLocaleString()} • Active compositions:{' '}
                  {report.draftHealthOverview.totalDrafts} ({report.draftHealthOverview.healthyDrafts} ready /{' '}
                  {report.draftHealthOverview.draftsWithGuidedRecovery.length} with guided actions)
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() => void runAction('reclaim_all_dead_locks')}
                className="rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 px-3 py-2 text-xs font-semibold text-white/85 disabled:opacity-50"
              >
                Recover Interrupted Jobs
              </button>
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() => void runAction('snapshot_all_working_configs')}
                className="rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 px-3 py-2 text-xs font-semibold text-white/85 disabled:opacity-50"
              >
                Save Config Checkpoint
              </button>
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() => void runAction('purge_temp_previews')}
                className="rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 px-3 py-2 text-xs font-semibold text-white/85 disabled:opacity-50"
              >
                Clean Temp Previews
              </button>
            </div>
          </div>
        )}

        {/* 12-Subsystem Health Matrix */}
        {report && (
          <div
            data-testid="health-center-12-subsystem-grid"
            className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4"
          >
            {report.subsystems.map((sub) => {
              const badgeCls =
                sub.status === 'healthy'
                  ? 'border-emerald-400/35 bg-emerald-500/15 text-emerald-300'
                  : sub.status === 'attention'
                  ? 'border-amber-400/40 bg-amber-500/15 text-amber-200'
                  : 'border-rose-400/45 bg-rose-500/15 text-rose-200';
              return (
                <div
                  key={sub.id}
                  data-testid={`health-subsystem-${sub.id}`}
                  className="rounded-2xl border border-white/10 bg-white/[0.025] p-4 flex flex-col justify-between gap-3.5"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-sm font-bold text-white">{sub.title}</h3>
                      <span
                        className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${badgeCls}`}
                      >
                        {sub.statusLabel}
                      </span>
                    </div>
                    <p className="text-xs text-white/70 leading-relaxed">{sub.humanSummary}</p>
                  </div>

                  <div className="space-y-2.5 pt-2.5 border-t border-white/10">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-white/45">{sub.metricLabel}</span>
                      <span className="font-mono font-semibold text-white/85">{sub.metricValue}</span>
                    </div>

                    {(sub.recoveryActionId || sub.settingsHref) && (
                      <div className="flex flex-wrap items-center gap-2">
                        {sub.recoveryActionId && (
                          <button
                            type="button"
                            disabled={Boolean(busyAction)}
                            onClick={() => void runAction(sub.recoveryActionId!)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 px-2.5 py-1.5 text-[11px] font-bold text-amber-200 disabled:opacity-50"
                          >
                            <Wrench className="w-3 h-3" />
                            <span>
                              {busyAction === sub.recoveryActionId
                                ? 'Running…'
                                : sub.recoveryActionLabel || 'Guided Recovery'}
                            </span>
                          </button>
                        )}
                        {sub.settingsHref && (
                          <Link
                            href={sub.settingsHref}
                            className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 px-2.5 py-1.5 text-[11px] font-semibold text-white/80"
                          >
                            <span>{sub.settingsLabel || 'Configure'}</span>
                            <ExternalLink className="w-3 h-3" />
                          </Link>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Active Drafts With Guided Administrator Recovery Available */}
        {report && report.draftHealthOverview.draftsWithGuidedRecovery.length > 0 && (
          <div className="rounded-2xl border border-amber-400/30 bg-amber-950/20 p-5 space-y-3">
            <div className="flex items-center gap-2">
              <Wrench className="w-4 h-4 text-amber-300" />
              <h3 className="text-sm font-bold text-white">
                Guided Diagnostics &amp; Administrator Recovery Queue
              </h3>
            </div>
            <p className="text-xs text-white/70">
              These compositions have one-click guided recovery controls ready inside their cockpit:
            </p>
            <div className="space-y-2">
              {report.draftHealthOverview.draftsWithGuidedRecovery.map((item) => (
                <div
                  key={item.draftId}
                  className="rounded-xl border border-white/10 bg-black/40 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div>
                    <div className="text-xs font-bold text-white">{item.title}</div>
                    <div className="text-xs text-amber-200/90 mt-0.5">{item.primaryHeadline}</div>
                  </div>
                  <Link
                    href={`/admin/pipeline/${item.draftId}`}
                    className="shrink-0 inline-flex items-center justify-center rounded-lg bg-amber-400 hover:bg-amber-300 px-3 py-1.5 text-xs font-bold text-black"
                  >
                    Open Guided Recovery &rarr;
                  </Link>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Section 07: Permanent Three-Environment Release Governance */}
        {report && (
          <div
            data-testid="three-environment-governance-panel"
            className="rounded-2xl border border-emerald-500/25 bg-emerald-500/[0.03] p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-emerald-400" />
                <h3 className="text-sm font-bold text-white">
                  Three-Environment Release Governance — {report.environment.editionTitle}
                </h3>
              </div>
              <span className="font-mono text-[11px] text-emerald-300">
                Edition v{report.environment.editionVersion}
              </span>
            </div>
            <p className="text-xs text-white/70 leading-relaxed">
              {report.environment.promotionPolicySummary}
            </p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              <div className="rounded-xl border border-white/10 bg-black/35 p-3.5 space-y-1">
                <div className="flex items-center gap-1.5 font-bold text-white">
                  <Layers className="w-3.5 h-3.5 text-blue-400" />
                  <span>1. Development Sandbox</span>
                </div>
                <p className="text-white/60 leading-relaxed">
                  Isolated developer workspace (<code>.data-development</code>). Never touches real Studio compositions or external YouTube/CMS channels.
                </p>
              </div>
              <div className="rounded-xl border border-white/10 bg-black/35 p-3.5 space-y-1">
                <div className="flex items-center gap-1.5 font-bold text-white">
                  <ShieldCheck className="w-3.5 h-3.5 text-amber-400" />
                  <span>2. Certification Environment</span>
                </div>
                <p className="text-white/60 leading-relaxed">
                  Mandatory 14-benchmark automated &amp; browser certification sandbox (<code>.data-certification</code>). Hard-blocked from mutating <code>.data</code>.
                </p>
              </div>
              <div className="rounded-xl border border-emerald-400/35 bg-emerald-950/25 p-3.5 space-y-1">
                <div className="flex items-center gap-1.5 font-bold text-emerald-300">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                  <span>3. Stable Production Edition</span>
                </div>
                <p className="text-white/75 leading-relaxed">
                  Protected 24×7 administrator workspace for Dr. Fayaz Khan’s official SufiPulse releases. Only certified builds are promoted here.
                </p>
              </div>
            </div>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
