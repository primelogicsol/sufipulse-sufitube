/**
 * lib/vocal-onset-instrumental.ts
 *
 * SufiPulse Studio — Permanent Vocal Synchronization Control, Manual Intervention &
 * Instrumental Recognition Algebra (`Automatic` | `Manual` | `Hybrid` — Recommended Default).
 *
 * Pure TypeScript (zero Node `fs` imports) consumed identically by:
 *  - Cockpit Waveform Scrubber Controls (`WaveformSyncControlBar.tsx`, `VocalOnsetInstrumentalPanel.tsx`)
 *  - Caption & Subtitle Compilers (`progressive-caption-engine.ts`, `subtitle-generator.ts`)
 *  - Server Alignment & Acoustic Recognition Services (`vocal-onset-instrumental-intelligence.ts`, `auto-align-runner.ts`)
 *
 * Fundamental Principle:
 *  Automation assists artistic judgment — it NEVER overwrites locked manual decisions without explicit permission.
 */

import type {
  InstrumentalIntervalRecord,
  ReconciledLine,
  ReconciledMasterTimeline,
  ReconciledWord,
  VocalOnsetAndInstrumentalConfig,
  VocalSyncOperatingMode,
} from '@/server/types/pipeline-draft';

export function resolveVocalSyncOperatingMode(
  cfg?: VocalOnsetAndInstrumentalConfig | null
): VocalSyncOperatingMode {
  if (cfg?.operatingMode === 'automatic' || cfg?.operatingMode === 'manual' || cfg?.operatingMode === 'hybrid') {
    return cfg.operatingMode;
  }
  return 'hybrid'; // Hybrid is the permanent recommended default
}

/** Format seconds into `MM:SS.ss` (or `HH:MM:SS.ss` if >= 1 hour), e.g. `15.48` -> `"00:15.48"`. */
export function formatVocalOnsetClock(seconds: number): string {
  const clamped = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalCs = Math.round(clamped * 100);
  const cs = totalCs % 100;
  const totalSec = Math.floor(totalCs / 100);
  const ss = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const mm = totalMin % 60;
  const hh = Math.floor(totalMin / 60);
  if (hh > 0) {
    return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(
      2,
      '0'
    )}.${String(cs).padStart(2, '0')}`;
  }
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}.${String(cs).padStart(
    2,
    '0'
  )}`;
}

/** Parse signed or unsigned `"15.48"`, `"-0.35"`, `"00:15.48"`, `"-00:01.20"`, or `"00:00:15.480"` into seconds. */
export function parseVocalOnsetInput(
  raw: string | number | null | undefined,
  opts?: { allowNegative?: boolean }
): number | null {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return null;
    if (!opts?.allowNegative && raw < 0) return null;
    return Number(raw.toFixed(3));
  }
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return null;

  const isNeg = trimmed.startsWith('-');
  if (isNeg && !opts?.allowNegative) return null;
  const str = trimmed.replace(/^[+-]/, '').trim();
  if (!str) return null;
  const sign = isNeg ? -1 : 1;

  if (/^\d+(?:\.\d+)?$/.test(str)) {
    const val = Number(str);
    return Number.isFinite(val) ? Number((sign * val).toFixed(3)) : null;
  }

  const parts = str.split(':').map((p) => p.trim());
  if (parts.length === 2) {
    const mm = Number(parts[0]);
    const ss = Number(parts[1]);
    if (!Number.isInteger(mm) || mm < 0 || !Number.isFinite(ss) || ss < 0 || ss >= 60) return null;
    return Number((sign * (mm * 60 + ss)).toFixed(3));
  }
  if (parts.length === 3) {
    const hh = Number(parts[0]);
    const mm = Number(parts[1]);
    const ss = Number(parts[2]);
    if (
      !Number.isInteger(hh) ||
      hh < 0 ||
      !Number.isInteger(mm) ||
      mm < 0 ||
      mm >= 60 ||
      !Number.isFinite(ss) ||
      ss < 0 ||
      ss >= 60
    ) {
      return null;
    }
    return Number((sign * (hh * 3600 + mm * 60 + ss)).toFixed(3));
  }
  return null;
}

/**
 * Determines whether a lyric line's word timings are genuinely verified for golden Roman Urdu
 * word-by-word highlighting (`#FFC83D`).
 */
export function isLineVerifiedForGoldWordHighlighting(entry: {
  alignmentMode?: string;
  confidence?: number;
  manualTimingLocked?: boolean;
  startSeconds?: number;
  endSeconds?: number;
  words?: Array<{ text: string; startSeconds: number; endSeconds: number; manualTimingLocked?: boolean }>;
}): boolean {
  const words = Array.isArray(entry.words) ? entry.words : [];
  if (words.length === 0) return false;

  if (entry.manualTimingLocked || words.some((w) => w.manualTimingLocked)) {
    return true;
  }

  const mode = String(entry.alignmentMode || '').trim();
  const conf = typeof entry.confidence === 'number' ? entry.confidence : undefined;

  if (
    mode === 'asr_anchor' ||
    mode === 'acoustic_onset_verified' ||
    mode === 'admin_verified_onset' ||
    mode === 'manual'
  ) {
    return true;
  }

  if (mode === 'interpolated_between_anchors' && (conf === undefined || conf <= 0.05)) {
    return false;
  }

  if (conf !== undefined && conf === 0 && mode !== '') {
    return false;
  }

  const span = Number(entry.endSeconds || 0) - Number(entry.startSeconds || 0);
  if ((conf === undefined || conf <= 0.05) && words.length >= 2 && span / words.length > 3.2) {
    return false;
  }

  return true;
}

