'use client';

import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { fetchStudioJsonDeduplicated } from '@/lib/studio-client-fetch-cache';
import type {
  GuidedRecoveryActionId,
  HumanOperationalDiagnostic,
} from '@/lib/studio-human-diagnostics';

type ConsolidatedJobEntry = {
  id: string;
  label: string;
  state: 'Queued' | 'Running' | 'Completed' | 'Failed' | 'Retrying' | 'Cancelled' | 'Recoverable' | 'Idle';
  detail: string;
};

type RecoveryAssessment = {
  code: string;
  message: string;
  retry: boolean;
  revision: number;
  stage: string | null;
  hasWorkingConfigSnapshot?: boolean;
  lastWorkingConfigReason?: string | null;
  consolidatedJobs?: ConsolidatedJobEntry[];
  provenance?: {
    draftId: string;
    revision: number;
    storageRevision: number;
    masterAudioSha256: string | null;
    timelineAlignedToMasterSha256: string | null;
    editorialApprovedFingerprint: string | null;
    videoPartBSha256: string | null;
  };
  diagnostics?: HumanOperationalDiagnostic[];
};

export function StudioRecoveryPanel({
  draftId,
  onRefresh,
  intakeRevision,
  onNavigateToSection,
}: {
  draftId: string;
  onRefresh: () => void;
  intakeRevision?: number;
  onNavigateToSection?: (section: 'sync_panel' | 'inline_translations' | 'publishing_panel') => void;
}) {
  const [plan, setPlan] = useState<RecoveryAssessment | null>(null);
  const [busy, setBusy] = useState(false);
  const [activeAction, setActiveAction] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [isOffline, setIsOffline] = useState(false);
  const seq = useRef(0);
  const url = '/api/admin/pipeline/drafts/' + encodeURIComponent(draftId) + '/recovery';

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncOnline = () => setIsOffline(!navigator.onLine);
    syncOnline();
    window.addEventListener('offline', syncOnline);
    window.addEventListener('online', () => {
      syncOnline();
      setNotice('Internet connection restored. All local Studio recordings, edits, and timestamps were preserved.');
      void assess();
    });
    return () => {
      window.removeEventListener('offline', syncOnline);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftId]);

  async function assess(force = false) {
    const n = ++seq.current;
    setBusy(true);
    try {
      const p = await fetchStudioJsonDeduplicated<RecoveryAssessment>(url, {
        ttlMs: 1200,
        forceRefresh: force,
      });
      if (n !== seq.current) return;
      setPlan(p);
    } catch {
      if (n === seq.current) {
        setPlan(null);
        setNotice(
          typeof navigator !== 'undefined' && !navigator.onLine
            ? 'Internet connection paused. Your local audio recordings and edits are safely saved on disk.'
            : 'Recovery check temporarily unavailable. Refresh when ready.'
        );
      }
    } finally {
      if (n === seq.current) setBusy(false);
    }
  }

  useEffect(() => {
    setPlan(null);
    void assess();
    return () => {
      seq.current++;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftId, intakeRevision]);

  async function retryCheckpoint() {
    if (!plan?.retry || busy) return;
    const n = ++seq.current;
    setBusy(true);
    setActiveAction('checkpoint');
    setNotice('');
    try {
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revision: plan.revision, confirm: true }),
      });
      const p = await r.json().catch(() => ({}));
      if (n !== seq.current) return;
      setNotice(
        r.ok
          ? 'Resumed production from verified checkpoints (0 Suno credits used).'
          : p.error || 'Retry paused. Click Check Recovery to refresh.'
      );
      onRefresh();
      await assess();
    } catch {
      if (n === seq.current) {
        setNotice('Connection interrupted. Your progress is preserved; check recovery before retrying.');
      }
    } finally {
      if (n === seq.current) {
        setBusy(false);
        setActiveAction(null);
      }
    }
  }

  async function executeGuidedAction(actionId: GuidedRecoveryActionId) {
    if (busy) return;
    if (actionId === 'open_inline_translation_editor') {
      onNavigateToSection?.('inline_translations');
      setNotice('Scrolled to the Four-Language Inline Lyric Editor below.');
      return;
    }
    if (actionId === 'reconnect_external_account') {
      window.location.href = '/admin/studio-settings/private-production';
      return;
    }

    const n = ++seq.current;
    setBusy(true);
    setActiveAction(actionId);
    setNotice('');
    try {
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actionId }),
      });
      const p = await r.json().catch(() => ({}));
      if (n !== seq.current) return;
      if (!r.ok) {
        setNotice(p.error || 'Guided recovery step needs review.');
      } else {
        setNotice(
          p.humanNotice ||
            'Recovery step completed cleanly. Studio state refreshed.'
        );
        if (p.assessment) setPlan(p.assessment);
        if (p.uiNavigateTo) {
          onNavigateToSection?.(p.uiNavigateTo);
        }
        onRefresh();
      }
    } catch {
      if (n === seq.current) {
        setNotice('Network interruption during recovery request. Local files remain safe.');
      }
    } finally {
      if (n === seq.current) {
        setBusy(false);
        setActiveAction(null);
      }
    }
  }

  const diagnostics = plan?.diagnostics || [];

  return (
    <section
      data-testid="studio-autonomous-recovery-panel"
      className="rounded-xl border border-white/15 bg-neutral-900/95 p-3.5 space-y-3 text-white"
      aria-label="Production recovery"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h4 className="text-sm font-semibold text-white">Autonomous Protection &amp; Guided Recovery</h4>
          {diagnostics.length === 0 && plan && !isOffline && (
            <span className="rounded-full border border-emerald-400/35 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
              All Safeguards Healthy
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Link
            href="/admin/pipeline/health"
            className="rounded border border-cyan-400/35 bg-cyan-500/10 hover:bg-cyan-500/20 px-2.5 py-1.5 text-[11px] font-semibold text-cyan-200 transition-colors"
          >
            Health Center
          </Link>
          <button
            type="button"
            disabled={busy}
            data-testid="validate-current-project-btn"
            onClick={() => void executeGuidedAction('validate_current_project')}
            className="rounded border border-emerald-400/35 bg-emerald-500/10 hover:bg-emerald-500/20 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-200 disabled:opacity-50"
          >
            Validate Project
          </button>
          <button
            type="button"
            disabled={busy}
            data-testid="rebuild-derived-subtitles-btn"
            onClick={() => void executeGuidedAction('rebuild_derived_subtitles')}
            className="rounded border border-white/20 bg-white/5 hover:bg-white/10 px-2.5 py-1.5 text-[11px] text-white/80 disabled:opacity-50"
          >
            Rebuild Subtitles
          </button>
          <button
            type="button"
            disabled={busy}
            data-testid="reset-failed-job-btn"
            onClick={() => void executeGuidedAction('reset_failed_or_stalled_job')}
            className="rounded border border-white/20 bg-white/5 hover:bg-white/10 px-2.5 py-1.5 text-[11px] text-white/80 disabled:opacity-50"
          >
            Reset Failed Job
          </button>
          <a
            href={`${url}?export=1`}
            download={`${draftId}-studio-diagnostics.json`}
            data-testid="export-diagnostic-report-btn"
            className="rounded border border-amber-400/35 bg-amber-500/10 hover:bg-amber-500/20 px-2.5 py-1.5 text-[11px] font-semibold text-amber-200"
          >
            Export Diagnostic JSON
          </a>
          {plan?.hasWorkingConfigSnapshot && (
            <button
              type="button"
              disabled={busy}
              data-testid="restore-last-working-config-btn"
              onClick={() => void executeGuidedAction('restore_last_working_config')}
              title={plan.lastWorkingConfigReason || 'Restore last known working Studio configuration'}
              className="rounded border border-white/20 bg-white/5 hover:bg-white/10 px-2.5 py-1.5 text-[11px] text-white/80 disabled:opacity-50"
            >
              Restore Working Config
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => void assess()}
            className="rounded border border-white/30 hover:bg-white/10 px-2.5 py-1.5 text-[11px] disabled:opacity-50"
          >
            Check recovery
          </button>
        </div>
      </div>

      {isOffline && (
        <div
          role="alert"
          className="rounded-lg border border-amber-400/50 bg-amber-950/60 p-3 space-y-1 text-xs"
        >
          <div className="font-bold text-amber-200">
            Internet connection paused — local Studio work is preserved
          </div>
          <p className="text-amber-100/85 leading-relaxed">
            Your imported recordings, audio edits, timestamps, and four-language translations are saved locally on this server. Production will resume automatically once your connection returns.
          </p>
        </div>
      )}

      {diagnostics.length > 0 && (
        <div className="space-y-2.5">
          {diagnostics.map((diag) => {
            const borderCls =
              diag.severity === 'blocking'
                ? 'border-amber-400/55 bg-amber-950/40'
                : diag.severity === 'warning'
                ? 'border-cyan-400/40 bg-cyan-950/30'
                : 'border-white/15 bg-white/[0.04]';
            return (
              <div
                key={diag.id}
                data-testid={`human-diagnostic-${diag.category}`}
                className={`rounded-xl border p-3.5 space-y-2.5 ${borderCls}`}
              >
                <div className="space-y-1">
                  <div className="text-xs font-bold text-white">{diag.headline}</div>
                  <p className="text-xs text-white/80 leading-relaxed">{diag.explanation}</p>
                </div>

                {(diag.beforeMetric || diag.afterMetric) && (
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    {diag.beforeMetric && (
                      <div className="rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5">
                        <div className="text-[10px] uppercase tracking-wider text-white/50">
                          Saved Original
                        </div>
                        <div className="font-mono text-sm font-extrabold text-emerald-300">
                          {diag.beforeMetric}
                        </div>
                      </div>
                    )}
                    {diag.afterMetric && (
                      <div className="rounded-lg border border-amber-400/35 bg-black/40 px-2.5 py-1.5">
                        <div className="text-[10px] uppercase tracking-wider text-amber-200/80">
                          Current Edited Audio
                        </div>
                        <div className="font-mono text-sm font-extrabold text-amber-300">
                          {diag.afterMetric}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {diag.affectedCueSummary && (
                  <div className="rounded bg-black/40 border border-white/10 px-2.5 py-1 text-[11px] font-mono text-amber-200">
                    {diag.affectedCueSummary}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  {diag.controls.map((ctrl) => (
                    <button
                      key={ctrl.actionId}
                      type="button"
                      disabled={busy}
                      data-testid={`guided-recovery-${ctrl.actionId}`}
                      onClick={() => void executeGuidedAction(ctrl.actionId)}
                      title={ctrl.description}
                      className={
                        ctrl.primary
                          ? 'rounded-lg bg-amber-400 hover:bg-amber-300 px-3 py-1.5 text-xs font-bold text-black disabled:opacity-50 transition-colors'
                          : 'rounded-lg border border-white/25 bg-white/10 hover:bg-white/15 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50 transition-colors'
                      }
                    >
                      {activeAction === ctrl.actionId ? 'Working…' : ctrl.label}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {plan?.consolidatedJobs && plan.consolidatedJobs.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2" data-testid="consolidated-job-states-grid">
          {plan.consolidatedJobs.map((job) => {
            const badgeCls =
              job.state === 'Completed'
                ? 'border-emerald-400/35 bg-emerald-500/15 text-emerald-300'
                : job.state === 'Running' || job.state === 'Retrying'
                ? 'border-cyan-400/35 bg-cyan-500/15 text-cyan-200'
                : job.state === 'Failed' || job.state === 'Recoverable'
                ? 'border-amber-400/45 bg-amber-500/15 text-amber-200'
                : 'border-white/15 bg-white/5 text-white/60';
            return (
              <div
                key={job.id}
                className="rounded-lg border border-white/10 bg-black/40 px-2.5 py-2 flex flex-col gap-0.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-white/90">{job.label}</span>
                  <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${badgeCls}`}>
                    {job.state}
                  </span>
                </div>
                <div className="text-[10px] text-white/60 truncate" title={job.detail}>
                  {job.detail}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {plan && diagnostics.length === 0 && (
        <div className="space-y-1.5">
          <p className="text-xs text-white/80">{plan.message}</p>
          <p className="text-[11px] text-white/55 break-words">
            {plan.code === 'IMPORT_REQUIRED'
              ? 'Awaiting audio import (not a production error)'
              : plan.code === 'ASSEMBLY_REVIEW_REQUIRED'
              ? 'Awaiting assembly review before Master WAV render'
              : plan.code === 'READY' || plan.code === 'COMPLETE'
              ? 'Verified checkpoints intact — 0 Suno credit risk'
              : plan.code}
            {plan.stage ? ' • Stage: ' + plan.stage : ''}
          </p>
        </div>
      )}

      {plan?.retry && diagnostics.every((d) => !d.controls.some((c) => c.actionId === 'resume_from_checkpoint')) && (
        <button
          type="button"
          disabled={busy}
          onClick={() => void retryCheckpoint()}
          className="rounded-lg bg-amber-400 hover:bg-amber-300 px-3 py-2 text-xs font-bold text-black disabled:opacity-50"
        >
          {activeAction === 'checkpoint' ? 'Resuming…' : 'Resume from checkpoint'}
        </button>
      )}

      {notice && (
        <p role="status" className="text-xs text-amber-200 bg-amber-500/10 border border-amber-400/25 rounded-lg px-2.5 py-1.5">
          {notice}
        </p>
      )}
      {busy && !activeAction && (
        <p role="status" className="text-xs text-white/70">
          Checking Studio safeguards…
        </p>
      )}
    </section>
  );
}
