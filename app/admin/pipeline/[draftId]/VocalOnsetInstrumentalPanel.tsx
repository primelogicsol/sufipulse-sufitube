'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Sparkles,
  Play,
  Crosshair,
  ShieldCheck,
  VolumeX,
  Trash2,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Lock,
  Unlock,
  Undo2,
  Redo2,
  RotateCcw,
  Sliders,
} from 'lucide-react';
import {
  buildInstrumentalMapFromTimeline,
  formatVocalOnsetClock,
  isLineVerifiedForGoldWordHighlighting,
  parseVocalOnsetInput,
  resolveVocalSyncOperatingMode,
} from '@/lib/vocal-onset-instrumental';
import type {
  InstrumentalIntervalRecord,
  InstrumentalSectionKind,
  PipelineDraft,
  VocalSyncOperatingMode,
} from '@/server/types/pipeline-draft';

interface VocalOnsetInstrumentalPanelProps {
  draft: PipelineDraft;
  draftId: string;
  currentPlayheadSeconds: number;
  selectedLineIndex?: number;
  onSelectLineIndex?: (idx: number) => void;
  onAuditionRange: (startSec: number, endSec?: number) => void;
  onDraftUpdated: () => Promise<void> | void;
  /** Compact mode for top Master Audio summary card vs full deck directly beneath Waveform Scrubber */
  variant?: 'full_scrubber_deck' | 'compact_summary';
}