/**
 * Derives automatic Instrumental Introduction, Instrumental Bridges, Vocal Pauses, and Instrumental Ending
 * while preserving all locked manual overrides (`lockedFirstVocalOnset`, `lockedLastVocalEnd`, `admin_override` regions).
 */
export function buildInstrumentalMapFromTimeline(params: {
  lines: Array<{
    startSeconds: number;
    endSeconds: number;
    alignmentMode?: string;
    confidence?: number;
    manualTimingLocked?: boolean;
    isProductionDirection?: boolean;
    text?: string;
  }>;
  durationSeconds: number;
  existingConfig?: VocalOnsetAndInstrumentalConfig | null;
  acousticFirstVocalOnsetSeconds?: number | null;
  acousticLastVocalEndSeconds?: number | null;
}): VocalOnsetAndInstrumentalConfig {
  const duration = Math.max(0, Number(params.durationSeconds || 0));
  const vocalLines = (params.lines || []).filter(
    (l) => !l.isProductionDirection && String(l.text || '').trim().length > 0 && l.endSeconds > l.startSeconds
  );

  const existing = params.existingConfig;
  const operatingMode = resolveVocalSyncOperatingMode(existing);
  const isLockedOnset =
    Boolean(existing) &&
    (existing!.lockedFirstVocalOnset === true ||
      operatingMode === 'manual' ||
      existing!.firstVocalOnsetSource === 'admin_playhead' ||
      existing!.firstVocalOnsetSource === 'admin_waveform' ||
      existing!.firstVocalOnsetSource === 'admin_manual');

  let firstOnset = 0;
  let onsetSource: VocalOnsetAndInstrumentalConfig['firstVocalOnsetSource'] = 'auto_detected';

  if (isLockedOnset && existing) {
    firstOnset = Number(existing.firstVocalOnsetSeconds.toFixed(3));
    onsetSource = existing.firstVocalOnsetSource;
  } else if (
    typeof params.acousticFirstVocalOnsetSeconds === 'number' &&
    params.acousticFirstVocalOnsetSeconds >= 0
  ) {
    firstOnset = Number(params.acousticFirstVocalOnsetSeconds.toFixed(3));
  } else if (existing && typeof existing.firstVocalOnsetSeconds === 'number') {
    firstOnset = Number(existing.firstVocalOnsetSeconds.toFixed(3));
    onsetSource = existing.firstVocalOnsetSource || 'auto_detected';
  } else if (vocalLines.length > 0) {
    const firstLine = vocalLines[0];
    if (isLineVerifiedForGoldWordHighlighting(firstLine as any)) {
      firstOnset = Number(Math.max(0, firstLine.startSeconds).toFixed(3));
    } else {
      const firstAnchored = vocalLines.find((l) => isLineVerifiedForGoldWordHighlighting(l as any));
      if (firstAnchored) {
        const unanchoredBefore = vocalLines.filter((l) => l.endSeconds <= firstAnchored.startSeconds + 0.05);
        const estWords = unanchoredBefore.reduce(
          (s, l) => s + Math.max(1, String(l.text || '').trim().split(/\s+/).filter(Boolean).length),
          0
        );
        const naturalSpan = Math.min(4.0, Math.max(1.1, estWords * 0.52));
        firstOnset = Number(Math.max(0, firstAnchored.startSeconds - naturalSpan).toFixed(3));
      } else {
        firstOnset = Number(Math.max(0, firstLine.startSeconds).toFixed(3));
      }
    }
  }

  const isLockedLastEnd =
    Boolean(existing) &&
    typeof existing!.lastVocalEndSeconds === 'number' &&
    (existing!.lockedLastVocalEnd === true || operatingMode === 'manual');

  const validInBoundsLines = vocalLines.filter((l) => l.startSeconds < duration - 0.05);
  const autoLastEnd =
    validInBoundsLines.length > 0
      ? Math.min(duration, validInBoundsLines[validInBoundsLines.length - 1].endSeconds)
      : duration;

  const lastVocalEnd = isLockedLastEnd
    ? Number(Math.min(duration || existing!.lastVocalEndSeconds!, existing!.lastVocalEndSeconds!).toFixed(3))
    : Number(
        (typeof params.acousticLastVocalEndSeconds === 'number' &&
        params.acousticLastVocalEndSeconds >= autoLastEnd - 1.0
          ? Math.min(duration, params.acousticLastVocalEndSeconds)
          : autoLastEnd
        ).toFixed(3)
      );

  const adminOverrides = (existing?.instrumentalIntervals || []).filter(
    (iv) => iv.source === 'admin_override' && iv.kind !== 'introduction'
  );

  const intervals: InstrumentalIntervalRecord[] = [];

  if (firstOnset >= 0.25) {
    intervals.push({
      id: 'inst_intro',
      kind: 'introduction',
      startSeconds: 0,
      endSeconds: firstOnset,
      source: isLockedOnset ? 'admin_override' : 'auto_detected',
      label: `Instrumental introduction (${firstOnset.toFixed(2)}s)`,
    });
  }

  let prevEnd = Math.max(firstOnset, validInBoundsLines[0]?.endSeconds || firstOnset);
  for (let i = 1; i < validInBoundsLines.length; i++) {
    const cur = validInBoundsLines[i];
    if (cur.startSeconds <= prevEnd) {
      prevEnd = Math.max(prevEnd, Math.min(duration, cur.endSeconds));
      continue;
    }
    const gapStart = Number(prevEnd.toFixed(3));
    const gapEnd = Number(cur.startSeconds.toFixed(3));
    const gapDur = gapEnd - gapStart;
    if (gapDur >= 3.2) {
      intervals.push({
        id: `inst_bridge_${i}`,
        kind: 'bridge',
        startSeconds: gapStart,
        endSeconds: gapEnd,
        source: 'auto_detected',
        label: `Instrumental bridge (${gapDur.toFixed(2)}s)`,
      });
    } else if (gapDur >= 1.6) {
      intervals.push({
        id: `vocal_pause_${i}`,
        kind: 'vocal_pause',
        startSeconds: gapStart,
        endSeconds: gapEnd,
        source: 'auto_detected',
        label: `Vocal pause (${gapDur.toFixed(2)}s)`,
      });
    }
    prevEnd = Math.max(prevEnd, Math.min(duration, cur.endSeconds));
  }

  if (duration > 0 && duration - lastVocalEnd >= (isLockedLastEnd ? 0.2 : 1.5)) {
    const endStart = isLockedLastEnd
      ? lastVocalEnd
      : Number(Math.min(duration, lastVocalEnd + 0.35).toFixed(3));
    if (duration > endStart + 0.05) {
      intervals.push({
        id: 'inst_ending',
        kind: 'ending',
        startSeconds: endStart,
        endSeconds: Number(duration.toFixed(3)),
        source: isLockedLastEnd ? 'admin_override' : 'auto_detected',
        label: `Instrumental ending (${(duration - endStart).toFixed(2)}s)`,
      });
    }
  }

  for (const ov of adminOverrides) {
    const dupIdx = intervals.findIndex(
      (x) =>
        x.id === ov.id ||
        (x.kind === ov.kind &&
          Math.abs(x.startSeconds - ov.startSeconds) < 0.2 &&
          Math.abs(x.endSeconds - ov.endSeconds) < 0.2)
    );
    if (dupIdx >= 0) {
      intervals[dupIdx] = ov;
    } else {
      intervals.push(ov);
    }
  }

  intervals.sort((a, b) => a.startSeconds - b.startSeconds);

  return {
    operatingMode,
    firstVocalOnsetSeconds: firstOnset,
    firstVocalOnsetSource: onsetSource,
    lockedFirstVocalOnset: existing?.lockedFirstVocalOnset ?? isLockedOnset,
    firstVocalSourceSeconds: existing?.firstVocalSourceSeconds,
    masterSha256: existing?.masterSha256,
    masterRevision: existing?.masterRevision,
    lastVocalEndSeconds: lastVocalEnd,
    lockedLastVocalEnd: existing?.lockedLastVocalEnd ?? isLockedLastEnd,
    lastVocalEndSourceSeconds: existing?.lastVocalEndSourceSeconds,
    needsRevalidationAfterAudioEdit: existing?.needsRevalidationAfterAudioEdit,
    captionsDuringIntro: 'hidden',
    goldenHighlightPolicy: 'verified_vocals_only',
    instrumentalIntervals: intervals,
    updatedAt: new Date().toISOString(),
    updatedBy: existing?.updatedBy,
  };
}

