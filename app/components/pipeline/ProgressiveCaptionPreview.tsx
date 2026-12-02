'use client';

import { useEffect, useState, useCallback, useRef } from 'react';
import {
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  Monitor,
  Smartphone,
  Clock,
} from 'lucide-react';

type CaptionRenderMode = 'progressive_word' | 'active_word_highlight' | 'vocal_phrase';
type ScriptKey = 'urdu' | 'roman' | 'hindi' | 'english';

interface CaptionStepFrame {
  phraseIndex: number;
  stepIndex: number;
  startSeconds: number;
  endSeconds: number;
  revealedWordCount: number;
  totalPhraseWords: number;
  romanText: string;
  urduText: string;
  hindiText: string;
  englishText: string;
  fullRomanText?: string;
  fullUrduText?: string;
  fullHindiText?: string;
  revealedUrduCount?: number;
  revealedHindiCount?: number;
}

interface CaptionIntegrityReport {
  passed: boolean;
  orientation: 'landscape' | 'portrait';
  mode: CaptionRenderMode;
  totalPhrases: number;
  totalSteps: number;
  performedWordCount?: number;
  validatedWordStates?: number;
  prematureWords: number;
  overflowCount: number;
  verticalOverlapCount: number;
  temporalOverlapCount: number;
  scriptLeakCount: number;
  strayQuoteCount: number;
  lowConfidencePhrases: number;
  maxWidthUsagePct: number;
  maxHeightUsagePct: number;
  instrumentalAutoClear: boolean;
  pixelPreflight?: {
    standard?: string;
    passed: boolean;
    framesAudited: number;
    pixelCollisionFrames: number;
    totalCollisionPixels: number;
    horizontalOverflowFrames: number;
    verticalOverflowFrames: number;
    minMeasuredGapPx: {
      urduToRoman: number | null;
      romanToHindi: number | null;
      hindiToEnglish: number | null;
    };
    durationMs: number;
  };
  issues: string[];
}

interface AuthoritativeLayoutBundle {
  version: string;
  orientation: 'landscape' | 'portrait';
  mode: CaptionRenderMode;
  safeBox: {
    playResX: number;
    playResY: number;
    marginH: number;
    safeWidth: number;
    safeTop: number;
    safeBottom: number;
    safeHeight: number;
    xCenter: number;
    yCenter: number;
  };
  style: {
    version: string;
    order: readonly ScriptKey[];
    fonts: Record<
      ScriptKey,
      {
        assName: string;
        cssFamily: string;
        weight: number;
        italic: boolean;
        colorHex: string;
      }
    >;
  };
  phrases: Array<{
    phraseIndex: number;
    x: Record<ScriptKey, number>;
    y: Record<ScriptKey, number>;
    fs: Record<ScriptKey, number>;
    wrappedFull: Record<ScriptKey, string[]>;
  }>;
}

interface ExportStatusDiagnostics {
  partBVerified: boolean;
  exportedVideoExists: boolean;
  exportedVideoFresh: boolean;
  renderedAt: string | null;
  parityEngineVersion: string;
}

interface Props {
  draftId: string;
  audioCurrentTime: number;
  isPlayingAudio: boolean;
  draftUpdatedAt?: string;
  onSeek?: (seconds: number) => void;
  onModeChanged?: () => void;
}

function renderAnchoredProgressiveLine(
  fullText: string,
  revealedCount: number,
  highlightActive: boolean
) {
  if (!fullText) return null;
  const words = fullText.split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;
  return words.map((w, idx) => {
    const pos = idx + 1;
    const isVisible = pos <= revealedCount;
    const isActive = highlightActive && pos === revealedCount;
    return (
      <span
        key={`${idx}-${w}`}
        className={
          !isVisible
            ? 'invisible select-none'
            : isActive
            ? 'text-[#F3D58D] drop-shadow-[0_0_10px_rgba(243,213,141,0.55)]'
            : ''
        }
      >
        {w}
        {idx < words.length - 1 ? ' ' : ''}
      </span>
    );
  });
}

