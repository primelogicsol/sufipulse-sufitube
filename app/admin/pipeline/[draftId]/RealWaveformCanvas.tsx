'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  fetchStudioJsonDeduplicated,
  STANDARD_STUDIO_WAVEFORM_BUCKETS,
} from '@/lib/studio-client-fetch-cache';
import { formatTimecodeHhMmSsMmm } from '@/lib/studio-audio-cutter';
import { formatVocalOnsetClock } from '@/lib/vocal-onset-instrumental';
import type { InstrumentalIntervalRecord } from '@/server/types/pipeline-draft';

export interface DecodedWaveformPayload {
  sha256: string;
  durationSeconds: number;
  windowStartSeconds?: number;
  windowEndSeconds?: number;
  sampleRate: number;
  bitDepth: number;
  channels: number;
  peakDb: number;
  integratedRmsDb: number;
  clippedSampleCount: number;
  buckets: number;
  peaks: number[];
  rms: number[];
  vocalPresence?: number[];
}

export interface WaveformRegionOverlay {
  inSeconds: number;
  outSeconds: number;
  label?: string;
}

export interface WaveformRemovedSeamMarker {
  atSeconds: number;
  removedDurationSeconds: number;
  label?: string;
}

interface RealWaveformCanvasProps {
  draftId: string;
  target: 'master' | 'preview' | 'variant';
  variantId?: string;
  shaKey?: string;
  buckets?: number;
  height?: number;
  currentTimeSeconds?: number;
  durationOverride?: number;
  /** Visible time window for DAW zoom & horizontal scroll (`[viewStartSeconds, viewEndSeconds]`) */
  viewStartSeconds?: number;
  viewEndSeconds?: number;
  trimInSeconds?: number;
  trimOutSeconds?: number;
  /** Interactive selection `[selectionInSeconds, selectionOutSeconds]` for cutting */
  selectionInSeconds?: number | null;
  selectionOutSeconds?: number | null;
  /** Queued multi-region cut selections */
  queuedRegions?: WaveformRegionOverlay[];
  /** Markers showing where removed passages were spliced out */
  removedSeamMarkers?: WaveformRemovedSeamMarker[];
  fadeInSeconds?: number;
  fadeOutSeconds?: number;
  markersSeconds?: Array<{ atSeconds: number; label?: string }>;
  /** First verified vocal onset timestamp (draws emerald VOCAL ONSET pin & shaded intro) */
  firstVocalOnsetSeconds?: number | null;
  /** Recognized Instrumental Introduction, Bridges, Vocal Pauses & Ending intervals */
  instrumentalIntervals?: InstrumentalIntervalRecord[];
  /** Optional callback when administrator drags the First Vocal Onset pin directly on the waveform */
  onFirstVocalOnsetChange?: (seconds: number) => void;
  showTimeRuler?: boolean;
  showVocalBandLegend?: boolean;
  interactiveSelection?: boolean;
  onSeek?: (seconds: number) => void;
  onSelectionChange?: (inSeconds: number, outSeconds: number) => void;
  accentHex?: string;
}