export function VocalOnsetInstrumentalPanel({
  draft,
  draftId,
  currentPlayheadSeconds,
  selectedLineIndex: externalSelectedLineIdx,
  onSelectLineIndex,
  onAuditionRange,
  onDraftUpdated,
  variant = 'full_scrubber_deck',
}: VocalOnsetInstrumentalPanelProps) {
  const masterDuration = Number(
    draft?.masterAudio?.durationSeconds || draft?.masterTimeline?.durationSeconds || 0
  );
  const allLines = useMemo(() => draft?.masterTimeline?.lines || [], [draft?.masterTimeline?.lines]);
  const vocalLines = useMemo(
    () => allLines.filter((l) => !l.isProductionDirection && String(l.text || '').trim()),
    [allLines]
  );
  const firstLine = vocalLines[0] || null;

  const effectiveConfig = useMemo(
    () =>
      draft?.vocalOnsetConfig ||
      draft?.masterTimeline?.vocalOnsetConfig ||
      buildInstrumentalMapFromTimeline({
        lines: vocalLines,
        durationSeconds: masterDuration,
      }),
    [draft?.vocalOnsetConfig, draft?.masterTimeline?.vocalOnsetConfig, vocalLines, masterDuration]
  );

  const operatingMode = resolveVocalSyncOperatingMode(effectiveConfig);
  const lockedLineCount = vocalLines.filter((l) => l.manualTimingLocked).length;

  // History state derived from draft.timingHistory
  const sameMasterHistory =
    !draft?.timingHistory?.masterSha256 ||
    draft.timingHistory.masterSha256 === draft?.masterAudio?.sha256;
  const canUndo = Boolean(sameMasterHistory && (draft?.timingHistory?.undoStack?.length || 0) > 0);
  const canRedo = Boolean(sameMasterHistory && (draft?.timingHistory?.redoStack?.length || 0) > 0);
  const canRestoreOriginal = Boolean(sameMasterHistory && draft?.timingHistory?.originalBaseline);

  // 1. First Vocal Onset bidirectional inputs + lock
  const [onsetSecText, setOnsetSecText] = useState<string>(
    effectiveConfig.firstVocalOnsetSeconds.toFixed(2)
  );
  const [onsetClockText, setOnsetClockText] = useState<string>(
    formatVocalOnsetClock(effectiveConfig.firstVocalOnsetSeconds)
  );
  const [lockOnset, setLockOnset] = useState<boolean>(
    effectiveConfig.lockedFirstVocalOnset !== false
  );

  // 2. Last Vocal End bidirectional inputs + lock
  const resolvedLastEnd = Number(effectiveConfig.lastVocalEndSeconds ?? masterDuration ?? 0);
  const [lastEndSecText, setLastEndSecText] = useState<string>(resolvedLastEnd.toFixed(2));
  const [lastEndClockText, setLastEndClockText] = useState<string>(
    formatVocalOnsetClock(resolvedLastEnd)
  );
  const [lockLastEnd, setLockLastEnd] = useState<boolean>(
    Boolean(effectiveConfig.lockedLastVocalEnd)
  );

  // 3. Mark Instrumental IN / OUT bidirectional inputs
  const [instKind, setInstKind] = useState<InstrumentalSectionKind>('bridge');
  const [instInSecText, setInstInSecText] = useState<string>('0.00');
  const [instInClockText, setInstInClockText] = useState<string>('00:00.00');
  const [instOutSecText, setInstOutSecText] = useState<string>('5.00');
  const [instOutClockText, setInstOutClockText] = useState<string>('00:05.00');

  // 4. Selected Lyric Line & Individual Word Timing controls
  const [internalLineIdx, setInternalLineIdx] = useState<number>(0);
  const activeLineIdx =
    typeof externalSelectedLineIdx === 'number' && allLines[externalSelectedLineIdx]
      ? externalSelectedLineIdx
      : internalLineIdx;
  const selectedLine = allLines[activeLineIdx] || allLines[0] || null;

  const [lineStartSecText, setLineStartSecText] = useState<string>('0.00');
  const [lineStartClockText, setLineStartClockText] = useState<string>('00:00.00');
  const [lineEndSecText, setLineEndSecText] = useState<string>('1.50');
  const [lineEndClockText, setLineEndClockText] = useState<string>('00:01.50');

  const [selectedWordIdx, setSelectedWordIdx] = useState<number>(0);
  const selectedWord = selectedLine?.words?.[selectedWordIdx] || selectedLine?.words?.[0] || null;
  const [wordStartSecText, setWordStartSecText] = useState<string>('0.00');
  const [wordStartClockText, setWordStartClockText] = useState<string>('00:00.00');
  const [wordEndSecText, setWordEndSecText] = useState<string>('0.40');
  const [wordEndClockText, setWordEndClockText] = useState<string>('00:00.40');

  // 5. Passage Shift / Global Shift controls
  const [shiftFromLineNum, setShiftFromLineNum] = useState<number>(1);
  const [shiftToLineNum, setShiftToLineNum] = useState<number>(
    Math.min(5, Math.max(1, allLines.length))
  );
  const [shiftDeltaSecText, setShiftDeltaSecText] = useState<string>('0.25');
  const [shiftDeltaClockText, setShiftDeltaClockText] = useState<string>('00:00.25');

  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [showExtLyricsBox, setShowExtLyricsBox] = useState<boolean>(false);
  const [extensionLyricsDraft, setExtensionLyricsDraft] = useState<string>('');

  useEffect(() => {
    const sec = Number(effectiveConfig.firstVocalOnsetSeconds || 0);
    setOnsetSecText(sec.toFixed(2));
    setOnsetClockText(formatVocalOnsetClock(sec));
    setLockOnset(effectiveConfig.lockedFirstVocalOnset !== false);

    const lEnd = Number(effectiveConfig.lastVocalEndSeconds ?? masterDuration ?? 0);
    setLastEndSecText(lEnd.toFixed(2));
    setLastEndClockText(formatVocalOnsetClock(lEnd));
    setLockLastEnd(Boolean(effectiveConfig.lockedLastVocalEnd));
  }, [
    effectiveConfig.firstVocalOnsetSeconds,
    effectiveConfig.lockedFirstVocalOnset,
    effectiveConfig.lastVocalEndSeconds,
    effectiveConfig.lockedLastVocalEnd,
    masterDuration,
    draft?.updatedAt,
  ]);

  useEffect(() => {
    if (!selectedLine) return;
    setLineStartSecText(Number(selectedLine.startSeconds || 0).toFixed(2));
    setLineStartClockText(formatVocalOnsetClock(Number(selectedLine.startSeconds || 0)));
    setLineEndSecText(Number(selectedLine.endSeconds || 0).toFixed(2));
    setLineEndClockText(formatVocalOnsetClock(Number(selectedLine.endSeconds || 0)));
    if (!selectedLine.words?.[selectedWordIdx]) {
      setSelectedWordIdx(0);
    }
  }, [activeLineIdx, selectedLine?.startSeconds, selectedLine?.endSeconds, draft?.updatedAt]);

  useEffect(() => {
    if (!selectedWord) return;
    setWordStartSecText(Number(selectedWord.startSeconds || 0).toFixed(2));
    setWordStartClockText(formatVocalOnsetClock(Number(selectedWord.startSeconds || 0)));
    setWordEndSecText(Number(selectedWord.endSeconds || 0).toFixed(2));
    setWordEndClockText(formatVocalOnsetClock(Number(selectedWord.endSeconds || 0)));
  }, [selectedWordIdx, activeLineIdx, selectedWord?.startSeconds, selectedWord?.endSeconds]);

  const callVocalOnsetApi = async (
    busyKey: string,
    payload: Record<string, unknown>,
    successMsg?: (data: any) => string
  ) => {
    setBusy(busyKey);
    setNotice(null);
    try {
      const res = await fetch(
        `/api/admin/pipeline/drafts/${encodeURIComponent(draftId)}/vocal-onset`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Operation could not be completed.');
      }
      if (successMsg) {
        setNotice({ type: 'ok', text: successMsg(data) });
      }
      await onDraftUpdated();
      return data;
    } catch (err: any) {
      setNotice({ type: 'err', text: err?.message || 'Operation paused.' });
      return null;
    } finally {
      setBusy(null);
    }
  };

  const setLineIdx = (idx: number) => {
    setInternalLineIdx(idx);
    onSelectLineIndex?.(idx);
  };

  const firstLineNeedsOnsetFix =
    firstLine &&
    ((firstLine.startSeconds < 0.5 &&
      !isLineVerifiedForGoldWordHighlighting(firstLine) &&
      firstLine.endSeconds - firstLine.startSeconds > 3.5) ||
      firstLine.startSeconds < effectiveConfig.firstVocalOnsetSeconds - 0.05);

  const intervals: InstrumentalIntervalRecord[] = effectiveConfig.instrumentalIntervals || [];

  // Compact summary card inside Top Master Audio box pointing down to the Scrubber Deck
  if (variant === 'compact_summary') {
    return (
      <div
        data-testid="vocal-onset-compact-summary"
        className="rounded-xl border border-indigo-400/30 bg-indigo-950/25 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-bold text-indigo-200">Vocal Sync Mode:</span>
          <span className="rounded bg-emerald-500/20 border border-emerald-400/35 px-2 py-0.5 font-mono text-[10.5px] font-bold text-emerald-300 uppercase">
            {operatingMode}
          </span>
          <span className="text-white/65">
            First vocal onset:{' '}
            <strong className="font-mono text-white">
              {formatVocalOnsetClock(effectiveConfig.firstVocalOnsetSeconds)}
            </strong>{' '}
            ({effectiveConfig.firstVocalOnsetSeconds.toFixed(2)}s intro hidden)
          </span>
          {effectiveConfig.lockedFirstVocalOnset && (
            <span className="inline-flex items-center gap-1 text-[10.5px] text-amber-300 font-semibold">
              <Lock className="w-3 h-3" /> Locked
            </span>
          )}
        </div>
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => {
            const ph = Number(Math.max(0, currentPlayheadSeconds).toFixed(2));
            void callVocalOnsetApi(
              'quick_playhead_onset',
              {
                action: 'set_first_vocal_onset',
                firstVocalOnsetSeconds: ph,
                source: 'admin_playhead',
                lockOnset: true,
              },
              () => `Locked First Vocal Onset at ${formatVocalOnsetClock(ph)} from playhead.`
            );
          }}
          className="inline-flex items-center gap-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/45 px-2.5 py-1 text-[11px] font-bold text-amber-100 disabled:opacity-50"
        >
          <Crosshair className="w-3 h-3 text-amber-300" />
          <span>Set Vocal Onset @ Playhead ({formatVocalOnsetClock(currentPlayheadSeconds)})</span>
        </button>
      </div>
    );
  }

  return (
    <section
      data-testid="vocal-onset-instrumental-panel"
      className="rounded-xl border border-indigo-400/35 bg-gradient-to-br from-indigo-950/40 via-neutral-900/95 to-black p-4 space-y-4 text-white"
    >
      {/* Top Bar: Title + 3 Operating Modes (Automatic / Manual / Hybrid Recommended) + Undo / Redo / Restore */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-white/10 pb-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Sliders className="w-4 h-4 text-amber-400" />
            <h4 className="text-sm font-bold text-white">Vocal Synchronization Control</h4>
            <span className="rounded-full border border-emerald-400/35 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
              {lockedLineCount} Locked Cue{lockedLineCount === 1 ? '' : 's'} Protected
            </span>
            {effectiveConfig.needsRevalidationAfterAudioEdit && (
              <span className="rounded-full border border-amber-400/45 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-200">
                Audio Edited — Confirm Remapped Timings
              </span>
            )}
          </div>
          <p className="text-[11px] text-white/60">
            Automation never overwrites locked artistic decisions. All fields synchronize decimal seconds &amp; MM:SS.ss automatically.
          </p>
        </div>

        {/* 3 Permanent Operating Modes */}
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="radiogroup"
            aria-label="Vocal synchronization operating mode"
            className="inline-flex rounded-xl border border-white/15 bg-black/60 p-0.5 text-xs"
          >
            {(
              [
                { id: 'automatic', label: 'Automatic' },
                { id: 'manual', label: 'Manual' },
                { id: 'hybrid', label: 'Hybrid (Default)' },
              ] as Array<{ id: VocalSyncOperatingMode; label: string }>
            ).map((m) => {
              const active = operatingMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  data-testid={`sync-mode-${m.id}`}
                  disabled={busy !== null}
                  onClick={() =>
                    void callVocalOnsetApi(
                      `mode_${m.id}`,
                      { action: 'set_operating_mode', operatingMode: m.id },
                      () =>
                        `Switched vocal synchronization to ${m.label} mode.`
                    )
                  }
                  className={`px-3 py-1.5 rounded-lg font-bold transition-colors ${
                    active
                      ? 'bg-amber-500 text-black shadow'
                      : 'text-white/65 hover:text-white'
                  }`}
                >
                  {m.label}
                </button>
              );
            })}
          </div>

          {/* Undo / Redo / Restore Original Timing */}
          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              data-testid="sync-undo-btn"
              disabled={busy !== null || !canUndo}
              onClick={() =>
                void callVocalOnsetApi(
                  'undo',
                  { action: 'undo_timing' },
                  (d) => `Undid: ${d.restoredLabel || 'previous timing change'}.`
                )
              }
              title="Undo last manual timing intervention"
              className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 hover:bg-white/15 px-2.5 py-1.5 text-[11px] font-semibold text-white disabled:opacity-35"
            >
              <Undo2 className="w-3.5 h-3.5" /> Undo
            </button>
            <button
              type="button"
              data-testid="sync-redo-btn"
              disabled={busy !== null || !canRedo}
              onClick={() =>
                void callVocalOnsetApi(
                  'redo',
                  { action: 'redo_timing' },
                  (d) => `Redid: ${d.restoredLabel || 'timing change'}.`
                )
              }
              title="Redo timing intervention"
              className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 hover:bg-white/15 px-2.5 py-1.5 text-[11px] font-semibold text-white disabled:opacity-35"
            >
              <Redo2 className="w-3.5 h-3.5" /> Redo
            </button>
            <button
              type="button"
              data-testid="sync-restore-original-btn"
              disabled={busy !== null || !canRestoreOriginal}
              onClick={() =>
                void callVocalOnsetApi(
                  'restore_orig',
                  { action: 'restore_original_timing' },
                  () => 'Restored original synchronization baseline for this master revision.'
                )
              }
              title="Recover original synchronization baseline for this master revision"
              className="inline-flex items-center gap-1 rounded-lg border border-rose-400/35 bg-rose-500/10 hover:bg-rose-500/20 px-2.5 py-1.5 text-[11px] font-semibold text-rose-200 disabled:opacity-35"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Restore Timing
            </button>
          </div>
        </div>
      </div>

      {firstLineNeedsOnsetFix && firstLine && (
        <div className="rounded-lg border border-amber-400/45 bg-amber-950/45 px-3 py-2 text-xs text-amber-100">
          <span className="font-bold text-amber-200">Opening lyric check:</span> Line #1 (&ldquo;
          {firstLine.text}&rdquo;) starts at{' '}
          <span className="font-mono">{formatVocalOnsetClock(firstLine.startSeconds)}</span>. Set
          the verified First Vocal Onset below so captions stay hidden during the instrumental
          introduction without shifting subsequent cues.
        </div>
      )}

      {/* SC04 + SC13 Quick Extension Sync & Recording-Wide Lock Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-cyan-400/25 bg-cyan-950/20 px-3 py-2 text-xs">
        <span className="text-white/75">
          Protect approved timings across re-syncs &amp; extensions:
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={busy !== null || allLines.length === 0}
            data-testid="lock-all-recording-cues-btn"
            onClick={() =>
              void callVocalOnsetApi(
                'lock_all',
                { action: 'lock_scope', scope: 'entire_recording', locked: true },
                (d) => `Locked all ${d.affectedCount} verified cue(s) against automatic overwriting.`
              )
            }
            className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/35 bg-emerald-500/15 hover:bg-emerald-500/25 px-2.5 py-1 text-[11px] font-semibold text-emerald-200 disabled:opacity-45"
          >
            <Lock className="w-3 h-3" /> Lock Entire Recording
          </button>
          {(draft?.assembly?.segments || []).filter((s: any) => s.enabled).length > 1 && (
            <>
              <button
                type="button"
                data-testid="toggle-extension-lyrics-box-btn"
                onClick={() => setShowExtLyricsBox((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg border border-cyan-400/35 bg-cyan-500/10 hover:bg-cyan-500/20 px-2.5 py-1 text-[11px] font-semibold text-cyan-200"
              >
                <span>{showExtLyricsBox ? 'Hide Part 2+ Lyrics' : '+ Paste Part 2+ Lyrics'}</span>
              </button>
              <button
                type="button"
                disabled={busy !== null || !draft?.masterAudio}
                data-testid="sync-extension-only-btn"
                onClick={async () => {
                  const res = await callVocalOnsetApi(
                    'sync_ext',
                    {
                      action: 'sync_extension_only',
                      ...(extensionLyricsDraft.trim()
                        ? { extensionLyricsText: extensionLyricsDraft.trim() }
                        : {}),
                    },
                    (d) =>
                      `Synchronized ${d.newlyAlignedExtensionLineCount} extension line(s) (${d.preservedLockedPrefixLineCount} Part 1 line(s) 100% preserved; ${d.suppressedOverlapDuplicateCount || 0} seam duplicate(s) suppressed).`
                  );
                  if (res) {
                    setExtensionLyricsDraft('');
                    setShowExtLyricsBox(false);
                  }
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-cyan-400 hover:bg-cyan-300 px-3 py-1 text-[11px] font-bold text-black disabled:opacity-45"
              >
                <Sparkles className="w-3 h-3" /> Sync Newly Added Extension Only
              </button>
            </>
          )}
        </div>
      </div>

      {showExtLyricsBox && (
        <div
          data-testid="extension-lyrics-inline-box"
          className="rounded-xl border border-cyan-400/35 bg-black/55 p-3 space-y-2 text-xs"
        >
          <div className="font-bold text-cyan-200">
            Extension Lyrics (Optional — paste Part 2+ sung verses if not already in Canonical Lyrics)
          </div>
          <textarea
            rows={4}
            data-testid="extension-lyrics-textarea"
            value={extensionLyricsDraft}
            onChange={(e) => setExtensionLyricsDraft(e.target.value)}
            placeholder="Paste only the newly added extension's lyrics here, then click Sync Newly Added Extension Only..."
            className="w-full rounded-lg border border-white/15 bg-black/60 p-2.5 font-mono text-xs text-white"
          />
        </div>
      )}

      {/* BLOCK 1: First Vocal Onset & Last Vocal End (Bidirectional Seconds <-> MM:SS.ss + Playhead + Lock) */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
        {/* First Vocal Onset Card */}
        <div className="rounded-xl border border-white/15 bg-black/45 p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-emerald-300">1. First Vocal Onset</span>
            <label className="inline-flex items-center gap-1.5 text-[11px] text-white/85 cursor-pointer">
              <input
                type="checkbox"
                data-testid="lock-vocal-onset-checkbox"
                checked={lockOnset}
                onChange={(e) => {
                  const next = e.target.checked;
                  setLockOnset(next);
                  void callVocalOnsetApi(
                    'toggle_onset_lock',
                    { action: 'toggle_onset_lock', locked: next },
                    () =>
                      next
                        ? 'Locked manually verified vocal onset.'
                        : 'Unlocked vocal onset for automatic updates.'
                  );
                }}
              />
              <span>Lock manually verified vocal onset</span>
            </label>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[10px] uppercase tracking-wider text-white/50 mb-0.5">
                Seconds
              </label>
              <input
                type="text"
                data-testid="vocal-onset-seconds-input"
                value={onsetSecText}
                onChange={(e) => {
                  const v = e.target.value;
                  setOnsetSecText(v);
                  const p = parseVocalOnsetInput(v);
                  if (p !== null) setOnsetClockText(formatVocalOnsetClock(p));
                }}
                className="w-full rounded-lg border border-white/20 bg-black px-2.5 py-1.5 font-mono text-xs font-bold text-emerald-300"
              />
            </div>
            <div>
              <label className="block text-[10px] uppercase tracking-wider text-white/50 mb-0.5">
                Time format (MM:SS.ss)
              </label>
              <input
                type="text"
                data-testid="vocal-onset-clock-input"
                value={onsetClockText}
                onChange={(e) => {
                  const v = e.target.value;
                  setOnsetClockText(v);
                  const p = parseVocalOnsetInput(v);
                  if (p !== null) setOnsetSecText(p.toFixed(2));
                }}
                className="w-full rounded-lg border border-white/20 bg-black px-2.5 py-1.5 font-mono text-xs font-bold text-white"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={busy !== null}
              data-testid="set-vocal-onset-from-playhead-btn"
              onClick={() => {
                const ph = Number(Math.max(0, currentPlayheadSeconds).toFixed(2));
                setOnsetSecText(ph.toFixed(2));
                setOnsetClockText(formatVocalOnsetClock(ph));
                void callVocalOnsetApi(
                  'onset_playhead',
                  {
                    action: 'set_first_vocal_onset',
                    firstVocalOnsetSeconds: ph,
                    source: 'admin_playhead',
                    lockOnset,
                  },
                  (d) =>
                    `First vocal onset set to ${formatVocalOnsetClock(ph)} from playhead (${
                      d.preservedSubsequentLineCount ?? 0
                    } subsequent cues untouched).`
                );
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-amber-500 hover:bg-amber-400 px-2.5 py-1.5 text-[11px] font-extrabold text-black disabled:opacity-50"
            >
              <Crosshair className="w-3.5 h-3.5" />
              <span>Set First Vocal Onset from Playhead</span>
            </button>

            <button
              type="button"
              disabled={busy !== null}
              data-testid="apply-vocal-onset-btn"
              onClick={() => {
                const p = parseVocalOnsetInput(onsetSecText) ?? parseVocalOnsetInput(onsetClockText);
                if (p === null) {
                  setNotice({ type: 'err', text: 'Enter valid vocal onset seconds or MM:SS.ss.' });
                  return;
                }
                void callVocalOnsetApi(
                  'onset_apply',
                  {
                    action: 'set_first_vocal_onset',
                    firstVocalOnsetSeconds: p,
                    source: 'admin_manual',
                    lockOnset,
                  },
                  (d) =>
                    `Applied First Vocal Onset at ${formatVocalOnsetClock(p)} (${
                      d.preservedSubsequentLineCount ?? 0
                    } subsequent cues preserved untouched).`
                );
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 px-2.5 py-1.5 text-[11px] font-extrabold text-black disabled:opacity-50"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Apply Onset</span>
            </button>

            <button
              type="button"
              onClick={() => {
                const p =
                  parseVocalOnsetInput(onsetSecText) ?? effectiveConfig.firstVocalOnsetSeconds;
                onAuditionRange(Math.max(0, p - 1.5), Math.min(masterDuration || p + 3, p + 3));
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 hover:bg-white/15 px-2 py-1.5 text-[11px] text-white/85"
            >
              <Play className="w-3 h-3 text-emerald-400" /> Audition
            </button>
          </div>
        </div>

        {/* Last Vocal End & Re-Sync Unlocked Card */}
        <div className="rounded-xl border border-white/15 bg-black/45 p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-purple-300">
              2. Last Vocal End &amp; Hybrid Re-Sync
            </span>
            <label className="inline-flex items-center gap-1.5 text-[11px] text-white/85 cursor-pointer">
              <input
                type="checkbox"
                data-testid="lock-last-vocal-end-checkbox"
                checked={lockLastEnd}
                onChange={(e) => setLockLastEnd(e.target.checked)}
              />
              <span>Lock vocal end</span>
            </label>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[10px] uppercase tracking-wider text-white/50 mb-0.5">
                Last Vocal End (Seconds)
              </label>
              <input
                type="text"
                data-testid="last-vocal-end-seconds-input"
                value={lastEndSecText}
                onChange={(e) => {
                  const v = e.target.value;
                  setLastEndSecText(v);
                  const p = parseVocalOnsetInput(v);
                  if (p !== null) setLastEndClockText(formatVocalOnsetClock(p));
                }}
                className="w-full rounded-lg border border-white/20 bg-black px-2.5 py-1.5 font-mono text-xs font-bold text-purple-300"
              />
            </div>
            <div>
              <label className="block text-[10px] uppercase tracking-wider text-white/50 mb-0.5">
                Time format (MM:SS.ss)
              </label>
              <input
                type="text"
                data-testid="last-vocal-end-clock-input"
                value={lastEndClockText}
                onChange={(e) => {
                  const v = e.target.value;
                  setLastEndClockText(v);
                  const p = parseVocalOnsetInput(v);
                  if (p !== null) setLastEndSecText(p.toFixed(2));
                }}
                className="w-full rounded-lg border border-white/20 bg-black px-2.5 py-1.5 font-mono text-xs font-bold text-white"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={busy !== null}
              data-testid="set-last-vocal-end-from-playhead-btn"
              onClick={() => {
                const ph = Number(Math.max(0.5, currentPlayheadSeconds).toFixed(2));
                setLastEndSecText(ph.toFixed(2));
                setLastEndClockText(formatVocalOnsetClock(ph));
                void callVocalOnsetApi(
                  'last_end_playhead',
                  {
                    action: 'set_last_vocal_end',
                    lastVocalEndSeconds: ph,
                    lockLastEnd: true,
                  },
                  () => `Locked Last Vocal End at ${formatVocalOnsetClock(ph)} (captions hidden after singing ends).`
                );
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-purple-400/50 bg-purple-500/20 hover:bg-purple-500/30 px-2.5 py-1.5 text-[11px] font-bold text-purple-100 disabled:opacity-50"
            >
              <Crosshair className="w-3.5 h-3.5 text-purple-300" />
              <span>Set Last Vocal End from Playhead</span>
            </button>

            <button
              type="button"
              disabled={busy !== null}
              data-testid="apply-last-vocal-end-btn"
              onClick={() => {
                const p =
                  parseVocalOnsetInput(lastEndSecText) ?? parseVocalOnsetInput(lastEndClockText);
                if (p === null) return;
                void callVocalOnsetApi(
                  'last_end_apply',
                  {
                    action: 'set_last_vocal_end',
                    lastVocalEndSeconds: p,
                    lockLastEnd: true,
                  },
                  () => `Saved Last Vocal End at ${formatVocalOnsetClock(p)}.`
                );
              }}
              className="rounded-lg border border-white/20 bg-white/10 hover:bg-white/15 px-2.5 py-1.5 text-[11px] font-semibold text-white disabled:opacity-50"
            >
              Apply End
            </button>

            <button
              type="button"
              disabled={busy !== null || !draft?.masterAudio}
              data-testid="resync-unlocked-lyrics-btn"
              onClick={() =>
                void callVocalOnsetApi(
                  'resync_unlocked',
                  { action: 'resync_unlocked_only' },
                  () =>
                    `Re-synced unlocked lyrics while preserving all ${lockedLineCount} locked manual timing(s) & vocal onset.`
                )
              }
              className="inline-flex items-center gap-1 rounded-lg border border-cyan-400/45 bg-cyan-500/15 hover:bg-cyan-500/25 px-2.5 py-1.5 text-[11px] font-bold text-cyan-100 disabled:opacity-45"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${busy === 'resync_unlocked' ? 'animate-spin' : ''}`}
              />
              <span>Re-Sync Unlocked Lyrics Only</span>
            </button>
          </div>
        </div>
      </div>

      {/* 4 Live Status Readouts */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
        <div className="rounded-xl border border-white/10 bg-black/45 px-3 py-2">
          <div className="text-[10px] uppercase tracking-wider text-white/50">
            Instrumental introduction
          </div>
          <div
            data-testid="vocal-onset-intro-duration"
            className="font-mono text-sm font-extrabold text-indigo-300 mt-0.5"
          >
            {effectiveConfig.firstVocalOnsetSeconds.toFixed(2)}s
          </div>
        </div>
        <div className="rounded-xl border border-white/10 bg-black/45 px-3 py-2">
          <div className="text-[10px] uppercase tracking-wider text-white/50">
            Captions before vocals
          </div>
          <div
            data-testid="vocal-onset-intro-caption-policy"
            className="font-mono text-sm font-extrabold text-emerald-300 mt-0.5"
          >
            Hidden
          </div>
        </div>
        <div className="rounded-xl border border-white/10 bg-black/45 px-3 py-2">
          <div className="text-[10px] uppercase tracking-wider text-white/50">
            Golden word highlighting
          </div>
          <div
            data-testid="vocal-onset-gold-policy"
            className="font-mono text-xs sm:text-sm font-extrabold text-amber-300 mt-0.5"
          >
            Verified vocals only
          </div>
        </div>
        <div className="rounded-xl border border-white/10 bg-black/45 px-3 py-2">
          <div className="text-[10px] uppercase tracking-wider text-white/50">
            Active sync mode
          </div>
          <div
            data-testid="vocal-sync-active-mode-readout"
            className="font-mono text-xs sm:text-sm font-extrabold text-white uppercase mt-0.5"
          >
            {operatingMode}
          </div>
        </div>
      </div>

      {/* BLOCK 2: Mark Instrumental IN / Mark Instrumental OUT / Save Instrumental Region */}
      <div className="rounded-xl border border-white/15 bg-black/45 p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-bold text-indigo-200">
            <VolumeX className="w-3.5 h-3.5 text-indigo-300" />
            <span>3. Mark Instrumental Region (Hide Captions During Music)</span>
          </div>
          <button
            type="button"
            disabled={busy !== null || !draft?.masterAudio}
            data-testid="auto-detect-vocal-onset-btn"
            onClick={() =>
              void callVocalOnsetApi(
                'auto_detect',
                { action: 'auto_detect', apply: true },
                (d) =>
                  `Auto-detected first vocal onset at ${d.formattedOnset} and mapped instrumental sections.`
              )
            }
            className="inline-flex items-center gap-1 rounded-lg border border-indigo-400/35 bg-indigo-500/15 hover:bg-indigo-500/25 px-2.5 py-1 text-[10.5px] font-semibold text-indigo-100 disabled:opacity-45"
          >
            <Sparkles className="w-3 h-3" /> Auto-Detect Instrumentals
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end text-xs">
          <div className="sm:col-span-2">
            <label className="block text-[10px] text-white/50 mb-0.5">Region Type</label>
            <select
              value={instKind}
              onChange={(e) => setInstKind(e.target.value as InstrumentalSectionKind)}
              className="w-full rounded-lg border border-white/15 bg-neutral-900 px-2 py-1.5 text-xs text-white"
            >
              <option value="bridge">Instrumental Bridge</option>
              <option value="vocal_pause">Vocal Pause</option>
              <option value="ending">Instrumental Ending</option>
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="block text-[10px] text-white/50 mb-0.5">IN (Sec)</label>
            <input
              type="text"
              data-testid="instrumental-in-seconds-input"
              value={instInSecText}
              onChange={(e) => {
                const v = e.target.value;
                setInstInSecText(v);
                const p = parseVocalOnsetInput(v);
                if (p !== null) setInstInClockText(formatVocalOnsetClock(p));
              }}
              className="w-full rounded-lg border border-white/15 bg-black px-2 py-1.5 font-mono text-xs text-white"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-[10px] text-white/50 mb-0.5">IN (MM:SS.ss)</label>
            <input
              type="text"
              data-testid="instrumental-in-clock-input"
              value={instInClockText}
              onChange={(e) => {
                const v = e.target.value;
                setInstInClockText(v);
                const p = parseVocalOnsetInput(v);
                if (p !== null) setInstInSecText(p.toFixed(2));
              }}
              className="w-full rounded-lg border border-white/15 bg-black px-2 py-1.5 font-mono text-xs text-white"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-[10px] text-white/50 mb-0.5">OUT (Sec)</label>
            <input
              type="text"
              data-testid="instrumental-out-seconds-input"
              value={instOutSecText}
              onChange={(e) => {
                const v = e.target.value;
                setInstOutSecText(v);
                const p = parseVocalOnsetInput(v);
                if (p !== null) setInstOutClockText(formatVocalOnsetClock(p));
              }}
              className="w-full rounded-lg border border-white/15 bg-black px-2 py-1.5 font-mono text-xs text-white"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-[10px] text-white/50 mb-0.5">OUT (MM:SS.ss)</label>
            <input
              type="text"
              data-testid="instrumental-out-clock-input"
              value={instOutClockText}
              onChange={(e) => {
                const v = e.target.value;
                setInstOutClockText(v);
                const p = parseVocalOnsetInput(v);
                if (p !== null) setInstOutSecText(p.toFixed(2));
              }}
              className="w-full rounded-lg border border-white/15 bg-black px-2 py-1.5 font-mono text-xs text-white"
            />
          </div>
          <div className="sm:col-span-2 flex items-center gap-1">
            <button
              type="button"
              data-testid="mark-instrumental-in-btn"
              onClick={() => {
                const ph = Number(Math.max(0, currentPlayheadSeconds).toFixed(2));
                setInstInSecText(ph.toFixed(2));
                setInstInClockText(formatVocalOnsetClock(ph));
              }}
              className="flex-1 rounded-lg border border-indigo-400/40 bg-indigo-500/20 hover:bg-indigo-500/30 px-2 py-1.5 text-[10.5px] font-bold text-indigo-100"
            >
              Mark IN
            </button>
            <button
              type="button"
              data-testid="mark-instrumental-out-btn"
              onClick={() => {
                const ph = Number(Math.max(0, currentPlayheadSeconds).toFixed(2));
                setInstOutSecText(ph.toFixed(2));
                setInstOutClockText(formatVocalOnsetClock(ph));
              }}
              className="flex-1 rounded-lg border border-indigo-400/40 bg-indigo-500/20 hover:bg-indigo-500/30 px-2 py-1.5 text-[10.5px] font-bold text-indigo-100"
            >
              Mark OUT
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <button
            type="button"
            disabled={busy !== null}
            data-testid="save-instrumental-region-btn"
            onClick={() => {
              const st = parseVocalOnsetInput(instInSecText) ?? parseVocalOnsetInput(instInClockText);
              const en =
                parseVocalOnsetInput(instOutSecText) ?? parseVocalOnsetInput(instOutClockText);
              if (st === null || en === null || en <= st + 0.15) {
                setNotice({
                  type: 'err',
                  text: 'Mark Instrumental OUT at least 0.15s after Instrumental IN.',
                });
                return;
              }
              void callVocalOnsetApi(
                'save_inst',
                {
                  action: 'save_instrumental_region',
                  kind: instKind,
                  startSeconds: st,
                  endSeconds: en,
                },
                () =>
                  `Saved ${instKind.replace('_', ' ')} [${formatVocalOnsetClock(
                    st
                  )} → ${formatVocalOnsetClock(en)}]. Captions are hidden during this interval.`
              );
            }}
            className="rounded-lg bg-indigo-500 hover:bg-indigo-400 px-3 py-1.5 text-[11px] font-extrabold text-white disabled:opacity-50"
          >
            Save Instrumental Region
          </button>

          <div className="flex flex-wrap items-center gap-1.5">
            {intervals.slice(0, 8).map((iv) => (
              <span
                key={iv.id}
                className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px]"
              >
                <button
                  type="button"
                  onClick={() => onAuditionRange(iv.startSeconds, iv.endSeconds)}
                  className="hover:text-amber-300 font-mono text-white/85"
                >
                  ▶ {iv.kind === 'introduction' ? 'Intro' : iv.kind === 'bridge' ? 'Bridge' : iv.kind === 'ending' ? 'Ending' : 'Pause'}{' '}
                  {formatVocalOnsetClock(iv.startSeconds)}–{formatVocalOnsetClock(iv.endSeconds)}
                </button>
                {iv.source === 'admin_override' && iv.kind !== 'introduction' && (
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() =>
                      void callVocalOnsetApi(
                        `rm_${iv.id}`,
                        { action: 'remove_instrumental_interval', intervalId: iv.id },
                        () => 'Removed manual instrumental region.'
                      )
                    }
                    className="text-rose-300 hover:text-rose-200"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                )}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* BLOCK 3: Lyric Line Start / End from Playhead + Individual Word Timing + Lock Verified Timing */}
      {allLines.length > 0 && selectedLine && (
        <div className="rounded-xl border border-amber-400/25 bg-black/45 p-3 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold text-amber-300">
                4. Selected Lyric Line &amp; Individual Word Timing
              </span>
              <select
                data-testid="scrubber-line-selector"
                value={activeLineIdx}
                onChange={(e) => setLineIdx(Number(e.target.value))}
                className="rounded-lg border border-white/15 bg-neutral-900 px-2.5 py-1 text-xs text-white max-w-xs sm:max-w-md"
              >
                {allLines.map((ln, i) => (
                  <option key={i} value={i}>
                    #{ln.vocalIndex || i + 1} [{formatVocalOnsetClock(ln.startSeconds)}–
                    {formatVocalOnsetClock(ln.endSeconds)}] {ln.manualTimingLocked ? '🔒 ' : ''}
                    {String(ln.romanUrdu || ln.text || '').slice(0, 48)}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              disabled={busy !== null}
              data-testid="toggle-selected-line-lock-btn"
              onClick={() =>
                void callVocalOnsetApi(
                  'lock_line',
                  {
                    action: 'toggle_line_lock',
                    lineIndex: activeLineIdx,
                    locked: !selectedLine.manualTimingLocked,
                  },
                  () =>
                    !selectedLine.manualTimingLocked
                      ? `Locked manually verified timing for Line #${activeLineIdx + 1}.`
                      : `Unlocked Line #${activeLineIdx + 1}.`
                )
              }
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-bold ${
                selectedLine.manualTimingLocked
                  ? 'border-amber-400/50 bg-amber-500/20 text-amber-200'
                  : 'border-white/15 bg-white/5 text-white/75 hover:text-white'
              }`}
            >
              {selectedLine.manualTimingLocked ? (
                <>
                  <Lock className="w-3 h-3" /> Locked Verified Timing
                </>
              ) : (
                <>
                  <Unlock className="w-3 h-3" /> Lock Manually Verified Timing
                </>
              )}
            </button>
          </div>

          {/* Line Start & Line End Bidirectional Fields + Playhead Buttons */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end text-xs">
            <div className="sm:col-span-2">
              <label className="block text-[10px] text-white/50 mb-0.5">Line Start (Sec)</label>
              <input
                type="text"
                data-testid="line-start-seconds-input"
                value={lineStartSecText}
                onChange={(e) => {
                  const v = e.target.value;
                  setLineStartSecText(v);
                  const p = parseVocalOnsetInput(v);
                  if (p !== null) setLineStartClockText(formatVocalOnsetClock(p));
                }}
                className="w-full rounded-lg border border-white/15 bg-black px-2 py-1.5 font-mono text-xs text-amber-200"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[10px] text-white/50 mb-0.5">Start (MM:SS.ss)</label>
              <input
                type="text"
                data-testid="line-start-clock-input"
                value={lineStartClockText}
                onChange={(e) => {
                  const v = e.target.value;
                  setLineStartClockText(v);
                  const p = parseVocalOnsetInput(v);
                  if (p !== null) setLineStartSecText(p.toFixed(2));
                }}
                className="w-full rounded-lg border border-white/15 bg-black px-2 py-1.5 font-mono text-xs text-white"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[10px] text-white/50 mb-0.5">Line End (Sec)</label>
              <input
                type="text"
                data-testid="line-end-seconds-input"
                value={lineEndSecText}
                onChange={(e) => {
                  const v = e.target.value;
                  setLineEndSecText(v);
                  const p = parseVocalOnsetInput(v);
                  if (p !== null) setLineEndClockText(formatVocalOnsetClock(p));
                }}
                className="w-full rounded-lg border border-white/15 bg-black px-2 py-1.5 font-mono text-xs text-amber-200"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[10px] text-white/50 mb-0.5">End (MM:SS.ss)</label>
              <input
                type="text"
                data-testid="line-end-clock-input"
                value={lineEndClockText}
                onChange={(e) => {
                  const v = e.target.value;
                  setLineEndClockText(v);
                  const p = parseVocalOnsetInput(v);
                  if (p !== null) setLineEndSecText(p.toFixed(2));
                }}
                className="w-full rounded-lg border border-white/15 bg-black px-2 py-1.5 font-mono text-xs text-white"
              />
            </div>
            <div className="sm:col-span-4 flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={busy !== null}
                data-testid="set-line-start-from-playhead-btn"
                onClick={() => {
                  const ph = Number(Math.max(0, currentPlayheadSeconds).toFixed(2));
                  void callVocalOnsetApi(
                    'line_start_ph',
                    {
                      action: 'set_line_timing',
                      lineIndex: activeLineIdx,
                      startSeconds: ph,
                      lockLine: true,
                    },
                    () => `Set Line #${activeLineIdx + 1} Start to ${formatVocalOnsetClock(ph)} & locked.`
                  );
                }}
                className="rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/45 px-2.5 py-1.5 text-[10.5px] font-bold text-amber-100"
              >
                Set Line Start from Playhead
              </button>
              <button
                type="button"
                disabled={busy !== null}
                data-testid="set-line-end-from-playhead-btn"
                onClick={() => {
                  const ph = Number(Math.max(0.1, currentPlayheadSeconds).toFixed(2));
                  void callVocalOnsetApi(
                    'line_end_ph',
                    {
                      action: 'set_line_timing',
                      lineIndex: activeLineIdx,
                      endSeconds: ph,
                      lockLine: true,
                    },
                    () => `Set Line #${activeLineIdx + 1} End to ${formatVocalOnsetClock(ph)} & locked.`
                  );
                }}
                className="rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/45 px-2.5 py-1.5 text-[10.5px] font-bold text-amber-100"
              >
                Set Line End from Playhead
              </button>
              <button
                type="button"
                disabled={busy !== null}
                data-testid="apply-line-timing-btn"
                onClick={() => {
                  const st =
                    parseVocalOnsetInput(lineStartSecText) ??
                    parseVocalOnsetInput(lineStartClockText);
                  const en =
                    parseVocalOnsetInput(lineEndSecText) ?? parseVocalOnsetInput(lineEndClockText);
                  if (st === null || en === null) return;
                  void callVocalOnsetApi(
                    'line_apply',
                    {
                      action: 'set_line_timing',
                      lineIndex: activeLineIdx,
                      startSeconds: st,
                      endSeconds: en,
                      lockLine: true,
                    },
                    () =>
                      `Saved & locked Line #${activeLineIdx + 1} [${formatVocalOnsetClock(
                        st
                      )} → ${formatVocalOnsetClock(en)}].`
                  );
                }}
                className="rounded-lg bg-emerald-500 hover:bg-emerald-400 px-2.5 py-1.5 text-[10.5px] font-extrabold text-black"
              >
                Save Line
              </button>
            </div>
          </div>

          {/* Individual Word Timing Chips (Controls Golden Roman Urdu Word Highlighting!) */}
          {Array.isArray(selectedLine.words) && selectedLine.words.length > 0 && (
            <div className="rounded-lg border border-white/10 bg-black/55 p-2.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="font-semibold text-white/75">
                  Individual Word Timing (Golden Highlighting Control):
                </span>
                <div className="flex flex-wrap items-center gap-1">
                  {selectedLine.words.map((w, wi) => (
                    <button
                      key={`${w.text}-${wi}`}
                      type="button"
                      data-testid={`word-chip-${wi}`}
                      onClick={() => setSelectedWordIdx(wi)}
                      className={`rounded-md border px-2 py-0.5 font-mono text-[10.5px] transition-colors ${
                        selectedWordIdx === wi
                          ? 'border-amber-400 bg-amber-500/25 text-amber-200 font-bold'
                          : 'border-white/10 bg-white/5 text-white/75 hover:text-white'
                      }`}
                    >
                      {w.manualTimingLocked ? '🔒 ' : ''}
                      {w.text} ({w.startSeconds.toFixed(2)}s)
                    </button>
                  ))}
                </div>
              </div>

              {selectedWord && (
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end text-xs pt-1 border-t border-white/10">
                  <div className="sm:col-span-2">
                    <label className="block text-[10px] text-white/50 mb-0.5">
                      &ldquo;{selectedWord.text}&rdquo; Start (s)
                    </label>
                    <input
                      type="text"
                      data-testid="word-start-seconds-input"
                      value={wordStartSecText}
                      onChange={(e) => {
                        const v = e.target.value;
                        setWordStartSecText(v);
                        const p = parseVocalOnsetInput(v);
                        if (p !== null) setWordStartClockText(formatVocalOnsetClock(p));
                      }}
                      className="w-full rounded-lg border border-white/15 bg-black px-2 py-1 font-mono text-xs text-amber-300"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[10px] text-white/50 mb-0.5">Start (MM:SS.ss)</label>
                    <input
                      type="text"
                      data-testid="word-start-clock-input"
                      value={wordStartClockText}
                      onChange={(e) => {
                        const v = e.target.value;
                        setWordStartClockText(v);
                        const p = parseVocalOnsetInput(v);
                        if (p !== null) setWordStartSecText(p.toFixed(2));
                      }}
                      className="w-full rounded-lg border border-white/15 bg-black px-2 py-1 font-mono text-xs text-white"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[10px] text-white/50 mb-0.5">End (s)</label>
                    <input
                      type="text"
                      data-testid="word-end-seconds-input"
                      value={wordEndSecText}
                      onChange={(e) => {
                        const v = e.target.value;
                        setWordEndSecText(v);
                        const p = parseVocalOnsetInput(v);
                        if (p !== null) setWordEndClockText(formatVocalOnsetClock(p));
                      }}
                      className="w-full rounded-lg border border-white/15 bg-black px-2 py-1 font-mono text-xs text-amber-300"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[10px] text-white/50 mb-0.5">End (MM:SS.ss)</label>
                    <input
                      type="text"
                      data-testid="word-end-clock-input"
                      value={wordEndClockText}
                      onChange={(e) => {
                        const v = e.target.value;
                        setWordEndClockText(v);
                        const p = parseVocalOnsetInput(v);
                        if (p !== null) setWordEndSecText(p.toFixed(2));
                      }}
                      className="w-full rounded-lg border border-white/15 bg-black px-2 py-1 font-mono text-xs text-white"
                    />
                  </div>
                  <div className="sm:col-span-4 flex flex-wrap items-center gap-1">
                    <button
                      type="button"
                      disabled={busy !== null}
                      data-testid="set-word-start-playhead-btn"
                      onClick={() => {
                        const ph = Number(Math.max(0, currentPlayheadSeconds).toFixed(2));
                        void callVocalOnsetApi(
                          'word_st_ph',
                          {
                            action: 'set_word_timing',
                            lineIndex: activeLineIdx,
                            wordIndex: selectedWordIdx,
                            startSeconds: ph,
                            lockWord: true,
                          },
                          () =>
                            `Locked word "${selectedWord.text}" start at ${formatVocalOnsetClock(ph)}.`
                        );
                      }}
                      className="rounded-lg border border-amber-400/40 bg-amber-500/15 hover:bg-amber-500/25 px-2 py-1 text-[10px] font-bold text-amber-100"
                    >
                      Word Start @ Playhead
                    </button>
                    <button
                      type="button"
                      disabled={busy !== null}
                      data-testid="set-word-end-playhead-btn"
                      onClick={() => {
                        const ph = Number(Math.max(0.05, currentPlayheadSeconds).toFixed(2));
                        void callVocalOnsetApi(
                          'word_en_ph',
                          {
                            action: 'set_word_timing',
                            lineIndex: activeLineIdx,
                            wordIndex: selectedWordIdx,
                            endSeconds: ph,
                            lockWord: true,
                          },
                          () =>
                            `Locked word "${selectedWord.text}" end at ${formatVocalOnsetClock(ph)}.`
                        );
                      }}
                      className="rounded-lg border border-amber-400/40 bg-amber-500/15 hover:bg-amber-500/25 px-2 py-1 text-[10px] font-bold text-amber-100"
                    >
                      Word End @ Playhead
                    </button>
                    <button
                      type="button"
                      disabled={busy !== null}
                      data-testid="save-word-timing-btn"
                      onClick={() => {
                        const st =
                          parseVocalOnsetInput(wordStartSecText) ??
                          parseVocalOnsetInput(wordStartClockText);
                        const en =
                          parseVocalOnsetInput(wordEndSecText) ??
                          parseVocalOnsetInput(wordEndClockText);
                        if (st === null || en === null) return;
                        void callVocalOnsetApi(
                          'word_save',
                          {
                            action: 'set_word_timing',
                            lineIndex: activeLineIdx,
                            wordIndex: selectedWordIdx,
                            startSeconds: st,
                            endSeconds: en,
                            lockWord: true,
                          },
                          () =>
                            `Saved & locked word "${selectedWord.text}" [${st.toFixed(
                              2
                            )}s → ${en.toFixed(2)}s].`
                        );
                      }}
                      className="rounded-lg bg-amber-400 hover:bg-amber-300 px-2.5 py-1 text-[10px] font-extrabold text-black"
                    >
                      Set Word Timing
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* BLOCK 4: Shift Selected Lyrics (Passage Offset) & Shift All Lyrics (Global Offset) */}
      {allLines.length > 0 && (
        <div className="rounded-xl border border-white/15 bg-black/45 p-3 space-y-2">
          <div className="text-xs font-bold text-white/90">
            5. Passage &amp; Global Offset Adjustment (Unlocked Lyrics)
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-12 gap-2 items-end text-xs">
            <div className="sm:col-span-2">
              <label className="block text-[10px] text-white/50 mb-0.5">From Line #</label>
              <input
                type="number"
                min={1}
                max={allLines.length}
                value={shiftFromLineNum}
                onChange={(e) => setShiftFromLineNum(Math.max(1, Number(e.target.value) || 1))}
                className="w-full rounded-lg border border-white/15 bg-black px-2 py-1.5 font-mono text-xs text-white"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[10px] text-white/50 mb-0.5">To Line #</label>
              <input
                type="number"
                min={1}
                max={allLines.length}
                value={shiftToLineNum}
                onChange={(e) =>
                  setShiftToLineNum(
                    Math.min(allLines.length, Math.max(1, Number(e.target.value) || 1))
                  )
                }
                className="w-full rounded-lg border border-white/15 bg-black px-2 py-1.5 font-mono text-xs text-white"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[10px] text-white/50 mb-0.5">Offset (±Sec)</label>
              <input
                type="text"
                data-testid="shift-offset-seconds-input"
                value={shiftDeltaSecText}
                onChange={(e) => {
                  const v = e.target.value;
                  setShiftDeltaSecText(v);
                  const p = parseVocalOnsetInput(v, { allowNegative: true });
                  if (p !== null) {
                    setShiftDeltaClockText(
                      `${p < 0 ? '-' : ''}${formatVocalOnsetClock(Math.abs(p))}`
                    );
                  }
                }}
                placeholder="+0.25 or -0.40"
                className="w-full rounded-lg border border-white/15 bg-black px-2 py-1.5 font-mono text-xs text-cyan-200"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[10px] text-white/50 mb-0.5">±MM:SS.ss</label>
              <input
                type="text"
                data-testid="shift-offset-clock-input"
                value={shiftDeltaClockText}
                onChange={(e) => {
                  const v = e.target.value;
                  setShiftDeltaClockText(v);
                  const p = parseVocalOnsetInput(v, { allowNegative: true });
                  if (p !== null) setShiftDeltaSecText(p.toFixed(2));
                }}
                className="w-full rounded-lg border border-white/15 bg-black px-2 py-1.5 font-mono text-xs text-white"
              />
            </div>
            <div className="col-span-2 sm:col-span-4 flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={busy !== null}
                data-testid="shift-selected-lyrics-btn"
                onClick={() => {
                  const delta = parseVocalOnsetInput(shiftDeltaSecText, { allowNegative: true });
                  if (delta === null) return;
                  const lo = Math.max(0, Math.min(shiftFromLineNum, shiftToLineNum) - 1);
                  const hi = Math.min(
                    allLines.length - 1,
                    Math.max(shiftFromLineNum, shiftToLineNum) - 1
                  );
                  const idxs: number[] = [];
                  for (let i = lo; i <= hi; i++) idxs.push(i);
                  void callVocalOnsetApi(
                    'shift_sel',
                    {
                      action: 'shift_lyrics',
                      scope: 'selected',
                      selectedLineIndices: idxs,
                      deltaSeconds: delta,
                      includeLocked: true,
                    },
                    (d) =>
                      `Shifted ${d.shiftedCount} selected line(s) (#${lo + 1}–#${hi + 1}) by ${
                        delta >= 0 ? '+' : ''
                      }${delta.toFixed(2)}s.`
                  );
                }}
                className="rounded-lg border border-cyan-400/40 bg-cyan-500/15 hover:bg-cyan-500/25 px-2.5 py-1.5 text-[10.5px] font-bold text-cyan-100"
              >
                Shift Selected Lyrics
              </button>
              <button
                type="button"
                disabled={busy !== null}
                data-testid="shift-all-lyrics-btn"
                onClick={() => {
                  const delta = parseVocalOnsetInput(shiftDeltaSecText, { allowNegative: true });
                  if (delta === null) return;
                  void callVocalOnsetApi(
                    'shift_all',
                    {
                      action: 'shift_lyrics',
                      scope: 'all',
                      deltaSeconds: delta,
                      includeLocked: false,
                    },
                    (d) =>
                      `Shifted ${d.shiftedCount} unlocked line(s) by ${
                        delta >= 0 ? '+' : ''
                      }${delta.toFixed(2)}s (${d.skippedLockedCount} locked line(s) protected).`
                  );
                }}
                className="rounded-lg border border-white/20 bg-white/10 hover:bg-white/15 px-2.5 py-1.5 text-[10.5px] font-semibold text-white"
              >
                Shift All Unlocked
              </button>
            </div>
          </div>
        </div>
      )}

      {notice && (
        <div
          role="status"
          className={`rounded-lg border px-3 py-2 text-xs flex items-center gap-2 ${
            notice.type === 'ok'
              ? 'border-emerald-400/40 bg-emerald-950/50 text-emerald-100'
              : 'border-rose-400/40 bg-rose-950/50 text-rose-100'
          }`}
        >
          {notice.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          )}
          <span>{notice.text}</span>
        </div>
      )}
    </section>
  );
}