export default function ProgressiveCaptionPreview({
  draftId,
  audioCurrentTime,
  isPlayingAudio,
  draftUpdatedAt,
  onSeek,
  onModeChanged,
}: Props) {
  const [captionMode, setCaptionMode] = useState<CaptionRenderMode>('progressive_word');
  const [orientation, setOrientation] = useState<'landscape' | 'portrait'>('landscape');
  const [steps, setSteps] = useState<CaptionStepFrame[]>([]);
  const [phraseCount, setPhraseCount] = useState(0);
  const [layoutBundle, setLayoutBundle] = useState<AuthoritativeLayoutBundle | null>(null);
  const [exportStatus, setExportStatus] = useState<ExportStatusDiagnostics | null>(null);
  const [validation, setValidation] = useState<{
    mode: CaptionRenderMode;
    landscape?: CaptionIntegrityReport;
    portrait?: CaptionIntegrityReport;
    passed?: boolean;
  } | null>(null);
  const [savingMode, setSavingMode] = useState(false);
  const [manualStepIdx, setManualStepIdx] = useState<number | null>(null);

  const stageHostRef = useRef<HTMLDivElement | null>(null);
  const [stageWidth, setStageWidth] = useState(820);

  useEffect(() => {
    const el = stageHostRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const obs = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect?.width;
      if (w && w > 80) setStageWidth(w);
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  const loadPreview = useCallback(
    async (modeOverride?: CaptionRenderMode, orientOverride?: 'landscape' | 'portrait') => {
      if (!draftId) return;
      try {
        const q = new URLSearchParams();
        if (modeOverride) q.set('mode', modeOverride);
        q.set('orientation', orientOverride || orientation);
        const res = await fetch(`/api/admin/pipeline/drafts/${draftId}/subtitles?${q.toString()}`, {
          cache: 'no-store',
        });
        if (!res.ok) return;
        const data = await res.json();
        if (data.captionMode) setCaptionMode(data.captionMode);
        if (Array.isArray(data.progressiveSteps)) setSteps(data.progressiveSteps);
        if (typeof data.phraseCount === 'number') setPhraseCount(data.phraseCount);
        if (data.layoutBundle) setLayoutBundle(data.layoutBundle);
        if (data.exportStatus) setExportStatus(data.exportStatus);
        if (data.validation) setValidation(data.validation);
      } catch {}
    },
    [draftId, orientation]
  );

  useEffect(() => {
    void loadPreview(undefined, orientation);
  }, [draftId, orientation, draftUpdatedAt, loadPreview]);

  useEffect(() => {
    if (isPlayingAudio) setManualStepIdx(null);
  }, [isPlayingAudio]);

  const handleModeSelect = async (nextMode: CaptionRenderMode) => {
    setSavingMode(true);
    setCaptionMode(nextMode);
    setManualStepIdx(null);
    try {
      const res = await fetch(`/api/admin/pipeline/drafts/${draftId}/subtitles`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ captionMode: nextMode }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        if (data.validation) setValidation(data.validation);
        await loadPreview(nextMode, orientation);
        onModeChanged?.();
      } else {
        alert(data.error || 'Could not update caption mode.');
      }
    } finally {
      setSavingMode(false);
    }
  };

  const activeReport: CaptionIntegrityReport | undefined =
    orientation === 'portrait' ? validation?.portrait : validation?.landscape;

  let currentStep: CaptionStepFrame | null = null;
  let currentStepIdx = -1;

  if (manualStepIdx !== null && steps[manualStepIdx]) {
    currentStepIdx = manualStepIdx;
    currentStep = steps[manualStepIdx];
  } else {
    currentStepIdx = steps.findIndex(
      (s) => audioCurrentTime >= s.startSeconds && audioCurrentTime < s.endSeconds
    );
    if (currentStepIdx >= 0) {
      currentStep = steps[currentStepIdx];
    }
  }

  const highlightActive = captionMode === 'active_word_highlight';
  const phraseLayout =
    currentStep && layoutBundle
      ? layoutBundle.phrases.find((p) => p.phraseIndex === currentStep!.phraseIndex) ||
        layoutBundle.phrases[currentStep.phraseIndex] ||
        null
      : null;

  // True proportional viewport matching the exact Part B golden frame geometry:
  // Landscape 1920x1080 golden frame interior: x=[276..1642] (1366px), y=[322..938] (616px)
  // Portrait 1080x1920 golden frame interior:  x=[0..1080]   (1080px), y=[576..1400] (824px)
  const cropOriginX = orientation === 'portrait' ? 0 : 276;
  const cropOriginY = orientation === 'portrait' ? 576 : 322;
  const cropW = orientation === 'portrait' ? 1080 : 1366;
  const cropH = orientation === 'portrait' ? 824 : 616;
  const effectiveScale = Math.max(0.2, stageWidth / cropW);
  const scaledHeight = Math.round(cropH * effectiveScale);

  const typographyPassed = Boolean(
    activeReport?.passed &&
      (activeReport.pixelPreflight ? activeReport.pixelPreflight.passed : true) &&
      activeReport.overflowCount === 0
  );
  const vocalSyncPassed = Boolean(
    activeReport &&
      activeReport.totalSteps > 0 &&
      activeReport.prematureWords === 0 &&
      activeReport.temporalOverlapCount === 0
  );
  const semanticPassed = Boolean(
    activeReport && activeReport.scriptLeakCount === 0 && activeReport.strayQuoteCount === 0
  );
  const parityUnified = Boolean(layoutBundle && layoutBundle.version === exportStatus?.parityEngineVersion);
  const finalVideoPassed = Boolean(exportStatus?.exportedVideoFresh);

  const pillars: Array<{
    title: string;
    status: 'pass' | 'pending' | 'fail';
    detail: string;
  }> = [
    {
      title: 'Background Asset Integrity',
      status: exportStatus?.partBVerified ? 'pass' : 'fail',
      detail: exportStatus?.partBVerified ? 'Part B Canva source verified' : 'Part B source missing',
    },
    {
      title: 'Caption Typography Integrity',
      status: typographyPassed ? 'pass' : activeReport ? 'fail' : 'pending',
      detail: activeReport?.pixelPreflight
        ? `${activeReport.pixelPreflight.pixelCollisionFrames} collisions • ${activeReport.overflowCount} overflow • ${activeReport.pixelPreflight.minMeasuredGapPx.urduToRoman ?? '—'}/${activeReport.pixelPreflight.minMeasuredGapPx.romanToHindi ?? '—'}/${activeReport.pixelPreflight.minMeasuredGapPx.hindiToEnglish ?? '—'}px gaps`
        : 'Awaiting preflight',
    },
    {
      title: 'Caption Preview/Render Parity',
      status: parityUnified ? 'pass' : 'pending',
      detail: parityUnified
        ? `Unified Engine (${layoutBundle?.version}) • Identical coords & fonts`
        : 'Syncing layout bundle',
    },
    {
      title: 'Vocal Synchronization Integrity',
      status: vocalSyncPassed ? 'pass' : activeReport ? 'fail' : 'pending',
      detail: activeReport
        ? `${activeReport.performedWordCount ?? '—'} words • ${steps.length} reveal states • ${activeReport.prematureWords} premature`
        : 'Awaiting alignment',
    },
    {
      title: 'Multilingual Semantic Integrity',
      status: semanticPassed ? 'pass' : activeReport ? 'fail' : 'pending',
      detail: activeReport
        ? `Urdu → Roman → Hindi → EN • ${activeReport.scriptLeakCount} script leaks`
        : 'Awaiting validation',
    },
    {
      title: 'Final Video Output Integrity',
      status: finalVideoPassed ? 'pass' : 'pending',
      detail: finalVideoPassed
        ? 'Exported MP4 verified & fresh'
        : exportStatus?.exportedVideoExists
        ? 'Pending re-export with updated captions'
        : 'Not yet exported',
    },
  ];

  const renderTrack = (script: ScriptKey) => {
    if (!currentStep || !layoutBundle || !phraseLayout) return null;
    const font = layoutBundle.style.fonts[script];
    const textValue =
      script === 'urdu'
        ? currentStep.urduText
        : script === 'roman'
        ? currentStep.romanText
        : script === 'hindi'
        ? currentStep.hindiText
        : currentStep.englishText;
    if (!textValue) return null;

    const leftPx = phraseLayout.x[script] - cropOriginX;
    const topPx = phraseLayout.y[script] - cropOriginY;
    const fontSizePx = phraseLayout.fs[script];
    const maxWidthPx = layoutBundle.safeBox.safeWidth;

    const content =
      script === 'english' || captionMode === 'vocal_phrase'
        ? textValue
        : script === 'urdu'
        ? renderAnchoredProgressiveLine(
            currentStep.fullUrduText || currentStep.urduText,
            currentStep.revealedUrduCount ?? currentStep.revealedWordCount,
            highlightActive
          )
        : script === 'roman'
        ? renderAnchoredProgressiveLine(
            currentStep.fullRomanText || currentStep.romanText,
            currentStep.revealedWordCount,
            highlightActive
          )
        : renderAnchoredProgressiveLine(
            currentStep.fullHindiText || currentStep.hindiText,
            currentStep.revealedHindiCount ?? currentStep.revealedWordCount,
            highlightActive
          );

    return (
      <div
        key={script}
        dir={script === 'urdu' ? 'rtl' : 'ltr'}
        style={{
          position: 'absolute',
          left: `${leftPx}px`,
          top: `${topPx}px`,
          transform: 'translate(-50%, -50%)',
          width: `${maxWidthPx}px`,
          fontFamily: font.cssFamily,
          fontSize: `${fontSizePx}px`,
          fontWeight: font.weight,
          fontStyle: font.italic ? 'italic' : 'normal',
          color: font.colorHex,
          textAlign: 'center',
          lineHeight: script === 'urdu' ? 1.55 : 1.22,
          letterSpacing: script === 'roman' ? '0.25px' : script === 'english' ? '0.2px' : '0px',
          textShadow: '0 2px 6px rgba(0,0,0,0.92), 0 0 2px rgba(0,0,0,0.95)',
          whiteSpace: 'normal',
          pointerEvents: 'none',
        }}
      >
        {content}
      </div>
    );
  };

  return (
    <div className="rounded-xl border border-amber-500/25 bg-black/50 p-4 space-y-4">
      {/* Header + Mode Switcher */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-white/10 pb-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Sparkles className="w-4 h-4 text-amber-400" />
            <h4 className="text-xs font-bold uppercase tracking-wider text-white">
              SufiPulse Signature Caption Engine — Unified Preview &amp; Render Parity
            </h4>
            {typographyPassed && vocalSyncPassed && semanticPassed && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                <CheckCircle2 className="w-3 h-3" /> Preflight PASS ({steps.length} states • 0 collisions)
              </span>
            )}
            {activeReport && !activeReport.passed && (
              <span className="inline-flex items-center gap-1 rounded-full bg-red-500/15 border border-red-500/30 px-2 py-0.5 text-[10px] font-semibold text-red-300">
                <AlertTriangle className="w-3 h-3" /> Preflight Blocked
              </span>
            )}
          </div>
          <p className="text-[11px] text-white/50 mt-0.5">
            One authoritative layout engine governs both this preview and the exported MP4 video (Urdu Nastaliq → Roman Urdu → Hindi → English).
          </p>
        </div>

        {/* SufiPulse Signature Rendering Mode Selector */}
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['progressive_word', 'SufiPulse Vocal Sync (Default)'],
              ['vocal_phrase', 'SufiPulse Cinematic Phrase'],
              ['active_word_highlight', 'SufiPulse Golden Word'],
            ] as const
          ).map(([modeKey, label]) => (
            <button
              key={modeKey}
              type="button"
              disabled={savingMode}
              onClick={() => handleModeSelect(modeKey)}
              className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors ${
                captionMode === modeKey
                  ? 'bg-amber-500 text-black border-amber-400'
                  : 'bg-white/5 text-white/70 border-white/10 hover:bg-white/10'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* 6 Separated Validation Diagnostic Pillars */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
        {pillars.map((p) => (
          <div
            key={p.title}
            className="rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 flex items-start justify-between gap-2"
          >
            <div className="min-w-0">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-white/65">
                {p.title}
              </div>
              <div className="text-[11px] text-white/90 font-mono mt-0.5 truncate" title={p.detail}>
                {p.detail}
              </div>
            </div>
            <span
              className={`shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-bold uppercase ${
                p.status === 'pass'
                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                  : p.status === 'pending'
                  ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                  : 'bg-red-500/15 text-red-300 border border-red-500/30'
              }`}
            >
              {p.status === 'pass' ? (
                <CheckCircle2 className="w-2.5 h-2.5" />
              ) : p.status === 'pending' ? (
                <Clock className="w-2.5 h-2.5" />
              ) : (
                <AlertTriangle className="w-2.5 h-2.5" />
              )}
              {p.status === 'pass' ? 'PASS' : p.status === 'pending' ? 'PENDING' : 'FAIL'}
            </span>
          </div>
        ))}
      </div>

      {/* Interactive Unified 1:1 Golden-Frame Preview */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setOrientation('landscape')}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded border ${
                orientation === 'landscape'
                  ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                  : 'bg-white/5 border-white/10 text-white/60'
              }`}
            >
              <Monitor className="w-3 h-3" /> 16:9 Landscape
            </button>
            <button
              type="button"
              onClick={() => setOrientation('portrait')}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded border ${
                orientation === 'portrait'
                  ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                  : 'bg-white/5 border-white/10 text-white/60'
              }`}
            >
              <Smartphone className="w-3 h-3" /> 9:16 Portrait
            </button>
            {currentStep && (
              <span className="font-mono text-white/55">
                Phrase {currentStep.phraseIndex + 1}/{phraseCount} • Word {currentStep.revealedWordCount}/{currentStep.totalPhraseWords} • {currentStep.startSeconds.toFixed(2)}s
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={steps.length === 0}
              onClick={() => {
                const next = Math.max(0, (manualStepIdx ?? Math.max(0, currentStepIdx)) - 1);
                setManualStepIdx(next);
                if (steps[next]) onSeek?.(steps[next].startSeconds);
              }}
              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white/5 hover:bg-white/10 border border-white/10 text-white/80 disabled:opacity-40"
            >
              <ChevronLeft className="w-3 h-3" /> Previous
            </button>
            <button
              type="button"
              disabled={steps.length === 0}
              onClick={() => {
                setManualStepIdx(0);
                if (steps[0]) onSeek?.(steps[0].startSeconds);
              }}
              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white/5 hover:bg-white/10 border border-white/10 text-white/80 disabled:opacity-40"
            >
              <RotateCcw className="w-3 h-3" /> Reset
            </button>
            <button
              type="button"
              disabled={steps.length === 0}
              onClick={() => {
                const base = manualStepIdx !== null ? manualStepIdx : currentStepIdx;
                const next = Math.min(steps.length - 1, base + 1);
                setManualStepIdx(next);
                if (steps[next]) onSeek?.(steps[next].startSeconds);
              }}
              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-200 disabled:opacity-40"
            >
              Next <ChevronRight className="w-3 h-3" />
            </button>
          </div>
        </div>

        {/* True Proportional Golden-Frame Stage driven directly by FFmpeg/libass coordinates */}
        <div
          ref={stageHostRef}
          className={`relative mx-auto overflow-hidden rounded-2xl border border-amber-400/60 bg-gradient-to-b from-[#0b0a10] via-[#1c1409] to-[#0b0a10] shadow-inner ${
            orientation === 'portrait' ? 'max-w-[360px] w-full' : 'w-full'
          }`}
          style={{ height: `${scaledHeight}px` }}
        >
          {currentStep && layoutBundle && phraseLayout ? (
            <div
              style={{
                position: 'absolute',
                left: 0,
                top: 0,
                width: `${cropW}px`,
                height: `${cropH}px`,
                transform: `scale(${effectiveScale})`,
                transformOrigin: 'top left',
              }}
            >
              {(['urdu', 'roman', 'hindi', 'english'] as const).map((s) => renderTrack(s))}
            </div>
          ) : (
            <div className="absolute inset-0 flex items-center justify-center px-6 text-center text-xs text-white/45 italic">
              {steps.length === 0
                ? 'Run Auto-Sync Audio + Lyrics to build progressive vocal captions.'
                : 'Instrumental / Pause — Captions Auto-Cleared (press Play or click Next to step through words)'}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
