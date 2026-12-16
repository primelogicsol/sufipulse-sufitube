'use client';

import React, { useEffect, useState, useCallback, useRef } from 'react';
import { fetchStudioJsonDeduplicated } from '@/lib/studio-client-fetch-cache';
import {
  Layers,
  CheckCircle2,
  AlertTriangle,
  ArrowUp,
  ArrowDown,
  Play,
  Pause,
  RefreshCw,
  Scissors,
  ShieldCheck,
  Sparkles,
  Volume2,
  Plus,
  Copy,
  Trash2,
  RotateCcw,
  Undo2,
  Redo2,
  History,
  Edit3,
  ChevronDown,
  ChevronUp,
  FileSearch,
  Replace,
} from 'lucide-react';
import {
  ALL_COMPOSITION_MODES,
  computeAssemblyTimelineMath,
  evaluateStudio16ProductionStages,
  formatStudioDurationPrecise,
  isMultiSourceMode,
  type AssemblyTimelineMathResult,
  type CanonicalCoverageSummary,
  type StudioProductionStageStatus,
} from '@/lib/studio-multipart-assembly';
import type {
  AssemblySegmentEDL,
  CompositionMode,
  MusicalSectionRole,
  VariantSource,
} from '@/server/types/pipeline-draft';
import { RealWaveformCanvas } from './RealWaveformCanvas';
import { DualAudioTimestampField } from './DualAudioTimestampField';

interface Props {
  draft: any;
  draftId: string;
  onDraftUpdated: () => Promise<void> | void;
  onAuditionMasterAt?: (seconds: number) => void;
  onStartApprovedProduction?: () => Promise<void> | void;
  onRequestAddOrReplaceSource?: (opts?: { replaceVariantId?: string; replaceLabel?: string }) => void;
  onOpenPrecisionAudioCutter?: (opts: { scope: 'source' | 'master'; variantId?: string }) => void;
  productionBusy?: boolean;
}

const SECTION_ROLES: Array<{ value: MusicalSectionRole; label: string }> = [
  { value: 'full_part', label: 'Full Part' },
  { value: 'intro', label: 'Introduction' },
  { value: 'verse', label: 'Verse' },
  { value: 'chorus', label: 'Chorus' },
  { value: 'hook', label: 'Hook / Refrain' },
  { value: 'bridge', label: 'Bridge' },
  { value: 'instrumental', label: 'Instrumental Passage' },
  { value: 'outro', label: 'Outro' },
  { value: 'medley_chapter', label: 'Medley Song Chapter' },
];

