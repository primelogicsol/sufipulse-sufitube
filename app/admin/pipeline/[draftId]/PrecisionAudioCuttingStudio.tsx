'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  History,
  Layers,
  Music,
  Pause,
  Play,
  Plus,
  Redo2,
  RefreshCw,
  Repeat,
  RotateCcw,
  Save,
  Scissors,
  ShieldCheck,
  SkipBack,
  SkipForward,
  Sparkles,
  Square,
  Trash2,
  Undo2,
  Volume2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { RealWaveformCanvas } from './RealWaveformCanvas';
import {
  buildLyricCuttingNavigator,
  computeRealTimeDurationIntelligence,
  cutBeginning,
  cutEnd,
  cutMultipleRegions,
  cutSelectedRegion,
  ensureSeededEdl,
  formatTimecodeHhMmSsMmm,
  keepSelectedRegion,
  liftDelete,
  MIN_SELECTION_SECONDS,
  parseTimecodeToSeconds,
  resetToOriginalRecording,
  restoreRemovedRegion,
  rippleDelete,
  splitAtPlayhead,
  splitAtSelection,
  stepPlayheadPrecision,
  type AudioEditorScope,
  type SelectableLyricAudioUnit,
} from '@/lib/studio-audio-cutter';
import {
  computeAssemblyTimelineMath,
  formatStudioDurationPrecise,
  getImportedAudioVariants,
  resolveCompositionMode,
} from '@/lib/studio-multipart-assembly';
import {
  evaluateProposedAudioCutSafety,
  translateStudioErrorToHumanLanguage,
  type AudioCutSafetyAssessment,
} from '@/lib/studio-human-diagnostics';
import type {
  AssemblyTransitionType,
  AudioAssemblyEDL,
  RemovedAudioRegionRecord,
  VariantSource,
} from '@/server/types/pipeline-draft';

interface PrecisionAudioCuttingStudioProps {
  draft: any;
  draftId: string;
  initialScope?: AudioEditorScope;
  initialVariantId?: string;
  onClose?: () => void;
  onDraftUpdated: () => Promise<void> | void;
}

const TRANSITION_OPTIONS: ReadonlyArray<{
  value: AssemblyTransitionType;
  label: string;
  hint: string;
}> = [
  { value: 'micro_fade', label: 'Micro Fade', hint: '25ms S-curve de-click (Recommended)' },
  { value: 'zero_crossing', label: 'Zero-Crossing Cut', hint: 'Sample zero-crossing snap' },
  { value: 'beat_aligned', label: 'Beat-Aligned Cut', hint: 'Snaps cut to rhythmic pulse' },
  { value: 'gapless', label: 'Gapless Join', hint: 'Continuous sample butt-splice' },
  { value: 'hard_cut', label: 'Hard Cut', hint: 'Exact timestamp cut, zero fade' },
  { value: 'crossfade', label: 'Crossfade', hint: 'Equal-power musical blend' },
  { value: 'intentional_silence', label: 'Intentional Silence', hint: 'Deliberate musical pause' },
  { value: 'custom_fade', label: 'Custom Fade Duration', hint: 'User-defined fade envelope' },
];

const PLAYBACK_SPEEDS = [0.5, 0.75, 1.0, 1.25, 1.5, 2.0] as const;

