/**
 * lib/multilingual-defect-scanner.ts
 *
 * SufiPulse Studio — Phase SC05:
 * 7-Check Multilingual & Caption Integrity Defect Scanner.
 *
 * Automatically inspects every vocal cue across all 4 language tracks (Urdu Nastaliq,
 * Roman Urdu, Devanagari Urdu, Contextual English) and detects:
 *  1. missing_words                    — vocal line missing word-level timestamps
 *  2. missing_translations             — empty Urdu, Roman Urdu, Devanagari, or English track
 *  3. duplicate_captions               — overlapping or near-simultaneous duplicate caption text
 *  4. timing_collisions                — inverted or overlapping cue timestamps
 *  5. script_language_inconsistency    — cross-script contamination or Roman Urdu echoed as English
 *  6. text_overflow                    — single-cue text exceeding safe frame character budget
 *  7. instrumental_caption_intrusion   — caption appearing before verified vocal onset or inside instrumental regions
 */

import { validateFourTrackSemanticAndPhoneticFidelity } from '@/lib/language-script-intelligence';
import type {
  ReconciledLine,
  VocalOnsetAndInstrumentalConfig,
} from '@/server/types/pipeline-draft';

export type MultilingualDefectKind =
  | 'missing_words'
  | 'missing_translations'
  | 'duplicate_captions'
  | 'timing_collisions'
  | 'script_language_inconsistency'
  | 'text_overflow'
  | 'instrumental_caption_intrusion';

export interface MultilingualLineDefect {
  kind: MultilingualDefectKind;
  severity: 'blocking' | 'warning';
  lineIndex: number;
  vocalIndex: number;
  startSeconds: number;
  endSeconds: number;
  message: string;
}

export interface MultilingualDefectScanReport {
  passed: boolean;
  blockingCount: number;
  warningCount: number;
  checkedLineCount: number;
  countsByKind: Record<MultilingualDefectKind, number>;
  defects: MultilingualLineDefect[];
}