/**
 * Surgically applies a verified `firstVocalOnsetSeconds` (e.g. `15.48s`) to a `ReconciledMasterTimeline`
 * WITHOUT globally shifting subsequent lyric cues!
 */
export function applySurgicalFirstVocalOnsetToTimeline(
  timeline: ReconciledMasterTimeline,
  firstVocalOnsetSeconds: number,
  options?: {
    source?: VocalOnsetAndInstrumentalConfig['firstVocalOnsetSource'];
    lockOnset?: boolean;
    operatingMode?: VocalSyncOperatingMode;
    masterSha256?: string;
    masterRevision?: number;
    updatedBy?: string;
    openingAcousticWordTimings?: Array<{ startSeconds: number; endSeconds: number }>;
  }
): {
  timeline: ReconciledMasterTimeline;
  adjustedLineIndices: number[];
  preservedSubsequentLineCount: number;
} {
  const cloned: ReconciledMasterTimeline = structuredClone(timeline);
  const onset = Number(Math.max(0, firstVocalOnsetSeconds).toFixed(3));
  const lines = cloned.lines || [];

  const adjustedLineIndices: number[] = [];
  let preservedSubsequentLineCount = 0;

  const intrudingIndices: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.isProductionDirection || !String(l.text || '').trim()) continue;
    if (l.startSeconds < onset - 0.005) {
      intrudingIndices.push(i);
    } else {
      preservedSubsequentLineCount += 1;
    }
  }

  if (intrudingIndices.length > 0) {
    const lastIntrudingIdx = intrudingIndices[intrudingIndices.length - 1];
    const firstUnmovedAfter = lines
      .slice(lastIntrudingIdx + 1)
      .find((l) => !l.isProductionDirection && String(l.text || '').trim());

    const naturalMinSpan = intrudingIndices.reduce((sum, idx) => {
      const wc = Math.max(1, String(lines[idx].text || '').trim().split(/\s+/).filter(Boolean).length);
      return sum + Math.max(0.45, wc * 0.28);
    }, 0);

    const existingLastEnd = lines[lastIntrudingIdx].endSeconds;
    let windowEnd = Math.max(existingLastEnd, onset + naturalMinSpan);
    if (firstUnmovedAfter && firstUnmovedAfter.startSeconds > onset + 0.35) {
      windowEnd = Math.min(windowEnd, firstUnmovedAfter.startSeconds);
      if (windowEnd <= onset + 0.25) {
        windowEnd = firstUnmovedAfter.startSeconds;
      }
    }
    windowEnd = Number(
      Math.min(cloned.durationSeconds || windowEnd, Math.max(onset + 0.24, windowEnd)).toFixed(3)
    );

    const lineWeights = intrudingIndices.map((idx) =>
      Math.max(1, String(lines[idx].text || '').replace(/\s+/g, '').length)
    );
    const totalLineWeight = Math.max(1, lineWeights.reduce((a, b) => a + b, 0));

    let lineCursor = onset;
    intrudingIndices.forEach((lineIdx, k) => {
      const line = lines[lineIdx];
      const isLast = k === intrudingIndices.length - 1;
      const share = ((windowEnd - onset) * lineWeights[k]) / totalLineWeight;
      const ls = Number(lineCursor.toFixed(3));
      const le = Number((isLast ? windowEnd : Math.max(ls + 0.16, lineCursor + share)).toFixed(3));
      lineCursor = le;

      const rawTokens =
        Array.isArray(line.words) && line.words.length > 0
          ? line.words.map((w) => w.text)
          : String(line.text || '')
              .trim()
              .split(/\s+/)
              .filter(Boolean);

      const useAcoustic =
        intrudingIndices.length === 1 &&
        Array.isArray(options?.openingAcousticWordTimings) &&
        options!.openingAcousticWordTimings!.length === rawTokens.length;

      const srcOffset =
        Array.isArray(line.words) && line.words.length > 0
          ? Number((line.words[0].sourceStartSeconds - line.words[0].startSeconds).toFixed(3)) || 0
          : 0;

      let newWords: ReconciledWord[] = [];
      if (useAcoustic) {
        newWords = rawTokens.map((tok, wi) => {
          const prevWord = line.words?.[wi];
          const aw = options!.openingAcousticWordTimings![wi];
          const ws = Number(Math.max(ls, Math.min(le - 0.03, aw.startSeconds)).toFixed(3));
          const we = Number(Math.max(ws + 0.03, Math.min(le, aw.endSeconds)).toFixed(3));
          return {
            text: tok,
            startSeconds: ws,
            endSeconds: we,
            sourceVariantId: line.sourceVariantId || 'primary',
            sourceStartSeconds: Number(Math.max(0, ws + srcOffset).toFixed(3)),
            sourceEndSeconds: Number(Math.max(0.03, we + srcOffset).toFixed(3)),
            manualTimingLocked: prevWord?.manualTimingLocked,
          };
        });
      } else {
        const charWeights = rawTokens.map((t) =>
          Math.max(2, t.replace(/[^\p{L}\p{N}]/gu, '').length || t.length)
        );
        const totalChars = Math.max(1, charWeights.reduce((a, b) => a + b, 0));
        const span = Math.max(0.06 * rawTokens.length, le - ls);
        let wCursor = ls;
        newWords = rawTokens.map((tok, wi) => {
          const prevWord = line.words?.[wi];
          const wIsLast = wi === rawTokens.length - 1;
          const dur = (span * charWeights[wi]) / totalChars;
          const ws = Number(wCursor.toFixed(3));
          const we = Number((wIsLast ? le : Math.min(le - 0.02, Math.max(ws + 0.04, ws + dur))).toFixed(3));
          wCursor = we;
          return {
            text: tok,
            startSeconds: ws,
            endSeconds: we,
            sourceVariantId: line.sourceVariantId || 'primary',
            sourceStartSeconds: Number(Math.max(0, ws + srcOffset).toFixed(3)),
            sourceEndSeconds: Number(Math.max(0.03, we + srcOffset).toFixed(3)),
            manualTimingLocked: prevWord?.manualTimingLocked,
          };
        });
      }

      line.startSeconds = ls;
      line.endSeconds = le;
      line.words = newWords;
      line.alignmentMode = useAcoustic ? 'acoustic_onset_verified' : 'admin_verified_onset';
      line.confidence = Math.max(Number(line.confidence || 0), useAcoustic ? 0.92 : 0.9);
      if (options?.lockOnset !== false && options?.source !== 'auto_detected') {
        line.manualTimingLocked = true;
        line.manualTimingUpdatedAt = new Date().toISOString();
      }
      line.needsRevalidationAfterAudioEdit = false;
      adjustedLineIndices.push(lineIdx);
    });
  }

  const prevCfg = cloned.vocalOnsetConfig;
  const shouldLock =
    options?.lockOnset !== undefined
      ? options.lockOnset
      : options?.source !== 'auto_detected'
      ? true
      : Boolean(prevCfg?.lockedFirstVocalOnset);

  cloned.words = lines.filter((l) => !l.isProductionDirection).flatMap((l) => l.words || []);
  cloned.vocalOnsetConfig = buildInstrumentalMapFromTimeline({
    lines,
    durationSeconds: cloned.durationSeconds,
    existingConfig: {
      ...(prevCfg || {
        captionsDuringIntro: 'hidden',
        goldenHighlightPolicy: 'verified_vocals_only',
        instrumentalIntervals: [],
        updatedAt: new Date().toISOString(),
      }),
      operatingMode: options?.operatingMode ?? resolveVocalSyncOperatingMode(prevCfg),
      firstVocalOnsetSeconds: onset,
      firstVocalOnsetSource: options?.source || 'admin_manual',
      lockedFirstVocalOnset: shouldLock,
      masterSha256: options?.masterSha256 || cloned.alignedToMasterSha256,
      masterRevision: options?.masterRevision ?? cloned.revision,
      needsRevalidationAfterAudioEdit: false,
      updatedBy: options?.updatedBy,
      updatedAt: new Date().toISOString(),
    },
  });

  return {
    timeline: cloned,
    adjustedLineIndices,
    preservedSubsequentLineCount,
  };
}