export function PrecisionAudioCuttingStudio({
  draft,
  draftId,
  initialScope = 'master',
  initialVariantId,
  onClose,
  onDraftUpdated,
}: PrecisionAudioCuttingStudioProps) {
  const variantsMap: Record<string, VariantSource> = useMemo(
    () => draft?.variants || {},
    [draft?.variants]
  );
  const importedVariants = useMemo(() => getImportedAudioVariants(draft), [draft]);
  const compositionMode = resolveCompositionMode(draft);

  // Differentiated Source Audio Editor vs Master Assembly Editor (Section 09)
  const [scope, setScope] = useState<AudioEditorScope>(
    initialScope === 'source' && (initialVariantId || importedVariants[0]?.variantId)
      ? 'source'
      : 'master'
  );
  const [targetVariantId, setTargetVariantId] = useState<string>(
    initialVariantId || draft?.activeVariantId || importedVariants[0]?.variantId || ''
  );

  useEffect(() => {
    if (initialScope) setScope(initialScope);
    if (initialVariantId) setTargetVariantId(initialVariantId);
  }, [initialScope, initialVariantId]);

  // Working nondestructive EDL state + Undo/Redo stacks (Sections 10 & 11)
  const [workingEdl, setWorkingEdl] = useState<AudioAssemblyEDL>(() =>
    ensureSeededEdl(draft?.assembly, variantsMap, targetVariantId)
  );
  const [undoStack, setUndoStack] = useState<AudioAssemblyEDL[]>([]);
  const [redoStack, setRedoStack] = useState<AudioAssemblyEDL[]>([]);
  const [isDirty, setIsDirty] = useState(false);

  // Sync from server draft when clean
  useEffect(() => {
    if (!isDirty && draft?.assembly) {
      setWorkingEdl(ensureSeededEdl(draft.assembly, variantsMap, targetVariantId));
    }
  }, [draft?.storageRevision, draft?.currentRevision, draft?.assembly, variantsMap, targetVariantId, isDirty]);

  // Multi-region cutting queue (Section 05)
  const [queuedCutRegions, setQueuedCutRegions] = useState<
    Array<{ id: string; inSeconds: number; outSeconds: number; label: string }>
  >([]);

  // Selection, Playhead, Zoom, Pan, Loop & Playback Speed (Sections 03, 04, 06)
  const [playheadSeconds, setPlayheadSeconds] = useState(0);
  const [selectionIn, setSelectionIn] = useState<number | null>(null);
  const [selectionOut, setSelectionOut] = useState<number | null>(null);
  const [inInputText, setInInputText] = useState('');
  const [outInputText, setOutInputText] = useState('');
  const [loopSelection, setLoopSelection] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<number>(1.0);
  const [zoomFactor, setZoomFactor] = useState<number>(1);
  const [viewStartSeconds, setViewStartSeconds] = useState<number>(0);

  // Musical Transition Intelligence & Preview State (Sections 08 & 13)
  const [transitionType, setTransitionType] = useState<AssemblyTransitionType>('micro_fade');
  const [transitionDurationSec, setTransitionDurationSec] = useState<number>(0.6);
  const [auditionWindowSec, setAuditionWindowSec] = useState<number>(3.0);
  const [transitionReport, setTransitionReport] = useState<any | null>(null);
  const [analyzingTransition, setAnalyzingTransition] = useState(false);
  const [lastCutSeamSeconds, setLastCutSeamSeconds] = useState<number | null>(null);

  // Workflow Stage Telemetry (Section 14 — 12 Stages)
  const [previewGeneratedForCurrentEdl, setPreviewGeneratedForCurrentEdl] = useState(false);
  const [auditionCompleted, setAuditionCompleted] = useState(false);
  const [compareMode, setCompareMode] = useState<'edited' | 'original'>('edited');

  // Lyric-Based Cutting Tab State (Section 07)
  const [lyricTab, setLyricTab] = useState<'lines' | 'sections' | 'repeated' | 'instrumental'>('sections');
  const [selectedLyricUnitId, setSelectedLyricUnitId] = useState<string | null>(null);
  const [showRevisionDrawer, setShowRevisionDrawer] = useState(false);

  // Audio playback element & bounded window timer
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const stopWindowRef = useRef<{ endSeconds: number; loopStart?: number } | null>(null);
  const [activeAudioUrl, setActiveAudioUrl] = useState<string>('');
  const [isPlaying, setIsPlaying] = useState(false);
  const [activeAuditionLabel, setActiveAuditionLabel] = useState<string>('Original / Master Stream');

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<{ type: 'ok' | 'err' | 'info'; text: string } | null>(
    null
  );
  // Section 04: Pending High-Impact Cut Confirmation Safeguard State
  const [pendingMajorCut, setPendingMajorCut] = useState<{
    assessment: AudioCutSafetyAssessment;
    proposedEdl: AudioAssemblyEDL;
    changeSummary: string;
    seamSeconds: number;
    canFlipToKeep: boolean;
    selIn: number | null;
    selOut: number | null;
    triggerApproveAfterConfirm?: boolean;
  } | null>(null);

  const math = useMemo(
    () =>
      computeAssemblyTimelineMath(
        workingEdl.segments,
        variantsMap,
        workingEdl.loudnessNormalizationTargetDb
      ),
    [workingEdl, variantsMap]
  );

  const activeVariant = targetVariantId ? variantsMap[targetVariantId] : importedVariants[0];
  const activeTimelineDuration = useMemo(() => {
    if (scope === 'source' && activeVariant) {
      return Math.max(0.1, Number(activeVariant.durationSeconds || 0));
    }
    return Math.max(
      0.1,
      Number(math.assembledDurationSeconds || draft?.masterAudio?.durationSeconds || activeVariant?.durationSeconds || 0)
    );
  }, [scope, activeVariant, math.assembledDurationSeconds, draft?.masterAudio?.durationSeconds]);

  // Visible zoom window calculation
  const viewSpanSeconds = useMemo(
    () => Math.max(1.0, activeTimelineDuration / Math.max(1, zoomFactor)),
    [activeTimelineDuration, zoomFactor]
  );
  const clampedViewStart = useMemo(
    () => Math.max(0, Math.min(Math.max(0, activeTimelineDuration - viewSpanSeconds), viewStartSeconds)),
    [activeTimelineDuration, viewSpanSeconds, viewStartSeconds]
  );
  const clampedViewEnd = useMemo(
    () => Math.min(activeTimelineDuration, clampedViewStart + viewSpanSeconds),
    [activeTimelineDuration, clampedViewStart, viewSpanSeconds]
  );

  // Real-Time Duration Intelligence (Section 12 — all 7 metrics)
  const durationIntel = useMemo(
    () =>
      computeRealTimeDurationIntelligence({
        edl: workingEdl,
        variants: variantsMap,
        scope,
        targetVariantId: activeVariant?.variantId,
        selectionInSeconds: selectionIn,
        selectionOutSeconds: selectionOut,
        proposedTransitionType: transitionType,
        proposedTransitionDurationSeconds: transitionDurationSec,
      }),
    [
      workingEdl,
      variantsMap,
      scope,
      activeVariant?.variantId,
      selectionIn,
      selectionOut,
      transitionType,
      transitionDurationSec,
    ]
  );

  // Lyric-Based Cutting Navigator (Section 07)
  const lyricNav = useMemo(
    () =>
      buildLyricCuttingNavigator({
        timeline: draft?.masterTimeline,
        audioDurationSeconds: activeTimelineDuration,
        unmatchedLineIndices: draft?.alignmentStatus?.qualityGates?.unmatchedLineIndices,
      }),
    [draft?.masterTimeline, activeTimelineDuration, draft?.alignmentStatus?.qualityGates?.unmatchedLineIndices]
  );

  // Sync numerical IN/OUT text boxes whenever selection markers change
  useEffect(() => {
    setInInputText(selectionIn !== null ? formatTimecodeHhMmSsMmm(selectionIn, false) : '');
  }, [selectionIn]);

  useEffect(() => {
    setOutInputText(selectionOut !== null ? formatTimecodeHhMmSsMmm(selectionOut, false) : '');
  }, [selectionOut]);

  // Default audio URL for immediate zero-latency listening without re-downloading Suno audio!
  const defaultStreamUrl = useMemo(() => {
    if (scope === 'source' && activeVariant?.variantId) {
      return `/api/admin/pipeline/drafts/${encodeURIComponent(
        draftId
      )}/media?asset=variant&variantId=${encodeURIComponent(activeVariant.variantId)}`;
    }
    if (draft?.masterAudio?.filePath) {
      return `/api/admin/pipeline/drafts/${encodeURIComponent(draftId)}/media?asset=master_audio&rev=${
        draft?.storageRevision || 1
      }`;
    }
    if (importedVariants[0]?.variantId) {
      return `/api/admin/pipeline/drafts/${encodeURIComponent(
        draftId
      )}/media?asset=variant&variantId=${encodeURIComponent(importedVariants[0].variantId)}`;
    }
    return '';
  }, [scope, activeVariant?.variantId, draftId, draft?.masterAudio?.filePath, draft?.storageRevision, importedVariants]);

  useEffect(() => {
    if (defaultStreamUrl && !activeAudioUrl) {
      setActiveAudioUrl(defaultStreamUrl);
    }
  }, [defaultStreamUrl, activeAudioUrl]);

  useEffect(() => {
    if (audioElRef.current) {
      audioElRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate]);

  // Automatically run Musical Transition Intelligence whenever a valid `[selectionIn, selectionOut]` region exists
  const hasValidSelection =
    selectionIn !== null &&
    selectionOut !== null &&
    Math.abs(selectionOut - selectionIn) >= MIN_SELECTION_SECONDS;
  const normalizedSelIn = hasValidSelection ? Math.min(selectionIn!, selectionOut!) : null;
  const normalizedSelOut = hasValidSelection ? Math.max(selectionIn!, selectionOut!) : null;

  useEffect(() => {
    if (!hasValidSelection || normalizedSelIn === null || normalizedSelOut === null) {
      setTransitionReport(null);
      return;
    }
    let cancelled = false;
    const t = setTimeout(async () => {
      setAnalyzingTransition(true);
      try {
        const res = await fetch(
          `/api/admin/pipeline/drafts/${encodeURIComponent(draftId)}/audio-cut-preview`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'analyze_cut',
              scope,
              targetVariantId: activeVariant?.variantId,
              edl: workingEdl,
              cutInSeconds: normalizedSelIn,
              cutOutSeconds: normalizedSelOut,
            }),
          }
        );
        const data = await res.json().catch(() => null);
        if (!cancelled && res.ok && data?.report) {
          setTransitionReport(data.report);
        }
      } catch {
      } finally {
        if (!cancelled) setAnalyzingTransition(false);
      }
    }, 240);

    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [
    hasValidSelection,
    normalizedSelIn,
    normalizedSelOut,
    draftId,
    scope,
    activeVariant?.variantId,
    workingEdl,
  ]);

  // Playback controller helper (never interrupts live selection dragging!)
  const startPlaybackFrom = useCallback(
    (
      url: string,
      startSec: number,
      endSec?: number,
      label?: string,
      shouldLoopRegion?: boolean
    ) => {
      const targetUrl = url || defaultStreamUrl;
      if (!targetUrl) return;
      if (label) setActiveAuditionLabel(label);

      stopWindowRef.current =
        typeof endSec === 'number' && endSec > startSec + 0.02
          ? { endSeconds: endSec, loopStart: shouldLoopRegion ? startSec : undefined }
          : null;

      const playNow = () => {
        const el = audioElRef.current;
        if (!el) return;
        el.playbackRate = playbackRate;
        try {
          el.currentTime = Math.max(0, startSec);
        } catch {}
        el.play()
          .then(() => setIsPlaying(true))
          .catch(() => setIsPlaying(false));
      };

      if (activeAudioUrl !== targetUrl) {
        setActiveAudioUrl(targetUrl);
        setTimeout(playNow, 65);
      } else {
        playNow();
      }
    },
    [activeAudioUrl, defaultStreamUrl, playbackRate]
  );

  const handleTimeUpdate = () => {
    const el = audioElRef.current;
    if (!el) return;
    const t = el.currentTime || 0;
    setPlayheadSeconds(t);

    const win = stopWindowRef.current;
    if (win && t >= win.endSeconds) {
      if (typeof win.loopStart === 'number') {
        el.currentTime = win.loopStart;
      } else {
        el.pause();
        setIsPlaying(false);
        stopWindowRef.current = null;
      }
    } else if (
      !win &&
      loopSelection &&
      normalizedSelIn !== null &&
      normalizedSelOut !== null &&
      t >= normalizedSelOut
    ) {
      el.currentTime = normalizedSelIn;
    }
  };

  const togglePlayPause = useCallback(() => {
    const el = audioElRef.current;
    if (!el) return;
    if (isPlaying) {
      el.pause();
      setIsPlaying(false);
    } else {
      if (
        loopSelection &&
        normalizedSelIn !== null &&
        normalizedSelOut !== null &&
        (playheadSeconds < normalizedSelIn || playheadSeconds >= normalizedSelOut)
      ) {
        startPlaybackFrom(
          activeAudioUrl || defaultStreamUrl,
          normalizedSelIn,
          normalizedSelOut,
          'Looping Selected Region',
          true
        );
      } else {
        stopWindowRef.current = null;
        startPlaybackFrom(activeAudioUrl || defaultStreamUrl, playheadSeconds);
      }
    }
  }, [
    isPlaying,
    loopSelection,
    normalizedSelIn,
    normalizedSelOut,
    playheadSeconds,
    startPlaybackFrom,
    activeAudioUrl,
    defaultStreamUrl,
  ]);

  const handleStopPlayback = () => {
    const el = audioElRef.current;
    if (el) {
      el.pause();
      el.currentTime = normalizedSelIn ?? 0;
    }
    stopWindowRef.current = null;
    setIsPlaying(false);
    setPlayheadSeconds(normalizedSelIn ?? 0);
  };

  const handleRestartPlayback = () => {
    stopWindowRef.current = null;
    setPlayheadSeconds(0);
    startPlaybackFrom(defaultStreamUrl, 0, undefined, 'Playing from 00:00:00.000');
  };

  const seekTo = useCallback(
    (sec: number) => {
      const clamped = Math.max(0, Math.min(activeTimelineDuration, sec));
      setPlayheadSeconds(clamped);
      if (audioElRef.current) {
        try {
          audioElRef.current.currentTime = clamped;
        } catch {}
      }
    },
    [activeTimelineDuration]
  );

  // Live Mark IN / Mark OUT without interrupting playback! (Section 06)
  const handleMarkIn = useCallback(() => {
    const t = Number(playheadSeconds.toFixed(3));
    setSelectionIn(t);
    if (selectionOut !== null && selectionOut <= t) {
      setSelectionOut(null);
    }
    setStatusNotice({
      type: 'info',
      text: `Marked IN at ${formatTimecodeHhMmSsMmm(t, false)} — keep listening and click Mark OUT when the unwanted passage ends.`,
    });
  }, [playheadSeconds, selectionOut]);

  const handleMarkOut = useCallback(() => {
    const t = Number(playheadSeconds.toFixed(3));
    if (selectionIn === null) {
      setSelectionIn(0);
      setSelectionOut(t);
    } else if (t < selectionIn) {
      setSelectionOut(selectionIn);
      setSelectionIn(t);
    } else {
      setSelectionOut(t);
    }
    setStatusNotice({
      type: 'info',
      text: `Marked OUT at ${formatTimecodeHhMmSsMmm(t, false)} — audition selection or click Cut Selected Region.`,
    });
  }, [playheadSeconds, selectionIn]);

  // Push local nondestructive EDL mutation onto Undo stack AND optionally persist to server
  const commitLocalEdlMutation = useCallback(
    (nextEdl: AudioAssemblyEDL, summary: string, seamSec?: number) => {
      setUndoStack((prev) => [...prev.slice(-29), JSON.parse(JSON.stringify(workingEdl))]);
      setRedoStack([]);
      setWorkingEdl(nextEdl);
      setIsDirty(true);
      setPreviewGeneratedForCurrentEdl(false);
      if (typeof seamSec === 'number') {
        setLastCutSeamSeconds(seamSec);
        setPlayheadSeconds(Math.max(0, seamSec));
      }
      setSelectionIn(null);
      setSelectionOut(null);
      setStatusNotice({ type: 'ok', text: summary });
    },
    [workingEdl]
  );

  const handleUndo = useCallback(() => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setRedoStack((r) => [...r, JSON.parse(JSON.stringify(workingEdl))]);
    setUndoStack((u) => u.slice(0, -1));
    setWorkingEdl(prev);
    setIsDirty(true);
    setPreviewGeneratedForCurrentEdl(false);
    setStatusNotice({ type: 'info', text: 'Undid last audio editing operation.' });
  }, [undoStack, workingEdl]);

  const handleRedo = useCallback(() => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setUndoStack((u) => [...u, JSON.parse(JSON.stringify(workingEdl))]);
    setRedoStack((r) => r.slice(0, -1));
    setWorkingEdl(next);
    setIsDirty(true);
    setPreviewGeneratedForCurrentEdl(false);
    setStatusNotice({ type: 'info', text: 'Redid audio editing operation.' });
  }, [redoStack, workingEdl]);

  // Execute any of the 10 Precision Cutting Operations (Section 05) with Section 04 Foresight Safeguard
  const runCutOperation = useCallback(
    (
      op:
        | 'cut_beginning'
        | 'cut_end'
        | 'cut_selected_region'
        | 'keep_selected_region'
        | 'split_at_playhead'
        | 'split_at_selection'
        | 'ripple_delete'
        | 'lift_delete'
        | 'multi_region_cut'
        | 'lyric_region_cut'
        | 'remove_repeated_chorus',
      bypassConfirmation = false
    ) => {
      try {
        // Apply Beat-Aligned or Zero-Crossing snapped coordinates when that transition mode is active!
        let effIn = normalizedSelIn;
        let effOut = normalizedSelOut;
        if (transitionReport && effIn !== null && effOut !== null) {
          if (transitionType === 'zero_crossing') {
            effIn = transitionReport.zeroCrossingInSeconds ?? effIn;
            effOut = transitionReport.zeroCrossingOutSeconds ?? effOut;
          } else if (transitionType === 'beat_aligned') {
            effIn = transitionReport.beatAlignedInSeconds ?? effIn;
            effOut = transitionReport.beatAlignedOutSeconds ?? effOut;
          }
        }

        const cutOpts = {
          scope,
          targetVariantId: activeVariant?.variantId,
          transitionType: transitionType === 'beat_aligned' ? ('micro_fade' as const) : transitionType,
          transitionDurationSeconds: transitionDurationSec,
          lyricTimeline: draft?.masterTimeline,
        };

        let res;
        let seam = 0;

        if (op === 'cut_beginning') {
          const at = effIn !== null && effIn > 0.02 ? effIn : playheadSeconds;
          res = cutBeginning(workingEdl, variantsMap, at, cutOpts);
          seam = 0;
        } else if (op === 'cut_end') {
          const at =
            effOut !== null && effOut < activeTimelineDuration - 0.02 ? effOut : playheadSeconds;
          res = cutEnd(workingEdl, variantsMap, at, cutOpts);
          seam = Math.max(0, res.assembledDurationSeconds - 2);
        } else if (
          op === 'cut_selected_region' ||
          op === 'lyric_region_cut' ||
          op === 'remove_repeated_chorus'
        ) {
          if (effIn === null || effOut === null) {
            throw new Error('Select a region on the waveform (drag or use Mark IN & Mark OUT) first.');
          }
          res = cutSelectedRegion(workingEdl, variantsMap, effIn, effOut, cutOpts, op);
          seam = effIn;
        } else if (op === 'keep_selected_region') {
          if (effIn === null || effOut === null) {
            throw new Error('Select the region you want to keep first.');
          }
          res = keepSelectedRegion(workingEdl, variantsMap, effIn, effOut, cutOpts);
          seam = 0;
        } else if (op === 'split_at_playhead') {
          res = splitAtPlayhead(workingEdl, variantsMap, playheadSeconds, cutOpts);
          seam = playheadSeconds;
        } else if (op === 'split_at_selection') {
          if (effIn === null || effOut === null) {
            throw new Error('Select a region with IN and OUT markers to split at selection.');
          }
          res = splitAtSelection(workingEdl, variantsMap, effIn, effOut, cutOpts);
          seam = effIn;
        } else if (op === 'ripple_delete') {
          if (effIn === null || effOut === null) {
            throw new Error('Select a region first to Ripple Delete.');
          }
          res = rippleDelete(workingEdl, variantsMap, effIn, effOut, cutOpts);
          seam = effIn;
        } else if (op === 'lift_delete') {
          if (effIn === null || effOut === null) {
            throw new Error('Select a region first to Lift Delete (preserve duration as silence).');
          }
          res = liftDelete(workingEdl, variantsMap, effIn, effOut, cutOpts);
          seam = effIn;
        } else if (op === 'multi_region_cut') {
          const batch = [
            ...queuedCutRegions.map((q) => ({ inSeconds: q.inSeconds, outSeconds: q.outSeconds })),
            ...(effIn !== null && effOut !== null ? [{ inSeconds: effIn, outSeconds: effOut }] : []),
          ];
          res = cutMultipleRegions(workingEdl, variantsMap, batch, cutOpts);
          seam = batch[0]?.inSeconds || 0;
        } else {
          return;
        }

        // Section 04 Foresight Guard: Ask confirmation before applying any cut removing >=35% of audio or >=20 lyric lines!
        if (!bypassConfirmation && op !== 'split_at_playhead' && op !== 'split_at_selection') {
          const safety = evaluateProposedAudioCutSafety({
            beforeDurationSeconds: math.assembledDurationSeconds,
            afterDurationSeconds: res.assembledDurationSeconds,
            selectedDurationSeconds:
              effIn !== null && effOut !== null ? Math.abs(effOut - effIn) : undefined,
            operation: op,
            affectedLyricLineCount: res.excludedLyricVocalIndices.length,
          });
          if (safety.requiresConfirmation) {
            setPendingMajorCut({
              assessment: safety,
              proposedEdl: res.edl,
              changeSummary: res.changeSummary,
              seamSeconds: seam,
              canFlipToKeep: safety.canInvertToKeepSelection && effIn !== null && effOut !== null,
              selIn: effIn,
              selOut: effOut,
            });
            return;
          }
        }

        if (op === 'multi_region_cut') {
          setQueuedCutRegions([]);
        }
        setPendingMajorCut(null);
        commitLocalEdlMutation(res.edl, res.changeSummary, seam);
      } catch (err: any) {
        const human = translateStudioErrorToHumanLanguage(err.message);
        setStatusNotice({ type: 'err', text: `${human.headline}: ${human.explanation}` });
      }
    },
    [
      normalizedSelIn,
      normalizedSelOut,
      transitionReport,
      transitionType,
      transitionDurationSec,
      scope,
      activeVariant?.variantId,
      draft?.masterTimeline,
      playheadSeconds,
      workingEdl,
      variantsMap,
      activeTimelineDuration,
      queuedCutRegions,
      math.assembledDurationSeconds,
      commitLocalEdlMutation,
    ]
  );

  // Restore single removed region / Restore all / Reset to original (Section 11)
  const handleRestoreRegion = (regionId: string) => {
    try {
      const res = restoreRemovedRegion(workingEdl, variantsMap, regionId);
      commitLocalEdlMutation(res.edl, res.changeSummary);
    } catch (err: any) {
      setStatusNotice({ type: 'err', text: err.message });
    }
  };

  const handleResetToOriginal = () => {
    try {
      const res = resetToOriginalRecording(workingEdl, variantsMap, {
        scope,
        targetVariantId: activeVariant?.variantId,
      });
      setQueuedCutRegions([]);
      commitLocalEdlMutation(res.edl, res.changeSummary, 0);
    } catch (err: any) {
      setStatusNotice({ type: 'err', text: err.message });
    }
  };

  // Dedicated Cut Preview & Audition Facilities (Section 13 — all 7 modes!)
  const handlePlayOriginal = () => {
    setAuditionCompleted(true);
    setCompareMode('original');
    const url =
      activeVariant?.variantId
        ? `/api/admin/pipeline/drafts/${encodeURIComponent(
            draftId
          )}/media?asset=variant&variantId=${encodeURIComponent(activeVariant.variantId)}`
        : defaultStreamUrl;
    startPlaybackFrom(url, normalizedSelIn ?? 0, undefined, 'Auditioning Untouched Original Source');
  };

  const handlePlaySelectedRegion = () => {
    if (normalizedSelIn === null || normalizedSelOut === null) {
      setStatusNotice({ type: 'err', text: 'Select a region first to audition it.' });
      return;
    }
    setAuditionCompleted(true);
    startPlaybackFrom(
      defaultStreamUrl,
      normalizedSelIn,
      normalizedSelOut,
      `Auditioning Selected Region [${formatTimecodeHhMmSsMmm(
        normalizedSelIn,
        false
      )} – ${formatTimecodeHhMmSsMmm(normalizedSelOut, false)}]`
    );
  };

  const handlePlayBeforeCut = () => {
    const cutPoint = normalizedSelIn ?? lastCutSeamSeconds ?? playheadSeconds;
    setAuditionCompleted(true);
    startPlaybackFrom(
      defaultStreamUrl,
      Math.max(0, cutPoint - auditionWindowSec),
      cutPoint,
      `Auditioning ${auditionWindowSec}s Before Cut (${formatTimecodeHhMmSsMmm(cutPoint, false)})`
    );
  };

  const handlePlayAfterCut = () => {
    const cutOutPoint = normalizedSelOut ?? lastCutSeamSeconds ?? playheadSeconds;
    setAuditionCompleted(true);
    startPlaybackFrom(
      defaultStreamUrl,
      cutOutPoint,
      Math.min(activeTimelineDuration, cutOutPoint + auditionWindowSec),
      `Auditioning ${auditionWindowSec}s After Cut (${formatTimecodeHhMmSsMmm(cutOutPoint, false)})`
    );
  };

  const handleAuditionTransition = async () => {
    setBusyAction('audition_transition');
    setStatusNotice(null);
    try {
      const payload: Record<string, unknown> = {
        action: 'render_transition_audition',
        scope,
        targetVariantId: activeVariant?.variantId,
        edl: workingEdl,
        preRollSeconds: auditionWindowSec,
        postRollSeconds: auditionWindowSec,
      };

      if (normalizedSelIn !== null && normalizedSelOut !== null) {
        payload.proposedCut = {
          inSeconds: normalizedSelIn,
          outSeconds: normalizedSelOut,
          transitionType,
          transitionDurationSeconds: transitionDurationSec,
        };
      } else {
        payload.seamAtEditedSeconds =
          lastCutSeamSeconds ?? math.transitionBoundaries[0]?.atMasterSeconds ?? playheadSeconds;
      }

      const res = await fetch(
        `/api/admin/pipeline/drafts/${encodeURIComponent(draftId)}/audio-cut-preview`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Transition preview render failed');

      setPreviewGeneratedForCurrentEdl(true);
      setAuditionCompleted(true);
      setCompareMode('edited');
      startPlaybackFrom(
        data.mediaUrl,
        0,
        undefined,
        `Auditioning Joined Transition (${transitionType.replace(/_/g, ' ')} • ±${auditionWindowSec}s window)`
      );
    } catch (err: any) {
      setStatusNotice({ type: 'err', text: err.message });
    } finally {
      setBusyAction(null);
    }
  };

  const handlePlayEditedComposition = async (startAtSec = 0) => {
    setBusyAction('play_edited');
    setStatusNotice(null);
    try {
      const res = await fetch(
        `/api/admin/pipeline/drafts/${encodeURIComponent(draftId)}/audio-cut-preview`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'render_edited_preview',
            scope,
            targetVariantId: activeVariant?.variantId,
            edl: workingEdl,
          }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Edited preview render failed');

      setPreviewGeneratedForCurrentEdl(true);
      setAuditionCompleted(true);
      setCompareMode('edited');
      startPlaybackFrom(
        data.mediaUrl,
        startAtSec,
        undefined,
        `Playing Edited Composition (${formatStudioDurationPrecise(data.durationSeconds)})`
      );
    } catch (err: any) {
      setStatusNotice({ type: 'err', text: err.message });
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleCompareOriginalAndEdited = async () => {
    if (compareMode === 'edited') {
      handlePlayOriginal();
    } else {
      await handlePlayEditedComposition(Math.max(0, (lastCutSeamSeconds ?? 0) - 2));
    }
  };

  // Persist Versioned Editing Revision without committing final Master WAV yet (Section 11)
  const handleSaveEditingRevision = async () => {
    setBusyAction('save_revision');
    setStatusNotice(null);
    try {
      const res = await fetch(`/api/admin/pipeline/drafts/${encodeURIComponent(draftId)}/assembly`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_assembly',
          edl: workingEdl,
          changeNote: `Precision Audio Cut Revision (${workingEdl.segments.filter((s) => s.enabled).length} segs, ${
            workingEdl.removedRegions?.length || 0
          } removed region(s), ${formatStudioDurationPrecise(math.assembledDurationSeconds)})`,
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Failed to save editing revision');
      setIsDirty(false);
      setStatusNotice({
        type: 'ok',
        text: `Saved versioned Editing Revision #${d.draft?.currentRevision || ''}. Original imported audio preserved read-only.`,
      });
      await onDraftUpdated();
    } catch (err: any) {
      setStatusNotice({ type: 'err', text: err.message });
    } finally {
      setBusyAction(null);
    }
  };

  // Restore Historical Revision from server `assemblyRevisions`
  const handleRestoreHistoricalRevision = async (targetRevision: number) => {
    setBusyAction('rollback');
    setStatusNotice(null);
    try {
      const res = await fetch(`/api/admin/pipeline/drafts/${encodeURIComponent(draftId)}/assembly`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'rollback', targetRevision }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Failed to restore revision');
      setIsDirty(false);
      if (d.draft?.assembly) {
        setWorkingEdl(ensureSeededEdl(d.draft.assembly, variantsMap, targetVariantId));
      }
      setStatusNotice({
        type: 'ok',
        text: `Restored historical Revision #${targetRevision}.`,
      });
      await onDraftUpdated();
    } catch (err: any) {
      setStatusNotice({ type: 'err', text: err.message });
    } finally {
      setBusyAction(null);
    }
  };

  // Explicit Stage 07 -> Stage 12 Approval & 48kHz/16-bit Stereo Master WAV Regeneration (Section 14 + Section 04 Safeguard)
  const handleApproveAndRenderMasterWav = async (confirmMajorCut = false) => {
    setBusyAction('approve_master');
    setStatusNotice(null);
    try {
      const res = await fetch(`/api/admin/pipeline/drafts/${encodeURIComponent(draftId)}/assembly`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'approve_edited_master',
          edl: workingEdl,
          confirmMajorCut,
          changeNote: `Approved edited audio in Precision Audio Cutting Studio (${formatStudioDurationPrecise(
            math.assembledDurationSeconds
          )})`,
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (res.status === 409 && d.code === 'AUDIO_CUT_CONFIRMATION_REQUIRED' && d.safetyAssessment) {
        setPendingMajorCut({
          assessment: d.safetyAssessment,
          proposedEdl: workingEdl,
          changeSummary: 'Confirm high-impact master audio edit',
          seamSeconds: 0,
          canFlipToKeep: false,
          selIn: null,
          selOut: null,
          triggerApproveAfterConfirm: true,
        });
        return;
      }
      if (!res.ok) throw new Error(d.error || 'Failed to approve & render Master WAV');

      setPendingMajorCut(null);
      setIsDirty(false);
      setPreviewGeneratedForCurrentEdl(true);
      setAuditionCompleted(true);
      await onDraftUpdated();

      const lr = d.lyricReconciliation;
      setStatusNotice({
        type: 'ok',
        text: `Approved & rendered authoritative 48 kHz / 16-bit PCM Stereo Master WAV (${formatStudioDurationPrecise(
          d.masterAudio?.durationSeconds || math.assembledDurationSeconds
        )}, SHA ${d.masterAudio?.sha256?.slice(0, 10) || ''}). Video Part B duration updated automatically${
          lr?.excludedLineCount
            ? `; ${lr.excludedLineCount} cut lyric line(s) excluded from all 4 language tracks while preserving approved translations`
            : ''
        }. Full video rendering was NOT auto-started.`,
      });
    } catch (err: any) {
      const human = translateStudioErrorToHumanLanguage(err.message);
      setStatusNotice({ type: 'err', text: `${human.headline}: ${human.explanation}` });
    } finally {
      setBusyAction(null);
    }
  };

  // Optional Keyboard Shortcuts (Section 03 & 06): Space, I, O, L, S, Delete, Ctrl+Z, Ctrl+Y
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;

      if (e.code === 'Space') {
        e.preventDefault();
        togglePlayPause();
      } else if (e.key === 'i' || e.key === 'I') {
        e.preventDefault();
        handleMarkIn();
      } else if (e.key === 'o' || e.key === 'O') {
        e.preventDefault();
        handleMarkOut();
      } else if (e.key === 'l' || e.key === 'L') {
        e.preventDefault();
        setLoopSelection((v) => !v);
      } else if ((e.key === 's' || e.key === 'S') && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        runCutOperation('split_at_playhead');
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && hasValidSelection) {
        e.preventDefault();
        runCutOperation('cut_selected_region');
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if (
        ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'z')
      ) {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [togglePlayPause, handleMarkIn, handleMarkOut, runCutOperation, hasValidSelection, handleUndo, handleRedo]);

  const removedRegions: RemovedAudioRegionRecord[] = workingEdl.removedRegions || [];
  const removedSeamMarkers = useMemo(
    () =>
      math.transitionBoundaries.map((tb) => ({
        atSeconds: tb.atMasterSeconds,
        removedDurationSeconds: 0,
        label: `${tb.fromLabel} -> ${tb.toLabel}`,
      })),
    [math.transitionBoundaries]
  );

  // 12-Stage Editing Workflow Matrix (Section 14)
  const hasAnyCutApplied =
    removedRegions.length > 0 ||
    workingEdl.segments.filter((s) => s.enabled).length > 1 ||
    workingEdl.segments.some(
      (s) =>
        s.enabled &&
        (s.sourceInSeconds > 0.02 ||
          (variantsMap[s.sourceVariantId] &&
            s.sourceOutSeconds < variantsMap[s.sourceVariantId].durationSeconds - 0.02))
    );
  const masterMatchesEdl =
    Boolean(draft?.masterAudio?.filePath) &&
    draft?.masterAudio?.edlFingerprint === math.edlFingerprint &&
    !isDirty;

  const workflow12Stages = [
    { n: '01', label: 'Audio Editor Opened', done: true },
    { n: '02', label: 'Audio Region Selected', done: hasValidSelection || hasAnyCutApplied },
    { n: '03', label: 'Cutting Operation Applied', done: hasAnyCutApplied },
    { n: '04', label: 'Musical Transition Reviewed', done: Boolean(transitionReport) || hasAnyCutApplied },
    { n: '05', label: 'Editing Preview Generated', done: previewGeneratedForCurrentEdl || masterMatchesEdl },
    { n: '06', label: 'Admin Audition Completed', done: auditionCompleted || masterMatchesEdl },
    { n: '07', label: 'Edited Assembly Approved', done: masterMatchesEdl },
    { n: '08', label: '48kHz Master WAV Rendered', done: masterMatchesEdl },
    {
      n: '09',
      label: 'Performed Lyrics Reconciled',
      done: masterMatchesEdl && Boolean(draft?.masterTimeline?.lines?.length),
    },
    {
      n: '10',
      label: 'Vocal Sync Revalidated (4 Gates)',
      done: masterMatchesEdl && Boolean(draft?.downstreamStatus?.timestampsValid),
    },
    {
      n: '11',
      label: '4-Language Tracks Revalidated',
      done: masterMatchesEdl && Boolean(draft?.downstreamStatus?.subtitlesValid),
    },
    {
      n: '12',
      label: 'Production Readiness Restored',
      done:
        masterMatchesEdl &&
        Boolean(draft?.downstreamStatus?.timestampsValid && draft?.downstreamStatus?.subtitlesValid),
    },
  ];

  const activeLyricUnits: SelectableLyricAudioUnit[] =
    lyricTab === 'lines'
      ? lyricNav.lineUnits
      : lyricTab === 'sections'
      ? lyricNav.sectionUnits
      : lyricTab === 'repeated'
      ? lyricNav.repeatedChorusUnits
      : lyricNav.instrumentalUnits;

  const selectedLyricUnit =
    activeLyricUnits.find((u) => u.unitId === selectedLyricUnitId) ||
    lyricNav.lineUnits.find((u) => u.unitId === selectedLyricUnitId) ||
    lyricNav.sectionUnits.find((u) => u.unitId === selectedLyricUnitId) ||
    null;

  return (
    <div
      data-testid="precision-audio-cutting-studio"
      className="rounded-2xl border-2 border-amber-500/45 bg-gradient-to-b from-[#12131a] via-[#0c0d12] to-[#090a0e] p-4 sm:p-5 space-y-5 shadow-2xl"
    >
      <audio
        ref={audioElRef}
        src={activeAudioUrl || undefined}
        onTimeUpdate={handleTimeUpdate}
        onEnded={() => {
          setIsPlaying(false);
          stopWindowRef.current = null;
        }}
        className="hidden"
      />

      {/* Top Header + Source vs. Master Environment Switcher (Section 09) */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-white/10 pb-3.5">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-200 text-[10.5px] font-bold uppercase tracking-wider">
              <Scissors className="w-3 h-3" /> SufiPulse Precision Audio Cutting Studio
            </span>
            <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-mono text-[10px]">
              Nondestructive EDL • Read-Only Source • 0 Suno Credits
            </span>
            <span className="px-2 py-0.5 rounded bg-white/5 border border-white/10 text-white/70 font-mono text-[10px]">
              Mode: {compositionMode.replace('_', ' ').toUpperCase()}
            </span>
          </div>
          <p className="text-xs text-white/70">
            <strong>Quick Workflow:</strong> 1. Press <strong>Play</strong> &amp; listen &rarr; 2. Click{' '}
            <strong>Mark IN</strong> &amp; <strong>Mark OUT</strong> (or drag across the waveform) &rarr; 3. Click{' '}
            <strong>Cut Selected Region</strong> &rarr; 4. Click <strong>Audition Transition</strong> &rarr; 5. Click{' '}
            <strong>Approve Edited Audio &amp; Render Master WAV</strong>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Environment Toggle: Source Audio Editor vs Master Assembly Editor */}
          <div
            role="tablist"
            aria-label="Audio Editing Environment"
            className="inline-flex rounded-xl border border-white/15 bg-black/60 p-1 text-xs"
          >
            <button
              type="button"
              data-testid="editor-scope-source"
              onClick={() => {
                setScope('source');
                if (!targetVariantId && importedVariants[0]) {
                  setTargetVariantId(importedVariants[0].variantId);
                }
              }}
              className={`px-3 py-1.5 rounded-lg font-semibold transition-colors ${
                scope === 'source'
                  ? 'bg-cyan-500 text-black'
                  : 'text-white/70 hover:text-white'
              }`}
            >
              Source Audio Editor
            </button>
            <button
              type="button"
              data-testid="editor-scope-master"
              onClick={() => setScope('master')}
              className={`px-3 py-1.5 rounded-lg font-semibold transition-colors ${
                scope === 'master'
                  ? 'bg-amber-500 text-black'
                  : 'text-white/70 hover:text-white'
              }`}
            >
              Master Assembly Editor
            </button>
          </div>

          {scope === 'source' && importedVariants.length > 0 && (
            <select
              aria-label="Select Imported Source Recording"
              value={activeVariant?.variantId || ''}
              onChange={(e) => {
                setTargetVariantId(e.target.value);
                setSelectionIn(null);
                setSelectionOut(null);
                setPlayheadSeconds(0);
              }}
              className="rounded-xl border border-cyan-500/40 bg-black/70 px-2.5 py-1.5 text-xs text-cyan-100 font-semibold"
            >
              {importedVariants.map((v) => (
                <option key={v.variantId} value={v.variantId}>
                  {v.label} ({formatStudioDurationPrecise(v.durationSeconds)} • SHA {v.sha256?.slice(0, 8)})
                </option>
              ))}
            </select>
          )}

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-white/15 bg-white/5 hover:bg-white/15 text-xs text-white/80"
            >
              <X className="w-3.5 h-3.5" /> Collapse Editor
            </button>
          )}
        </div>
      </div>

      {/* Section 04: Human-Language Destructive Audio-Cut Safeguard Banner */}
      {pendingMajorCut && (
        <div
          ref={(el) => {
            if (el) {
              el.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }
          }}
          data-testid="audio-cut-confirmation-safeguard"
          role="alertdialog"
          aria-labelledby="major-cut-title"
          className="rounded-2xl border-2 border-amber-400/70 bg-gradient-to-br from-amber-950/80 via-[#19130b] to-black p-4 sm:p-5 space-y-4 shadow-2xl"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-6 h-6 text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h4 id="major-cut-title" className="text-base font-extrabold text-white">
                {pendingMajorCut.assessment.headline}
              </h4>
              <p className="text-xs sm:text-sm text-amber-100/90 leading-relaxed">
                {pendingMajorCut.assessment.explanation}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded-xl border border-white/15 bg-black/55 p-3.5">
              <div className="text-[11px] uppercase tracking-wider text-white/55">Before editing</div>
              <div className="font-mono text-2xl font-extrabold text-white mt-0.5">
                {pendingMajorCut.assessment.beforeFormatted}
              </div>
            </div>
            <div className="rounded-xl border border-rose-500/40 bg-rose-950/35 p-3.5">
              <div className="text-[11px] uppercase tracking-wider text-rose-200/75">After editing</div>
              <div className="font-mono text-2xl font-extrabold text-rose-300 mt-0.5">
                {pendingMajorCut.assessment.afterFormatted}
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-white/60">
              Suggested recovery &amp; intent controls
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="safeguard-restore-previous"
                onClick={() => {
                  setPendingMajorCut(null);
                  if (pendingMajorCut.triggerApproveAfterConfirm) {
                    handleResetToOriginal();
                  } else {
                    setStatusNotice({
                      type: 'info',
                      text: 'Cancelled large cut — your previous audio version remains intact.',
                    });
                  }
                }}
                className="px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-extrabold shadow"
              >
                Restore Previous Version
              </button>

              <button
                type="button"
                data-testid="safeguard-audition-proposed"
                disabled={busyAction !== null}
                onClick={async () => {
                  setBusyAction('audition_proposed');
                  try {
                    const r = await fetch(
                      `/api/admin/pipeline/drafts/${encodeURIComponent(draftId)}/audio-cut-preview`,
                      {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                          action: 'render_edited_preview',
                          scope,
                          targetVariantId: activeVariant?.variantId,
                          edl: pendingMajorCut.proposedEdl,
                        }),
                      }
                    );
                    const d = await r.json().catch(() => ({}));
                    if (!r.ok) throw new Error(d.error || 'Could not render proposed edit preview');
                    startPlaybackFrom(
                      d.mediaUrl,
                      0,
                      undefined,
                      `Auditioning Proposed Edit (${formatStudioDurationPrecise(d.durationSeconds)})`
                    );
                  } catch (err: any) {
                    setStatusNotice({ type: 'err', text: err.message });
                  } finally {
                    setBusyAction(null);
                  }
                }}
                className="px-3.5 py-2 rounded-xl border border-cyan-400/50 bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-100 text-xs font-bold"
              >
                {busyAction === 'audition_proposed' ? 'Preparing Preview…' : 'Audition Proposed Edit'}
              </button>

              {pendingMajorCut.canFlipToKeep &&
                pendingMajorCut.selIn !== null &&
                pendingMajorCut.selOut !== null && (
                  <button
                    type="button"
                    data-testid="safeguard-change-cut-direction"
                    onClick={() => {
                      const selIn = pendingMajorCut.selIn!;
                      const selOut = pendingMajorCut.selOut!;
                      setPendingMajorCut(null);
                      setSelectionIn(selIn);
                      setSelectionOut(selOut);
                      const keepRes = keepSelectedRegion(workingEdl, variantsMap, selIn, selOut, {
                        scope,
                        targetVariantId: activeVariant?.variantId,
                        transitionType: 'micro_fade',
                        lyricTimeline: draft?.masterTimeline,
                      });
                      commitLocalEdlMutation(
                        keepRes.edl,
                        `Changed cut direction: kept selected passage (${pendingMajorCut.assessment.invertedKeepFormatted}) instead of removing it.`,
                        0
                      );
                    }}
                    className="px-3.5 py-2 rounded-xl border border-amber-400/60 bg-amber-500/25 hover:bg-amber-500/35 text-amber-100 text-xs font-bold"
                  >
                    Change Cut Direction (Keep {pendingMajorCut.assessment.invertedKeepFormatted} Instead)
                  </button>
                )}

              <button
                type="button"
                data-testid="safeguard-confirm-intentional-cut"
                onClick={() => {
                  const target = pendingMajorCut;
                  setPendingMajorCut(null);
                  if (target.triggerApproveAfterConfirm) {
                    void handleApproveAndRenderMasterWav(true);
                  } else {
                    commitLocalEdlMutation(
                      target.proposedEdl,
                      `${target.changeSummary} (Confirmed intentional major edit)`,
                      target.seamSeconds
                    );
                  }
                }}
                className="px-3 py-2 rounded-xl border border-rose-400/40 bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 text-xs font-semibold"
              >
                Confirm Intentional Cut
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Status Notice Banner */}
      {statusNotice && (
        <div
          role="status"
          className={`rounded-xl border px-3.5 py-2.5 text-xs flex items-start justify-between gap-3 ${
            statusNotice.type === 'err'
              ? 'border-red-500/45 bg-red-500/15 text-red-100'
              : statusNotice.type === 'ok'
              ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-100'
              : 'border-cyan-500/40 bg-cyan-500/15 text-cyan-100'
          }`}
        >
          <span>{statusNotice.text}</span>
          <button
            type="button"
            onClick={() => setStatusNotice(null)}
            className="text-white/60 hover:text-white shrink-0"
          >
            ✕
          </button>
        </div>
      )}

      {/* Section 12: Real-Time Duration Intelligence (All 7 Continuous Metrics) */}
      <div
        data-testid="realtime-duration-intelligence"
        className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 text-xs"
      >
        {[
          {
            label: 'Original Source',
            val: formatTimecodeHhMmSsMmm(durationIntel.originalSourceDurationSeconds, false),
            sub: `${durationIntel.originalSourceDurationSeconds.toFixed(2)}s raw`,
            tone: 'text-white',
          },
          {
            label: 'Current Assembly',
            val: formatTimecodeHhMmSsMmm(durationIntel.currentAssemblyDurationSeconds, false),
            sub: `${workingEdl.segments.filter((s) => s.enabled).length} active seg(s)`,
            tone: 'text-amber-300',
          },
          {
            label: 'Selected Region',
            val: formatTimecodeHhMmSsMmm(durationIntel.selectedRegionDurationSeconds, false),
            sub: hasValidSelection ? 'Ready to cut/keep' : 'Drag or Mark IN/OUT',
            tone: hasValidSelection ? 'text-rose-300' : 'text-white/45',
          },
          {
            label: 'Total Removed',
            val: formatTimecodeHhMmSsMmm(durationIntel.totalRemovedDurationSeconds, false),
            sub: `${removedRegions.length} saved region(s)`,
            tone: 'text-purple-300',
          },
          {
            label: 'Retained Audio',
            val: formatTimecodeHhMmSsMmm(durationIntel.retainedAudioDurationSeconds, false),
            sub: 'Pre-transition sum',
            tone: 'text-cyan-300',
          },
          {
            label: 'Transition Adj.',
            val: `${durationIntel.transitionAdjustmentDurationSeconds >= 0 ? '+' : ''}${durationIntel.transitionAdjustmentDurationSeconds.toFixed(
              2
            )}s`,
            sub: 'Xfade / silence net',
            tone: 'text-white/80',
          },
          {
            label: 'Estimated Master',
            val: formatTimecodeHhMmSsMmm(durationIntel.finalEstimatedMasterDurationSeconds, false),
            sub: hasValidSelection ? 'Expected after cut' : 'Video Part B target',
            tone: 'text-emerald-300',
          },
        ].map((item) => (
          <div
            key={item.label}
            className="rounded-xl border border-white/10 bg-white/[0.03] px-2.5 py-2 space-y-0.5 min-w-0 overflow-hidden"
          >
            <div className="text-[9.5px] uppercase tracking-wider text-white/50 truncate">{item.label}</div>
            <div className={`font-mono text-xs sm:text-sm font-bold ${item.tone}`}>{item.val}</div>
            <div className="text-[9.5px] text-white/45 font-mono truncate">{item.sub}</div>
          </div>
        ))}
      </div>

      {/* Section 04: Real Interactive Decoded PCM Waveform + Zoom & Horizontal Scroll */}
      <div className="rounded-xl border border-white/15 bg-black/55 p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold text-white text-xs">
              {scope === 'source'
                ? `Source Waveform: ${activeVariant?.label || 'Recording'}`
                : 'Master Assembly Waveform'}
            </span>
            <span className="px-2 py-0.5 rounded bg-white/5 border border-white/10 font-mono text-[10px] text-amber-200">
              Playhead: {formatTimecodeHhMmSsMmm(playheadSeconds)} /{' '}
              {formatTimecodeHhMmSsMmm(activeTimelineDuration)}
            </span>
            <span className="text-[10px] text-white/50 font-mono">({activeAuditionLabel})</span>
          </div>

          {/* Zoom & Fit Controls */}
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => setZoomFactor((z) => Math.max(1, Number((z / 1.6).toFixed(2))))}
              disabled={zoomFactor <= 1}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 text-[10.5px] text-white disabled:opacity-35"
              title="Zoom Out"
            >
              <ZoomOut className="w-3 h-3" /> Zoom Out
            </button>
            <button
              type="button"
              onClick={() => setZoomFactor((z) => Math.min(24, Number((z * 1.6).toFixed(2))))}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 text-[10.5px] text-white"
              title="Zoom In into individual vocal passages"
            >
              <ZoomIn className="w-3 h-3" /> Zoom In
            </button>
            {[1, 2, 4, 8, 16].map((zf) => (
              <button
                key={zf}
                type="button"
                onClick={() => {
                  setZoomFactor(zf);
                  if (zf === 1) {
                    setViewStartSeconds(0);
                  } else {
                    const span = activeTimelineDuration / zf;
                    setViewStartSeconds(Math.max(0, playheadSeconds - span * 0.35));
                  }
                }}
                className={`px-2 py-1 rounded-lg border font-mono text-[10px] ${
                  Math.round(zoomFactor) === zf
                    ? 'border-amber-400 bg-amber-500/25 text-amber-200 font-bold'
                    : 'border-white/10 bg-white/5 text-white/70 hover:text-white'
                }`}
              >
                {zf === 1 ? 'Fit (1x)' : `${zf}x`}
              </button>
            ))}
          </div>
        </div>

        <RealWaveformCanvas
          draftId={draftId}
          target={
            scope === 'source' && activeVariant?.variantId
              ? 'variant'
              : draft?.masterAudio?.filePath
              ? 'master'
              : 'variant'
          }
          variantId={
            scope === 'source' && activeVariant?.variantId
              ? activeVariant.variantId
              : !draft?.masterAudio?.filePath
              ? importedVariants[0]?.variantId
              : undefined
          }
          shaKey={
            scope === 'source' && activeVariant?.sha256
              ? activeVariant.sha256
              : draft?.masterAudio?.sha256 || importedVariants[0]?.sha256
          }
          buckets={560}
          height={152}
          currentTimeSeconds={playheadSeconds}
          durationOverride={activeTimelineDuration}
          viewStartSeconds={zoomFactor > 1 ? clampedViewStart : undefined}
          viewEndSeconds={zoomFactor > 1 ? clampedViewEnd : undefined}
          selectionInSeconds={normalizedSelIn}
          selectionOutSeconds={normalizedSelOut}
          queuedRegions={queuedCutRegions}
          removedSeamMarkers={removedSeamMarkers}
          markersSeconds={math.transitionBoundaries.map((tb) => ({
            atSeconds: tb.atMasterSeconds,
            label: `${tb.fromLabel} -> ${tb.toLabel}`,
          }))}
          firstVocalOnsetSeconds={
            scope === 'master'
              ? draft?.vocalOnsetConfig?.firstVocalOnsetSeconds ??
                draft?.masterTimeline?.vocalOnsetConfig?.firstVocalOnsetSeconds
              : undefined
          }
          instrumentalIntervals={
            scope === 'master'
              ? draft?.vocalOnsetConfig?.instrumentalIntervals ??
                draft?.masterTimeline?.vocalOnsetConfig?.instrumentalIntervals
              : undefined
          }
          showTimeRuler
          showVocalBandLegend
          interactiveSelection
          onSeek={seekTo}
          onSelectionChange={(inSec, outSec) => {
            setSelectionIn(inSec);
            setSelectionOut(outSec);
          }}
        />

        {/* Horizontal Timeline Scrollbar when Zoomed In */}
        {zoomFactor > 1 && (
          <div className="flex items-center gap-3 pt-1 text-[10.5px] font-mono text-white/65">
            <span>Scroll Timeline:</span>
            <input
              type="range"
              aria-label="Horizontal Timeline Scroll"
              min={0}
              max={Math.max(0.1, Number((activeTimelineDuration - viewSpanSeconds).toFixed(2)))}
              step={0.05}
              value={clampedViewStart}
              onChange={(e) => setViewStartSeconds(parseFloat(e.target.value))}
              className="flex-1 accent-amber-400"
            />
            <span>
              Window: {formatTimecodeHhMmSsMmm(clampedViewStart, false)} –{' '}
              {formatTimecodeHhMmSsMmm(clampedViewEnd, false)}
            </span>
          </div>
        )}

        {/* Section 03 & 06: Professional DAW Transport + Live Mark IN / Mark OUT + Precision Navigation */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/10">
          {/* Left: Transport & Frame/Sample Step */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              data-testid="cutter-play-pause"
              onClick={togglePlayPause}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-bold shadow"
            >
              {isPlaying ? <Pause className="w-3.5 h-3.5 fill-current" /> : <Play className="w-3.5 h-3.5 fill-current" />}
              <span>{isPlaying ? 'Pause' : 'Play'}</span>
            </button>

            <button
              type="button"
              onClick={handleStopPlayback}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-white/15 bg-white/5 hover:bg-white/15 text-xs text-white"
              title="Stop Playback"
            >
              <Square className="w-3 h-3 fill-current" /> Stop
            </button>

            <button
              type="button"
              onClick={handleRestartPlayback}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-white/15 bg-white/5 hover:bg-white/15 text-xs text-white"
              title="Restart Playback from 00:00:00.000"
            >
              <RotateCcw className="w-3 h-3" /> Restart
            </button>

            <button
              type="button"
              onClick={() => seekTo(playheadSeconds - 5)}
              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-white/10 bg-white/5 hover:bg-white/15 text-[11px] font-mono text-white/85"
              title="Seek Backward 5 seconds"
            >
              <SkipBack className="w-3 h-3" /> -5s
            </button>

            <button
              type="button"
              onClick={() => seekTo(playheadSeconds + 5)}
              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-white/10 bg-white/5 hover:bg-white/15 text-[11px] font-mono text-white/85"
              title="Seek Forward 5 seconds"
            >
              +5s <SkipForward className="w-3 h-3" />
            </button>

            {/* Frame (33ms) & Sample (128 samples @ 48kHz = 2.67ms) Precision Navigation */}
            <div className="inline-flex items-center rounded-lg border border-white/10 bg-black/50 p-0.5 text-[10px] font-mono">
              <button
                type="button"
                onClick={() =>
                  seekTo(stepPlayheadPrecision(playheadSeconds, activeTimelineDuration, 'frame', -1))
                }
                className="px-1.5 py-1 hover:bg-white/10 text-white/75 rounded"
                title="Step back 1 video frame (33.3ms)"
              >
                -1f
              </button>
              <button
                type="button"
                onClick={() =>
                  seekTo(stepPlayheadPrecision(playheadSeconds, activeTimelineDuration, 'frame', 1))
                }
                className="px-1.5 py-1 hover:bg-white/10 text-white/75 rounded"
                title="Step forward 1 video frame (33.3ms)"
              >
                +1f
              </button>
              <button
                type="button"
                onClick={() =>
                  seekTo(
                    stepPlayheadPrecision(playheadSeconds, activeTimelineDuration, 'sample_block', -1)
                  )
                }
                className="px-1.5 py-1 hover:bg-white/10 text-cyan-300 rounded"
                title="Step back 128 PCM samples (2.67ms @ 48kHz)"
              >
                -smp
              </button>
              <button
                type="button"
                onClick={() =>
                  seekTo(
                    stepPlayheadPrecision(playheadSeconds, activeTimelineDuration, 'sample_block', 1)
                  )
                }
                className="px-1.5 py-1 hover:bg-white/10 text-cyan-300 rounded"
                title="Step forward 128 PCM samples (2.67ms @ 48kHz)"
              >
                +smp
              </button>
            </div>

            {/* Playback Speed Control */}
            <select
              aria-label="Playback Speed"
              value={playbackRate}
              onChange={(e) => setPlaybackRate(parseFloat(e.target.value))}
              className="rounded-lg border border-white/15 bg-black/70 px-2 py-1 text-[11px] font-mono text-white"
            >
              {PLAYBACK_SPEEDS.map((spd) => (
                <option key={spd} value={spd}>
                  {spd}x Speed
                </option>
              ))}
            </select>
          </div>

          {/* Right: Live Mark IN / Mark OUT / Loop / Select All / Clear */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              data-testid="cutter-mark-in"
              onClick={handleMarkIn}
              className="px-3 py-1.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/35 border border-rose-400/50 text-rose-200 text-xs font-bold"
              title="Mark start of passage at current playhead (Shortcut: I)"
            >
              [ Mark IN
            </button>
            <button
              type="button"
              data-testid="cutter-mark-out"
              onClick={handleMarkOut}
              className="px-3 py-1.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/35 border border-rose-400/50 text-rose-200 text-xs font-bold"
              title="Mark end of passage at current playhead (Shortcut: O)"
            >
              Mark OUT ]
            </button>
            <button
              type="button"
              onClick={() => setLoopSelection((v) => !v)}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-xs font-semibold ${
                loopSelection
                  ? 'border-amber-400 bg-amber-500/25 text-amber-200'
                  : 'border-white/15 bg-white/5 text-white/75 hover:text-white'
              }`}
              title="Loop Selected Region (Shortcut: L)"
            >
              <Repeat className="w-3.5 h-3.5" /> Loop Region
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectionIn(0);
                setSelectionOut(Number(activeTimelineDuration.toFixed(3)));
              }}
              className="px-2.5 py-1.5 rounded-xl border border-white/15 bg-white/5 hover:bg-white/15 text-xs text-white/80"
            >
              Select Entire Recording
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectionIn(null);
                setSelectionOut(null);
              }}
              disabled={selectionIn === null && selectionOut === null}
              className="px-2.5 py-1.5 rounded-xl border border-white/15 bg-white/5 hover:bg-white/15 text-xs text-white/75 disabled:opacity-35"
            >
              Clear Selection
            </button>
          </div>
        </div>

        {/* Precision Numerical IN & OUT Timestamp Fields (Optional Professional Control — Section 23) */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-white/10 text-xs">
          <div className="flex items-center gap-2">
            <label className="text-[11px] text-white/60 whitespace-nowrap font-semibold">Selection IN:</label>
            <input
              type="text"
              data-testid="cutter-input-in"
              value={inInputText}
              placeholder="00:00.000"
              onChange={(e) => setInInputText(e.target.value)}
              onBlur={() => {
                const parsed = parseTimecodeToSeconds(inInputText);
                if (parsed !== null) setSelectionIn(Math.min(activeTimelineDuration, parsed));
              }}
              className="w-full rounded-lg border border-white/15 bg-black/60 px-2.5 py-1 font-mono text-xs text-white"
            />
          </div>
          <div className="flex items-center gap-2">
            <label className="text-[11px] text-white/60 whitespace-nowrap font-semibold">Selection OUT:</label>
            <input
              type="text"
              data-testid="cutter-input-out"
              value={outInputText}
              placeholder="00:00.000"
              onChange={(e) => setOutInputText(e.target.value)}
              onBlur={() => {
                const parsed = parseTimecodeToSeconds(outInputText);
                if (parsed !== null) setSelectionOut(Math.min(activeTimelineDuration, parsed));
              }}
              className="w-full rounded-lg border border-white/15 bg-black/60 px-2.5 py-1 font-mono text-xs text-white"
            />
          </div>
          <div className="flex items-center justify-end gap-2 text-[11px] font-mono text-white/60">
            <span>Shortcuts: Space • I • O • L • S • Del • Ctrl+Z</span>
          </div>
        </div>
      </div>

      {/* Section 05: All 10 Precision Audio Cutting Operations (Clearly Labeled Buttons) */}
      <div className="rounded-xl border border-white/15 bg-white/[0.025] p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-bold text-white uppercase tracking-wider">
            Precision Audio Cutting Operations (Nondestructive)
          </span>
          {hasValidSelection && (
            <span className="font-mono text-[11px] text-rose-300">
              Selected: {formatTimecodeHhMmSsMmm(normalizedSelIn!, false)} &rarr;{' '}
              {formatTimecodeHhMmSsMmm(normalizedSelOut!, false)} (
              {durationIntel.selectedRegionDurationSeconds.toFixed(2)}s)
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="op-cut-selected-region"
            disabled={!hasValidSelection}
            onClick={() => runCutOperation('cut_selected_region')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold shadow disabled:opacity-40"
          >
            <Scissors className="w-3.5 h-3.5" /> Cut Selected Region
          </button>

          <button
            type="button"
            data-testid="op-cut-beginning"
            onClick={() => runCutOperation('cut_beginning')}
            className="px-3 py-2 rounded-xl border border-rose-400/40 bg-rose-500/15 hover:bg-rose-500/25 text-rose-100 text-xs font-semibold"
            title="Remove everything before the IN marker or current playhead"
          >
            Cut Beginning
          </button>

          <button
            type="button"
            data-testid="op-cut-end"
            onClick={() => runCutOperation('cut_end')}
            className="px-3 py-2 rounded-xl border border-rose-400/40 bg-rose-500/15 hover:bg-rose-500/25 text-rose-100 text-xs font-semibold"
            title="Remove everything after the OUT marker or current playhead"
          >
            Cut End
          </button>

          <button
            type="button"
            data-testid="op-keep-selected-region"
            disabled={!hasValidSelection}
            onClick={() => runCutOperation('keep_selected_region')}
            className="px-3 py-2 rounded-xl border border-emerald-400/40 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200 text-xs font-semibold disabled:opacity-40"
          >
            Keep Selected Region
          </button>

          <button
            type="button"
            data-testid="op-split-at-playhead"
            onClick={() => runCutOperation('split_at_playhead')}
            className="px-3 py-2 rounded-xl border border-amber-400/40 bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 text-xs font-semibold"
          >
            Split at Playhead
          </button>

          <button
            type="button"
            data-testid="op-split-at-selection"
            disabled={!hasValidSelection}
            onClick={() => runCutOperation('split_at_selection')}
            className="px-3 py-2 rounded-xl border border-amber-400/40 bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 text-xs font-semibold disabled:opacity-40"
          >
            Split at Selection
          </button>

          <button
            type="button"
            data-testid="op-ripple-delete"
            disabled={!hasValidSelection}
            onClick={() => runCutOperation('ripple_delete')}
            className="px-3 py-2 rounded-xl border border-white/15 bg-white/10 hover:bg-white/20 text-white text-xs font-semibold disabled:opacity-40"
          >
            Ripple Delete
          </button>

          <button
            type="button"
            data-testid="op-lift-delete"
            disabled={!hasValidSelection}
            onClick={() => runCutOperation('lift_delete')}
            className="px-3 py-2 rounded-xl border border-purple-400/40 bg-purple-500/15 hover:bg-purple-500/25 text-purple-200 text-xs font-semibold disabled:opacity-40"
            title="Remove selected audio while keeping its duration as intentional silence"
          >
            Lift Delete (Keep Silence)
          </button>

          <button
            type="button"
            data-testid="op-queue-multi-region"
            disabled={!hasValidSelection}
            onClick={() => {
              if (normalizedSelIn === null || normalizedSelOut === null) return;
              setQueuedCutRegions((prev) => [
                ...prev,
                {
                  id: `q_${Date.now()}`,
                  inSeconds: normalizedSelIn,
                  outSeconds: normalizedSelOut,
                  label: `${formatTimecodeHhMmSsMmm(normalizedSelIn, false)} – ${formatTimecodeHhMmSsMmm(
                    normalizedSelOut,
                    false
                  )}`,
                },
              ]);
              setSelectionIn(null);
              setSelectionOut(null);
              setStatusNotice({
                type: 'info',
                text: 'Added region to Multi-Region Cut Queue. Select additional unwanted sections, then click Apply Multi-Region Cut.',
              });
            }}
            className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-cyan-400/40 bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-200 text-xs font-semibold disabled:opacity-40"
          >
            <Plus className="w-3.5 h-3.5" /> Queue Multi-Region Cut
          </button>

          {queuedCutRegions.length > 0 && (
            <button
              type="button"
              data-testid="op-apply-multi-region-cut"
              onClick={() => runCutOperation('multi_region_cut')}
              className="px-3.5 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-black text-xs font-bold"
            >
              Apply Multi-Region Cut ({queuedCutRegions.length + (hasValidSelection ? 1 : 0)})
            </button>
          )}

          {removedRegions.length > 0 && (
            <button
              type="button"
              data-testid="op-restore-last-removed"
              onClick={() => handleRestoreRegion(removedRegions[0].regionId)}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-emerald-400/40 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200 text-xs font-semibold"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Restore Removed Region
            </button>
          )}
        </div>

        {/* Queued Multi-Region Chips */}
        {queuedCutRegions.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[11px]">
            <span className="text-white/60 font-semibold">Queued Cuts:</span>
            {queuedCutRegions.map((qr) => (
              <span
                key={qr.id}
                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-rose-500/20 border border-rose-400/40 text-rose-200 font-mono"
              >
                {qr.label}
                <button
                  type="button"
                  onClick={() => setQueuedCutRegions((p) => p.filter((x) => x.id !== qr.id))}
                  className="hover:text-white"
                >
                  ✕
                </button>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Section 08 & Section 13: Musical Transition Intelligence + 7 Dedicated Audition Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Musical Transition Intelligence (7 cols) */}
        <div className="lg:col-span-7 rounded-xl border border-white/15 bg-black/45 p-3.5 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-bold text-white flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-amber-400" />
              <span>Musical Transition Intelligence</span>
              {analyzingTransition && (
                <span className="text-[10px] font-mono text-amber-300 animate-pulse">Analyzing PCM…</span>
              )}
            </div>
            {transitionReport && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setSelectionIn(transitionReport.zeroCrossingInSeconds);
                    setSelectionOut(transitionReport.zeroCrossingOutSeconds);
                  }}
                  className="px-2 py-0.5 rounded bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/35 text-cyan-200 text-[10px] font-semibold"
                >
                  Snap Zero-Crossing
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectionIn(transitionReport.beatAlignedInSeconds);
                    setSelectionOut(transitionReport.beatAlignedOutSeconds);
                  }}
                  className="px-2 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/35 text-amber-200 text-[10px] font-semibold"
                >
                  Snap Beat Boundary
                </button>
              </div>
            )}
          </div>

          {/* 8 Selectable Transition Pills */}
          <div className="grid grid-cols-2 gap-1.5">
            {TRANSITION_OPTIONS.map((opt) => {
              const isRec = transitionReport?.recommendedTransition === opt.value;
              const active = transitionType === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setTransitionType(opt.value)}
                  title={opt.hint}
                  className={`rounded-lg border px-2.5 py-1.5 text-left transition-colors min-w-0 overflow-hidden ${
                    active
                      ? 'border-amber-400 bg-amber-500/25 text-amber-100'
                      : 'border-white/10 bg-white/[0.03] text-white/75 hover:bg-white/10'
                  }`}
                >
                  <div className="text-[11px] font-bold flex items-center justify-between gap-1 min-w-0">
                    <span className="truncate">{opt.label}</span>
                    {isRec && (
                      <span className="px-1 rounded bg-emerald-500/25 text-emerald-300 text-[8.5px] font-mono shrink-0">
                        REC
                      </span>
                    )}
                  </div>
                  <div className="text-[9.5px] text-white/45 truncate">{opt.hint}</div>
                </button>
              );
            })}
          </div>

          {(transitionType === 'crossfade' ||
            transitionType === 'intentional_silence' ||
            transitionType === 'custom_fade') && (
            <div className="flex items-center gap-3 pt-1">
              <label className="text-[11px] text-white/70 whitespace-nowrap">
                {transitionType === 'intentional_silence' ? 'Silence Duration:' : 'Fade Duration:'}
              </label>
              <input
                type="range"
                min={0.05}
                max={4.0}
                step={0.05}
                value={transitionDurationSec}
                onChange={(e) => setTransitionDurationSec(parseFloat(e.target.value))}
                className="flex-1 accent-amber-400"
              />
              <span className="font-mono text-xs text-amber-300 w-14 text-right">
                {transitionDurationSec.toFixed(2)}s
              </span>
            </div>
          )}

          {transitionReport ? (
            <div className="rounded-lg border border-white/10 bg-black/50 p-2.5 space-y-2">
              <div className="text-[11px] text-emerald-200 font-medium">{transitionReport.rationale}</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[10px]">
                {transitionReport.checks?.map((chk: any) => (
                  <div
                    key={chk.dimension}
                    className="rounded border border-white/10 bg-white/[0.02] px-2 py-1 flex items-start gap-1.5"
                  >
                    <span
                      className={`mt-0.5 w-2 h-2 rounded-full shrink-0 ${
                        chk.status === 'good'
                          ? 'bg-emerald-400'
                          : chk.status === 'caution'
                          ? 'bg-amber-400'
                          : 'bg-rose-400'
                      }`}
                    />
                    <span className="text-white/75 leading-snug">{chk.summary}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <p className="text-[11px] text-white/50">
              Select a proposed cut region on the waveform to inspect real-time vocal continuity, beat alignment,
              tempo &amp; key compatibility, volume jump, and sample click risk.
            </p>
          )}
        </div>

        {/* Section 13: 7 Dedicated Cut Preview & Audition Controls (5 cols) */}
        <div className="lg:col-span-5 rounded-xl border border-white/15 bg-black/45 p-3.5 space-y-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-white flex items-center gap-1.5">
              <Volume2 className="w-4 h-4 text-emerald-400" />
              <span>Cut Preview &amp; Transition Audition</span>
            </span>
            <select
              aria-label="Transition Pre/Post Roll Window"
              value={auditionWindowSec}
              onChange={(e) => setAuditionWindowSec(parseFloat(e.target.value))}
              className="rounded-lg border border-white/15 bg-black/70 px-2 py-0.5 text-[10.5px] font-mono text-white"
            >
              <option value={2}>±2.0s Window</option>
              <option value={3}>±3.0s Window</option>
              <option value={5}>±5.0s Window</option>
            </select>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              data-testid="audition-play-original"
              onClick={handlePlayOriginal}
              className="px-2.5 py-2 rounded-lg border border-white/15 bg-white/5 hover:bg-white/15 text-white text-[11px] font-semibold text-left"
            >
              ▶ Play Original
            </button>
            <button
              type="button"
              data-testid="audition-play-selected"
              disabled={!hasValidSelection}
              onClick={handlePlaySelectedRegion}
              className="px-2.5 py-2 rounded-lg border border-rose-400/35 bg-rose-500/15 hover:bg-rose-500/25 text-rose-100 text-[11px] font-semibold text-left disabled:opacity-40"
            >
              ▶ Play Selected Region
            </button>
            <button
              type="button"
              data-testid="audition-play-before"
              onClick={handlePlayBeforeCut}
              className="px-2.5 py-2 rounded-lg border border-white/15 bg-white/5 hover:bg-white/15 text-white text-[11px] font-semibold text-left"
            >
              ▶ Play Before Cut
            </button>
            <button
              type="button"
              data-testid="audition-play-after"
              onClick={handlePlayAfterCut}
              className="px-2.5 py-2 rounded-lg border border-white/15 bg-white/5 hover:bg-white/15 text-white text-[11px] font-semibold text-left"
            >
              ▶ Play After Cut
            </button>
            <button
              type="button"
              data-testid="audition-transition"
              disabled={busyAction !== null}
              onClick={handleAuditionTransition}
              className="col-span-2 px-3 py-2 rounded-lg bg-cyan-500/25 hover:bg-cyan-500/35 border border-cyan-400/50 text-cyan-100 text-xs font-bold text-center disabled:opacity-50"
            >
              {busyAction === 'audition_transition'
                ? 'Rendering Seamless Transition Window…'
                : `🎧 Audition Transition (±${auditionWindowSec}s Seam Preview)`}
            </button>
            <button
              type="button"
              data-testid="audition-play-edited"
              disabled={busyAction !== null}
              onClick={() => void handlePlayEditedComposition(0)}
              className="px-2.5 py-2 rounded-lg border border-emerald-400/40 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200 text-[11px] font-semibold text-left disabled:opacity-50"
            >
              ▶ Play Edited Composition
            </button>
            <button
              type="button"
              data-testid="audition-compare-ab"
              disabled={busyAction !== null}
              onClick={() => void handleToggleCompareOriginalAndEdited()}
              className="px-2.5 py-2 rounded-lg border border-amber-400/40 bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 text-[11px] font-semibold text-left disabled:opacity-50"
            >
              ⇄ Compare ({compareMode === 'edited' ? 'Switch to Orig' : 'Switch to Edited'})
            </button>
          </div>
        </div>
      </div>

      {/* Section 07: Lyric-Based Audio Cutting Lane Underneath Waveform */}
      <div className="rounded-xl border border-white/15 bg-black/45 p-3.5 space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Music className="w-4 h-4 text-amber-400" />
            <span className="font-bold text-white">Lyric-Based &amp; Musical Passage Selector</span>
            <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-mono text-[10px]">
              {lyricNav.verifiedLineCount} verified line(s)
            </span>
            {lyricNav.unverifiedLineCount > 0 && (
              <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/35 text-amber-200 font-mono text-[10px]">
                {lyricNav.unverifiedLineCount} unverified line(s) locked to manual waveform cut
              </span>
            )}
          </div>

          <div className="inline-flex flex-wrap rounded-lg border border-white/10 bg-black/60 p-0.5 text-[11px]">
            {[
              { id: 'sections', label: `Verses / Choruses (${lyricNav.sectionUnits.length})` },
              { id: 'lines', label: `Lyric Lines (${lyricNav.lineUnits.length})` },
              { id: 'repeated', label: `Repeated Choruses (${lyricNav.repeatedChorusUnits.length})` },
              { id: 'instrumental', label: `Instrumentals (${lyricNav.instrumentalUnits.length})` },
            ].map((tb) => (
              <button
                key={tb.id}
                type="button"
                onClick={() => setLyricTab(tb.id as any)}
                className={`px-2.5 py-1 rounded font-semibold ${
                  lyricTab === tb.id ? 'bg-amber-500 text-black' : 'text-white/70 hover:text-white'
                }`}
              >
                {tb.label}
              </button>
            ))}
          </div>
        </div>

        {activeLyricUnits.length === 0 ? (
          <p className="text-[11px] text-white/50">
            No synchronized passages in this category yet. Use the interactive waveform above for direct manual cutting.
          </p>
        ) : (
          <div className="max-h-48 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5 pr-1">
            {activeLyricUnits.map((unit) => {
              const isSelected = selectedLyricUnitId === unit.unitId;
              return (
                <button
                  key={unit.unitId}
                  type="button"
                  data-testid={`lyric-cut-unit-${unit.unitId}`}
                  onClick={() => {
                    setSelectedLyricUnitId(unit.unitId);
                    if (unit.verifiedForLyricCut) {
                      setSelectionIn(unit.startSeconds);
                      setSelectionOut(unit.endSeconds);
                      seekTo(unit.startSeconds);
                    }
                  }}
                  className={`rounded-lg border p-2 text-left transition-colors ${
                    isSelected
                      ? 'border-amber-400 bg-amber-500/20'
                      : unit.verifiedForLyricCut
                      ? 'border-white/10 bg-white/[0.025] hover:bg-white/[0.07]'
                      : 'border-red-500/30 bg-red-950/20 opacity-75'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-[11px] text-white truncate">{unit.label}</span>
                    <span className="font-mono text-[10px] text-amber-300 shrink-0">
                      {unit.verifiedForLyricCut
                        ? `${formatTimecodeHhMmSsMmm(unit.startSeconds, false)} – ${formatTimecodeHhMmSsMmm(
                            unit.endSeconds,
                            false
                          )}`
                        : 'UNVERIFIED SYNC'}
                    </span>
                  </div>
                  <div className="text-[11px] text-white/75 truncate mt-0.5">{unit.textPreview}</div>
                  {!unit.verifiedForLyricCut && unit.unverifiedReason && (
                    <div className="text-[9.5px] text-red-300 mt-0.5 truncate">{unit.unverifiedReason}</div>
                  )}
                </button>
              );
            })}
          </div>
        )}

        {/* 7 Required Lyric-Based Audio Cutting Action Buttons */}
        {selectedLyricUnit && (
          <div className="pt-2 border-t border-white/10 flex flex-wrap items-center gap-1.5">
            {!selectedLyricUnit.verifiedForLyricCut ? (
              <div className="w-full rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
                <strong>Automatic Lyric Cutting Disabled for This Unverified Passage:</strong>{' '}
                {selectedLyricUnit.unverifiedReason ||
                  'Timestamps are unverified. Select the audio directly on the waveform above.'}
              </div>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setSelectionIn(selectedLyricUnit.startSeconds);
                    setSelectionOut(selectedLyricUnit.endSeconds);
                    seekTo(selectedLyricUnit.startSeconds);
                  }}
                  className="px-2.5 py-1.5 rounded-lg border border-white/15 bg-white/10 hover:bg-white/20 text-[11px] font-semibold text-white"
                >
                  Select Audio for This Lyric
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectionIn(selectedLyricUnit.startSeconds);
                    setSelectionOut(selectedLyricUnit.endSeconds);
                    startPlaybackFrom(
                      defaultStreamUrl,
                      selectedLyricUnit.startSeconds,
                      selectedLyricUnit.endSeconds,
                      `Auditioning ${selectedLyricUnit.label}`
                    );
                  }}
                  className="px-2.5 py-1.5 rounded-lg border border-cyan-400/40 bg-cyan-500/15 hover:bg-cyan-500/25 text-[11px] font-semibold text-cyan-200"
                >
                  Audition Selected Lyrics
                </button>
                <button
                  type="button"
                  data-testid="op-cut-selected-lyrics"
                  onClick={() => {
                    setSelectionIn(selectedLyricUnit.startSeconds);
                    setSelectionOut(selectedLyricUnit.endSeconds);
                    setTimeout(() => runCutOperation('lyric_region_cut'), 0);
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-[11px] font-bold text-white"
                >
                  Cut Selected Lyrics
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectionIn(selectedLyricUnit.startSeconds);
                    setSelectionOut(selectedLyricUnit.endSeconds);
                    setTimeout(() => runCutOperation('keep_selected_region'), 0);
                  }}
                  className="px-2.5 py-1.5 rounded-lg border border-emerald-400/40 bg-emerald-500/15 hover:bg-emerald-500/25 text-[11px] font-semibold text-emerald-200"
                >
                  Keep Selected Lyrics
                </button>
                {selectedLyricUnit.kind === 'repeated_chorus' && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectionIn(selectedLyricUnit.startSeconds);
                      setSelectionOut(selectedLyricUnit.endSeconds);
                      setTimeout(() => runCutOperation('remove_repeated_chorus'), 0);
                    }}
                    className="px-2.5 py-1.5 rounded-lg border border-rose-400/40 bg-rose-500/20 hover:bg-rose-500/30 text-[11px] font-semibold text-rose-100"
                  >
                    Remove Repeated Chorus
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    try {
                      const res = splitAtPlayhead(workingEdl, variantsMap, selectedLyricUnit.startSeconds, {
                        scope,
                        targetVariantId: activeVariant?.variantId,
                      });
                      commitLocalEdlMutation(res.edl, res.changeSummary, selectedLyricUnit.startSeconds);
                    } catch (err: any) {
                      setStatusNotice({ type: 'err', text: err.message });
                    }
                  }}
                  className="px-2.5 py-1.5 rounded-lg border border-amber-400/40 bg-amber-500/15 hover:bg-amber-500/25 text-[11px] font-semibold text-amber-200"
                >
                  Split Before This Verse
                </button>
                <button
                  type="button"
                  onClick={() => {
                    try {
                      const res = splitAtPlayhead(workingEdl, variantsMap, selectedLyricUnit.endSeconds, {
                        scope,
                        targetVariantId: activeVariant?.variantId,
                      });
                      commitLocalEdlMutation(res.edl, res.changeSummary, selectedLyricUnit.endSeconds);
                    } catch (err: any) {
                      setStatusNotice({ type: 'err', text: err.message });
                    }
                  }}
                  className="px-2.5 py-1.5 rounded-lg border border-amber-400/40 bg-amber-500/15 hover:bg-amber-500/25 text-[11px] font-semibold text-amber-200"
                >
                  Split After This Verse
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {/* Section 11: Editing History, Recovery Toolbar & Removed Regions Panel */}
      <div className="rounded-xl border border-white/15 bg-black/45 p-3.5 space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              data-testid="cutter-undo"
              disabled={undoStack.length === 0}
              onClick={handleUndo}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-white/15 bg-white/5 hover:bg-white/15 text-[11px] text-white disabled:opacity-35"
            >
              <Undo2 className="w-3.5 h-3.5" /> Undo ({undoStack.length})
            </button>
            <button
              type="button"
              data-testid="cutter-redo"
              disabled={redoStack.length === 0}
              onClick={handleRedo}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-white/15 bg-white/5 hover:bg-white/15 text-[11px] text-white disabled:opacity-35"
            >
              <Redo2 className="w-3.5 h-3.5" /> Redo ({redoStack.length})
            </button>
            <button
              type="button"
              disabled={removedRegions.length === 0}
              onClick={() => handleRestoreRegion(removedRegions[0].regionId)}
              className="px-2.5 py-1.5 rounded-lg border border-white/15 bg-white/5 hover:bg-white/15 text-[11px] text-white disabled:opacity-35"
            >
              Restore Previous Cut
            </button>
            <button
              type="button"
              disabled={removedRegions.length === 0}
              onClick={handleResetToOriginal}
              className="px-2.5 py-1.5 rounded-lg border border-white/15 bg-white/5 hover:bg-white/15 text-[11px] text-white disabled:opacity-35"
            >
              Restore All Removed Regions
            </button>
            <button
              type="button"
              data-testid="cutter-reset-original"
              onClick={handleResetToOriginal}
              className="px-2.5 py-1.5 rounded-lg border border-amber-400/35 bg-amber-500/10 hover:bg-amber-500/20 text-[11px] text-amber-200 font-semibold"
            >
              Reset to Original Recording
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              data-testid="cutter-save-revision"
              disabled={busyAction !== null}
              onClick={handleSaveEditingRevision}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-cyan-400/40 bg-cyan-500/15 hover:bg-cyan-500/25 text-[11px] font-bold text-cyan-100 disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" /> Save Editing Revision
            </button>
            <button
              type="button"
              onClick={() => setShowRevisionDrawer((v) => !v)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-white/15 bg-white/5 hover:bg-white/15 text-[11px] text-white"
            >
              <History className="w-3.5 h-3.5" /> Historical Revisions ({draft?.assemblyRevisions?.length || 0})
            </button>
          </div>
        </div>

        {/* Historical Revisions Drawer */}
        {showRevisionDrawer && (
          <div className="rounded-lg border border-white/15 bg-black/70 p-2.5 space-y-1.5 max-h-40 overflow-y-auto">
            {!(draft?.assemblyRevisions || []).length ? (
              <p className="text-[11px] text-white/50">No saved revisions yet.</p>
            ) : (
              [...(draft.assemblyRevisions || [])].reverse().map((rev: any) => (
                <div
                  key={rev.revision}
                  className="flex items-center justify-between gap-2 rounded border border-white/10 bg-white/[0.03] px-2.5 py-1.5"
                >
                  <div className="truncate">
                    <span className="font-mono font-bold text-amber-300">Rev #{rev.revision}</span>{' '}
                    <span className="text-white/80">{rev.changeNote}</span>
                  </div>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void handleRestoreHistoricalRevision(rev.revision)}
                    className="px-2 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 font-semibold text-[10px] shrink-0"
                  >
                    Restore Rev #{rev.revision}
                  </button>
                </div>
              ))
            )}
          </div>
        )}

        {/* Removed Regions Panel (Section 11 — Audition & Restore Individual Excluded Passages) */}
        <div data-testid="removed-regions-panel" className="space-y-1.5 pt-1 border-t border-white/10">
          <div className="font-bold text-white text-[11px] flex items-center justify-between">
            <span>Removed Regions Panel ({removedRegions.length} excluded passage(s) preserved nondestructively)</span>
            <span className="font-mono text-[10px] text-white/50">Original WAV untouched on disk</span>
          </div>
          {removedRegions.length === 0 ? (
            <p className="text-[11px] text-white/45">
              No passages removed yet. Excluded sections appear here with their original source timestamps so you can
              audition or restore any cut at any time.
            </p>
          ) : (
            <div className="space-y-1.5 max-h-40 overflow-y-auto">
              {removedRegions.map((reg) => (
                <div
                  key={reg.regionId}
                  className="rounded-lg border border-purple-400/30 bg-purple-500/[0.07] px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="font-mono text-[11px] text-purple-200 font-semibold">
                      {reg.sourceLabel} • Source [{formatTimecodeHhMmSsMmm(reg.sourceInSeconds, false)} &rarr;{' '}
                      {formatTimecodeHhMmSsMmm(reg.sourceOutSeconds, false)}] ({reg.durationSeconds.toFixed(2)}s) • SHA{' '}
                      {reg.sourceSha256?.slice(0, 8)}
                    </div>
                    {reg.lyricPreview && (
                      <div className="text-[10.5px] text-white/65 truncate">
                        Excluded lyrics: &ldquo;{reg.lyricPreview}&rdquo;
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        startPlaybackFrom(
                          `/api/admin/pipeline/drafts/${encodeURIComponent(
                            draftId
                          )}/media?asset=variant&variantId=${encodeURIComponent(reg.sourceVariantId)}`,
                          reg.sourceInSeconds,
                          reg.sourceOutSeconds,
                          `Auditioning Removed Passage (${reg.sourceLabel})`
                        )
                      }
                      className="px-2 py-1 rounded bg-white/10 hover:bg-white/20 text-[10.5px] text-white font-semibold"
                    >
                      ▶ Audition Removed
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRestoreRegion(reg.regionId)}
                      className="px-2 py-1 rounded bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-[10.5px] text-emerald-200 font-semibold"
                    >
                      ↩ Restore
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Section 14: 12-Stage Editing Workflow Matrix + Explicit Master Approval Action */}
      <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/[0.05] p-3.5 space-y-3">
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-1.5 text-[10px]">
          {workflow12Stages.map((st) => (
            <div
              key={st.n}
              className={`rounded-lg border px-2 py-1 flex items-center gap-1.5 ${
                st.done
                  ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-200'
                  : 'border-white/10 bg-black/40 text-white/50'
              }`}
            >
              <span className="font-mono font-bold">{st.n}</span>
              <span className="truncate">{st.label}</span>
            </div>
          ))}
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
          <div className="text-[11px] text-white/75">
            <strong>Explicit Approval Safeguard:</strong> Approving renders the authoritative{' '}
            <strong>48 kHz / 16-bit PCM Stereo Master WAV</strong>, updates <strong>Video Part B</strong> duration to{' '}
            <strong>{formatStudioDurationPrecise(math.assembledDurationSeconds)}</strong>, excludes cut lyrics from all
            4 language tracks, and keeps your approved translations intact — without auto-starting video encoding.
          </div>

          <button
            type="button"
            data-testid="approve-edited-audio-render-master"
            disabled={busyAction !== null || workingEdl.segments.filter((s) => s.enabled).length === 0}
            onClick={() => void handleApproveAndRenderMasterWav()}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-extrabold shadow-lg shrink-0 disabled:opacity-50"
          >
            <ShieldCheck className="w-4 h-4" />
            <span>
              {busyAction === 'approve_master'
                ? 'Rendering 48kHz Master WAV…'
                : 'Approve Edited Audio & Render Master WAV'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
