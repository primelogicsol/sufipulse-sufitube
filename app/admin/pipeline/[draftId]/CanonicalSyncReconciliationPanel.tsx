'use client';

import React, { useState, useEffect } from 'react';
import {
  CheckCircle2,
  XCircle,
  FileText,
  Sparkles,
  Clock,
  Save,
  ChevronDown,
  ChevronUp,
  Crosshair,
  Sliders,
  Languages,
} from 'lucide-react';
import type { AlignmentQualityGateTelemetry } from '@/server/types/pipeline-draft';
import {
  detectLanguageAndScript,
  validateDevanagariTrack,
  validateEnglishTrack,
  validateFourTrackSemanticAndPhoneticFidelity,
  validateRomanUrduTrack,
  validateUrduTrack,
} from '@/lib/language-script-intelligence';
import {
  evaluateMultilingualEditorialApproval,
  validateTimestampStructuralIntegrity,
} from '@/lib/hybrid-studio-integrity';

interface Props {
  draft: any;
  draftId: string;
  hasMasterAudio: boolean;
  assemblyBlockedReason: string | null;
  audioCurrentTime: number;
  audioDuration: number;
  editingLines: any[];
  onReplaceEditingLines: (nextLines: any[]) => void;
  onDraftUpdated: () => Promise<void> | void;
  autoAligning: boolean;
  onRunForceRealign: (opts: { forceRealign: boolean; forceTranscribe?: boolean }) => Promise<void>;
  lowConfidenceFilterOnly: boolean;
  onToggleLowConfidenceFilter: (val: boolean) => void;
}