/**
 * Set Last Vocal End (`lastVocalEndSeconds`): clamps any unanchored cues intruding past `lastVocalEndSeconds`
 * without shifting earlier cues, and marks `[lastVocalEndSeconds .. duration]` as an Instrumental Ending.
 */
export function applyLastVocalEndToTimeline(
  timeline: ReconciledMasterTimeline,
  lastVocalEndSeconds: number,
  options?: {
    lockLastEnd?: boolean;
    updatedBy?: string;
    masterSha256?: string;
    masterRevision?: number;
  }
): ReconciledMasterTimeline {
  const cloned: ReconciledMasterTimeline = structuredClone(timeline);
  const maxDur = Math.max(0.5, Number(cloned.durationSeconds || lastVocalEndSeconds));
  const lastEnd = Number(Math.max(0.2, Math.min(maxDur, lastVocalEndSeconds)).toFixed(3));

  for (const l of cloned.lines || []) {
    if (l.isProductionDirection) continue;
    // Clamp lines overlapping `lastEnd` if their start is before `lastEnd` and they aren't locked beyond it
    if (l.startSeconds < lastEnd - 0.08 && l.endSeconds > lastEnd && !l.manualTimingLocked) {
      const oldSpan = Math.max(0.05, l.endSeconds - l.startSeconds);
      const newSpan = Math.max(0.05, lastEnd - l.startSeconds);
      const scale = newSpan / oldSpan;
      l.endSeconds = lastEnd;
      if (Array.isArray(l.words)) {
        l.words = l.words.map((w) => {
          if (w.manualTimingLocked) return w;
          const ws = Number((l.startSeconds + (w.startSeconds - l.startSeconds) * scale).toFixed(3));
          const we = Number(Math.min(lastEnd, Math.max(ws + 0.03, l.startSeconds + (w.endSeconds - l.startSeconds) * scale)).toFixed(3));
          return { ...w, startSeconds: ws, endSeconds: we };
        });
      }
    }
  }

  cloned.words = (cloned.lines || []).filter((l) => !l.isProductionDirection).flatMap((l) => l.words || []);
  const prevCfg = cloned.vocalOnsetConfig;
  cloned.vocalOnsetConfig = buildInstrumentalMapFromTimeline({
    lines: cloned.lines || [],
    durationSeconds: maxDur,
    existingConfig: {
      ...(prevCfg || {
        firstVocalOnsetSeconds: 0,
        firstVocalOnsetSource: 'auto_detected',
        captionsDuringIntro: 'hidden',
        goldenHighlightPolicy: 'verified_vocals_only',
        instrumentalIntervals: [],
        updatedAt: new Date().toISOString(),
      }),
      lastVocalEndSeconds: lastEnd,
      lockedLastVocalEnd: options?.lockLastEnd !== false,
      masterSha256: options?.masterSha256 || cloned.alignedToMasterSha256,
      masterRevision: options?.masterRevision ?? cloned.revision,
      updatedBy: options?.updatedBy,
      updatedAt: new Date().toISOString(),
    },
  });

  return cloned;
}

