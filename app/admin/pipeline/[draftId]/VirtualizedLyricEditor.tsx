'use client';

/**
 * app/admin/pipeline/[draftId]/VirtualizedLyricEditor.tsx
 *
 * SufiPulse Studio — Phases SC01 (BUG-02), SC04, SC05, SC09, SC10:
 * Virtualized Four-Language & Word-Timing Cue Editor with:
 *  - Windowed DOM rendering (~12 visible rows instead of 159+ full cards, cutting DOM buttons by >85%)
 *  - Debounced auto-save (~550ms) + pre-action flush + `expectedStorageRevision` optimistic concurrency
 *  - Automatic manual timing lock (`🔒 Locked`) whenever an operator nudges/edits timestamps
 *  - Bidirectional Seconds <-> MM:SS.ss formatting
 *  - Multi-line region selection for Lock/Unlock, Selected-Region Vocal Sync, and Selected-Line 4-Language Regeneration
 *  - Integrated 7-Check Multilingual Defect Scanner filter & jump-to-defect
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Languages,
  Lock,
  Play,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Unlock,
} from 'lucide-react';
import {
  formatVocalOnsetClock,
  parseVocalOnsetInput,
} from '@/lib/vocal-onset-instrumental';
import {
  scanMultilingualCaptionDefects,
  type MultilingualDefectScanReport,
} from '@/lib/multilingual-defect-scanner';
import type {
  ReconciledLine,
  VocalOnsetAndInstrumentalConfig,
} from '@/server/types/pipeline-draft';

export interface VirtualizedLyricEditorProps {
  draftId: string;
  lines: ReconciledLine[];
  storageRevision?: number;
  masterDurationSeconds: number;
  audioCurrentTime: number;
  vocalOnsetConfig?: VocalOnsetAndInstrumentalConfig | null;
  isInstrumentalComposition?: boolean;
  onAuditionSegment: (startSeconds: number, endSeconds: number) => void;
  onSeekToTime?: (seconds: number) => void;
  onDraftUpdated: (nextDraft?: any) => void | Promise<void>;
}

const COMPACT_ROW_HEIGHT = 82;
const VIEWPORT_HEIGHT = 560;
const OVERSCAN_ROWS = 4;

type FilterMode = 'all' | 'defects' | 'low_confidence' | 'locked' | 'unlocked';

export function VirtualizedLyricEditor({
  draftId,
  lines: serverLines,
  storageRevision,
  masterDurationSeconds,
  audioCurrentTime,
  vocalOnsetConfig,
  isInstrumentalComposition = false,
  onAuditionSegment,
  onSeekToTime,
  onDraftUpdated,
}: VirtualizedLyricEditorProps) {
  const [workingLines, setWorkingLines] = useState<ReconciledLine[]>(() =>
    structuredClone(serverLines || [])
  );
  const [currentStorageRev, setCurrentStorageRev] = useState<number | undefined>(storageRevision);
  const [dirty, setDirty] = useState(false);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'conflict' | 'error'>('idle');
  const [saveMessage, setSaveMessage] = useState<string>('');

  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [timeFormatClock, setTimeFormatClock] = useState(true);
  const [followPlayhead, setFollowPlayhead] = useState(false);
  const [jumpCueInput, setJumpCueInput] = useState('');

  const [selectedIndices, setSelectedIndices] = useState<Set<number>>(new Set());
  const [expandedScriptsIdx, setExpandedScriptsIdx] = useState<number | null>(null);
  const [expandedWordsIdx, setExpandedWordsIdx] = useState<number | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [regionBusy, setRegionBusy] = useState<string | null>(null);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestWorkingRef = useRef<ReconciledLine[]>(workingLines);
  latestWorkingRef.current = workingLines;

  // Keep workingLines synced with server whenever clean
  useEffect(() => {
    if (!dirty) {
      setWorkingLines(structuredClone(serverLines || []));
      setCurrentStorageRev(storageRevision);
    }
  }, [serverLines, storageRevision, dirty]);

  const defectReport: MultilingualDefectScanReport = useMemo(
    () =>
      scanMultilingualCaptionDefects({
        lines: workingLines,
        vocalOnsetConfig,
        isInstrumentalComposition,
      }),
    [workingLines, vocalOnsetConfig, isInstrumentalComposition]
  );

  const defectIndicesSet = useMemo(() => {
    const s = new Set<number>();
    for (const d of defectReport.defects) s.add(d.lineIndex);
    return s;
  }, [defectReport]);

  const flushSaveNow = useCallback(
    async (linesToSave?: ReconciledLine[], label?: string) => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      const payloadLines = linesToSave || latestWorkingRef.current;
      if (!payloadLines.length) return true;

      setSaveState('saving');
      setSaveMessage('Auto-saving verified cues…');
      try {
        const res = await fetch(
          `/api/admin/pipeline/drafts/${encodeURIComponent(draftId)}/timeline`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'save_lines',
              lines: payloadLines,
              audioAlignmentReviewed: true,
              expectedStorageRevision: currentStorageRev,
              changeLabel: label || 'Auto-saved cue editor changes',
            }),
          }
        );
        const data = await res.json().catch(() => ({}));
        if (res.status === 409) {
          setSaveState('conflict');
          setSaveMessage(
            data.error || 'Another tab updated this draft. Click Reload Latest to merge safely.'
          );
          return false;
        }
        if (!res.ok) {
          setSaveState('error');
          setSaveMessage(data.error || 'Could not auto-save cue edit (check overlap bounds).');
          return false;
        }
        setDirty(false);
        if (typeof data.storageRevision === 'number') {
          setCurrentStorageRev(data.storageRevision);
        }
        if (data.masterTimeline?.lines) {
          setWorkingLines(structuredClone(data.masterTimeline.lines));
        }
        setSaveState('saved');
        setSaveMessage(
          data.translationOnlyEdit
            ? 'Saved 4-script text (Master WAV & Clean videos untouched)'
            : 'Saved & auto-locked manual timing'
        );
        if (data.draft) {
          await onDraftUpdated(data.draft);
        }
        return true;
      } catch (err: any) {
        setSaveState('error');
        setSaveMessage(err?.message || 'Network pause — changes remain buffered in editor.');
        return false;
      }
    },
    [draftId, currentStorageRev, onDraftUpdated]
  );

  const scheduleDebouncedSave = useCallback(
    (nextLines: ReconciledLine[], label?: string) => {
      setWorkingLines(nextLines);
      latestWorkingRef.current = nextLines;
      setDirty(true);
      setSaveState('saving');
      setSaveMessage('Pending auto-save…');
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = setTimeout(() => {
        void flushSaveNow(nextLines, label);
      }, 550);
    },
    [flushSaveNow]
  );

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    };
  }, []);

  // Filtered indices into `workingLines`
  const filteredIndices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const out: number[] = [];
    for (let i = 0; i < workingLines.length; i++) {
      const l = workingLines[i];
      if (!l || l.isProductionDirection) continue;
      if (filterMode === 'defects' && !defectIndicesSet.has(i)) continue;
      if (
        filterMode === 'low_confidence' &&
        Number(l.confidence ?? 1) >= 0.65 &&
        l.alignmentMode !== 'interpolated_between_anchors'
      ) {
        continue;
      }
      if (filterMode === 'locked' && !l.manualTimingLocked) continue;
      if (filterMode === 'unlocked' && l.manualTimingLocked) continue;

      if (q) {
        const hay = `${l.vocalIndex || i + 1} ${l.text || ''} ${l.romanUrdu || ''} ${
          l.urduNastaliq || ''
        } ${l.devanagariUrdu || ''} ${l.englishTranslation || ''}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      out.push(i);
    }
    return out;
  }, [workingLines, filterMode, defectIndicesSet, searchQuery]);

  // Active playhead line index
  const activeLineIdx = useMemo(() => {
    for (let i = 0; i < workingLines.length; i++) {
      const l = workingLines[i];
      if (audioCurrentTime >= l.startSeconds - 0.05 && audioCurrentTime <= l.endSeconds + 0.15) {
        return i;
      }
    }
    return -1;
  }, [workingLines, audioCurrentTime]);

  useEffect(() => {
    if (!followPlayhead || activeLineIdx < 0 || !viewportRef.current) return;
    const posInFiltered = filteredIndices.indexOf(activeLineIdx);
    if (posInFiltered < 0) return;
    const targetTop = Math.max(0, posInFiltered * COMPACT_ROW_HEIGHT - VIEWPORT_HEIGHT * 0.35);
    viewportRef.current.scrollTop = targetTop;
  }, [followPlayhead, activeLineIdx, filteredIndices]);

  // Virtualized window math (when a row is expanded, we disable absolute positioning on the small slice or render windowed slice cleanly!)
  const totalRows = filteredIndices.length;
  const visibleCount = Math.ceil(VIEWPORT_HEIGHT / COMPACT_ROW_HEIGHT) + OVERSCAN_ROWS * 2;
  const startPos = Math.max(0, Math.floor(scrollTop / COMPACT_ROW_HEIGHT) - OVERSCAN_ROWS);
  const endPos = Math.min(totalRows, startPos + visibleCount);
  const topSpacerHeight = startPos * COMPACT_ROW_HEIGHT;
  const bottomSpacerHeight = Math.max(0, (totalRows - endPos) * COMPACT_ROW_HEIGHT);
  const visibleSlice = filteredIndices.slice(startPos, endPos);

  const nudgeLineTime = (lineIdx: number, field: 'startSeconds' | 'endSeconds', newRawSec: number) => {
    const next = structuredClone(workingLines);
    const target = next[lineIdx];
    if (!target) return;

    const prevEnd = lineIdx > 0 ? next[lineIdx - 1].endSeconds : 0;
    const nextStart =
      lineIdx + 1 < next.length ? next[lineIdx + 1].startSeconds : masterDurationSeconds;

    let ns = target.startSeconds;
    let ne = target.endSeconds;
    if (field === 'startSeconds') {
      ns = Number(Math.max(prevEnd, Math.min(ne - 0.1, newRawSec)).toFixed(2));
    } else {
      ne = Number(Math.min(nextStart, Math.max(ns + 0.1, newRawSec)).toFixed(2));
    }

    const oldSpan = Math.max(0.05, target.endSeconds - target.startSeconds);
    const newSpan = Math.max(0.05, ne - ns);
    if (Array.isArray(target.words) && target.words.length > 0) {
      target.words = target.words.map((w) => {
        const relS = Math.max(0, Math.min(1, (w.startSeconds - target.startSeconds) / oldSpan));
        const relE = Math.max(relS + 0.02, Math.min(1, (w.endSeconds - target.startSeconds) / oldSpan));
        const ws = Number((ns + relS * newSpan).toFixed(2));
        const we = Number(Math.min(ne, Math.max(ws + 0.04, ns + relE * newSpan)).toFixed(2));
        return { ...w, startSeconds: ws, endSeconds: we, manualTimingLocked: true };
      });
    }

    target.startSeconds = ns;
    target.endSeconds = ne;
    target.manualTimingLocked = true;
    target.manualTimingUpdatedAt = new Date().toISOString();
    scheduleDebouncedSave(next, `Adjusted Cue #${target.vocalIndex || lineIdx + 1} timing`);
  };

  const updateLineTranslation = (
    lineIdx: number,
    field: 'urduNastaliq' | 'romanUrdu' | 'devanagariUrdu' | 'englishTranslation',
    val: string
  ) => {
    const next = structuredClone(workingLines);
    if (!next[lineIdx]) return;
    next[lineIdx][field] = val;
    scheduleDebouncedSave(next, `Edited ${field} on Cue #${next[lineIdx].vocalIndex || lineIdx + 1}`);
  };

  const toggleLineLock = async (lineIdx: number) => {
    if (dirty) await flushSaveNow();
    const currentlyLocked = Boolean(workingLines[lineIdx]?.manualTimingLocked);
    const res = await fetch(
      `/api/admin/pipeline/drafts/${encodeURIComponent(draftId)}/vocal-onset`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'toggle_line_lock',
          lineIndex: lineIdx,
          locked: !currentlyLocked,
        }),
      }
    );
    const d = await res.json().catch(() => ({}));
    if (res.ok && d.draft) {
      await onDraftUpdated(d.draft);
    }
  };

  const runBulkLockScope = async (locked: boolean, scope: 'selected' | 'entire_recording') => {
    if (dirty) await flushSaveNow();
    setRegionBusy(locked ? 'Locking…' : 'Unlocking…');
    try {
      const res = await fetch(
        `/api/admin/pipeline/drafts/${encodeURIComponent(draftId)}/vocal-onset`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body:
            scope === 'entire_recording'
              ? JSON.stringify({ action: 'lock_scope', scope: 'entire_recording', locked })
              : JSON.stringify({
                  action: 'toggle_line_lock',
                  lineIndices: Array.from(selectedIndices),
                  locked,
                }),
        }
      );
      const d = await res.json().catch(() => ({}));
      if (res.ok && d.draft) {
        setSaveMessage(
          `${locked ? 'Locked' : 'Unlocked'} ${
            scope === 'entire_recording' ? 'entire recording' : `${selectedIndices.size} selected cue(s)`
          }.`
        );
        await onDraftUpdated(d.draft);
      }
    } finally {
      setRegionBusy(null);
    }
  };

  const handleSyncSelectedRegion = async () => {
    if (selectedIndices.size === 0) return;
    if (dirty) await flushSaveNow();
    setRegionBusy('Syncing selected region…');
    try {
      const res = await fetch(
        `/api/admin/pipeline/drafts/${encodeURIComponent(draftId)}/vocal-onset`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'sync_selected_region',
            selectedLineIndices: Array.from(selectedIndices),
          }),
        }
      );
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSaveState('error');
        setSaveMessage(d.error || 'Selected-region sync stopped safely.');
      } else {
        setSaveState('saved');
        setSaveMessage(
          `Synchronized ${d.updatedLineIndices?.length || selectedIndices.size} selected cue(s); ${
            d.preservedOutsideLineCount || 0
          } outside cue(s) untouched.`
        );
        if (d.draft) await onDraftUpdated(d.draft);
      }
    } finally {
      setRegionBusy(null);
    }
  };

  const handleRegenerateSelectedScripts = async () => {
    if (selectedIndices.size === 0) return;
    if (dirty) await flushSaveNow();
    setRegionBusy('Regenerating 4 scripts…');
    try {
      const res = await fetch(
        `/api/admin/pipeline/drafts/${encodeURIComponent(draftId)}/multilingual`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'regenerate_selected_lines',
            selectedLineIndices: Array.from(selectedIndices),
          }),
        }
      );
      const d = await res.json().catch(() => ({}));
      if (res.ok && d.draft) {
        setSaveState('saved');
        setSaveMessage(
          `Regenerated 4-language scripts for ${selectedIndices.size} selected line(s) (Master WAV & Clean videos untouched).`
        );
        await onDraftUpdated(d.draft);
      }
    } finally {
      setRegionBusy(null);
    }
  };

  const handleJumpToCue = () => {
    const targetNum = parseInt(jumpCueInput, 10);
    if (!Number.isFinite(targetNum) || targetNum < 1) return;
    const rawIdx = workingLines.findIndex((l, idx) => (l.vocalIndex || idx + 1) === targetNum);
    if (rawIdx < 0) return;
    const pos = filteredIndices.indexOf(rawIdx);
    if (pos >= 0 && viewportRef.current) {
      viewportRef.current.scrollTop = Math.max(0, pos * COMPACT_ROW_HEIGHT - 40);
    }
  };

  const lockedCount = useMemo(
    () => workingLines.filter((l) => l.manualTimingLocked).length,
    [workingLines]
  );

  return (
    <div
      data-testid="virtualized-lyric-editor"
      className="rounded-2xl border border-white/15 bg-neutral-950/90 p-4 space-y-3 text-xs text-white"
    >
      {/* Top Bar: 7-Check Multilingual Defect Summary + Auto-Save Status */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-white/10">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-bold text-white">
            Four-Language &amp; Word-Synced Cue Editor
          </span>
          <span className="rounded-full border border-white/15 bg-white/5 px-2.5 py-0.5 font-mono text-[11px] text-white/80">
            {workingLines.length} cues · {lockedCount} locked
          </span>
          {defectReport.passed ? (
            <span
              data-testid="multilingual-7check-badge"
              className="inline-flex items-center gap-1 rounded-full border border-emerald-400/35 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-bold text-emerald-300"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />7-Check Scanner: 0 Blocking Defects
            </span>
          ) : (
            <button
              type="button"
              data-testid="multilingual-7check-badge"
              onClick={() => setFilterMode(filterMode === 'defects' ? 'all' : 'defects')}
              className="inline-flex items-center gap-1 rounded-full border border-amber-400/45 bg-amber-500/20 hover:bg-amber-500/30 px-2.5 py-0.5 text-[11px] font-bold text-amber-200"
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              {defectReport.blockingCount} Blocking · {defectReport.warningCount} Warnings (Click to Filter)
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {saveMessage && (
            <span
              data-testid="cue-autosave-indicator"
              className={`text-[11px] px-2 py-0.5 rounded border ${
                saveState === 'error' || saveState === 'conflict'
                  ? 'border-red-400/40 bg-red-500/15 text-red-200'
                  : saveState === 'saving'
                  ? 'border-amber-400/35 bg-amber-500/15 text-amber-200'
                  : 'border-emerald-400/30 bg-emerald-500/10 text-emerald-200'
              }`}
            >
              {saveMessage}
            </span>
          )}
          {saveState === 'conflict' && (
            <button
              type="button"
              onClick={() => {
                setDirty(false);
                setSaveState('idle');
                void onDraftUpdated();
              }}
              className="rounded bg-amber-400 px-2.5 py-1 text-[11px] font-bold text-black"
            >
              Reload Latest
            </button>
          )}
          {dirty && (
            <button
              type="button"
              onClick={() => void flushSaveNow()}
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 px-2.5 py-1 text-[11px] font-bold text-black"
            >
              <Save className="w-3 h-3" /> Save Now
            </button>
          )}
        </div>
      </div>

      {/* Search, Filter, Clock Toggle & Bulk Locking Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-white/40 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search Urdu / Roman / Hindi / English…"
              className="w-56 rounded-lg border border-white/15 bg-black/50 pl-8 pr-2.5 py-1 text-[11px] text-white focus:border-amber-400 focus:outline-none"
            />
          </div>

          <div className="inline-flex items-center gap-1">
            <input
              type="number"
              min={1}
              max={Math.max(1, workingLines.length)}
              value={jumpCueInput}
              onChange={(e) => setJumpCueInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleJumpToCue()}
              placeholder="Cue #"
              className="w-16 rounded-lg border border-white/15 bg-black/50 px-2 py-1 text-[11px] font-mono text-white"
            />
            <button
              type="button"
              onClick={handleJumpToCue}
              className="rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 px-2 py-1 text-[11px]"
            >
              Jump
            </button>
          </div>

          {(['all', 'defects', 'low_confidence', 'locked', 'unlocked'] as FilterMode[]).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setFilterMode(m)}
              className={`rounded-lg px-2 py-1 text-[11px] font-semibold border ${
                filterMode === m
                  ? 'border-amber-400 bg-amber-400 text-black'
                  : 'border-white/15 bg-white/5 text-white/75 hover:bg-white/10'
              }`}
            >
              {m === 'all'
                ? `All (${workingLines.length})`
                : m === 'defects'
                ? `Defects (${defectIndicesSet.size})`
                : m === 'low_confidence'
                ? 'Flagged'
                : m === 'locked'
                ? `Locked (${lockedCount})`
                : `Unlocked (${workingLines.length - lockedCount})`}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setTimeFormatClock((v) => !v)}
            className="rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 px-2 py-1 text-[11px] font-mono text-white/80"
          >
            {timeFormatClock ? 'MM:SS.ss' : 'Seconds'}
          </button>
          <button
            type="button"
            onClick={() => setFollowPlayhead((v) => !v)}
            className={`rounded-lg border px-2 py-1 text-[11px] font-semibold ${
              followPlayhead
                ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                : 'border-white/15 bg-white/5 text-white/70'
            }`}
          >
            Follow Playhead
          </button>
          <button
            type="button"
            disabled={Boolean(regionBusy) || workingLines.length === 0}
            onClick={() => void runBulkLockScope(true, 'entire_recording')}
            data-testid="lock-entire-recording-btn"
            className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/35 bg-emerald-500/10 hover:bg-emerald-500/20 px-2.5 py-1 text-[11px] font-semibold text-emerald-200 disabled:opacity-50"
          >
            <Lock className="w-3 h-3" /> Lock All Verified
          </button>
        </div>
      </div>

      {/* Selected-Region Action Bar (appears when >= 1 cue selected) */}
      {selectedIndices.size > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-cyan-400/35 bg-cyan-950/35 px-3 py-2">
          <span className="font-semibold text-cyan-200 text-[11px]">
            {selectedIndices.size} cue(s) selected {regionBusy ? `· ${regionBusy}` : ''}
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={Boolean(regionBusy)}
              onClick={() => void runBulkLockScope(true, 'selected')}
              className="inline-flex items-center gap-1 rounded border border-emerald-400/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-200"
            >
              <Lock className="w-3 h-3" /> Lock Selected
            </button>
            <button
              type="button"
              disabled={Boolean(regionBusy)}
              onClick={() => void runBulkLockScope(false, 'selected')}
              className="inline-flex items-center gap-1 rounded border border-amber-400/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-200"
            >
              <Unlock className="w-3 h-3" /> Unlock Selected
            </button>
            <button
              type="button"
              disabled={Boolean(regionBusy)}
              onClick={() => void handleSyncSelectedRegion()}
              className="inline-flex items-center gap-1 rounded bg-cyan-400 hover:bg-cyan-300 px-2.5 py-1 text-[11px] font-bold text-black"
            >
              <Sparkles className="w-3 h-3" /> Sync Selected Region Only
            </button>
            <button
              type="button"
              disabled={Boolean(regionBusy)}
              onClick={() => void handleRegenerateSelectedScripts()}
              className="inline-flex items-center gap-1 rounded border border-white/25 bg-white/10 hover:bg-white/15 px-2.5 py-1 text-[11px] font-semibold text-white"
            >
              <RefreshCw className="w-3 h-3" /> Regenerate 4 Scripts (Selected)
            </button>
            <button
              type="button"
              onClick={() => setSelectedIndices(new Set())}
              className="rounded px-2 py-1 text-[11px] text-white/60 hover:text-white"
            >
              Clear
            </button>
          </div>
        </div>
      )}

      {/* Virtualized Scroll Viewport */}
      <div
        ref={viewportRef}
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
        style={{ maxHeight: `${VIEWPORT_HEIGHT}px` }}
        className="overflow-y-auto rounded-xl border border-white/10 bg-black/50 divide-y divide-white/10"
      >
        {totalRows === 0 ? (
          <div className="p-8 text-center text-white/50">
            No lyric cues match the current filter.
          </div>
        ) : (
          <>
            {topSpacerHeight > 0 && <div style={{ height: `${topSpacerHeight}px` }} aria-hidden="true" />}
            {visibleSlice.map((lineIdx) => {
              const cue = workingLines[lineIdx];
              if (!cue) return null;
              const vocalNum = cue.vocalIndex || lineIdx + 1;
              const isSelected = selectedIndices.has(lineIdx);
              const isActive = activeLineIdx === lineIdx;
              const hasDefect = defectIndicesSet.has(lineIdx);
              const scriptsOpen = expandedScriptsIdx === lineIdx;
              const wordsOpen = expandedWordsIdx === lineIdx;

              return (
                <div
                  key={lineIdx}
                  data-cue-vocal-index={vocalNum}
                  className={`px-3 py-2.5 space-y-2 transition-colors ${
                    isActive
                      ? 'bg-amber-500/15 border-l-2 border-l-amber-400'
                      : hasDefect
                      ? 'bg-red-950/25'
                      : isSelected
                      ? 'bg-cyan-950/25'
                      : 'hover:bg-white/[0.025]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        aria-label={`Select cue ${vocalNum}`}
                        onChange={(e) => {
                          const next = new Set(selectedIndices);
                          if (e.target.checked) next.add(lineIdx);
                          else next.delete(lineIdx);
                          setSelectedIndices(next);
                        }}
                        className="rounded border-white/25 bg-black"
                      />
                      <span className="font-mono text-[11px] font-bold text-amber-300 w-9 shrink-0">
                        #{vocalNum}
                      </span>
                      <button
                        type="button"
                        onClick={() => void toggleLineLock(lineIdx)}
                        title={
                          cue.manualTimingLocked
                            ? 'Locked against automatic sync — click to unlock'
                            : 'Unlocked — click to lock timing'
                        }
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold border ${
                          cue.manualTimingLocked
                            ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300'
                            : 'border-white/15 bg-white/5 text-white/50'
                        }`}
                      >
                        {cue.manualTimingLocked ? 'Locked' : 'Unlock'}
                      </button>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 truncate">
                          <span className="font-semibold text-white truncate">
                            {cue.romanUrdu || cue.text}
                          </span>
                          {cue.urduNastaliq && (
                            <span dir="rtl" className="text-amber-200/90 text-xs truncate">
                              {cue.urduNastaliq}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-white/55 truncate">
                          {cue.englishTranslation || '—'}
                          {cue.devanagariUrdu ? ` · ${cue.devanagariUrdu}` : ''}
                        </div>
                      </div>
                    </div>

                    {/* Compact Timing + Audition + Drawer Toggles */}
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          onSeekToTime?.(cue.startSeconds);
                          onAuditionSegment(cue.startSeconds, cue.endSeconds);
                        }}
                        className="inline-flex items-center gap-1 rounded border border-amber-400/35 bg-amber-500/15 hover:bg-amber-500/25 px-2 py-1 text-[10.5px] font-semibold text-amber-200"
                      >
                        <Play className="w-3 h-3" />
                        {timeFormatClock
                          ? `${formatVocalOnsetClock(cue.startSeconds)} → ${formatVocalOnsetClock(cue.endSeconds)}`
                          : `${cue.startSeconds.toFixed(2)}s → ${cue.endSeconds.toFixed(2)}s`}
                      </button>

                      <button
                        type="button"
                        onClick={() => nudgeLineTime(lineIdx, 'startSeconds', cue.startSeconds - 0.1)}
                        title="Nudge cue start -0.10s (auto-locks)"
                        className="rounded border border-white/15 bg-white/5 hover:bg-white/10 px-1.5 py-1 font-mono text-[10px]"
                      >
                        -0.1s
                      </button>
                      <button
                        type="button"
                        onClick={() => nudgeLineTime(lineIdx, 'startSeconds', cue.startSeconds + 0.1)}
                        title="Nudge cue start +0.10s (auto-locks)"
                        className="rounded border border-white/15 bg-white/5 hover:bg-white/10 px-1.5 py-1 font-mono text-[10px]"
                      >
                        +0.1s
                      </button>

                      <button
                        type="button"
                        onClick={() => setExpandedWordsIdx(wordsOpen ? null : lineIdx)}
                        className={`rounded border px-2 py-1 text-[10.5px] font-semibold ${
                          wordsOpen
                            ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                            : 'border-white/15 bg-white/5 text-white/75 hover:bg-white/10'
                        }`}
                      >
                        Timing
                      </button>
                      <button
                        type="button"
                        onClick={() => setExpandedScriptsIdx(scriptsOpen ? null : lineIdx)}
                        className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[10.5px] font-semibold ${
                          scriptsOpen
                            ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                            : 'border-white/15 bg-white/5 text-white/75 hover:bg-white/10'
                        }`}
                      >
                        <Languages className="w-3 h-3" /> 4 Scripts
                      </button>
                    </div>
                  </div>

                  {/* On-demand Precision Line & Word Timing Drawer */}
                  {wordsOpen && (
                    <div className="rounded-lg border border-cyan-500/30 bg-black/70 p-2.5 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <label className="inline-flex items-center gap-1 text-[11px] text-white/75">
                            <span>Start</span>
                            <input
                              type="text"
                              defaultValue={
                                timeFormatClock
                                  ? formatVocalOnsetClock(cue.startSeconds)
                                  : cue.startSeconds.toFixed(2)
                              }
                              onBlur={(e) => {
                                const parsed = parseVocalOnsetInput(e.target.value);
                                if (parsed !== null) nudgeLineTime(lineIdx, 'startSeconds', parsed);
                              }}
                              className="w-20 rounded border border-white/20 bg-black px-2 py-0.5 font-mono text-cyan-200"
                            />
                          </label>
                          <label className="inline-flex items-center gap-1 text-[11px] text-white/75">
                            <span>End</span>
                            <input
                              type="text"
                              defaultValue={
                                timeFormatClock
                                  ? formatVocalOnsetClock(cue.endSeconds)
                                  : cue.endSeconds.toFixed(2)
                              }
                              onBlur={(e) => {
                                const parsed = parseVocalOnsetInput(e.target.value);
                                if (parsed !== null) nudgeLineTime(lineIdx, 'endSeconds', parsed);
                              }}
                              className="w-20 rounded border border-white/20 bg-black px-2 py-0.5 font-mono text-cyan-200"
                            />
                          </label>
                          <button
                            type="button"
                            onClick={() => nudgeLineTime(lineIdx, 'startSeconds', audioCurrentTime)}
                            className="inline-flex items-center gap-1 rounded border border-cyan-400/40 bg-cyan-500/15 px-2 py-0.5 text-[10.5px] text-cyan-200"
                          >
                            <Clock className="w-3 h-3" /> Start @ Playhead ({formatVocalOnsetClock(audioCurrentTime)})
                          </button>
                          <button
                            type="button"
                            onClick={() => nudgeLineTime(lineIdx, 'endSeconds', audioCurrentTime)}
                            className="inline-flex items-center gap-1 rounded border border-emerald-400/40 bg-emerald-500/15 px-2 py-0.5 text-[10.5px] text-emerald-200"
                          >
                            End @ Playhead
                          </button>
                        </div>
                      </div>

                      {Array.isArray(cue.words) && cue.words.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {cue.words.map((w, wi) => (
                            <div
                              key={wi}
                              className="rounded border border-white/15 bg-white/[0.04] px-2 py-1 flex items-center gap-1.5 text-[10.5px]"
                            >
                              <span className="font-semibold text-amber-300">{w.text}</span>
                              <input
                                type="number"
                                step={0.05}
                                value={w.startSeconds}
                                onChange={(e) => {
                                  const val = Number(e.target.value);
                                  if (!Number.isFinite(val)) return;
                                  const next = structuredClone(workingLines);
                                  const targetW = next[lineIdx]?.words?.[wi];
                                  if (!targetW) return;
                                  targetW.startSeconds = Number(
                                    Math.max(
                                      next[lineIdx].startSeconds,
                                      Math.min(targetW.endSeconds - 0.03, val)
                                    ).toFixed(2)
                                  );
                                  targetW.manualTimingLocked = true;
                                  next[lineIdx].manualTimingLocked = true;
                                  scheduleDebouncedSave(next, `Adjusted word "${w.text}" start`);
                                }}
                                className="w-16 rounded bg-black border border-white/15 px-1 py-0.5 font-mono text-[10px]"
                              />
                              <span className="text-white/40">→</span>
                              <input
                                type="number"
                                step={0.05}
                                value={w.endSeconds}
                                onChange={(e) => {
                                  const val = Number(e.target.value);
                                  if (!Number.isFinite(val)) return;
                                  const next = structuredClone(workingLines);
                                  const targetW = next[lineIdx]?.words?.[wi];
                                  if (!targetW) return;
                                  targetW.endSeconds = Number(
                                    Math.min(
                                      next[lineIdx].endSeconds,
                                      Math.max(targetW.startSeconds + 0.03, val)
                                    ).toFixed(2)
                                  );
                                  targetW.manualTimingLocked = true;
                                  next[lineIdx].manualTimingLocked = true;
                                  scheduleDebouncedSave(next, `Adjusted word "${w.text}" end`);
                                }}
                                className="w-16 rounded bg-black border border-white/15 px-1 py-0.5 font-mono text-[10px]"
                              />
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* On-demand 4-Language Inline Script Editor */}
                  {scriptsOpen && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2 rounded-lg border border-amber-500/30 bg-black/70 p-2.5">
                      <label className="space-y-1">
                        <span className="text-[10px] font-semibold text-amber-300">
                          01 · Urdu Nastaliq (RTL)
                        </span>
                        <input
                          type="text"
                          dir="rtl"
                          value={cue.urduNastaliq || ''}
                          onChange={(e) => updateLineTranslation(lineIdx, 'urduNastaliq', e.target.value)}
                          className="w-full rounded border border-white/20 bg-black px-2.5 py-1 text-sm text-white"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-[10px] font-semibold text-amber-300">
                          02 · Roman Urdu (Phonetic Latin)
                        </span>
                        <input
                          type="text"
                          value={cue.romanUrdu || ''}
                          onChange={(e) => updateLineTranslation(lineIdx, 'romanUrdu', e.target.value)}
                          className="w-full rounded border border-white/20 bg-black px-2.5 py-1 text-xs text-white"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-[10px] font-semibold text-amber-300">
                          03 · Devanagari (Phonetic Urdu)
                        </span>
                        <input
                          type="text"
                          value={cue.devanagariUrdu || ''}
                          onChange={(e) => updateLineTranslation(lineIdx, 'devanagariUrdu', e.target.value)}
                          className="w-full rounded border border-white/20 bg-black px-2.5 py-1 text-xs text-white"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-[10px] font-semibold text-amber-300">
                          04 · Contextual English Translation
                        </span>
                        <input
                          type="text"
                          value={cue.englishTranslation || ''}
                          onChange={(e) =>
                            updateLineTranslation(lineIdx, 'englishTranslation', e.target.value)
                          }
                          className="w-full rounded border border-white/20 bg-black px-2.5 py-1 text-xs text-white"
                        />
                      </label>
                    </div>
                  )}
                </div>
              );
            })}
            {bottomSpacerHeight > 0 && (
              <div style={{ height: `${bottomSpacerHeight}px` }} aria-hidden="true" />
            )}
          </>
        )}
      </div>
    </div>
  );
}