export function CanonicalSyncReconciliationPanel({
  draft,
  draftId,
  hasMasterAudio,
  assemblyBlockedReason,
  audioCurrentTime,
  audioDuration,
  editingLines,
  onReplaceEditingLines,
  onDraftUpdated,
  autoAligning,
  onRunForceRealign,
  lowConfidenceFilterOnly,
  onToggleLowConfidenceFilter,
}: Props) {
  const [showLyricsEditor, setShowLyricsEditor] = useState(false);
  const [lyricsText, setLyricsText] = useState('');
  const [lyricsDirty, setLyricsDirty] = useState(false);
  const [savingLyrics, setSavingLyrics] = useState(false);
  const [healingTracks, setHealingTracks] = useState(false);
  const [renderingProofs, setRenderingProofs] = useState(false);
  const [approvingPackage, setApprovingPackage] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  // Manual Range Shift Tool State
  const [showManualTools, setShowManualTools] = useState(false);
  const [shiftFromLine, setShiftFromLine] = useState<number>(1);
  const [shiftToLine, setShiftToLine] = useState<number>(1);
  const [shiftDeltaSec, setShiftDeltaSec] = useState<string>('0.25');
  const [tapLineNumber, setTapLineNumber] = useState<number>(1);

  useEffect(() => {
    if (!lyricsDirty) {
      setLyricsText(draft?.canonicalLyrics?.text || '');
    }
  }, [draft?.canonicalLyrics?.text, lyricsDirty]);

  useEffect(() => {
    if (editingLines.length > 0 && shiftToLine <= 1) {
      setShiftToLine(editingLines.length);
    }
  }, [editingLines.length, shiftToLine]);

  const gates: AlignmentQualityGateTelemetry | undefined = draft?.alignmentStatus?.qualityGates;

  const handleSaveCanonicalLyrics = async () => {
    setSavingLyrics(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/admin/pipeline/drafts/${encodeURIComponent(draftId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          canonicalLyrics: {
            ...(draft?.canonicalLyrics || { language: draft?.primaryLanguage || 'ur', status: 'DRAFT' }),
            text: lyricsText,
          },
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Failed to save canonical lyrics');
      setLyricsDirty(false);
      setNotice('Canonical lyrics saved. Click "Re-Sync Lyrics (Urdu-Aware)" to align with the Master WAV.');
      await onDraftUpdated();
    } catch (err: any) {
      setNotice(`Save failed: ${err.message}`);
    } finally {
      setSavingLyrics(false);
    }
  };

  /** Ensure every word inside `line` fits monotonically within `[startSeconds, endSeconds]`. */
  const rescaleWordsToWindow = (line: any, newStart: number, newEnd: number) => {
    const safeStart = Math.max(0, Number(newStart.toFixed(2)));
    const safeEnd = Math.max(Number((safeStart + 0.12).toFixed(2)), Number(newEnd.toFixed(2)));
    const rawTokens = String(line.text || '')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    const oldStart = Number(line.startSeconds || 0);
    const oldEnd = Number(line.endSeconds || 0);
    const existingWords = Array.isArray(line.words) ? line.words : [];

    if (existingWords.length > 0 && oldEnd > oldStart) {
      const scale = (safeEnd - safeStart) / (oldEnd - oldStart);
      const words = existingWords.map((w: any, i: number) => {
        const ws = Number((safeStart + (Number(w.startSeconds) - oldStart) * scale).toFixed(3));
        const we = Number((safeStart + (Number(w.endSeconds) - oldStart) * scale).toFixed(3));
        const clampedStart = i === 0 ? safeStart : Math.max(safeStart, ws);
        const clampedEnd =
          i === existingWords.length - 1
            ? safeEnd
            : Math.min(safeEnd, Math.max(clampedStart + 0.03, we));
        return {
          ...w,
          startSeconds: clampedStart,
          endSeconds: clampedEnd,
          sourceStartSeconds: clampedStart,
          sourceEndSeconds: clampedEnd,
        };
      });
      return { ...line, startSeconds: safeStart, endSeconds: safeEnd, words };
    }

    // Evenly distribute tokens across `[safeStart, safeEnd]` if line previously lacked word timestamps
    const count = Math.max(1, rawTokens.length);
    const step = (safeEnd - safeStart) / count;
    const words = rawTokens.map((tok, i) => {
      const ws = Number((safeStart + i * step).toFixed(3));
      const we = i === count - 1 ? safeEnd : Number((safeStart + (i + 1) * step).toFixed(3));
      return {
        text: tok,
        startSeconds: ws,
        endSeconds: Math.max(ws + 0.03, we),
        sourceVariantId: line.sourceVariantId || 'primary',
        sourceStartSeconds: ws,
        sourceEndSeconds: Math.max(ws + 0.03, we),
      };
    });
    return {
      ...line,
      startSeconds: safeStart,
      endSeconds: safeEnd,
      confidence: Math.max(Number(line.confidence || 0), 0.85),
      words,
    };
  };

  const handleTapStartAtPlayhead = () => {
    const idx = Math.max(0, Math.min(editingLines.length - 1, tapLineNumber - 1));
    if (!editingLines[idx]) return;
    const next = [...editingLines];
    const target = next[idx];
    const prevEnd = idx > 0 ? Number(next[idx - 1].endSeconds) : 0;
    const newStart = Math.max(prevEnd, Number(audioCurrentTime.toFixed(2)));
    const newEnd = Math.max(newStart + 0.4, Number(target.endSeconds));
    next[idx] = rescaleWordsToWindow(target, newStart, Math.min(audioDuration || 9999, newEnd));
    onReplaceEditingLines(next);
    setNotice(`Line #${idx + 1} start captured at ${newStart.toFixed(2)}s.`);
  };

  const handleTapEndAtPlayhead = () => {
    const idx = Math.max(0, Math.min(editingLines.length - 1, tapLineNumber - 1));
    if (!editingLines[idx]) return;
    const next = [...editingLines];
    const target = next[idx];
    const maxEnd =
      idx + 1 < next.length
        ? Math.max(Number(target.startSeconds) + 0.15, Number(next[idx + 1].startSeconds))
        : audioDuration || 9999;
    const newEnd = Math.min(maxEnd, Math.max(Number(target.startSeconds) + 0.15, Number(audioCurrentTime.toFixed(2))));
    next[idx] = rescaleWordsToWindow(target, Number(target.startSeconds), newEnd);
    onReplaceEditingLines(next);
    const nextLineNum = Math.min(editingLines.length, idx + 2);
    setTapLineNumber(nextLineNum);
    setNotice(`Line #${idx + 1} end captured at ${newEnd.toFixed(2)}s (advanced cursor to Line #${nextLineNum}).`);
  };

  const handleApplyRangeShift = () => {
    const delta = parseFloat(shiftDeltaSec);
    if (!Number.isFinite(delta) || delta === 0 || editingLines.length === 0) return;
    const fromIdx = Math.max(0, Math.min(editingLines.length - 1, shiftFromLine - 1));
    const toIdx = Math.max(fromIdx, Math.min(editingLines.length - 1, shiftToLine - 1));
    const maxDur = draft?.masterTimeline?.durationSeconds || audioDuration || 9999;

    const next = [...editingLines];
    for (let i = fromIdx; i <= toIdx; i++) {
      const item = next[i];
      const minAllowed = i > 0 ? Number(next[i - 1].endSeconds) : 0;
      const dur = Math.max(0.15, Number(item.endSeconds) - Number(item.startSeconds));
      const newStart = Math.max(minAllowed, Math.min(maxDur - dur, Number(item.startSeconds) + delta));
      const newEnd = Math.min(maxDur, newStart + dur);
      next[i] = rescaleWordsToWindow(item, newStart, newEnd);
    }
    // Push subsequent lines gently if needed to preserve strict non-overlapping monotonicity
    for (let i = toIdx + 1; i < next.length; i++) {
      const prevEnd = Number(next[i - 1].endSeconds);
      if (Number(next[i].startSeconds) < prevEnd) {
        const dur = Math.max(0.12, Number(next[i].endSeconds) - Number(next[i].startSeconds));
        const ns = Math.min(maxDur - 0.12, prevEnd);
        next[i] = rescaleWordsToWindow(next[i], ns, Math.min(maxDur, ns + dur));
      }
    }
    onReplaceEditingLines(next);
    setNotice(
      `Shifted lines #${fromIdx + 1}–#${toIdx + 1} by ${delta > 0 ? '+' : ''}${delta.toFixed(2)}s while preserving monotonic non-overlapping cues.`
    );
  };

  const handleAutoRepairMissingWordTimings = () => {
    if (editingLines.length === 0) return;
    const next = editingLines.map((line) => {
      if (Array.isArray(line.words) && line.words.length > 0) return line;
      return rescaleWordsToWindow(line, Number(line.startSeconds || 0), Number(line.endSeconds || 0.5));
    });
    onReplaceEditingLines(next);
    setNotice('Populated monotonic word-level timestamps within reviewed line boundaries. Audition and click Save Timestamps.');
  };

  const lowConfCount = editingLines.filter(
    (l) => !l.isProductionDirection && (!Array.isArray(l.words) || !l.words.length || Number(l.confidence || 0) < 0.65)
  ).length;

  const partLyricsList = Object.values(draft?.variants || {})
    .filter((v: any) => v && v.sourceType === 'audio_upload' && (v.extractedLyrics || v.lyricsText))
    .map((v: any) => ({ label: v.label, text: v.extractedLyrics || v.lyricsText }));

  const vocalEditingLines = editingLines.filter((l) => !l.isProductionDirection && String(l.text || '').trim());
  const semanticValidCount = vocalEditingLines.filter((l) =>
    validateFourTrackSemanticAndPhoneticFidelity({
      sourceText: l.text,
      urduNastaliq: l.urduNastaliq,
      romanUrdu: l.romanUrdu,
      devanagariUrdu: l.devanagariUrdu,
      englishTranslation: l.englishTranslation,
    }).valid
  ).length;
  const trackHealth = {
    total: vocalEditingLines.length,
    urduPure: vocalEditingLines.filter((l) => validateUrduTrack(l.urduNastaliq).valid).length,
    romanPure: vocalEditingLines.filter((l) => validateRomanUrduTrack(l.romanUrdu).valid).length,
    devaPure: vocalEditingLines.filter((l) => validateDevanagariTrack(l.devanagariUrdu).valid).length,
    englishPure: vocalEditingLines.filter((l) => validateEnglishTrack(l.englishTranslation, l.romanUrdu).valid).length,
    semanticPure: semanticValidCount,
    detectedSource: detectLanguageAndScript(draft?.canonicalLyrics?.text || ''),
  };
  const allFourTracksPure =
    trackHealth.total > 0 &&
    trackHealth.urduPure === trackHealth.total &&
    trackHealth.romanPure === trackHealth.total &&
    trackHealth.devaPure === trackHealth.total &&
    trackHealth.englishPure === trackHealth.total &&
    trackHealth.semanticPure === trackHealth.total;
  const liveStructuralIntegrity = validateTimestampStructuralIntegrity({
    ...draft,
    masterTimeline: { ...(draft?.masterTimeline || {}), lines: editingLines },
  });
  const allFourSyncGatesPassed = Boolean(
    gates &&
      gates.anchorCoverage >= (gates.requiredAnchorCoverage ?? 0.55) &&
      gates.tokenCoverage >= (gates.requiredTokenCoverage ?? 0.3) &&
      gates.averageConfidence >= (gates.requiredAverageConfidence ?? 0.45) &&
      liveStructuralIntegrity.passed
  );

  const editorialApproval = evaluateMultilingualEditorialApproval({
    ...draft,
    masterTimeline: { ...(draft?.masterTimeline || {}), lines: editingLines },
  });

  const handleRenderProofFrames = async () => {
    setRenderingProofs(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/admin/pipeline/drafts/${encodeURIComponent(draftId)}/multilingual`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'render_proof_frames', maxFrames: 6, orientation: 'landscape' }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Failed to render FFmpeg proof frames');
      setNotice(`Rendered ${d.frames?.length || 0} actual 1920x1080 FFmpeg/libass proof frames in ${d.proofDir}.`);
      await onDraftUpdated();
    } catch (err: any) {
      setNotice(`Proof frame render failed: ${err.message}`);
    } finally {
      setRenderingProofs(false);
    }
  };

  const handleToggleEditorialApproval = async (approve: boolean) => {
    setApprovingPackage(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/admin/pipeline/drafts/${encodeURIComponent(draftId)}/multilingual`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: approve ? 'approve_package' : 'revoke_approval' }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Editorial approval request failed');
      setNotice(
        approve
          ? 'Human editorial sign-off recorded for the complete 4-language lyric package. Video rendering unlocked once sync is verified.'
          : 'Editorial approval revoked. Video rendering is locked until re-approved.'
      );
      await onDraftUpdated();
    } catch (err: any) {
      setNotice(`Editorial approval failed: ${err.message}`);
    } finally {
      setApprovingPackage(false);
    }
  };

  const handleHealMultilingualTracks = async () => {
    setHealingTracks(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/admin/pipeline/drafts/${encodeURIComponent(draftId)}/multilingual`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'generate', force: true }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Failed to regenerate 4 language tracks');
      setNotice('Regenerated & validated all 4 independent language tracks (Urdu Nastaliq, Roman Urdu, Urdu-Devanagari, Contextual English).');
      await onDraftUpdated();
    } catch (err: any) {
      setNotice(`Multilingual heal failed: ${err.message}`);
    } finally {
      setHealingTracks(false);
    }
  };

  return (
    <div className="rounded-xl border border-white/15 bg-black/40 p-3.5 space-y-3 text-xs">
      {/* Quality Gate Telemetry Strip (55% / 30% / 45% Sacred Safeguards) */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-bold text-white flex items-center gap-2">
          <span>Vocal Synchronization Quality Gates (4 Mandatory Gates)</span>
          {(gates || liveStructuralIntegrity.checkedLineCount > 0) && (
            <span
              data-testid="sync-four-gates-badge"
              className={`px-2 py-0.5 rounded font-mono text-[10px] border ${
                allFourSyncGatesPassed
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                  : 'bg-red-500/15 text-red-200 border-red-500/35'
              }`}
            >
              {allFourSyncGatesPassed ? 'ALL 4 GATES PASSED' : 'QUALITY GATE BLOCKED'}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowLyricsEditor((v) => !v)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-amber-500/35 bg-amber-500/10 hover:bg-amber-500/20 text-[11px] font-semibold text-amber-200"
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Canonical Lyrics Reconciliation</span>
            {showLyricsEditor ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
          </button>

          <button
            type="button"
            disabled={autoAligning || !hasMasterAudio || Boolean(assemblyBlockedReason)}
            title={
              assemblyBlockedReason ||
              'Invalidate stale alignment cache and run Urdu-aware cross-script vocal alignment (respects Hybrid locks)'
            }
            onClick={() => void onRunForceRealign({ forceRealign: true, forceTranscribe: false })}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-black text-[11px] font-bold disabled:opacity-50"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {autoAligning ? 'Aligning…' : 'Sync Unlocked / Hybrid Lyrics'}
          </button>
        </div>
      </div>

      {/* Four Mandatory Quality Gate Cards (Gates 01–03 Aggregate + Gate 04 Timestamp Structural Integrity) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
        {[
          {
            label: '01 · Direct Lyric Anchors',
            req: gates?.requiredAnchorCoverage ?? 0.55,
            val: gates?.anchorCoverage,
          },
          {
            label: '02 · Token Coverage',
            req: gates?.requiredTokenCoverage ?? 0.30,
            val: gates?.tokenCoverage,
          },
          {
            label: '03 · Alignment Confidence',
            req: gates?.requiredAverageConfidence ?? 0.45,
            val: gates?.averageConfidence,
          },
        ].map((g) => {
          const hasVal = typeof g.val === 'number';
          const ok = hasVal && (g.val as number) >= g.req;
          return (
            <div
              key={g.label}
              className={`rounded-lg border p-2.5 flex items-center justify-between ${
                !hasVal
                  ? 'border-white/10 bg-white/[0.02]'
                  : ok
                  ? 'border-emerald-500/30 bg-emerald-500/[0.06]'
                  : 'border-red-500/35 bg-red-500/[0.08]'
              }`}
            >
              <div>
                <div className="text-[10px] text-white/55">{g.label}</div>
                <div className="font-mono text-sm font-bold text-white">
                  {hasVal ? `${Math.round((g.val as number) * 100)}%` : '—'}
                  <span className="text-[10px] font-normal text-white/45 ml-1.5">
                    (req &ge; {Math.round(g.req * 100)}%)
                  </span>
                </div>
              </div>
              {hasVal &&
                (ok ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                ) : (
                  <XCircle className="w-4 h-4 text-red-400 shrink-0" />
                ))}
            </div>
          );
        })}

        {/* Gate 04: Timestamp Structural Integrity */}
        <div
          data-testid="gate-04-structural-integrity"
          className={`rounded-lg border p-2.5 flex items-center justify-between ${
            liveStructuralIntegrity.checkedLineCount === 0
              ? 'border-white/10 bg-white/[0.02]'
              : liveStructuralIntegrity.passed
              ? 'border-emerald-500/30 bg-emerald-500/[0.06]'
              : 'border-red-500/40 bg-red-500/[0.10]'
          }`}
        >
          <div className="min-w-0 pr-1">
            <div className="text-[10px] text-white/55">04 · Timestamp Structural Integrity</div>
            <div className="font-mono text-sm font-bold text-white">
              {liveStructuralIntegrity.checkedLineCount === 0
                ? '—'
                : liveStructuralIntegrity.passed
                ? `${liveStructuralIntegrity.validLineCount}/${liveStructuralIntegrity.checkedLineCount} valid`
                : `${liveStructuralIntegrity.invalidLineCount} invalid`}
            </div>
            {!liveStructuralIntegrity.passed && liveStructuralIntegrity.firstInvalidLineNumber && (
              <div className="text-[9.5px] font-mono text-red-300 truncate">
                First defect: Line #{liveStructuralIntegrity.firstInvalidLineNumber} (req 100%)
              </div>
            )}
          </div>
          {liveStructuralIntegrity.checkedLineCount > 0 &&
            (liveStructuralIntegrity.passed ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <XCircle className="w-4 h-4 text-red-400 shrink-0" />
            ))}
        </div>
      </div>

      {/* Detailed Gate 04 Defect Banner when aggregate gates passed but structural timestamps failed */}
      {liveStructuralIntegrity.checkedLineCount > 0 && !liveStructuralIntegrity.passed && (
        <div className="rounded-lg border border-red-500/40 bg-red-950/35 p-2.5 space-y-1 text-[11px] text-red-100">
          <div className="font-bold text-red-300 flex items-center gap-1.5">
            <XCircle className="w-3.5 h-3.5 shrink-0" />
            <span>
              Gate 04 Blocked Production: {liveStructuralIntegrity.invalidLineCount} of{' '}
              {liveStructuralIntegrity.checkedLineCount} vocal line(s) violate Timestamp Structural Integrity
              (first invalid: Line #{liveStructuralIntegrity.firstInvalidLineNumber}).
            </span>
          </div>
          <div className="text-red-200/85 font-mono text-[10px]">
            {liveStructuralIntegrity.defects[0]?.message}
          </div>
          <div className="text-[10.5px] text-white/75">
            Video rendering is safely blocked until either missing multi-part audio is imported &amp; assembled,
            unperformed lyrics are reconciled/cut, or invalid timestamps are corrected and verified.
          </div>
        </div>
      )}

      {/* Four Independent Language Tracks & Single Source of Lyrical Truth Strip */}
      {trackHealth.total > 0 && (
        <div className="rounded-lg border border-white/10 bg-white/[0.025] p-2.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Languages className="w-3.5 h-3.5 text-amber-300" />
              <span className="font-bold text-white text-[11px]">
                Four-Language Lyric Intelligence &amp; Script Purity
              </span>
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/5 border border-white/10 text-white/65 font-mono">
                Source: {trackHealth.detectedSource.language.toUpperCase()} / {trackHealth.detectedSource.script}
              </span>
              <span
                className={`text-[10px] px-1.5 py-0.5 rounded font-mono border ${
                  allFourTracksPure
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                    : 'bg-amber-500/15 text-amber-200 border-amber-500/35'
                }`}
              >
                {allFourTracksPure
                  ? `4/4 SEMANTIC & SCRIPT PURE (${trackHealth.semanticPure}/${trackHealth.total})`
                  : `FIDELITY DEFECTS (${trackHealth.semanticPure}/${trackHealth.total})`}
              </span>
              <span
                className={`text-[10px] px-1.5 py-0.5 rounded font-mono border ${
                  editorialApproval.approved
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                    : 'bg-red-500/15 text-red-200 border-red-500/35'
                }`}
              >
                {editorialApproval.approved ? 'EDITORIAL APPROVED' : 'EDITORIAL SIGN-OFF REQUIRED'}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={healingTracks}
                onClick={() => void handleHealMultilingualTracks()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-emerald-500/35 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200 text-[11px] font-semibold disabled:opacity-50"
              >
                <Languages className="w-3 h-3" />
                <span>{healingTracks ? 'Validating 4 Tracks…' : 'Heal & Validate 4 Tracks'}</span>
              </button>
              <button
                type="button"
                disabled={renderingProofs || !allFourTracksPure}
                onClick={() => void handleRenderProofFrames()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-cyan-500/35 bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-200 text-[11px] font-semibold disabled:opacity-50"
              >
                <span>{renderingProofs ? 'Rendering Proofs…' : 'Render FFmpeg Proof Frames'}</span>
              </button>
              {editorialApproval.approved ? (
                <button
                  type="button"
                  disabled={approvingPackage}
                  onClick={() => void handleToggleEditorialApproval(false)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-red-500/35 bg-red-500/15 hover:bg-red-500/25 text-red-200 text-[11px] font-semibold disabled:opacity-50"
                >
                  <span>Revoke Approval</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={approvingPackage || !allFourTracksPure}
                  onClick={() => void handleToggleEditorialApproval(true)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-black text-[11px] font-bold disabled:opacity-50"
                >
                  <span>{approvingPackage ? 'Approving…' : 'Approve 4-Language Package'}</span>
                </button>
              )}
            </div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-[10px]">
            {[
              { label: '01 Urdu (Arab · RTL)', ok: trackHealth.urduPure, total: trackHealth.total },
              { label: '02 Roman Urdu (Latn)', ok: trackHealth.romanPure, total: trackHealth.total },
              { label: '03 Devanagari (Deva)', ok: trackHealth.devaPure, total: trackHealth.total },
              { label: '04 English (Contextual)', ok: trackHealth.englishPure, total: trackHealth.total },
            ].map((t) => {
              const clean = t.ok === t.total;
              return (
                <div
                  key={t.label}
                  className={`rounded border px-2 py-1 flex items-center justify-between ${
                    clean
                      ? 'border-emerald-500/25 bg-emerald-500/[0.05] text-emerald-200'
                      : 'border-red-500/35 bg-red-500/[0.08] text-red-200'
                  }`}
                >
                  <span>{t.label}</span>
                  <span className="font-mono font-bold">
                    {t.ok}/{t.total}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Low-confidence cue filter pill */}
      {editingLines.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-white/65">
          <span>
            {lowConfCount > 0
              ? `${lowConfCount} of ${editingLines.length} cue(s) have <65% confidence or interpolated word timing.`
              : `All ${editingLines.length} vocal cues carry high-confidence word timestamps.`}
          </span>
          {lowConfCount > 0 && (
            <button
              type="button"
              onClick={() => onToggleLowConfidenceFilter(!lowConfidenceFilterOnly)}
              className={`px-2.5 py-0.5 rounded font-semibold border ${
                lowConfidenceFilterOnly
                  ? 'bg-amber-500 text-black border-amber-400'
                  : 'bg-amber-500/15 text-amber-200 border-amber-500/30 hover:bg-amber-500/25'
              }`}
            >
              {lowConfidenceFilterOnly ? `Showing ${lowConfCount} Flagged Cues (Show All)` : `Filter Flagged Cues (${lowConfCount})`}
            </button>
          )}
        </div>
      )}

      {/* Drawer 1: Canonical Lyrics Reconciliation */}
      {showLyricsEditor && (
        <div className="rounded-xl border border-amber-500/30 bg-black/60 p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-bold text-amber-300 text-xs">
                Canonical Lyrics Reconciliation (Roman Urdu / Urdu Nastaliq / Devanagari)
              </div>
              <p className="text-[11px] text-white/60">
                Ensure canonical lyrics match what is actually sung across all assembled parts (including repeated choruses or refrains). Our cross-script phonetic aligner matches Roman Urdu directly against Urdu Nastaliq &amp; Hindi vocals.
              </p>
            </div>
          </div>

          {gates?.asrTranscriptPreview && (
            <div className="rounded-lg border border-white/10 bg-white/[0.03] p-2.5 space-y-1">
              <div className="text-[10px] uppercase tracking-wider text-white/45 font-semibold">
                Recognized Vocal Transcript Preview ({gates.detectedLanguage?.toUpperCase() || 'UR'})
              </div>
              <p dir="auto" className="text-xs text-amber-100/85 leading-relaxed max-h-24 overflow-y-auto">
                {gates.asrTranscriptPreview}…
              </p>
            </div>
          )}

          {partLyricsList.length > 0 && (
            <details className="rounded-lg border border-white/10 bg-white/[0.02] p-2 text-[11px]">
              <summary className="cursor-pointer font-semibold text-white/75">
                View Imported Per-Part Suno Lyrics ({partLyricsList.length} recording{partLyricsList.length === 1 ? '' : 's'})
              </summary>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 mt-2">
                {partLyricsList.map((p, idx) => (
                  <div key={idx} className="rounded border border-white/10 bg-black/40 p-2 space-y-1">
                    <div className="font-bold text-amber-300">{p.label}</div>
                    <pre className="whitespace-pre-wrap text-[10px] text-white/70 max-h-40 overflow-y-auto font-sans">
                      {p.text}
                    </pre>
                  </div>
                ))}
              </div>
            </details>
          )}

          <textarea
            value={lyricsText}
            onChange={(e) => {
              setLyricsText(e.target.value);
              setLyricsDirty(true);
            }}
            rows={10}
            placeholder="Paste reconciled canonical lyrics spanning all assembled parts..."
            className="w-full rounded-xl border border-white/15 bg-black/50 p-3 text-xs text-white font-mono leading-relaxed focus:border-amber-400 focus:outline-none"
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-white/45 font-mono">
              {lyricsText.split(/\r?\n/).filter((l) => l.trim() && !/^\[.*\]$/.test(l.trim())).length} vocal lines
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={savingLyrics || !lyricsDirty}
                onClick={handleSaveCanonicalLyrics}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-black font-semibold text-xs disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                {savingLyrics ? 'Saving…' : 'Save Reconciled Lyrics'}
              </button>
              <button
                type="button"
                disabled={autoAligning || !hasMasterAudio || Boolean(assemblyBlockedReason)}
                onClick={() => void onRunForceRealign({ forceRealign: true, forceTranscribe: true })}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/20 bg-white/5 hover:bg-white/10 text-white text-xs disabled:opacity-50"
                title="Force full Whisper re-transcription from audio (use only if master audio changed)"
              >
                Full Re-Transcribe + Sync
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Legacy Drawer 2 retired in SC01 BUG-04 — Authoritative manual & Hybrid sync controls live in VocalOnsetInstrumentalPanel */}

      {notice && (
        <div role="status" className="rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-3 py-1.5 text-[11px] text-cyan-100">
          {notice}
        </div>
      )}
    </div>
  );
}