/**
 * Manual Lyric Line Start / End Correction (`Set Line Start from Playhead` / `Set Line End from Playhead`):
 * Updates only the target lyric line, proportionally rescaling unlocked words inside the line while
 * keeping any locked words anchored, and optionally locking the manually verified line!
 */
export function applyManualLineTimingToTimeline(
  timeline: ReconciledMasterTimeline,
  lineIndex: number,
  params: {
    startSeconds?: number;
    endSeconds?: number;
    lockLine?: boolean;
  }
): ReconciledMasterTimeline {
  const cloned: ReconciledMasterTimeline = structuredClone(timeline);
  const line = cloned.lines?.[lineIndex];
  if (!line) throw new Error(`Lyric line #${lineIndex + 1} not found.`);

  const oldStart = Number(line.startSeconds || 0);
  const oldEnd = Number(line.endSeconds || oldStart + 1);
  const oldSpan = Math.max(0.05, oldEnd - oldStart);

  const nextStart =
    typeof params.startSeconds === 'number'
      ? Number(Math.max(0, params.startSeconds).toFixed(3))
      : oldStart;
  const maxDur = Number(cloned.durationSeconds || 0);
  let nextEnd =
    typeof params.endSeconds === 'number'
      ? Number(params.endSeconds.toFixed(3))
      : oldEnd;
  if (maxDur > 0) nextEnd = Math.min(maxDur, nextEnd);
  if (nextEnd <= nextStart + 0.08) {
    nextEnd = Number(Math.min(maxDur > 0 ? maxDur : nextStart + 1.2, nextStart + Math.max(0.25, oldSpan)).toFixed(3));
  }
  const newSpan = Math.max(0.06, nextEnd - nextStart);
  const srcOffset =
    Array.isArray(line.words) && line.words.length > 0
      ? Number((line.words[0].sourceStartSeconds - line.words[0].startSeconds).toFixed(3)) || 0
      : 0;

  const rawWords: ReconciledWord[] =
    Array.isArray(line.words) && line.words.length > 0
      ? line.words
      : String(line.text || '')
          .trim()
          .split(/\s+/)
          .filter(Boolean)
          .map((tok, i, arr) => ({
            text: tok,
            startSeconds: oldStart + (i / arr.length) * oldSpan,
            endSeconds: oldStart + ((i + 1) / arr.length) * oldSpan,
            sourceVariantId: line.sourceVariantId || 'primary',
            sourceStartSeconds: oldStart + (i / arr.length) * oldSpan,
            sourceEndSeconds: oldStart + ((i + 1) / arr.length) * oldSpan,
          }));

  let floorT = nextStart;
  line.words = rawWords.map((w, wi) => {
    const isLast = wi === rawWords.length - 1;
    if (w.manualTimingLocked && w.startSeconds >= nextStart && w.endSeconds <= nextEnd) {
      floorT = Math.max(floorT, w.startSeconds);
      return w;
    }
    const relStart = Math.max(0, Math.min(1, (w.startSeconds - oldStart) / oldSpan));
    const relEnd = Math.max(relStart + 0.02, Math.min(1, (w.endSeconds - oldStart) / oldSpan));
    const ws = Number(Math.max(floorT, nextStart + relStart * newSpan).toFixed(3));
    const we = Number(
      (isLast
        ? nextEnd
        : Math.min(nextEnd - 0.02, Math.max(ws + 0.03, nextStart + relEnd * newSpan))
      ).toFixed(3)
    );
    floorT = ws;
    return {
      ...w,
      startSeconds: ws,
      endSeconds: we,
      sourceStartSeconds: Number(Math.max(0, ws + srcOffset).toFixed(3)),
      sourceEndSeconds: Number(Math.max(0.03, we + srcOffset).toFixed(3)),
    };
  });

  line.startSeconds = nextStart;
  line.endSeconds = nextEnd;
  line.alignmentMode = 'manual';
  line.confidence = 1;
  if (params.lockLine !== false) {
    line.manualTimingLocked = true;
    line.manualTimingUpdatedAt = new Date().toISOString();
  }
  line.needsRevalidationAfterAudioEdit = false;

  cloned.words = (cloned.lines || []).filter((l) => !l.isProductionDirection).flatMap((l) => l.words || []);
  return cloned;
}