function normText(s: string | undefined): string {
  return String(s || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function scanMultilingualCaptionDefects(params: {
  lines: ReconciledLine[] | undefined | null;
  vocalOnsetConfig?: VocalOnsetAndInstrumentalConfig | null;
  isInstrumentalComposition?: boolean;
}): MultilingualDefectScanReport {
  const countsByKind: Record<MultilingualDefectKind, number> = {
    missing_words: 0,
    missing_translations: 0,
    duplicate_captions: 0,
    timing_collisions: 0,
    script_language_inconsistency: 0,
    text_overflow: 0,
    instrumental_caption_intrusion: 0,
  };

  if (params.isInstrumentalComposition) {
    return {
      passed: true,
      blockingCount: 0,
      warningCount: 0,
      checkedLineCount: 0,
      countsByKind,
      defects: [],
    };
  }

  const vocalLines = (params.lines || []).filter(
    (l) => l && !l.isProductionDirection && String(l.text || '').trim().length > 0
  );
  const defects: MultilingualLineDefect[] = [];
  const cfg = params.vocalOnsetConfig;
  const onsetSec = typeof cfg?.firstVocalOnsetSeconds === 'number' ? cfg.firstVocalOnsetSeconds : 0;
  const lastEndSec = typeof cfg?.lastVocalEndSeconds === 'number' ? cfg.lastVocalEndSeconds : null;
  const manualInstRegions = (cfg?.instrumentalIntervals || []).filter(
    (s) => s.kind !== 'introduction' && s.endSeconds > s.startSeconds + 0.05
  );

  const pushDefect = (d: MultilingualLineDefect) => {
    countsByKind[d.kind] += 1;
    defects.push(d);
  };

  for (let i = 0; i < vocalLines.length; i++) {
    const line = vocalLines[i];
    const vocalIndex = line.vocalIndex || i + 1;
    const start = Number(line.startSeconds ?? 0);
    const end = Number(line.endSeconds ?? 0);

    // 1. Missing words
    if (!Array.isArray(line.words) || line.words.length === 0) {
      pushDefect({
        kind: 'missing_words',
        severity: 'blocking',
        lineIndex: i,
        vocalIndex,
        startSeconds: start,
        endSeconds: end,
        message: `Cue #${vocalIndex} has no word-level timestamps.`,
      });
    }

    // 2. Missing translations
    const missingTracks: string[] = [];
    if (!String(line.urduNastaliq || '').trim()) missingTracks.push('Urdu');
    if (!String(line.romanUrdu || '').trim()) missingTracks.push('Roman Urdu');
    if (!String(line.devanagariUrdu || '').trim()) missingTracks.push('Devanagari');
    if (!String(line.englishTranslation || '').trim()) missingTracks.push('English');
    if (missingTracks.length > 0) {
      pushDefect({
        kind: 'missing_translations',
        severity: 'blocking',
        lineIndex: i,
        vocalIndex,
        startSeconds: start,
        endSeconds: end,
        message: `Cue #${vocalIndex} is missing ${missingTracks.join(', ')}.`,
      });
    }

    // 3 & 4. Duplicate captions & Timing collisions
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
      pushDefect({
        kind: 'timing_collisions',
        severity: 'blocking',
        lineIndex: i,
        vocalIndex,
        startSeconds: start,
        endSeconds: end,
        message: `Cue #${vocalIndex} has invalid duration (${start.toFixed(2)}s -> ${end.toFixed(2)}s).`,
      });
    }
    if (i > 0) {
      const prev = vocalLines[i - 1];
      const prevEnd = Number(prev.endSeconds ?? 0);
      if (start < prevEnd - 0.03) {
        pushDefect({
          kind: 'timing_collisions',
          severity: 'blocking',
          lineIndex: i,
          vocalIndex,
          startSeconds: start,
          endSeconds: end,
          message: `Cue #${vocalIndex} (${start.toFixed(2)}s) overlaps Cue #${prev.vocalIndex || i} (ends ${prevEnd.toFixed(2)}s).`,
        });
      }
      if (
        normText(line.text) &&
        normText(line.text) === normText(prev.text) &&
        start - prevEnd < 0.08 &&
        prev.segmentId &&
        line.segmentId &&
        prev.segmentId !== line.segmentId
      ) {
        pushDefect({
          kind: 'duplicate_captions',
          severity: 'warning',
          lineIndex: i,
          vocalIndex,
          startSeconds: start,
          endSeconds: end,
          message: `Cue #${vocalIndex} duplicates Cue #${prev.vocalIndex || i} across a segment transition seam.`,
        });
      }
    }

    // 5. Script & semantic language consistency
    if (missingTracks.length === 0) {
      const fidelity = validateFourTrackSemanticAndPhoneticFidelity({
        sourceText: line.text,
        urduNastaliq: line.urduNastaliq || '',
        romanUrdu: line.romanUrdu || '',
        devanagariUrdu: line.devanagariUrdu || '',
        englishTranslation: line.englishTranslation || '',
      });
      if (!fidelity.valid) {
        pushDefect({
          kind: 'script_language_inconsistency',
          severity: 'blocking',
          lineIndex: i,
          vocalIndex,
          startSeconds: start,
          endSeconds: end,
          message: `Cue #${vocalIndex}: ${fidelity.defects.join('; ')}`,
        });
      }
    }

    // 6. Text overflow warning (excessively long single caption line)
    const longestTrackLen = Math.max(
      String(line.romanUrdu || '').length,
      String(line.englishTranslation || '').length,
      String(line.urduNastaliq || '').length,
      String(line.devanagariUrdu || '').length
    );
    if (longestTrackLen > 115) {
      pushDefect({
        kind: 'text_overflow',
        severity: 'warning',
        lineIndex: i,
        vocalIndex,
        startSeconds: start,
        endSeconds: end,
        message: `Cue #${vocalIndex} has ${longestTrackLen} characters on one line; consider shortening for mobile 9:16 readability.`,
      });
    }

    // 7. Instrumental caption intrusion
    if (onsetSec > 0.05 && start < onsetSec - 0.02) {
      pushDefect({
        kind: 'instrumental_caption_intrusion',
        severity: 'blocking',
        lineIndex: i,
        vocalIndex,
        startSeconds: start,
        endSeconds: end,
        message: `Cue #${vocalIndex} appears at ${start.toFixed(2)}s during the ${onsetSec.toFixed(2)}s instrumental introduction.`,
      });
    } else if (lastEndSec !== null && end > lastEndSec + 0.05 && cfg?.lockedLastVocalEnd) {
      pushDefect({
        kind: 'instrumental_caption_intrusion',
        severity: 'blocking',
        lineIndex: i,
        vocalIndex,
        startSeconds: start,
        endSeconds: end,
        message: `Cue #${vocalIndex} extends to ${end.toFixed(2)}s past locked last vocal end (${lastEndSec.toFixed(2)}s).`,
      });
    } else {
      const hitInst = manualInstRegions.find(
        (r) => r.source === 'admin_override' && start < r.endSeconds - 0.05 && end > r.startSeconds + 0.05
      );
      if (hitInst) {
        pushDefect({
          kind: 'instrumental_caption_intrusion',
          severity: 'warning',
          lineIndex: i,
          vocalIndex,
          startSeconds: start,
          endSeconds: end,
          message: `Cue #${vocalIndex} overlaps marked instrumental region "${hitInst.label || hitInst.kind}" (${hitInst.startSeconds.toFixed(2)}s–${hitInst.endSeconds.toFixed(2)}s).`,
        });
      }
    }
  }

  const blockingCount = defects.filter((d) => d.severity === 'blocking').length;
  const warningCount = defects.filter((d) => d.severity === 'warning').length;

  return {
    passed: blockingCount === 0,
    blockingCount,
    warningCount,
    checkedLineCount: vocalLines.length,
    countsByKind,
    defects,
  };
}