export function MultiSourceAssemblyPanel({
  draft,
  draftId,
  onDraftUpdated,
  onAuditionMasterAt,
  onStartApprovedProduction,
  onRequestAddOrReplaceSource,
  onOpenPrecisionAudioCutter,
  productionBusy,
}: Props) {
  const [diagnostics, setDiagnostics] = useState<{
    stages: StudioProductionStageStatus[];
    compositionMode: CompositionMode;
    expectedPartCount: number;
    approvalRequired: boolean;
    isEdlApproved: boolean;
    isApproved: boolean;
    blockReason: string | null;
    math: AssemblyTimelineMathResult;
    acousticBounds: Record<string, any>;
    transitionAdvice: any[];
    overlapSummary: CanonicalCoverageSummary;
    revisions: Array<{ revision: number; updatedAt: string; changeNote: string; masterDurationSeconds?: number }>;
    previewAudio: any;
  } | null>(null);

  const [segments, setSegments] = useState<AssemblySegmentEDL[]>([]);
  const [undoStack, setUndoStack] = useState<AssemblySegmentEDL[][]>([]);
  const [redoStack, setRedoStack] = useState<AssemblySegmentEDL[][]>([]);
  const [edlDirty, setEdlDirty] = useState(false);

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [expandedSourceId, setExpandedSourceId] = useState<string | null>(null);
  const [expandedSegmentId, setExpandedSegmentId] = useState<string | null>(null);
  const [renamingSourceId, setRenamingSourceId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [showStagesMatrix, setShowStagesMatrix] = useState(true);
  const [showRevisionHistory, setShowRevisionHistory] = useState(false);

  // Dedicated Assembly Preview & Segment Audition Audio Controller
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const segStopTimerRef = useRef<NodeJS.Timeout | null>(null);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [previewCurrentTime, setPreviewCurrentTime] = useState(0);
  const [auditionUrl, setAuditionUrl] = useState<string>('');

  const loadDiagnostics = useCallback(async () => {
    if (!draftId) return;
    try {
      const data = await fetchStudioJsonDeduplicated(
        `/api/admin/pipeline/drafts/${encodeURIComponent(draftId)}/assembly`,
        { ttlMs: 1200 }
      );
      setDiagnostics(data);
      if (!edlDirty && Array.isArray(data?.assembly?.segments)) {
        setSegments(data.assembly.segments);
      }
    } catch {}
  }, [draftId, edlDirty]);

  useEffect(() => {
    void loadDiagnostics();
  }, [loadDiagnostics, draft?.storageRevision, draft?.currentRevision]);

  useEffect(() => {
    return () => {
      if (segStopTimerRef.current) clearTimeout(segStopTimerRef.current);
    };
  }, []);

  const variantsMap: Record<string, VariantSource> = draft?.variants || {};
  const importedVariants: VariantSource[] = Object.values(variantsMap)
    .filter((v: any) => v && v.sourceType === 'audio_upload')
    .sort((a, b) => (a.partOrder ?? 999) - (b.partOrder ?? 999));

  const liveMath = computeAssemblyTimelineMath(
    segments,
    variantsMap,
    draft?.assembly?.loudnessNormalizationTargetDb
  );
  const mode: CompositionMode =
    diagnostics?.compositionMode ||
    draft?.compositionMode ||
    (importedVariants.length > 1 ? 'multi_part' : 'single');
  const multiSource = isMultiSourceMode(mode);
  const expectedParts =
    diagnostics?.expectedPartCount || draft?.expectedPartCount || (multiSource ? Math.max(2, importedVariants.length) : 1);
  const isEdlApproved = Boolean(diagnostics?.isEdlApproved);
  const isMasterApproved = Boolean(diagnostics?.isApproved);
  const approvalRequired = Boolean(diagnostics?.approvalRequired || multiSource);
  const hasMasterWav = Boolean(draft?.masterAudio?.filePath);
  const hasPreviewWav = Boolean(
    (diagnostics?.previewAudio?.filePath || draft?.assembly?.previewAudio?.filePath) &&
      (diagnostics?.previewAudio?.edlFingerprint === liveMath.edlFingerprint ||
        draft?.assembly?.previewAudio?.edlFingerprint === liveMath.edlFingerprint)
  );
  const continuityReviewed = Boolean(draft?.assemblyApproval?.continuityReviewed);
  const removedSegments: AssemblySegmentEDL[] = draft?.assembly?.removedSegments || [];
  const stages = diagnostics?.stages || evaluateStudio16ProductionStages(draft);

  const pushEdlChange = (updater: (prev: AssemblySegmentEDL[]) => AssemblySegmentEDL[]) => {
    setSegments((prev) => {
      const snapshot = JSON.parse(JSON.stringify(prev));
      setUndoStack((u) => [...u.slice(-24), snapshot]);
      setRedoStack([]);
      setEdlDirty(true);
      const next = updater(prev);
      return computeAssemblyTimelineMath(
        next,
        variantsMap,
        draft?.assembly?.loudnessNormalizationTargetDb
      ).normalizedSegments;
    });
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const last = undoStack[undoStack.length - 1];
    setRedoStack((r) => [...r, JSON.parse(JSON.stringify(segments))]);
    setUndoStack((u) => u.slice(0, -1));
    setSegments(last);
    setEdlDirty(true);
  };

  const handleRedo = () => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setUndoStack((u) => [...u, JSON.parse(JSON.stringify(segments))]);
    setRedoStack((r) => r.slice(0, -1));
    setSegments(next);
    setEdlDirty(true);
  };

  const postAssemblyAction = async (payload: Record<string, unknown>, okMessage?: string) => {
    setBusyAction(String(payload.action || 'work'));
    setNotice(null);
    try {
      const res = await fetch(`/api/admin/pipeline/drafts/${encodeURIComponent(draftId)}/assembly`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || `Action ${payload.action} failed`);
      if (d.diagnostics) {
        setDiagnostics(d.diagnostics);
        if (Array.isArray(d.diagnostics.assembly?.segments)) {
          setSegments(d.diagnostics.assembly.segments);
        }
      }
      setEdlDirty(false);
      if (okMessage) setNotice({ type: 'ok', text: okMessage });
      await onDraftUpdated();
      return d;
    } catch (err: any) {
      setNotice({ type: 'err', text: err.message || 'Assembly operation failed' });
      return null;
    } finally {
      setBusyAction(null);
    }
  };

  const handleSetMode = async (nextMode: CompositionMode, nextExpectedParts?: number) => {
    if (nextMode === 'single' && importedVariants.length > 1) {
      const ok = window.confirm(
        `Switch to Single Recording mode? All ${importedVariants.length} imported recordings remain safely preserved in your source registry.`
      );
      if (!ok) return;
    }
    await postAssemblyAction({
      action: 'set_composition_mode',
      compositionMode: nextMode,
      expectedPartCount:
        nextExpectedParts ??
        (isMultiSourceMode(nextMode) ? Math.max(2, importedVariants.length, expectedParts) : 1),
      confirmSingleOverride: nextMode === 'single',
    });
  };

  const updateSegment = (index: number, patch: Partial<AssemblySegmentEDL>) => {
    pushEdlChange((prev) => {
      const next = [...prev];
      next[index] = { ...next[index], ...patch };
      return next;
    });
  };

  const moveSegment = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= segments.length) return;
    pushEdlChange((prev) => {
      const next = [...prev];
      const tmp = next[index];
      next[index] = next[target];
      next[target] = tmp;
      if (next[0]) next[0] = { ...next[0], transition: { type: 'cut' } };
      return next;
    });
  };

  const handleSaveAssembly = async () => {
    await postAssemblyAction(
      {
        action: 'update_assembly',
        edl: {
          version: (draft?.currentRevision || 1) + 1,
          updatedAt: new Date().toISOString(),
          segments: liveMath.normalizedSegments,
          removedSegments,
        },
        changeNote: `Saved ${liveMath.enabledSegmentCount}-segment ${mode} EDL (${formatStudioDurationPrecise(
          liveMath.assembledDurationSeconds
        )})`,
      },
      'Versioned EDL saved. Review musical continuity (Stage 05) and generate Assembly Preview (Stage 06).'
    );
  };

  const handleGeneratePreview = async () => {
    if (edlDirty) {
      const saved = await postAssemblyAction({
        action: 'update_assembly',
        edl: {
          version: (draft?.currentRevision || 1) + 1,
          updatedAt: new Date().toISOString(),
          segments: liveMath.normalizedSegments,
          removedSegments,
        },
        changeNote: 'Committed EDL prior to Stage 06 Assembly Preview',
      });
      if (!saved) return;
    }
    const res = await postAssemblyAction(
      { action: 'render_preview' },
      'Stage 06 Complete: Assembly Preview WAV rendered. Audition full assembly & transitions below, then click "Approve Assembly (Stage 07)".'
    );
    if (res) {
      setAuditionUrl(
        `/api/admin/pipeline/drafts/${encodeURIComponent(draftId)}/media?asset=assembly_preview&_t=${Date.now()}`
      );
    }
  };

  const handleRenderAuthoritativeMaster = async () => {
    setBusyAction('render_master');
    setNotice(null);
    try {
      const res = await fetch(`/api/admin/pipeline/drafts/${encodeURIComponent(draftId)}/render-master`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ autoProduce: !approvalRequired }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Authoritative Master WAV render failed');
      await loadDiagnostics();
      await onDraftUpdated();
      setNotice({
        type: 'ok',
        text: `Stage 08 Complete: Authoritative 48 kHz / 16-bit PCM Master WAV rendered (${formatStudioDurationPrecise(
          d.masterAudio?.durationSeconds || liveMath.assembledDurationSeconds
        )}) with verified SHA-256 & source provenance.`,
      });
    } catch (err: any) {
      setNotice({ type: 'err', text: err.message });
    } finally {
      setBusyAction(null);
    }
  };

  const playBoundedWindow = (srcUrl: string, startSec: number, endSec?: number) => {
    if (segStopTimerRef.current) {
      clearTimeout(segStopTimerRef.current);
      segStopTimerRef.current = null;
    }
    setAuditionUrl(srcUrl);
    setTimeout(() => {
      const el = previewAudioRef.current;
      if (!el) return;
      el.currentTime = Math.max(0, startSec);
      el.play()
        .then(() => {
          setPreviewPlaying(true);
          if (typeof endSec === 'number' && endSec > startSec) {
            segStopTimerRef.current = setTimeout(() => {
              el.pause();
              setPreviewPlaying(false);
            }, Math.max(300, (endSec - startSec) * 1000));
          }
        })
        .catch(() => {});
    }, 80);
  };

  const handleAuditionSegment = (seg: AssemblySegmentEDL) => {
    const url = `/api/admin/pipeline/drafts/${encodeURIComponent(
      draftId
    )}/media?asset=variant&variantId=${encodeURIComponent(seg.sourceVariantId)}`;
    playBoundedWindow(url, seg.sourceInSeconds, seg.sourceOutSeconds);
  };

  const handleAuditionTransition = (atMasterSeconds: number) => {
    if (hasPreviewWav || hasMasterWav) {
      const asset = hasPreviewWav ? 'assembly_preview' : 'master_audio';
      const url = `/api/admin/pipeline/drafts/${encodeURIComponent(draftId)}/media?asset=${asset}`;
      playBoundedWindow(url, Math.max(0, atMasterSeconds - 4), atMasterSeconds + 5);
    } else if (onAuditionMasterAt) {
      onAuditionMasterAt(Math.max(0, atMasterSeconds - 4));
    }
  };

  const applyContinuityProposal = (adv: any) => {
    pushEdlChange((prev) =>
      prev.map((s) => {
        if (s.segmentId === adv.fromSegmentId || (!adv.fromSegmentId && s.sourceVariantId === adv.fromVariantId)) {
          return { ...s, sourceOutSeconds: adv.recommendedFromOutSeconds };
        }
        if (s.segmentId === adv.toSegmentId || (!adv.toSegmentId && s.sourceVariantId === adv.toVariantId)) {
          return {
            ...s,
            sourceInSeconds: adv.recommendedToInSeconds,
            gainDb: Number(((s.gainDb || 0) + (adv.recommendedToGainDeltaDb || 0)).toFixed(1)),
            transition:
              adv.recommendedTransition === 'crossfade'
                ? { type: 'crossfade', durationSeconds: adv.recommendedCrossfadeSeconds }
                : adv.recommendedTransition === 'intentional_silence'
                ? { type: 'intentional_silence', durationSeconds: adv.recommendedCrossfadeSeconds || 0.8 }
                : { type: adv.recommendedTransition },
          };
        }
        return s;
      })
    );
    setNotice({
      type: 'ok',
      text: `Applied continuity proposal between ${adv.fromLabel} and ${adv.toLabel} to EDL draft. Click "Save EDL Draft" to commit.`,
    });
  };

  const completedStageCount = stages.filter((s) => s.status === 'completed').length;

  return (
    <div
      data-testid="multi-source-assembly-panel"
      className="rounded-2xl border border-amber-500/30 bg-black/50 p-4 space-y-5"
    >
      {/* Hidden / Controlled Audition Audio Element */}
      <audio
        ref={previewAudioRef}
        src={
          auditionUrl ||
          (hasPreviewWav
            ? `/api/admin/pipeline/drafts/${encodeURIComponent(draftId)}/media?asset=assembly_preview`
            : hasMasterWav
            ? `/api/admin/pipeline/drafts/${encodeURIComponent(draftId)}/media?asset=master_audio`
            : undefined)
        }
        onTimeUpdate={() => {
          if (previewAudioRef.current) setPreviewCurrentTime(previewAudioRef.current.currentTime);
        }}
        onEnded={() => setPreviewPlaying(false)}
        className="hidden"
      />

      {/* 01. 16-STAGE MANDATORY PRODUCTION PIPELINE HEADER */}
      <div className="rounded-xl border border-white/10 bg-white/[0.02] p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-amber-400" />
            <span className="text-xs font-bold uppercase tracking-wider text-white">
              16-Stage Production Governance Pipeline ({completedStageCount} / 16 Complete)
            </span>
          </div>
          <button
            type="button"
            onClick={() => setShowStagesMatrix((v) => !v)}
            className="text-[11px] text-amber-300 hover:text-amber-200 inline-flex items-center gap-1"
          >
            {showStagesMatrix ? 'Compact Stages' : 'Expand All 16 Stages'}
            {showStagesMatrix ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
          </button>
        </div>

        {showStagesMatrix && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-[10px]">
            {stages.map((st) => (
              <div
                key={st.key}
                title={st.detail}
                className={`rounded-lg border px-2 py-1.5 flex items-start gap-1.5 ${
                  st.status === 'completed'
                    ? 'border-emerald-500/30 bg-emerald-500/[0.07] text-emerald-200'
                    : st.status === 'current'
                    ? 'border-amber-400/50 bg-amber-500/[0.12] text-amber-200'
                    : 'border-white/10 bg-black/30 text-white/45'
                }`}
              >
                <span className="font-mono font-bold shrink-0">{st.number}.</span>
                <div className="min-w-0">
                  <div className="font-semibold truncate">{st.title}</div>
                  <div className="text-[9px] opacity-75 truncate">{st.detail}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 02. FOUR PERSISTENT COMPOSITION MODES */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-amber-400" />
            <h4 className="text-xs font-bold uppercase tracking-wider text-white">
              Composition Mode Selection
            </h4>
          </div>

          {multiSource && (
            <div className="inline-flex items-center gap-1.5 text-[11px] text-white/75 bg-white/5 border border-white/15 rounded-lg px-2.5 py-1">
              <span>Target Parts / Segments:</span>
              <button
                type="button"
                disabled={busyAction !== null || expectedParts <= 2}
                onClick={() => handleSetMode(mode, Math.max(2, expectedParts - 1))}
                className="px-1.5 rounded bg-white/10 hover:bg-white/20 font-mono font-bold disabled:opacity-40"
              >
                -
              </button>
              <span className="font-mono font-bold text-amber-300 px-1">{expectedParts}</span>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => handleSetMode(mode, expectedParts + 1)}
                className="px-1.5 rounded bg-white/10 hover:bg-white/20 font-mono font-bold"
                title="Dynamically add Part C, Part D, Part E+ without limit"
              >
                +
              </button>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {ALL_COMPOSITION_MODES.map((m) => {
            const active = mode === m.mode;
            return (
              <button
                key={m.mode}
                type="button"
                disabled={busyAction !== null}
                onClick={() => handleSetMode(m.mode)}
                className={`rounded-xl border p-3 text-left transition-all ${
                  active
                    ? 'border-amber-400 bg-amber-500/15 text-white shadow-md shadow-amber-500/5'
                    : 'border-white/10 bg-white/[0.03] text-white/65 hover:text-white hover:border-white/25'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-mono font-bold text-amber-300">{m.code}</span>
                  {active && (
                    <span className="px-1.5 py-0.5 rounded bg-amber-500 text-black font-mono font-bold text-[9px]">
                      ACTIVE
                    </span>
                  )}
                </div>
                <div className="text-xs font-bold mt-0.5">{m.title}</div>
                <p className="text-[10.5px] text-white/55 mt-0.5 leading-snug">{m.subtitle}</p>
              </button>
            );
          })}
        </div>
      </div>

      {/* 03. DYNAMIC AUDIO SOURCE MANAGEMENT REGISTRY */}
      <div className="space-y-2.5 border-t border-white/10 pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-xs font-bold uppercase tracking-wider text-white">
              Imported Audio Sources Registry ({importedVariants.length})
            </h4>
            <p className="text-[10.5px] text-white/50">
              Original recordings are read-only and SHA-256 verified. Switching modes never deletes imported sources.
            </p>
          </div>
          {onRequestAddOrReplaceSource && (
            <button
              type="button"
              onClick={() => onRequestAddOrReplaceSource()}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-amber-500 text-black font-bold text-[11px] hover:bg-amber-400"
            >
              <Plus className="w-3.5 h-3.5" /> Add Another Audio Part
            </button>
          )}
        </div>

        {importedVariants.length === 0 ? (
          <div className="rounded-xl border border-dashed border-white/15 bg-white/[0.02] p-4 text-xs text-white/55">
            No recordings imported yet. Fetch from Suno or Upload Audio below to add your first source.
          </div>
        ) : (
          <div className="space-y-2">
            {importedVariants.map((v, vIdx) => {
              const isExpanded = expandedSourceId === v.variantId;
              const bounds = diagnostics?.acousticBounds?.[v.variantId];
              const usedInSegs = segments.filter((s) => s.sourceVariantId === v.variantId && s.enabled).length;

              return (
                <div
                  key={v.variantId}
                  className="rounded-xl border border-white/12 bg-white/[0.03] p-3 space-y-2.5 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="px-1.5 py-0.5 rounded bg-white/10 font-mono text-[10px] text-amber-300 font-bold">
                        SRC #{vIdx + 1}
                      </span>
                      {renamingSourceId === v.variantId ? (
                        <div className="inline-flex items-center gap-1">
                          <input
                            type="text"
                            value={renameValue}
                            onChange={(e) => setRenameValue(e.target.value)}
                            className="rounded bg-black/60 border border-amber-400 px-2 py-0.5 text-xs text-white"
                          />
                          <button
                            type="button"
                            onClick={async () => {
                              await postAssemblyAction({
                                action: 'rename_source',
                                variantId: v.variantId,
                                label: renameValue,
                              });
                              setRenamingSourceId(null);
                            }}
                            className="px-2 py-0.5 rounded bg-amber-500 text-black font-bold text-[10px]"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setRenamingSourceId(null)}
                            className="px-1.5 py-0.5 text-[10px] text-white/60"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <span className="font-bold text-white">{v.label}</span>
                      )}

                      <span className="font-mono text-[10.5px] text-white/55">
                        {formatStudioDurationPrecise(v.durationSeconds)} • {v.format.toUpperCase()} • {v.sampleRate}Hz •{' '}
                        {v.bitDepth || bounds?.bitDepth || 16}-bit • {v.channels}ch
                      </span>

                      <span
                        className={`px-1.5 py-0.5 rounded font-mono text-[9.5px] border ${
                          usedInSegs > 0
                            ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                            : 'bg-white/5 text-white/50 border-white/10'
                        }`}
                      >
                        {usedInSegs > 0 ? `In Assembly (${usedInSegs} seg)` : 'Unused / Staged'}
                      </span>

                      <span
                        title={`SHA-256: ${v.sha256}`}
                        className="px-1.5 py-0.5 rounded bg-cyan-500/10 border border-cyan-500/25 text-cyan-200 font-mono text-[9.5px]"
                      >
                        SHA {v.sha256?.slice(0, 8)} • Credit-safe
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1">
                      {onOpenPrecisionAudioCutter && (
                        <button
                          type="button"
                          data-testid={`assembly-source-edit-cut-${v.variantId}`}
                          onClick={() =>
                            onOpenPrecisionAudioCutter({ scope: 'source', variantId: v.variantId })
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-rose-500/20 hover:bg-rose-500/35 border border-rose-400/45 text-rose-100 text-[10px] font-bold"
                          title="Open Precision Audio Cutting Studio for this source recording"
                        >
                          <Scissors className="w-3 h-3" /> Edit &amp; Cut Audio
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() =>
                          postAssemblyAction(
                            { action: 'add_segment_from_source', variantId: v.variantId },
                            `Added "${v.label}" segment to assembly timeline (zero file duplication).`
                          )
                        }
                        className="inline-flex items-center gap-1 px-2 py-1 rounded bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/35 text-amber-200 text-[10px] font-semibold"
                        title="Insert a segment from this existing recording into the assembly without duplicating the audio file"
                      >
                        <Plus className="w-3 h-3" /> Use in Assembly
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setRenamingSourceId(v.variantId);
                          setRenameValue(v.label);
                        }}
                        className="p-1 rounded bg-white/5 hover:bg-white/15 text-white/75"
                        title="Rename source"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>

                      {onRequestAddOrReplaceSource && (
                        <button
                          type="button"
                          onClick={() =>
                            onRequestAddOrReplaceSource({
                              replaceVariantId: v.variantId,
                              replaceLabel: v.label,
                            })
                          }
                          className="p-1 rounded bg-white/5 hover:bg-white/15 text-white/75"
                          title="Replace this source audio in-place"
                        >
                          <Replace className="w-3.5 h-3.5" />
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={vIdx === 0}
                        onClick={() => {
                          const ids = importedVariants.map((x) => x.variantId);
                          [ids[vIdx - 1], ids[vIdx]] = [ids[vIdx], ids[vIdx - 1]];
                          void postAssemblyAction({ action: 'reorder_sources', variantOrder: ids });
                        }}
                        className="p-1 rounded bg-white/5 hover:bg-white/15 text-white/75 disabled:opacity-30"
                        title="Move source earlier"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>

                      <button
                        type="button"
                        disabled={vIdx === importedVariants.length - 1}
                        onClick={() => {
                          const ids = importedVariants.map((x) => x.variantId);
                          [ids[vIdx + 1], ids[vIdx]] = [ids[vIdx], ids[vIdx + 1]];
                          void postAssemblyAction({ action: 'reorder_sources', variantOrder: ids });
                        }}
                        className="p-1 rounded bg-white/5 hover:bg-white/15 text-white/75 disabled:opacity-30"
                        title="Move source later"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={() => setExpandedSourceId(isExpanded ? null : v.variantId)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white/10 hover:bg-white/20 text-[10px] text-white"
                      >
                        {isExpanded ? 'Collapse' : 'Waveform & Details'}
                        {isExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                      </button>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="pt-2 border-t border-white/10 space-y-2.5">
                      <RealWaveformCanvas
                        draftId={draftId}
                        target="variant"
                        variantId={v.variantId}
                        shaKey={v.sha256}
                        height={52}
                        onSeek={(sec) =>
                          playBoundedWindow(
                            `/api/admin/pipeline/drafts/${encodeURIComponent(
                              draftId
                            )}/media?asset=variant&variantId=${encodeURIComponent(v.variantId)}`,
                            sec
                          )
                        }
                      />

                      {bounds && (
                        <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono text-white/65">
                          <span className="px-2 py-0.5 rounded bg-black/40 border border-white/10">
                            Key: {bounds.estimatedKey}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-black/40 border border-white/10">
                            Tempo: ~{bounds.estimatedBpm} BPM
                          </span>
                          <span className="px-2 py-0.5 rounded bg-black/40 border border-white/10">
                            Integrated: {bounds.integratedRmsDb} dBFS (Peak {bounds.peakDb} dBFS)
                          </span>
                          <span className="px-2 py-0.5 rounded bg-black/40 border border-white/10">
                            Active Bounds: {bounds.leadingSilenceEndSeconds}s – {bounds.trailingSilenceStartSeconds}s
                          </span>
                        </div>
                      )}

                      <audio
                        controls
                        preload="metadata"
                        src={`/api/admin/pipeline/drafts/${encodeURIComponent(
                          draftId
                        )}/media?asset=variant&variantId=${encodeURIComponent(v.variantId)}`}
                        className="w-full h-8"
                      />

                      {/* Section 08: Per-Source Performed Lyric Identification */}
                      <div className="rounded-lg border border-white/10 bg-black/40 p-2.5 space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[10.5px] font-semibold text-amber-200">
                            Per-Source Performed Lyric Identification
                          </span>
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={() =>
                              postAssemblyAction(
                                { action: 'identify_source_lyrics', variantId: v.variantId },
                                `Identified performed lyrics in "${v.label}".`
                              )
                            }
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/35 text-cyan-200 text-[10px] font-semibold disabled:opacity-50"
                          >
                            <FileSearch className="w-3 h-3" />
                            {busyAction === 'identify_source_lyrics'
                              ? 'Analyzing Vocals…'
                              : v.performedLyrics
                              ? 'Re-Analyze Performed Lyrics'
                              : 'Identify Sung Lyrics in Source'}
                          </button>
                        </div>

                        {v.performedLyrics ? (
                          <div className="space-y-1 text-[10.5px]">
                            <div className="text-emerald-300 font-mono text-[10px]">
                              {v.performedLyrics.lines.length} anchored lines • {v.performedLyrics.wordCount} sung words
                              ({v.performedLyrics.detectedLanguage.toUpperCase()}) • Canonical lines #
                              {v.performedLyrics.matchedCanonicalLineIndices[0] || '?'}–#
                              {v.performedLyrics.matchedCanonicalLineIndices[
                                v.performedLyrics.matchedCanonicalLineIndices.length - 1
                              ] || '?'}
                            </div>
                            <p dir="auto" className="text-white/75 max-h-20 overflow-y-auto leading-relaxed">
                              {v.performedLyrics.transcript}
                            </p>
                          </div>
                        ) : v.extractedLyrics ? (
                          <p className="text-[10px] text-white/55 max-h-16 overflow-y-auto whitespace-pre-wrap">
                            Imported metadata lyrics available ({v.extractedLyrics.split(/\r?\n/).filter(Boolean).length}{' '}
                            lines). Click &ldquo;Identify Sung Lyrics in Source&rdquo; to verify acoustically.
                          </p>
                        ) : (
                          <p className="text-[10px] text-white/45">
                            Run vocal analysis to detect the exact lines sung in this recording.
                          </p>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 04 & 05. PROFESSIONAL AUDIO ASSEMBLY EDITOR + INTELLIGENT MUSICAL CONTINUITY */}
      {(multiSource || segments.length > 0) && (
        <div className="space-y-4 border-t border-white/10 pt-4">
          {/* Summary Duration & Gate Telemetry Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
            <div className="rounded-lg border border-white/10 bg-white/[0.03] p-2.5">
              <div className="text-[10px] uppercase tracking-wider text-white/45">Active EDL</div>
              <div className="font-mono text-sm font-bold text-white mt-0.5">
                {liveMath.enabledSegmentCount} seg / {liveMath.uniqueSourceCount} src
              </div>
              <div className="text-[10px] text-white/50">Rev {draft?.currentRevision || 1}</div>
            </div>

            <div className="rounded-lg border border-white/10 bg-white/[0.03] p-2.5">
              <div className="text-[10px] uppercase tracking-wider text-white/45">Untrimmed Sources</div>
              <div className="font-mono text-sm font-bold text-amber-300 mt-0.5">
                {formatStudioDurationPrecise(liveMath.untrimmedDurationSeconds)}
              </div>
              <div className="text-[10px] text-white/50 font-mono">
                {liveMath.untrimmedDurationSeconds.toFixed(2)}s raw
              </div>
            </div>

            <div className="rounded-lg border border-white/10 bg-white/[0.03] p-2.5">
              <div className="text-[10px] uppercase tracking-wider text-white/45">Combined Master</div>
              <div className="font-mono text-sm font-bold text-emerald-300 mt-0.5">
                {formatStudioDurationPrecise(liveMath.assembledDurationSeconds)}
              </div>
              <div className="text-[10px] text-white/50 font-mono">
                {liveMath.crossfadeOverlapSeconds > 0 ? `-${liveMath.crossfadeOverlapSeconds.toFixed(2)}s xfade ` : ''}
                {liveMath.intentionalSilenceSeconds > 0 ? `+${liveMath.intentionalSilenceSeconds.toFixed(2)}s pause` : ''}
                {liveMath.crossfadeOverlapSeconds === 0 && liveMath.intentionalSilenceSeconds === 0 ? '48kHz PCM' : ''}
              </div>
            </div>

            <div className="rounded-lg border border-white/10 bg-white/[0.03] p-2.5">
              <div className="text-[10px] uppercase tracking-wider text-white/45">Approval Status</div>
              <div
                className={`font-mono text-[10.5px] font-bold mt-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded border ${
                  isMasterApproved
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                    : isEdlApproved
                    ? 'bg-cyan-500/15 text-cyan-200 border-cyan-500/35'
                    : 'bg-amber-500/15 text-amber-300 border-amber-500/35'
                }`}
              >
                {isMasterApproved ? (
                  <>
                    <CheckCircle2 className="w-3 h-3" /> MASTER READY
                  </>
                ) : isEdlApproved ? (
                  <>
                    <CheckCircle2 className="w-3 h-3" /> EDL APPROVED
                  </>
                ) : (
                  <>
                    <AlertTriangle className="w-3 h-3" /> GATED
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Undo / Redo / Auto-Sequence / Revision History Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={undoStack.length === 0}
                onClick={handleUndo}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 text-[11px] text-white/80 disabled:opacity-35"
              >
                <Undo2 className="w-3 h-3" /> Undo
              </button>
              <button
                type="button"
                disabled={redoStack.length === 0}
                onClick={handleRedo}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 text-[11px] text-white/80 disabled:opacity-35"
              >
                <Redo2 className="w-3 h-3" /> Redo
              </button>
              <button
                type="button"
                onClick={() => setShowRevisionHistory((v) => !v)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 text-[11px] text-white/80"
              >
                <History className="w-3 h-3" /> Revisions ({diagnostics?.revisions?.length || 0})
              </button>
            </div>

            {importedVariants.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() =>
                    postAssemblyAction(
                      { action: 'auto_sequence_parts', trimSilence: false, crossfadeSeconds: 0 },
                      'Sequenced all imported parts untrimmed.'
                    )
                  }
                  className="px-2.5 py-1 rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 text-[11px] text-white/80 disabled:opacity-50"
                >
                  Sequence Untrimmed
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null || importedVariants.length < 2}
                  onClick={() =>
                    postAssemblyAction(
                      {
                        action: 'auto_sequence_parts',
                        trimSilence: true,
                        crossfadeSeconds: 1.5,
                        normalizeLoudness: true,
                      },
                      'Sequenced parts with silence trim, 1.5s crossfade & peak-safe loudness normalization.'
                    )
                  }
                  className="px-2.5 py-1 rounded-lg border border-amber-500/35 bg-amber-500/15 hover:bg-amber-500/25 text-[11px] font-semibold text-amber-200 disabled:opacity-50"
                >
                  Smart Trim + 1.5s Crossfade + Normalize
                </button>
              </div>
            )}
          </div>

          {/* Revision History Drawer */}
          {showRevisionHistory && (
            <div className="rounded-xl border border-white/15 bg-black/60 p-3 space-y-2 text-xs">
              <div className="font-bold text-white text-[11px]">
                Assembly Revision History (Restore Previous Assembly)
              </div>
              {!diagnostics?.revisions?.length ? (
                <p className="text-[11px] text-white/50">No prior assembly revisions recorded yet.</p>
              ) : (
                <div className="space-y-1.5 max-h-40 overflow-y-auto">
                  {[...diagnostics.revisions].reverse().map((r) => (
                    <div
                      key={r.revision}
                      className="flex items-center justify-between gap-2 rounded bg-white/[0.03] border border-white/10 px-2.5 py-1.5 text-[11px]"
                    >
                      <div>
                        <span className="font-mono font-bold text-amber-300">Rev {r.revision}</span>{' '}
                        <span className="text-white/80">{r.changeNote}</span>{' '}
                        <span className="text-white/40 text-[10px]">
                          ({new Date(r.updatedAt).toLocaleTimeString()})
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() =>
                          postAssemblyAction(
                            { action: 'rollback', targetRevision: r.revision },
                            `Restored Assembly Revision ${r.revision}.`
                          )
                        }
                        className="px-2 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 font-semibold text-[10px]"
                      >
                        Restore Rev {r.revision}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Proportional Visual Segment Timeline Map */}
          {liveMath.assembledDurationSeconds > 0 && (
            <div className="space-y-1.5">
              <div className="text-[10px] uppercase tracking-wider font-semibold text-white/50">
                Visual Assembly Timeline ({formatStudioDurationPrecise(liveMath.assembledDurationSeconds)})
              </div>
              <div className="relative h-8 w-full rounded-lg border border-white/15 bg-black/60 overflow-hidden">
                {liveMath.normalizedSegments
                  .filter((s) => s.enabled)
                  .map((s, idx) => {
                    const v = variantsMap[s.sourceVariantId];
                    const len = Math.max(0, (s.sourceOutSeconds || v?.durationSeconds || 0) - s.sourceInSeconds);
                    const leftPct = (s.destinationStartSeconds / liveMath.assembledDurationSeconds) * 100;
                    const widthPct = Math.max(2, (len / liveMath.assembledDurationSeconds) * 100);
                    const palette = [
                      'bg-amber-500/35 border-amber-400/60 text-amber-100',
                      'bg-cyan-500/35 border-cyan-400/60 text-cyan-100',
                      'bg-emerald-500/35 border-emerald-400/60 text-emerald-100',
                      'bg-purple-500/35 border-purple-400/60 text-purple-100',
                    ][idx % 4];
                    return (
                      <div
                        key={s.segmentId}
                        style={{ left: `${leftPct}%`, width: `${Math.min(100 - leftPct, widthPct)}%` }}
                        className={`absolute top-1 bottom-1 rounded border px-1.5 flex items-center text-[10px] font-semibold truncate ${palette}`}
                        title={`${s.label || v?.label}: ${formatStudioDurationPrecise(
                          s.destinationStartSeconds
                        )} -> ${formatStudioDurationPrecise(s.destinationStartSeconds + len)}`}
                      >
                        {s.label || v?.label}
                      </div>
                    );
                  })}
              </div>
            </div>
          )}

          {/* Full Assembly Preview Decoded Waveform Player (Stage 06 / Stage 08) */}
          {(hasPreviewWav || hasMasterWav) && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/[0.04] p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const el = previewAudioRef.current;
                      if (!el) return;
                      if (previewPlaying) {
                        el.pause();
                        setPreviewPlaying(false);
                      } else {
                        const asset = hasPreviewWav ? 'assembly_preview' : 'master_audio';
                        setAuditionUrl(
                          `/api/admin/pipeline/drafts/${encodeURIComponent(draftId)}/media?asset=${asset}`
                        );
                        setTimeout(() => {
                          previewAudioRef.current
                            ?.play()
                            .then(() => setPreviewPlaying(true))
                            .catch(() => {});
                        }, 40);
                      }
                    }}
                    className="w-8 h-8 rounded-full bg-emerald-500 hover:bg-emerald-400 text-black flex items-center justify-center shrink-0"
                  >
                    {previewPlaying ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current ml-0.5" />}
                  </button>
                  <div>
                    <div className="font-bold text-white text-xs">
                      {hasPreviewWav ? 'Full Assembly Preview WAV (Stage 06)' : 'Authoritative Master WAV (Stage 08)'}
                    </div>
                    <div className="font-mono text-[10.5px] text-white/60">
                      {formatStudioDurationPrecise(previewCurrentTime)} /{' '}
                      {formatStudioDurationPrecise(
                        diagnostics?.previewAudio?.durationSeconds ||
                          draft?.masterAudio?.durationSeconds ||
                          liveMath.assembledDurationSeconds
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {liveMath.transitionBoundaries.map((tb) => (
                    <button
                      key={tb.boundaryIndex}
                      type="button"
                      onClick={() => handleAuditionTransition(tb.atMasterSeconds)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/40 text-cyan-200 text-[10px] font-semibold"
                    >
                      <Volume2 className="w-3 h-3" /> Splice #{tb.boundaryIndex} (@{' '}
                      {formatStudioDurationPrecise(tb.atMasterSeconds)})
                    </button>
                  ))}

                  {onOpenPrecisionAudioCutter && (
                    <button
                      type="button"
                      data-testid="assembly-master-edit-cut-btn"
                      onClick={() => onOpenPrecisionAudioCutter({ scope: 'master' })}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-black text-[10.5px] font-bold shadow"
                    >
                      <Scissors className="w-3 h-3" /> Edit &amp; Cut Audio
                    </button>
                  )}
                </div>
              </div>

              <RealWaveformCanvas
                draftId={draftId}
                target={hasPreviewWav ? 'preview' : 'master'}
                shaKey={diagnostics?.previewAudio?.sha256 || draft?.masterAudio?.sha256}
                buckets={360}
                height={60}
                currentTimeSeconds={previewCurrentTime}
                markersSeconds={liveMath.transitionBoundaries.map((b) => ({
                  atSeconds: b.atMasterSeconds,
                  label: `${b.fromLabel} -> ${b.toLabel}`,
                }))}
                onSeek={(sec) => {
                  const asset = hasPreviewWav ? 'assembly_preview' : 'master_audio';
                  playBoundedWindow(
                    `/api/admin/pipeline/drafts/${encodeURIComponent(draftId)}/media?asset=${asset}`,
                    sec
                  );
                }}
              />
            </div>
          )}

          {/* EDL Timeline Diagnostic Issues (Overlaps, Gaps, Clipping, Format Mismatches) */}
          {liveMath.issues.length > 0 && (
            <div className="space-y-1.5">
              {liveMath.issues.map((iss, idx) => (
                <div
                  key={idx}
                  className={`rounded-lg border px-3 py-1.5 text-[11px] flex items-center gap-2 ${
                    iss.severity === 'critical'
                      ? 'border-red-500/45 bg-red-500/10 text-red-200'
                      : iss.severity === 'warning'
                      ? 'border-amber-500/45 bg-amber-500/10 text-amber-200'
                      : 'border-cyan-500/30 bg-cyan-500/10 text-cyan-100'
                  }`}
                >
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>{iss.message}</span>
                </div>
              ))}
            </div>
          )}

          {/* 05. INTELLIGENT MUSICAL CONTINUITY ADVISOR */}
          {(diagnostics?.transitionAdvice?.length || 0) > 0 && (
            <div className="rounded-xl border border-cyan-500/30 bg-cyan-950/20 p-3 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-bold text-cyan-300 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Intelligent Musical Continuity Advisor (Advisory — Requires Admin Approval)</span>
                </div>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() =>
                    postAssemblyAction(
                      { action: 'mark_continuity_reviewed' },
                      'Stage 05 Complete: Musical continuity reviewed and confirmed.'
                    )
                  }
                  className={`px-2.5 py-1 rounded-lg text-[10.5px] font-bold border ${
                    continuityReviewed
                      ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                      : 'bg-cyan-500 text-black border-cyan-400 hover:bg-cyan-400'
                  }`}
                >
                  {continuityReviewed ? '✓ Stage 05 Continuity Reviewed' : 'Confirm Continuity Review (Stage 05)'}
                </button>
              </div>

              {diagnostics!.transitionAdvice.map((adv: any, i: number) => (
                <div key={i} className="rounded-lg border border-white/10 bg-black/45 p-2.5 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-semibold text-white text-[11px]">
                      Boundary #{adv.boundaryIndex}: {adv.fromLabel} &rarr; {adv.toLabel}
                      <span className="ml-2 font-mono text-[10px] text-cyan-300">
                        ({adv.fromKey} @ ~{adv.fromBpm} BPM &rarr; {adv.toKey} @ ~{adv.toBpm} BPM • Key Match{' '}
                        {Math.round((adv.keyCompatibilityScore || 0.9) * 100)}%)
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => applyContinuityProposal(adv)}
                      className="px-2.5 py-1 rounded bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-200 font-semibold text-[10px]"
                    >
                      Apply Proposed Cut &amp; Transition
                    </button>
                  </div>

                  <p className="text-[11px] text-cyan-100/85">{adv.rationale}</p>

                  {Array.isArray(adv.findings) && adv.findings.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[10px]">
                      {adv.findings.map((f: any, fi: number) => (
                        <div
                          key={fi}
                          className={`rounded px-2 py-1 border ${
                            f.severity === 'warning'
                              ? 'border-amber-500/35 bg-amber-500/10 text-amber-200'
                              : f.severity === 'good'
                              ? 'border-emerald-500/25 bg-emerald-500/[0.06] text-emerald-200'
                              : 'border-white/10 bg-white/[0.03] text-white/75'
                          }`}
                        >
                          {f.summary}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* SEGMENT-BY-SEGMENT EDL CARDS */}
          <div className="space-y-2.5">
            {liveMath.normalizedSegments.map((seg, idx) => {
              const v = variantsMap[seg.sourceVariantId];
              if (!v) return null;
              const bounds = diagnostics?.acousticBounds?.[v.variantId];
              const segDur = Math.max(0, (seg.sourceOutSeconds || v.durationSeconds) - seg.sourceInSeconds);
              const isSegOpen = expandedSegmentId === seg.segmentId;

              return (
                <div
                  key={seg.segmentId}
                  className={`rounded-xl border p-3 space-y-2.5 text-xs ${
                    seg.enabled ? 'border-white/15 bg-white/[0.04]' : 'border-white/5 bg-white/[0.01] opacity-55'
                  }`}
                >
                  {/* Extension Overlap & Crossfade Seam Bar Before Segment 2+ */}
                  {idx > 0 && seg.enabled && (
                    <div
                      data-testid={`segment-overlap-seam-${idx}`}
                      className="rounded-xl border border-cyan-400/40 bg-cyan-500/[0.09] p-2.5 space-y-2 text-[11px]"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-extrabold text-cyan-200">
                            Seam #{idx} Overlap &amp; Transition (enters @{' '}
                            {formatStudioDurationPrecise(seg.destinationStartSeconds)}):
                          </span>
                          <select
                            value={seg.transition?.type || 'cut'}
                            onChange={(e) => {
                              const tType = e.target.value as any;
                              updateSegment(idx, {
                                transition:
                                  tType === 'crossfade'
                                    ? { type: 'crossfade', durationSeconds: seg.transition?.durationSeconds || 1.5 }
                                    : tType === 'intentional_silence'
                                    ? {
                                        type: 'intentional_silence',
                                        durationSeconds: seg.transition?.durationSeconds || 1.0,
                                      }
                                    : { type: tType },
                              });
                            }}
                            className="rounded bg-black/70 border border-cyan-400/35 px-2 py-0.5 text-white text-[11px] font-semibold"
                          >
                            <option value="cut">Direct Cut (0.0s)</option>
                            <option value="gapless">Gapless Splice</option>
                            <option value="crossfade">Overlap / Smooth Crossfade</option>
                            <option value="intentional_silence">Intentional Silence Gap</option>
                          </select>

                          {(seg.transition?.type === 'crossfade' ||
                            seg.transition?.type === 'intentional_silence') && (
                            <label className="inline-flex items-center gap-1 font-mono text-cyan-200">
                              <input
                                type="number"
                                min={0.05}
                                max={seg.transition.type === 'crossfade' ? 15.0 : 30.0}
                                step={0.1}
                                value={seg.transition.durationSeconds ?? 1.5}
                                onChange={(e) =>
                                  updateSegment(idx, {
                                    transition: {
                                      type: seg.transition.type,
                                      durationSeconds: Math.max(0.05, parseFloat(e.target.value) || 1.0),
                                    },
                                  })
                                }
                                className="w-16 rounded bg-black/70 border border-cyan-400/40 px-1.5 py-0.5 text-center font-bold text-cyan-200"
                              />
                              <span>sec</span>
                            </label>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={() => handleAuditionTransition(seg.destinationStartSeconds)}
                          className="inline-flex items-center gap-1 rounded-lg bg-cyan-500/25 hover:bg-cyan-500/35 border border-cyan-400/50 px-2.5 py-1 text-[10.5px] font-bold text-cyan-100"
                        >
                          <Volume2 className="w-3 h-3" /> Audition Overlap Seam
                        </button>
                      </div>

                      {/* Quick 1-Click Overlap Preset Chips */}
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                        <div className="flex flex-wrap items-center gap-1">
                          <span className="text-[10px] text-white/55 mr-1">Quick Overlap:</span>
                          {[
                            { sec: 0, label: '0s Cut' },
                            { sec: 0.8, label: '0.8s' },
                            { sec: 1.5, label: '1.5s Crossfade' },
                            { sec: 2.5, label: '2.5s Overlap' },
                            { sec: 4.0, label: '4.0s Overlap' },
                            { sec: 6.0, label: '6.0s Overlap' },
                          ].map((p) => {
                            const activeChip =
                              p.sec === 0
                                ? (seg.transition?.type || 'cut') === 'cut'
                                : seg.transition?.type === 'crossfade' &&
                                  Math.abs(Number(seg.transition?.durationSeconds || 0) - p.sec) < 0.05;
                            return (
                              <button
                                key={p.label}
                                type="button"
                                onClick={() =>
                                  updateSegment(idx, {
                                    transition:
                                      p.sec === 0
                                        ? { type: 'cut' }
                                        : { type: 'crossfade', durationSeconds: p.sec },
                                  })
                                }
                                className={`rounded border px-2 py-0.5 font-mono text-[10px] transition-colors ${
                                  activeChip
                                    ? 'border-cyan-300 bg-cyan-400 text-black font-extrabold'
                                    : 'border-white/15 bg-black/45 text-white/75 hover:text-white'
                                }`}
                              >
                                {p.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Segment Header Row */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <input
                        type="checkbox"
                        checked={seg.enabled}
                        onChange={(e) => updateSegment(idx, { enabled: e.target.checked })}
                        title="Enable or disable segment"
                      />
                      <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 font-mono font-bold text-[10px]">
                        SEG #{idx + 1}
                      </span>
                      <input
                        type="text"
                        value={seg.label || ''}
                        onChange={(e) => updateSegment(idx, { label: e.target.value })}
                        placeholder={v.label}
                        className="rounded bg-black/40 border border-white/15 px-2 py-0.5 text-xs font-semibold text-white w-36"
                      />
                      <select
                        value={seg.sectionRole || 'full_part'}
                        onChange={(e) =>
                          updateSegment(idx, { sectionRole: e.target.value as MusicalSectionRole })
                        }
                        className="rounded bg-black/40 border border-white/15 px-2 py-0.5 text-[11px] text-amber-200"
                      >
                        {SECTION_ROLES.map((r) => (
                          <option key={r.value} value={r.value}>
                            {r.label}
                          </option>
                        ))}
                      </select>
                      <span className="text-[11px] text-white/50 font-mono">
                        Source: {v.label} ({formatStudioDurationPrecise(segDur)})
                      </span>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleAuditionSegment(seg)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/35 text-emerald-200 text-[10px] font-semibold"
                        title="Audition trimmed segment window"
                      >
                        <Play className="w-3 h-3 fill-current" /> Audition
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          postAssemblyAction(
                            { action: 'duplicate_segment', segmentId: seg.segmentId },
                            'Duplicated segment in assembly.'
                          )
                        }
                        className="p-1 rounded bg-white/5 hover:bg-white/15 text-white/75"
                        title="Duplicate segment (no file duplication)"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => moveSegment(idx, -1)}
                        className="p-1 rounded bg-white/5 hover:bg-white/15 text-white/75 disabled:opacity-30"
                        title="Move segment earlier"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === segments.length - 1}
                        onClick={() => moveSegment(idx, 1)}
                        className="p-1 rounded bg-white/5 hover:bg-white/15 text-white/75 disabled:opacity-30"
                        title="Move segment later"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          postAssemblyAction(
                            { action: 'remove_segment', segmentId: seg.segmentId },
                            'Segment moved to Removed Segments bin (can be restored anytime).'
                          )
                        }
                        className="p-1 rounded bg-white/5 hover:bg-red-500/20 text-white/65 hover:text-red-300"
                        title="Remove segment from assembly (restorable)"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setExpandedSegmentId(isSegOpen ? null : seg.segmentId)}
                        className="px-2 py-1 rounded bg-white/10 hover:bg-white/20 text-[10px] text-white"
                      >
                        {isSegOpen ? 'Less' : 'DSP & Waveform'}
                      </button>
                    </div>
                  </div>

                  {/* Primary Timestamps Row: Source Start, Source End, Destination Timestamp */}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <DualAudioTimestampField
                        label="Src In"
                        min={0}
                        max={Math.max(0, (seg.sourceOutSeconds || v.durationSeconds) - 0.1)}
                        value={seg.sourceInSeconds}
                        onChange={(seconds) => updateSegment(idx, { sourceInSeconds: seconds })}
                      />
                      <DualAudioTimestampField
                        label="Src Out"
                        min={seg.sourceInSeconds + 0.1}
                        max={v.durationSeconds}
                        value={seg.sourceOutSeconds || v.durationSeconds}
                        onChange={(seconds) => updateSegment(idx, { sourceOutSeconds: seconds })}
                      />
                      <DualAudioTimestampField
                        label="Dest Start"
                        tone="cyan"
                        min={0}
                        disabled={!seg.manualDestinationTimestamp}
                        value={seg.destinationStartSeconds}
                        onChange={(seconds) => updateSegment(idx, {
                          destinationStartSeconds: seconds,
                          manualDestinationTimestamp: true,
                        })}
                      />

                      <label className="inline-flex items-center gap-1 text-[10px] text-white/55 font-sans">
                        <input
                          type="checkbox"
                          checked={Boolean(seg.manualDestinationTimestamp)}
                          onChange={(e) => updateSegment(idx, { manualDestinationTimestamp: e.target.checked })}
                        />
                        Pin Dest
                      </label>
                    </div>

                    {bounds && (
                      <button
                        type="button"
                        onClick={() =>
                          updateSegment(idx, {
                            sourceInSeconds: bounds.leadingSilenceEndSeconds,
                            sourceOutSeconds: bounds.trailingSilenceStartSeconds,
                          })
                        }
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/20 text-[10px] text-amber-200 font-sans"
                      >
                        <Scissors className="w-3 h-3" /> Trim Silence ({bounds.leadingSilenceEndSeconds}s–
                        {bounds.trailingSilenceStartSeconds}s)
                      </button>
                    )}
                  </div>

                  {/* Medley Song Provenance & Chapter Identity Row (Mode 04 Medley) */}
                  {(mode === 'medley' || seg.sectionRole === 'medley_chapter') && (
                    <div className="rounded-lg border border-purple-500/30 bg-purple-500/[0.06] p-2.5 grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
                      <input
                        type="text"
                        value={seg.medleyChapter?.songTitle || ''}
                        onChange={(e) =>
                          updateSegment(idx, {
                            medleyChapter: { ...(seg.medleyChapter || { songTitle: '' }), songTitle: e.target.value },
                          })
                        }
                        placeholder="Medley Song Title *"
                        className="rounded bg-black/50 border border-white/15 px-2 py-1 text-white"
                      />
                      <input
                        type="text"
                        value={seg.medleyChapter?.lyricist || ''}
                        onChange={(e) =>
                          updateSegment(idx, {
                            medleyChapter: {
                              ...(seg.medleyChapter || { songTitle: seg.label || v.label }),
                              lyricist: e.target.value,
                            },
                          })
                        }
                        placeholder="Poet / Lyricist (Authorship)"
                        className="rounded bg-black/50 border border-white/15 px-2 py-1 text-white"
                      />
                      <input
                        type="text"
                        value={seg.medleyChapter?.lyricIdentity || ''}
                        onChange={(e) =>
                          updateSegment(idx, {
                            medleyChapter: {
                              ...(seg.medleyChapter || { songTitle: seg.label || v.label }),
                              lyricIdentity: e.target.value,
                            },
                          })
                        }
                        placeholder="Kalam / Lyric Identity & Provenance"
                        className="rounded bg-black/50 border border-white/15 px-2 py-1 text-white"
                      />
                    </div>
                  )}

                  {/* Expanded Segment Real Decoded Waveform + DSP Controls (Gain, Loudness Norm, Fade In/Out, Pan, Silence) */}
                  {isSegOpen && (
                    <div className="pt-2 border-t border-white/10 space-y-2.5">
                      <RealWaveformCanvas
                        draftId={draftId}
                        target="variant"
                        variantId={v.variantId}
                        shaKey={v.sha256}
                        height={54}
                        trimInSeconds={seg.sourceInSeconds}
                        trimOutSeconds={seg.sourceOutSeconds || v.durationSeconds}
                        fadeInSeconds={seg.fadeInSeconds || 0}
                        fadeOutSeconds={seg.fadeOutSeconds || 0}
                        onSeek={(sec) =>
                          playBoundedWindow(
                            `/api/admin/pipeline/drafts/${encodeURIComponent(
                              draftId
                            )}/media?asset=variant&variantId=${encodeURIComponent(v.variantId)}`,
                            sec
                          )
                        }
                      />

                      <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-[11px]">
                        <label className="space-y-0.5">
                          <span className="text-[10px] text-white/55 block">Gain (dB)</span>
                          <input
                            type="number"
                            min={-24}
                            max={12}
                            step={0.5}
                            value={seg.gainDb ?? 0}
                            onChange={(e) => updateSegment(idx, { gainDb: parseFloat(e.target.value) || 0 })}
                            className="w-full rounded bg-black/50 border border-white/15 px-2 py-1 font-mono text-white"
                          />
                        </label>

                        <label className="space-y-0.5">
                          <span className="text-[10px] text-white/55 block">Fade In (s)</span>
                          <input
                            type="number"
                            min={0}
                            max={10}
                            step={0.1}
                            value={seg.fadeInSeconds ?? 0}
                            onChange={(e) =>
                              updateSegment(idx, { fadeInSeconds: Math.max(0, parseFloat(e.target.value) || 0) })
                            }
                            className="w-full rounded bg-black/50 border border-white/15 px-2 py-1 font-mono text-white"
                          />
                        </label>

                        <label className="space-y-0.5">
                          <span className="text-[10px] text-white/55 block">Fade Out (s)</span>
                          <input
                            type="number"
                            min={0}
                            max={10}
                            step={0.1}
                            value={seg.fadeOutSeconds ?? 0}
                            onChange={(e) =>
                              updateSegment(idx, { fadeOutSeconds: Math.max(0, parseFloat(e.target.value) || 0) })
                            }
                            className="w-full rounded bg-black/50 border border-white/15 px-2 py-1 font-mono text-white"
                          />
                        </label>

                        <label className="space-y-0.5">
                          <span className="text-[10px] text-white/55 block">Balance (L/R)</span>
                          <input
                            type="number"
                            min={-1}
                            max={1}
                            step={0.1}
                            value={seg.pan ?? 0}
                            onChange={(e) =>
                              updateSegment(idx, {
                                pan: Math.max(-1, Math.min(1, parseFloat(e.target.value) || 0)),
                              })
                            }
                            className="w-full rounded bg-black/50 border border-white/15 px-2 py-1 font-mono text-white"
                          />
                        </label>

                        <label className="space-y-0.5">
                          <span className="text-[10px] text-white/55 block">Silence After (s)</span>
                          <input
                            type="number"
                            min={0}
                            max={30}
                            step={0.25}
                            value={seg.intentionalSilenceAfterSeconds ?? 0}
                            onChange={(e) =>
                              updateSegment(idx, {
                                intentionalSilenceAfterSeconds: Math.max(0, parseFloat(e.target.value) || 0),
                              })
                            }
                            className="w-full rounded bg-black/50 border border-white/15 px-2 py-1 font-mono text-white"
                          />
                        </label>

                        <label className="flex items-center gap-1.5 pt-4 text-[10.5px] text-amber-200">
                          <input
                            type="checkbox"
                            checked={Boolean(seg.normalizeLoudness)}
                            onChange={(e) => updateSegment(idx, { normalizeLoudness: e.target.checked })}
                          />
                          <span>Loudness Norm</span>
                        </label>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Removed Segments Trash Bin (Restore Removed Segment) */}
          {removedSegments.length > 0 && (
            <div className="rounded-xl border border-white/10 bg-white/[0.02] p-2.5 space-y-1.5 text-[11px]">
              <div className="text-white/60 font-semibold">
                Removed Assembly Segments ({removedSegments.length}) — Underlying audio preserved
              </div>
              <div className="flex flex-wrap gap-1.5">
                {removedSegments.map((rs) => (
                  <button
                    key={rs.segmentId}
                    type="button"
                    onClick={() =>
                      postAssemblyAction(
                        { action: 'restore_removed_segment', segmentId: rs.segmentId },
                        `Restored "${rs.label || rs.segmentId}" to assembly.`
                      )
                    }
                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white/10 hover:bg-white/20 text-white text-[10px]"
                  >
                    <RotateCcw className="w-3 h-3 text-amber-400" /> Restore {rs.label || rs.segmentId}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Medley Chapter Timestamps Summary */}
          {mode === 'medley' && liveMath.chapters.length > 0 && (
            <div className="rounded-xl border border-purple-500/30 bg-purple-950/20 p-3 space-y-1.5 text-[11px]">
              <div className="font-bold text-purple-200">Medley Chapter Timestamps &amp; Provenance</div>
              {liveMath.chapters.map((ch) => (
                <div key={ch.segmentId} className="flex flex-wrap items-center justify-between gap-2 text-white/80">
                  <span>
                    <strong className="font-mono text-purple-300">
                      [{formatStudioDurationPrecise(ch.startSeconds)}]
                    </strong>{' '}
                    {ch.songTitle}
                    {ch.lyricist ? ` — ${ch.lyricist}` : ''}
                  </span>
                  <span className="font-mono text-[10px] text-white/45">{ch.sourceProvenance}</span>
                </div>
              ))}
            </div>
          )}

          {/* 07. AUTHORITATIVE MASTER AUDIO PROVENANCE RECEIPT */}
          {draft?.masterAudio?.sha256 && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/15 p-3 space-y-1 text-[10.5px] font-mono text-emerald-200/90">
              <div className="font-sans font-bold text-xs text-emerald-300">
                Authoritative Master Audio Provenance (48 kHz / 16-bit Stereo PCM WAV)
              </div>
              <div>Master SHA-256: {draft.masterAudio.sha256}</div>
              <div>
                Duration: {formatStudioDurationPrecise(draft.masterAudio.durationSeconds)} (
                {draft.masterAudio.durationSeconds}s) • Assembly Rev {draft.masterAudio.assemblyRevision ?? draft.currentRevision} • Engine:{' '}
                {draft.masterAudio.provenance?.engineUsed || 'native_pcm_wav'}
              </div>
              {draft.masterAudio.sourceChecksums && (
                <div className="text-white/55 truncate">
                  Source Checksums:{' '}
                  {Object.entries(draft.masterAudio.sourceChecksums)
                    .map(([vid, sha]) => `${variantsMap[vid]?.label || vid}:${String(sha).slice(0, 8)}`)
                    .join(' • ')}
                </div>
              )}
            </div>
          )}

          {/* 06. MANDATORY SEQUENTIAL STAGE GATE ACTION BAR */}
          <div className="pt-2 border-t border-white/10 space-y-2.5">
            {diagnostics?.blockReason && !isMasterApproved && (
              <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
                <strong>Active Production Gate:</strong> {diagnostics.blockReason}
              </div>
            )}

            {notice && (
              <div
                role="status"
                className={`rounded-lg border px-3 py-2 text-[11px] ${
                  notice.type === 'ok'
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                    : 'border-red-500/40 bg-red-500/10 text-red-200'
                }`}
              >
                {notice.text}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              {edlDirty && (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={handleSaveAssembly}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-500 text-black text-xs font-bold hover:bg-amber-400 disabled:opacity-50"
                >
                  Save EDL Draft (Stage 04)
                </button>
              )}

              {approvalRequired && (
                <>
                  <button
                    type="button"
                    disabled={busyAction !== null || liveMath.enabledSegmentCount === 0}
                    onClick={handleGeneratePreview}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 text-white text-xs font-semibold disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${busyAction === 'render_preview' ? 'animate-spin' : ''}`} />
                    {busyAction === 'render_preview'
                      ? 'Rendering Preview…'
                      : hasPreviewWav
                      ? 'Refresh Assembly Preview (Stage 06)'
                      : 'Generate Assembly Preview (Stage 06)'}
                  </button>

                  <button
                    type="button"
                    disabled={
                      busyAction !== null ||
                      edlDirty ||
                      !hasPreviewWav ||
                      isEdlApproved
                    }
                    onClick={() =>
                      postAssemblyAction(
                        { action: 'approve_assembly' },
                        'Stage 07 Complete: Assembly Approved! Click "Render Authoritative 48kHz Master WAV (Stage 08)" to generate the master.'
                      )
                    }
                    className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold disabled:opacity-50 ${
                      isEdlApproved
                        ? 'bg-emerald-500/20 border border-emerald-500/40 text-emerald-300'
                        : 'bg-emerald-500 hover:bg-emerald-400 text-black font-bold'
                    }`}
                  >
                    <ShieldCheck className="w-4 h-4" />
                    {isEdlApproved ? 'Stage 07 Approved' : 'Approve Assembly (Stage 07)'}
                  </button>
                </>
              )}

              <button
                type="button"
                disabled={
                  busyAction !== null ||
                  edlDirty ||
                  liveMath.enabledSegmentCount === 0 ||
                  (approvalRequired && !isEdlApproved)
                }
                onClick={handleRenderAuthoritativeMaster}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500/25 hover:bg-amber-500/35 border border-amber-400/50 text-amber-200 text-xs font-bold disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${busyAction === 'render_master' ? 'animate-spin' : ''}`} />
                {busyAction === 'render_master'
                  ? 'Rendering 48kHz Master…'
                  : 'Render Authoritative 48kHz Master WAV (Stage 08)'}
              </button>

              {isMasterApproved && onStartApprovedProduction && (
                <button
                  type="button"
                  disabled={Boolean(productionBusy) || busyAction !== null}
                  onClick={() => void onStartApprovedProduction()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-black text-xs font-bold disabled:opacity-50 ml-auto"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Synchronize &amp; Produce All 4 Masters
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