/**
 * Set Individual Word Timing (`Set Word Timing` — controls exact golden Roman Urdu highlighting!).
 */
export function applyManualWordTimingToTimeline(
  timeline: ReconciledMasterTimeline,
  lineIndex: number,
  wordIndex: number,
  params: {
    startSeconds?: number;
    endSeconds?: number;
    lockWord?: boolean;
  }
): ReconciledMasterTimeline {
  const cloned: ReconciledMasterTimeline = structuredClone(timeline);
  const line = cloned.lines?.[lineIndex];
  if (!line || !Array.isArray(line.words) || !line.words[wordIndex]) {
    throw new Error(`Word #${wordIndex + 1} in lyric line #${lineIndex + 1} not found.`);
  }

  const target = line.words[wordIndex];
  const srcOffset = Number((target.sourceStartSeconds - target.startSeconds).toFixed(3)) || 0;
  const maxDur = Number(cloned.durationSeconds || 0);

  const ws =
    typeof params.startSeconds === 'number'
      ? Number(Math.max(0, params.startSeconds).toFixed(3))
      : target.startSeconds;
  let we =
    typeof params.endSeconds === 'number'
      ? Number(params.endSeconds.toFixed(3))
      : Math.max(ws + 0.12, target.endSeconds);
  if (maxDur > 0) we = Math.min(maxDur, we);
  if (we <= ws + 0.02) {
    we = Number((ws + 0.12).toFixed(3));
  }

  target.startSeconds = ws;
  target.endSeconds = we;
  target.sourceStartSeconds = Number(Math.max(0, ws + srcOffset).toFixed(3));
  target.sourceEndSeconds = Number(Math.max(0.03, we + srcOffset).toFixed(3));
  target.manualTimingLocked = params.lockWord !== false;

  // Adjust immediate neighbors minimally so word sequence inside the line stays strictly monotonic
  for (let i = wordIndex - 1; i >= 0; i--) {
    const prev = line.words[i];
    const ceiling = line.words[i + 1].startSeconds;
    if (prev.endSeconds > ceiling) {
      prev.endSeconds = Number(Math.max(prev.startSeconds + 0.02, ceiling).toFixed(3));
    }
    if (prev.startSeconds >= prev.endSeconds) {
      prev.startSeconds = Number(Math.max(0, prev.endSeconds - 0.04).toFixed(3));
    }
  }
  for (let i = wordIndex + 1; i < line.words.length; i++) {
    const cur = line.words[i];
    const floor = line.words[i - 1].endSeconds;
    if (cur.startSeconds < floor) {
      cur.startSeconds = Number(floor.toFixed(3));
    }
    if (cur.endSeconds <= cur.startSeconds + 0.02) {
      cur.endSeconds = Number((cur.startSeconds + 0.05).toFixed(3));
    }
  }

  line.startSeconds = Math.min(line.startSeconds, line.words[0].startSeconds);
  line.endSeconds = Math.max(line.endSeconds, line.words[line.words.length - 1].endSeconds);
  line.alignmentMode = 'manual';
  line.confidence = 1;
  line.manualTimingLocked = true;
  line.manualTimingUpdatedAt = new Date().toISOString();

  cloned.words = (cloned.lines || []).filter((l) => !l.isProductionDirection).flatMap((l) => l.words || []);
  return cloned;
}