export function RealWaveformCanvas({
  draftId,
  target,
  variantId,
  shaKey,
  buckets = 320,
  height = 56,
  currentTimeSeconds = 0,
  durationOverride,
  viewStartSeconds,
  viewEndSeconds,
  trimInSeconds,
  trimOutSeconds,
  selectionInSeconds,
  selectionOutSeconds,
  queuedRegions,
  removedSeamMarkers,
  fadeInSeconds = 0,
  fadeOutSeconds = 0,
  markersSeconds,
  firstVocalOnsetSeconds,
  instrumentalIntervals,
  onFirstVocalOnsetChange,
  showTimeRuler = false,
  showVocalBandLegend = false,
  interactiveSelection = false,
  onSeek,
  onSelectionChange,
  accentHex = '#F59E0B',
}: RealWaveformCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [waveform, setWaveform] = useState<DecodedWaveformPayload | null>(null);
  const [loading, setLoading] = useState(false);

  // Pointer drag state for click-to-seek, drag-to-select, live IN/OUT boundary handles, and Vocal Onset pin drag
  const dragStateRef = useRef<{
    mode: 'none' | 'create_selection' | 'drag_in' | 'drag_out' | 'drag_vocal_onset';
    anchorSec: number;
    movedPx: number;
    startX: number;
  }>({ mode: 'none', anchorSec: 0, movedPx: 0, startX: 0 });

  // Debounce zoomed window fetches smoothly while panning/zooming
  const hasZoomWindow =
    typeof viewStartSeconds === 'number' &&
    typeof viewEndSeconds === 'number' &&
    viewEndSeconds > viewStartSeconds + 0.1;

  useEffect(() => {
    if (!draftId) return;
    if (target === 'variant' && !variantId) return;
    let cancelled = false;
    setLoading(true);

    const timer = setTimeout(
      () => {
        // SC01 BUG-06 + SC10: Standardize full-track overview onto 360 buckets so concurrent panels share 1 decode!
        const effectiveBuckets = hasZoomWindow ? buckets : STANDARD_STUDIO_WAVEFORM_BUCKETS;
        const qs = new URLSearchParams({
          target,
          buckets: String(effectiveBuckets),
        });
        if (variantId) qs.set('variantId', variantId);
        if (shaKey) qs.set('sha', shaKey.slice(0, 16));
        if (hasZoomWindow) {
          qs.set('start', Number(viewStartSeconds).toFixed(3));
          qs.set('end', Number(viewEndSeconds).toFixed(3));
        }

        fetchStudioJsonDeduplicated<DecodedWaveformPayload>(
          `/api/admin/pipeline/drafts/${encodeURIComponent(draftId)}/waveform?${qs.toString()}`,
          { ttlMs: hasZoomWindow ? 5_000 : 120_000 }
        )
          .then((data) => {
            if (!cancelled && data && Array.isArray(data.peaks)) {
              setWaveform(data);
            }
          })
          .catch(() => {})
          .finally(() => {
            if (!cancelled) setLoading(false);
          });
      },
      hasZoomWindow ? 70 : 0
    );

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [draftId, target, variantId, shaKey, buckets, hasZoomWindow, viewStartSeconds, viewEndSeconds]);

  const getVisibleWindow = useCallback(() => {
    const fullDur = Math.max(0.05, durationOverride || waveform?.durationSeconds || 1);
    const vStart =
      hasZoomWindow && typeof viewStartSeconds === 'number'
        ? Math.max(0, Math.min(fullDur - 0.05, viewStartSeconds))
        : waveform?.windowStartSeconds ?? 0;
    const vEnd =
      hasZoomWindow && typeof viewEndSeconds === 'number'
        ? Math.max(vStart + 0.05, Math.min(fullDur, viewEndSeconds))
        : waveform?.windowEndSeconds && waveform.windowEndSeconds > vStart
        ? Math.min(fullDur, waveform.windowEndSeconds)
        : fullDur;
    return { fullDur, vStart, vEnd, span: Math.max(0.05, vEnd - vStart) };
  }, [durationOverride, waveform, hasZoomWindow, viewStartSeconds, viewEndSeconds]);

  const clientXToSeconds = useCallback(
    (clientX: number): number => {
      const canvas = canvasRef.current;
      if (!canvas) return 0;
      const rect = canvas.getBoundingClientRect();
      const frac = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
      const { vStart, span } = getVisibleWindow();
      return Number((vStart + frac * span).toFixed(3));
    },
    [getVisibleWindow]
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !waveform) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(200, Math.floor(rect.width || 640));
    const h = height;
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.clearRect(0, 0, w, h);

    const { fullDur, vStart, vEnd, span } = getVisibleWindow();
    const secToX = (sec: number) => ((sec - vStart) / span) * w;

    const rulerH = showTimeRuler ? 18 : 0;
    const waveTop = rulerH;
    const waveH = Math.max(28, h - rulerH);
    const midY = waveTop + waveH / 2;

    // 1. Optional HH:MM:SS.mmm Time Ruler
    if (showTimeRuler) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.04)';
      ctx.fillRect(0, 0, w, rulerH);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, rulerH - 0.5);
      ctx.lineTo(w, rulerH - 0.5);
      ctx.stroke();

      const approxTicks = Math.max(4, Math.min(10, Math.floor(w / 110)));
      const rawStep = span / approxTicks;
      const niceSteps = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120];
      const step = niceSteps.find((s) => s >= rawStep) || Math.ceil(rawStep / 60) * 60;
      const firstTick = Math.ceil(vStart / step) * step;

      ctx.fillStyle = 'rgba(255, 255, 255, 0.58)';
      ctx.font = '9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
      for (let t = firstTick; t <= vEnd + 1e-6; t += step) {
        const tx = secToX(t);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
        ctx.beginPath();
        ctx.moveTo(tx, rulerH - 5);
        ctx.lineTo(tx, rulerH);
        ctx.stroke();
        const lbl = formatTimecodeHhMmSsMmm(t, fullDur >= 3600);
        if (tx + 56 < w) {
          ctx.fillText(lbl, tx + 3, 11);
        }
      }
    }

    const inSec = typeof trimInSeconds === 'number' ? Math.max(0, trimInSeconds) : 0;
    const outSec =
      typeof trimOutSeconds === 'number' && trimOutSeconds > inSec
        ? Math.min(fullDur, trimOutSeconds)
        : fullDur;

    const hasSel =
      typeof selectionInSeconds === 'number' &&
      typeof selectionOutSeconds === 'number' &&
      Math.abs(selectionOutSeconds - selectionInSeconds) >= 0.005;
    const selStart = hasSel ? Math.min(selectionInSeconds!, selectionOutSeconds!) : -1;
    const selEnd = hasSel ? Math.max(selectionInSeconds!, selectionOutSeconds!) : -1;

    // 2. Dimmed trimmed-out margin zones
    const inX = secToX(inSec);
    const outX = secToX(outSec);
    if (inSec > vStart + 0.01) {
      ctx.fillStyle = 'rgba(0, 0, 0, 0.58)';
      ctx.fillRect(0, waveTop, Math.max(0, Math.min(w, inX)), waveH);
    }
    if (outSec < vEnd - 0.01) {
      const startDim = Math.max(0, Math.min(w, outX));
      ctx.fillStyle = 'rgba(0, 0, 0, 0.58)';
      ctx.fillRect(startDim, waveTop, w - startDim, waveH);
    }

    // 3. Queued Multi-Region Cut Overlays
    if (Array.isArray(queuedRegions)) {
      for (const qr of queuedRegions) {
        const q0 = Math.max(0, Math.min(w, secToX(Math.min(qr.inSeconds, qr.outSeconds))));
        const q1 = Math.max(0, Math.min(w, secToX(Math.max(qr.inSeconds, qr.outSeconds))));
        if (q1 > q0 + 1) {
          ctx.fillStyle = 'rgba(239, 68, 68, 0.18)';
          ctx.fillRect(q0, waveTop, q1 - q0, waveH);
          ctx.strokeStyle = 'rgba(248, 113, 113, 0.75)';
          ctx.setLineDash([4, 2]);
          ctx.strokeRect(q0, waveTop + 0.5, q1 - q0, waveH - 1);
          ctx.setLineDash([]);
        }
      }
    }

    // 4. Active Selected Region Highlight Background
    if (hasSel) {
      const sx0 = Math.max(0, Math.min(w, secToX(selStart)));
      const sx1 = Math.max(0, Math.min(w, secToX(selEnd)));
      if (sx1 > sx0) {
        ctx.fillStyle = 'rgba(244, 63, 94, 0.22)';
        ctx.fillRect(sx0, waveTop, sx1 - sx0, waveH);
      }
    }

    // 5. Center zero-crossing reference line
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(w, midY);
    ctx.stroke();

    // 6. Draw real decoded PCM peak + RMS + Vocal/Instrumental waveform bars
    const peaks = waveform.peaks;
    const rms = waveform.rms;
    const vocalArr = waveform.vocalPresence || [];
    const n = peaks.length;
    const wfWinStart = waveform.windowStartSeconds ?? 0;
    const wfWinEnd =
      waveform.windowEndSeconds && waveform.windowEndSeconds > wfWinStart
        ? waveform.windowEndSeconds
        : waveform.durationSeconds || fullDur;
    const wfSpan = Math.max(0.05, wfWinEnd - wfWinStart);
    const playX = secToX(currentTimeSeconds);

    for (let i = 0; i < n; i++) {
      const bStartSec = wfWinStart + (i / n) * wfSpan;
      const bEndSec = wfWinStart + ((i + 1) / n) * wfSpan;
      if (bEndSec < vStart || bStartSec > vEnd) continue;

      const tSec = 0.5 * (bStartSec + bEndSec);
      const x0 = Math.max(0, secToX(bStartSec));
      const x1 = Math.min(w, secToX(bEndSec));
      const barW = Math.max(1, x1 - x0 - 0.5);

      const inTrim = tSec >= inSec && tSec <= outSec;
      const inSelected = hasSel && tSec >= selStart && tSec <= selEnd;
      const isPlayed = x0 <= playX && currentTimeSeconds > 0.01;
      const vocalScore = vocalArr[i] ?? 0;
      const isVocalPassage = vocalScore >= 0.36;

      const pk = Math.max(0.018, Math.min(1, peaks[i] || 0));
      const rm = Math.max(0.009, Math.min(pk, rms[i] || 0));

      const pkHalf = pk * (waveH / 2 - 4);
      const rmHalf = rm * (waveH / 2 - 4);

      // Peak outer bar: distinct colors for trimmed-out vs selected-to-cut vs vocal-retained vs instrumental-retained
      if (!inTrim) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.13)';
      } else if (inSelected) {
        ctx.fillStyle = '#FB7185'; // Rose highlight for selected cut region
      } else if (isPlayed) {
        ctx.fillStyle = accentHex;
      } else if (showVocalBandLegend && isVocalPassage) {
        ctx.fillStyle = 'rgba(52, 211, 153, 0.62)'; // Emerald-teal for vocal passages
      } else {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.36)'; // Cool slate-white for instrumental passages
      }
      ctx.fillRect(x0, midY - pkHalf, barW, pkHalf * 2);

      // RMS inner energy core
      if (!inTrim) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
      } else if (inSelected) {
        ctx.fillStyle = '#FFE4E6';
      } else if (isPlayed) {
        ctx.fillStyle = '#FDE68A';
      } else if (showVocalBandLegend && isVocalPassage) {
        ctx.fillStyle = 'rgba(16, 185, 129, 0.85)';
      } else {
        ctx.fillStyle = 'rgba(245, 158, 11, 0.52)';
      }
      ctx.fillRect(x0, midY - rmHalf, barW, rmHalf * 2);
    }

    // 7. Trim boundary lines
    if (typeof trimInSeconds === 'number' || typeof trimOutSeconds === 'number') {
      ctx.strokeStyle = '#10B981';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      if (inX >= 0 && inX <= w) {
        ctx.moveTo(inX, waveTop);
        ctx.lineTo(inX, h);
      }
      if (outX >= 0 && outX <= w) {
        ctx.moveTo(outX, waveTop);
        ctx.lineTo(outX, h);
      }
      ctx.stroke();
    }

    // 8. Fade-in / Fade-out slope curves
    if (fadeInSeconds > 0.02) {
      const fiW = (fadeInSeconds / span) * w;
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(inX, h - 2);
      ctx.quadraticCurveTo(inX + fiW * 0.45, waveTop + waveH * 0.25, inX + fiW, waveTop + 3);
      ctx.stroke();
    }
    if (fadeOutSeconds > 0.02) {
      const foW = (fadeOutSeconds / span) * w;
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(outX - foW, waveTop + 3);
      ctx.quadraticCurveTo(outX - foW * 0.45, waveTop + waveH * 0.25, outX, h - 2);
      ctx.stroke();
    }

    // 9. Removed Audio Seam Indicators (purple splice triangles)
    if (Array.isArray(removedSeamMarkers)) {
      for (const rm of removedSeamMarkers) {
        const rx = secToX(rm.atSeconds);
        if (rx < -4 || rx > w + 4) continue;
        ctx.strokeStyle = 'rgba(192, 132, 252, 0.9)';
        ctx.setLineDash([2, 2]);
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(rx, waveTop);
        ctx.lineTo(rx, h);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = '#C084FC';
        ctx.beginPath();
        ctx.moveTo(rx - 5, waveTop);
        ctx.lineTo(rx + 5, waveTop);
        ctx.lineTo(rx, waveTop + 7);
        ctx.closePath();
        ctx.fill();
      }
    }

    // 10. Transition markers
    if (Array.isArray(markersSeconds)) {
      for (const m of markersSeconds) {
        const mx = secToX(m.atSeconds);
        if (mx < 0 || mx > w) continue;
        ctx.strokeStyle = 'rgba(34, 211, 238, 0.85)';
        ctx.setLineDash([3, 2]);
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(mx, waveTop);
        ctx.lineTo(mx, h);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // 10b. Recognized Instrumental Intervals (Intro / Bridges / Ending) & First Vocal Onset Pin
    if (Array.isArray(instrumentalIntervals)) {
      for (const iv of instrumentalIntervals) {
        const ix0 = Math.max(0, Math.min(w, secToX(iv.startSeconds)));
        const ix1 = Math.max(0, Math.min(w, secToX(iv.endSeconds)));
        if (ix1 > ix0 + 2) {
          ctx.fillStyle =
            iv.kind === 'introduction'
              ? 'rgba(99, 102, 241, 0.16)'
              : iv.kind === 'bridge'
              ? 'rgba(56, 189, 248, 0.13)'
              : iv.kind === 'ending'
              ? 'rgba(168, 85, 247, 0.14)'
              : 'rgba(255, 255, 255, 0.06)';
          ctx.fillRect(ix0, waveTop, ix1 - ix0, waveH);
          if (ix1 - ix0 >= 44) {
            ctx.fillStyle = 'rgba(199, 210, 254, 0.85)';
            ctx.font = 'bold 8.5px ui-monospace, SFMono-Regular, Menlo, monospace';
            const tag =
              iv.kind === 'introduction'
                ? 'INTRO'
                : iv.kind === 'bridge'
                ? 'BRIDGE'
                : iv.kind === 'ending'
                ? 'OUTRO'
                : 'PAUSE';
            ctx.fillText(tag, ix0 + 4, waveTop + waveH - 4);
          }
        }
      }
    }

    if (typeof firstVocalOnsetSeconds === 'number' && firstVocalOnsetSeconds > 0.05) {
      const vx = secToX(firstVocalOnsetSeconds);
      if (vx >= -6 && vx <= w + 6) {
        ctx.strokeStyle = '#10B981';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(vx, waveTop);
        ctx.lineTo(vx, h);
        ctx.stroke();

        const badgeLabel = `VOCAL ${formatVocalOnsetClock(firstVocalOnsetSeconds)}`;
        const badgeW = 76;
        const badgeH = 13;
        const bx = Math.max(0, Math.min(w - badgeW, vx + 2));
        ctx.fillStyle = '#059669';
        ctx.fillRect(bx, waveTop + 2, badgeW, badgeH);
        ctx.fillStyle = '#FFFFFF';
        ctx.font = 'bold 8.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillText(badgeLabel, bx + 4, waveTop + 11.5);
      }
    }

    // 11. Interactive Selection IN & OUT Draggable Boundary Handles
    if (hasSel) {
      const sx0 = secToX(selStart);
      const sx1 = secToX(selEnd);

      const drawHandle = (x: number, label: 'IN' | 'OUT', alignRight: boolean) => {
        if (x < -10 || x > w + 10) return;
        ctx.strokeStyle = '#F43F5E';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x, waveTop);
        ctx.lineTo(x, h);
        ctx.stroke();

        // Grip tab
        const tabW = 24;
        const tabH = 14;
        const tx = alignRight ? x - tabW : x;
        ctx.fillStyle = '#E11D48';
        ctx.fillRect(tx, waveTop + 2, tabW, tabH);
        ctx.fillStyle = '#FFFFFF';
        ctx.font = 'bold 9px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillText(label, tx + 4, waveTop + 12);
      };

      drawHandle(sx0, 'IN', false);
      drawHandle(sx1, 'OUT', true);
    }

    // 12. Live Playhead
    if (currentTimeSeconds >= vStart && currentTimeSeconds <= vEnd) {
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(playX, 0);
      ctx.lineTo(playX, h);
      ctx.stroke();

      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.moveTo(playX - 4, waveTop);
      ctx.lineTo(playX + 4, waveTop);
      ctx.lineTo(playX, waveTop + 6);
      ctx.closePath();
      ctx.fill();
    }
  }, [
    waveform,
    height,
    currentTimeSeconds,
    getVisibleWindow,
    trimInSeconds,
    trimOutSeconds,
    selectionInSeconds,
    selectionOutSeconds,
    queuedRegions,
    removedSeamMarkers,
    fadeInSeconds,
    fadeOutSeconds,
    markersSeconds,
    firstVocalOnsetSeconds,
    instrumentalIntervals,
    showTimeRuler,
    showVocalBandLegend,
    accentHex,
  ]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!waveform || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const rect = canvas.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const { vStart, span } = getVisibleWindow();
    const secToX = (sec: number) => ((sec - vStart) / span) * rect.width;

    // Allow dragging the First Vocal Onset pin directly on the waveform when callback is wired!
    if (
      onFirstVocalOnsetChange &&
      typeof firstVocalOnsetSeconds === 'number' &&
      firstVocalOnsetSeconds > 0.05 &&
      Math.abs(clickX - secToX(firstVocalOnsetSeconds)) <= 10
    ) {
      canvas.setPointerCapture(e.pointerId);
      dragStateRef.current = {
        mode: 'drag_vocal_onset',
        anchorSec: firstVocalOnsetSeconds,
        movedPx: 0,
        startX: e.clientX,
      };
      return;
    }

    if (!interactiveSelection || !onSelectionChange) {
      if (onSeek) onSeek(clientXToSeconds(e.clientX));
      return;
    }

    canvas.setPointerCapture(e.pointerId);

    const hasSel =
      typeof selectionInSeconds === 'number' &&
      typeof selectionOutSeconds === 'number' &&
      Math.abs(selectionOutSeconds - selectionInSeconds) >= 0.005;

    if (hasSel) {
      const selIn = Math.min(selectionInSeconds!, selectionOutSeconds!);
      const selOut = Math.max(selectionInSeconds!, selectionOutSeconds!);
      const inX = secToX(selIn);
      const outX = secToX(selOut);

      // Hit-test IN or OUT handle within 11px for effortless live boundary adjustment without interrupting audio!
      if (Math.abs(clickX - inX) <= 11) {
        dragStateRef.current = { mode: 'drag_in', anchorSec: selOut, movedPx: 0, startX: e.clientX };
        return;
      }
      if (Math.abs(clickX - outX) <= 11) {
        dragStateRef.current = { mode: 'drag_out', anchorSec: selIn, movedPx: 0, startX: e.clientX };
        return;
      }
    }

    const anchor = clientXToSeconds(e.clientX);
    dragStateRef.current = {
      mode: 'create_selection',
      anchorSec: anchor,
      movedPx: 0,
      startX: e.clientX,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const st = dragStateRef.current;
    if (st.mode === 'none') return;
    const moved = Math.abs(e.clientX - st.startX);
    st.movedPx = Math.max(st.movedPx, moved);
    const curSec = clientXToSeconds(e.clientX);

    if (st.mode === 'drag_vocal_onset') {
      if (onFirstVocalOnsetChange && st.movedPx >= 3) {
        onFirstVocalOnsetChange(Number(Math.max(0, curSec).toFixed(2)));
      }
      return;
    }
    if (!onSelectionChange) return;

    if (st.mode === 'drag_in') {
      const nextIn = Math.min(curSec, st.anchorSec - 0.02);
      onSelectionChange(Number(Math.max(0, nextIn).toFixed(3)), Number(st.anchorSec.toFixed(3)));
    } else if (st.mode === 'drag_out') {
      const nextOut = Math.max(curSec, st.anchorSec + 0.02);
      onSelectionChange(Number(st.anchorSec.toFixed(3)), Number(nextOut.toFixed(3)));
    } else if (st.mode === 'create_selection' && st.movedPx >= 5) {
      const lo = Math.min(st.anchorSec, curSec);
      const hi = Math.max(st.anchorSec, curSec);
      if (hi - lo >= 0.02) {
        onSelectionChange(Number(lo.toFixed(3)), Number(hi.toFixed(3)));
      }
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const st = dragStateRef.current;
    if (canvasRef.current && canvasRef.current.hasPointerCapture(e.pointerId)) {
      try {
        canvasRef.current.releasePointerCapture(e.pointerId);
      } catch {}
    }
    // Single click without drag -> move playhead immediately!
    if (st.mode === 'create_selection' && st.movedPx < 5 && onSeek) {
      onSeek(clientXToSeconds(e.clientX));
    }
    dragStateRef.current = { mode: 'none', anchorSec: 0, movedPx: 0, startX: 0 };
  };

  if (!waveform) {
    return (
      <div
        style={{ height }}
        className="w-full rounded-lg border border-white/10 bg-black/40 flex items-center justify-center text-[10px] font-mono text-white/40"
      >
        {loading ? 'Decoding real PCM waveform…' : 'Real PCM waveform unavailable'}
      </div>
    );
  }

  return (
    <div className="space-y-1">
      <canvas
        ref={canvasRef}
        data-testid={`real-waveform-canvas-${target}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        style={{ height, touchAction: 'none' }}
        className={`w-full rounded-lg border border-white/15 bg-black/60 block select-none ${
          interactiveSelection ? 'cursor-crosshair' : onSeek ? 'cursor-pointer' : ''
        }`}
      />
      <div className="flex flex-wrap items-center justify-between gap-2 text-[9.5px] font-mono text-white/45 px-0.5">
        <div className="flex flex-wrap items-center gap-3">
          <span>
            Decoded PCM • {waveform.sampleRate}Hz / {waveform.bitDepth}-bit / {waveform.channels}ch
          </span>
          {showVocalBandLegend && (
            <span className="inline-flex items-center gap-2">
              <span className="inline-flex items-center gap-1 text-emerald-300">
                <span className="w-2 h-2 rounded-sm bg-emerald-400 inline-block" /> Vocal
              </span>
              <span className="inline-flex items-center gap-1 text-amber-200/80">
                <span className="w-2 h-2 rounded-sm bg-amber-400/70 inline-block" /> Instrumental
              </span>
              <span className="inline-flex items-center gap-1 text-rose-300">
                <span className="w-2 h-2 rounded-sm bg-rose-500 inline-block" /> Selected Cut
              </span>
              <span className="inline-flex items-center gap-1 text-purple-300">
                <span className="w-2 h-2 rounded-sm bg-purple-400 inline-block" /> Removed Splice
              </span>
            </span>
          )}
        </div>
        <span>
          Peak {waveform.peakDb} dBFS • RMS {waveform.integratedRmsDb} dBFS
          {waveform.clippedSampleCount > 0 ? ` • ⚠ ${waveform.clippedSampleCount} clipped` : ''}
        </span>
      </div>
    </div>
  );
}