/**
 * Shift Selected Lyrics (`lineIndices` subset) or Shift All Lyrics (`scope === 'all'`),
 * respecting locked lines unless `includeLocked === true`, and respecting `[firstVocalOnsetSeconds .. duration]`.
 */
export function applyLyricOffsetShiftToTimeline(
  timeline: ReconciledMasterTimeline,
  deltaSeconds: number,
  options?: {
    scope: 'selected' | 'all';
    selectedLineIndices?: number[];
    includeLocked?: boolean;
  }
): {
  timeline: ReconciledMasterTimeline;
  shiftedCount: number;
  skippedLockedCount: number;
} {
  const cloned: ReconciledMasterTimeline = structuredClone(timeline);
  const delta = Number(deltaSeconds || 0);
  if (!Number.isFinite(delta) || Math.abs(delta) < 0.005) {
    return { timeline: cloned, shiftedCount: 0, skippedLockedCount: 0 };
  }

  const minFloor = cloned.vocalOnsetConfig?.lockedFirstVocalOnset
    ? Number(cloned.vocalOnsetConfig.firstVocalOnsetSeconds || 0)
    : 0;
  const maxCeil =
    cloned.vocalOnsetConfig?.lockedLastVocalEnd && cloned.vocalOnsetConfig.lastVocalEndSeconds
      ? cloned.vocalOnsetConfig.lastVocalEndSeconds
      : Number(cloned.durationSeconds || 0) || Infinity;

  const selectedSet =
    options?.scope === 'selected' && Array.isArray(options.selectedLineIndices)
      ? new Set(options.selectedLineIndices)
      : null;

  let shiftedCount = 0;
  let skippedLockedCount = 0;

  (cloned.lines || []).forEach((line, idx) => {
    if (line.isProductionDirection) return;
    if (selectedSet && !selectedSet.has(idx)) return;
    if (line.manualTimingLocked && !options?.includeLocked) {
      skippedLockedCount += 1;
      return;
    }

    const oldStart = line.startSeconds;
    const span = Math.max(0.08, line.endSeconds - line.startSeconds);
    let ns = Number(Math.max(minFloor, line.startSeconds + delta).toFixed(3));
    let ne = Number((ns + span).toFixed(3));
    if (Number.isFinite(maxCeil) && ne > maxCeil) {
      ne = Number(maxCeil.toFixed(3));
      if (ns > ne - 0.15) {
        ns = Number(Math.max(minFloor, ne - 0.15).toFixed(3));
      }
    }
    const effectiveShift = ns - oldStart;

    line.startSeconds = ns;
    line.endSeconds = Math.max(ns + 0.06, ne);
    if (Array.isArray(line.words)) {
      line.words = line.words.map((w) => {
        if (w.manualTimingLocked && !options?.includeLocked) return w;
        const ws = Number(Math.max(ns, Math.min(line.endSeconds - 0.02, w.startSeconds + effectiveShift)).toFixed(3));
        const we = Number(Math.max(ws + 0.02, Math.min(line.endSeconds, w.endSeconds + effectiveShift)).toFixed(3));
        return {
          ...w,
          startSeconds: ws,
          endSeconds: we,
          sourceStartSeconds: Number(Math.max(0, w.sourceStartSeconds + effectiveShift).toFixed(3)),
          sourceEndSeconds: Number(Math.max(0.02, w.sourceEndSeconds + effectiveShift).toFixed(3)),
        };
      });
    }
    if (options?.scope === 'selected') {
      line.manualTimingLocked = true;
      line.manualTimingUpdatedAt = new Date().toISOString();
    }
    shiftedCount += 1;
  });

  cloned.words = (cloned.lines || []).filter((l) => !l.isProductionDirection).flatMap((l) => l.words || []);
  return { timeline: cloned, shiftedCount, skippedLockedCount };
}

/**
 * Hybrid Mode Preservation (`Re-Sync Unlocked Lyrics Only` & automatic alignment retries):
 * Preserves every `manualTimingLocked` line and every `manualTimingLocked` word from `previousTimeline`
 * when merging newly aligned `freshLines` on the same Master revision!
 */
export function mergeHybridManualLocksIntoAlignedLines(
  previousTimeline: ReconciledMasterTimeline | null | undefined,
  freshLines: ReconciledLine[]
): {
  mergedLines: ReconciledLine[];
  preservedLockedLineCount: number;
  preservedLockedWordCount: number;
} {
  if (!previousTimeline || !Array.isArray(previousTimeline.lines) || previousTimeline.lines.length === 0) {
    return { mergedLines: freshLines, preservedLockedLineCount: 0, preservedLockedWordCount: 0 };
  }

  const normText = (s: string) =>
    String(s || '')
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, '');

  const prevLines = previousTimeline.lines.filter((l) => !l.isProductionDirection);
  const consumedPrevSet = new Set<ReconciledLine>();
  let preservedLockedLineCount = 0;
  let preservedLockedWordCount = 0;

  const mergedLines = freshLines.map((fresh, idx) => {
    const freshNorm = normText(fresh.text);
    // Match each previous line at most ONCE: exact vocalIndex/lineIndex first, then unused nearby match (<= 2)
    const candidate =
      prevLines.find(
        (p) =>
          !consumedPrevSet.has(p) &&
          (p.vocalIndex === fresh.vocalIndex || p.lineIndex === idx) &&
          normText(p.text) === freshNorm
      ) ||
      prevLines.find(
        (p) =>
          !consumedPrevSet.has(p) &&
          Math.abs((p.lineIndex ?? 0) - idx) <= 2 &&
          normText(p.text) === freshNorm
      );

    if (!candidate) return fresh;
    consumedPrevSet.add(candidate);

    if (candidate.manualTimingLocked) {
      preservedLockedLineCount += 1;
      if (Array.isArray(candidate.words)) {
        preservedLockedWordCount += candidate.words.filter((w) => w.manualTimingLocked).length;
      }
      return {
        ...fresh,
        startSeconds: candidate.startSeconds,
        endSeconds: candidate.endSeconds,
        alignmentMode: candidate.alignmentMode || 'manual',
        confidence: Math.max(Number(candidate.confidence || 1), 0.95),
        manualTimingLocked: true,
        manualTimingUpdatedAt: candidate.manualTimingUpdatedAt,
        urduNastaliq: candidate.urduNastaliq || fresh.urduNastaliq,
        romanUrdu: candidate.romanUrdu || fresh.romanUrdu,
        devanagariUrdu: candidate.devanagariUrdu || fresh.devanagariUrdu,
        englishTranslation: candidate.englishTranslation || fresh.englishTranslation,
        words: structuredClone(candidate.words || fresh.words),
      };
    }

    // Check individual word locks inside an unlocked line
    if (
      Array.isArray(candidate.words) &&
      Array.isArray(fresh.words) &&
      candidate.words.length === fresh.words.length &&
      candidate.words.some((w) => w.manualTimingLocked)
    ) {
      const mergedWords = fresh.words.map((fw, wi) => {
        const cw = candidate.words[wi];
        if (cw?.manualTimingLocked) {
          preservedLockedWordCount += 1;
          return structuredClone(cw);
        }
        return fw;
      });
      return {
        ...fresh,
        words: mergedWords,
        startSeconds: Math.min(fresh.startSeconds, mergedWords[0].startSeconds),
        endSeconds: Math.max(fresh.endSeconds, mergedWords[mergedWords.length - 1].endSeconds),
      };
    }

    return fresh;
  });

  // Enforce strict monotonic ordering across locked->unlocked boundaries without ever mutating locked cues
  for (let i = 1; i < mergedLines.length; i++) {
    const prev = mergedLines[i - 1];
    const cur = mergedLines[i];
    if (!cur.manualTimingLocked && cur.startSeconds < prev.endSeconds) {
      const span = Math.max(0.12, cur.endSeconds - cur.startSeconds);
      const nextStart = Number((prev.endSeconds + 0.02).toFixed(3));
      const nextEnd = Number(Math.max(nextStart + 0.12, cur.endSeconds, nextStart + span).toFixed(3));
      const wordList = Array.isArray(cur.words) ? cur.words : [];
      const wordStep = wordList.length > 0 ? (nextEnd - nextStart) / wordList.length : 0;
      mergedLines[i] = {
        ...cur,
        startSeconds: nextStart,
        endSeconds: nextEnd,
        words: wordList.map((w, wi) => {
          if (w.manualTimingLocked) return w;
          const ws = Number((nextStart + wi * wordStep).toFixed(3));
          const we =
            wi === wordList.length - 1
              ? nextEnd
              : Number(Math.max(ws + 0.03, nextStart + (wi + 1) * wordStep).toFixed(3));
          return { ...w, startSeconds: ws, endSeconds: we };
        }),
      };
    }
  }

  return { mergedLines, preservedLockedLineCount, preservedLockedWordCount };
}
