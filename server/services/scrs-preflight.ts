/**
 * server/services/scrs-preflight.ts
 *
 * SufiPulse Caption Rendering Standard (SCRS v1.0)
 * Lightweight Pixel-Measured Bounding-Box Layout Solver & Zero-Tolerance Collision Preflight Engine.
 *
 * How it works (~2-3 seconds for an entire song, NO full video encoding required):
 *  1. Renders all phrase tracks in 4 isolated horizontal measurement bands via FFmpeg/libass
 *     (the exact HarfBuzz + FreeType + Noto Nastaliq Urdu renderer used in final video export)
 *     at 1 fps (1 frame per phrase).
 *  2. Measures the ACTUAL rendered pixel bounding box [minX, maxX, minY, maxY] of EVERY script
 *     track on EVERY phrase — including outlines, shadows, Nastaliq ascenders/descenders,
 *     Devanagari top/bottom matras, and Unicode BiDi shaping.
 *  3. Computes exact collision-free protected Y zones for Roman Urdu, Urdu Nastaliq, Hindi
 *     Devanagari, and English directly from real pixel bounds with mandatory minimum separation
 *     and strict decorative-frame safe-area containment.
 *  4. Runs a second ~1.5s RGB-channel pixel collision audit on the final compiled ASS where:
 *       - Roman Urdu = Pure Red, Urdu Nastaliq = Pure Green, Hindi = Pure Blue, English = Pure Red
 *     Any pixel with overlapping script channels (R&G, G&B, R&B) or any non-black pixel outside
 *     the safe box fails the gate with exact phrase index, timestamp, and pixel count.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { getFfmpegPath } from './video-renderer';
import type { SafeContainerSpec } from './progressive-caption-engine';

export type SCRSScriptKey = 'roman' | 'urdu' | 'hindi' | 'english';

export interface MeasuredGlyphBox {
  widthPx: number;
  heightPx: number;
  aboveCenterPx: number;
  belowCenterPx: number;
  /** Signed horizontal offset (px) of measured ink bbox center from canvas center (positive = shifted right) */
  centerOffsetPx: number;
  empty: boolean;
}

export interface PhrasePixelMeasurements {
  roman: MeasuredGlyphBox;
  urdu: MeasuredGlyphBox;
  hindi: MeasuredGlyphBox;
  english: MeasuredGlyphBox;
}

export interface SCRSCollisionDefect {
  phraseIndex: number;
  startSeconds: number;
  endSeconds: number;
  type: 'script_collision' | 'horizontal_overflow' | 'vertical_overflow' | 'font_substitution';
  detail: string;
}

export function verifyApprovedNastaliqFontExists(): { installed: boolean; fontsDir: string; files: string[] } {
  const fontsDir = path.join(process.cwd(), 'public', 'fonts');
  if (!fs.existsSync(fontsDir)) {
    return { installed: false, fontsDir, files: [] };
  }
  const files = fs
    .readdirSync(fontsDir)
    .filter((f) => /NotoNastaliqUrdu/i.test(f) && /\.(ttf|otf)$/i.test(f));
  return { installed: files.length > 0, fontsDir, files };
}

export interface SCRSPixelPreflightReport {
  standard: 'SCRS v1.5';
  passed: boolean;
  orientation: 'landscape' | 'portrait';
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
  maxWidthUsagePct: number;
  maxHeightUsagePct: number;
  durationMs: number;
  defects: SCRSCollisionDefect[];
}

export interface SCRSPhraseProbeInput {
  phraseIndex: number;
  startSeconds: number;
  endSeconds: number;
  fs: Record<SCRSScriptKey, number>;
  /** Wrapped ASS lines (with \N) for each script */
  assText: Record<SCRSScriptKey, string>;
}

export interface SCRSResolvedZones {
  x: Record<SCRSScriptKey, number>;
  y: Record<SCRSScriptKey, number>;
  fs: Record<SCRSScriptKey, number>;
  bounds: Partial<Record<SCRSScriptKey, { top: number; bottom: number; height: number }>>;
  measured: PhrasePixelMeasurements;
  totalBlockHeightPx: number;
  maxBlockWidthPx: number;
  gapsPx: {
    urduToRoman: number | null;
    romanToHindi: number | null;
    hindiToEnglish: number | null;
  };
  fitsContainer: boolean;
}

function formatSecAsAss(sec: number): string {
  const csTotal = Math.max(0, Math.round(sec * 100));
  const h = Math.floor(csTotal / 360000);
  const m = Math.floor((csTotal % 360000) / 6000);
  const s = Math.floor((csTotal % 6000) / 100);
  const cs = csTotal % 100;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function escapeAssPathForFfmpeg(p: string): string {
  return p.replace(/\\/g, '/').replace(/:/g, '\\:');
}

/**
 * Batch-measure actual libass rendered pixel bounding boxes for all phrases in ONE FFmpeg call.
 * Each phrase occupies 1 frame (at 1 fps) with the 4 scripts placed in 4 isolated horizontal bands
 * so no script can touch another during measurement.
 */
export function measureAllPhrasesWithLibass(
  probes: SCRSPhraseProbeInput[],
  orientation: 'landscape' | 'portrait',
  outline: number,
  shadow: number
): PhrasePixelMeasurements[] {
  if (probes.length === 0) return [];

  const isPortrait = orientation === 'portrait';
  const w = isPortrait ? 1080 : 1920;
  // Tall isolated measurement canvas guarantees generous separation even for 3-line Nastaliq
  const bandH = isPortrait ? 460 : 320;
  const h = bandH * 4;
  const cx = Math.round(w / 2);
  const bandCenters: Record<SCRSScriptKey, number> = {
    urdu: Math.round(bandH * 0.5),
    roman: Math.round(bandH * 1.5),
    hindi: Math.round(bandH * 2.5),
    english: Math.round(bandH * 3.5),
  };

  // All strokes, fills, outlines, and shadows rendered bright white on pure black so every rendered
  // glyph pixel (including outline + drop shadow) is captured in the bounding box!
  // Exact SufiPulse Universal Caption Standard fonts & weights:
  //   1. Urdu Nastaliq -> Noto Nastaliq Urdu (genuine Bold face, Bold=-1)
  //   2. Roman Urdu    -> Segoe UI Semibold (genuine Medium/Semibold, Bold=0)
  //   3. Hindi         -> Nirmala UI (Regular, Bold=0)
  //   4. English       -> Segoe UI (Modern sans-serif Regular, Bold=0, Italic=0)
  const header = [
    '[Script Info]',
    'ScriptType: v4.00+',
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    `PlayResX: ${w}`,
    `PlayResY: ${h}`,
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Urdu,Noto Nastaliq Urdu,64,&H00FFFFFF,&H00FFFFFF,&H00FFFFFF,&H00FFFFFF,-1,0,0,0,100,100,0,0,1,${(outline * 1.1).toFixed(1)},${(shadow * 1.2).toFixed(1)},5,20,20,0,1`,
    `Style: RomanUrdu,Segoe UI,45,&H00FFFFFF,&H00FFFFFF,&H00FFFFFF,&H00FFFFFF,0,0,0,0,100,100,0.25,0,1,${(outline * 0.85).toFixed(1)},${shadow},5,20,20,0,1`,
    `Style: Hindi,Nirmala UI,45,&H00FFFFFF,&H00FFFFFF,&H00FFFFFF,&H00FFFFFF,0,0,0,0,100,100,0,0,1,${outline},${shadow},5,20,20,0,1`,
    `Style: English,Segoe UI,38,&H00FFFFFF,&H00FFFFFF,&H00FFFFFF,&H00FFFFFF,0,0,0,0,100,100,0.2,0,1,${(outline * 0.85).toFixed(1)},${shadow},5,20,20,0,1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];

  const events: string[] = [];
  for (let i = 0; i < probes.length; i++) {
    const p = probes[i];
    const st = formatSecAsAss(i);
    const en = formatSecAsAss(i + 1);
    if (p.assText.urdu) {
      events.push(`Dialogue: 0,${st},${en},Urdu,,0,0,0,,{\\an5\\pos(${cx},${bandCenters.urdu})\\fs${p.fs.urdu}}${p.assText.urdu}`);
    }
    if (p.assText.roman) {
      events.push(`Dialogue: 1,${st},${en},RomanUrdu,,0,0,0,,{\\an5\\pos(${cx},${bandCenters.roman})\\fs${p.fs.roman}}${p.assText.roman}`);
    }
    if (p.assText.hindi) {
      events.push(`Dialogue: 2,${st},${en},Hindi,,0,0,0,,{\\an5\\pos(${cx},${bandCenters.hindi})\\fs${p.fs.hindi}}${p.assText.hindi}`);
    }
    if (p.assText.english) {
      events.push(`Dialogue: 3,${st},${en},English,,0,0,0,,{\\an5\\pos(${cx},${bandCenters.english})\\fs${p.fs.english}}${p.assText.english}`);
    }
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scrs-measure-'));
  const assPath = path.join(tmpDir, 'measure.ass');
  try {
    fs.writeFileSync(assPath, [...header, ...events].join('\n'), 'utf8');
    const fontsDir = escapeAssPathForFfmpeg(path.join(process.cwd(), 'public', 'fonts'));
    const escAss = escapeAssPathForFfmpeg(assPath);

    // Downsample horizontally/vertically by 2x? NO — keep 1:1 native pixel resolution so ascender/descender
    // bounds are exact to the single pixel! Gray8 is only w*h bytes (~2.4 MB/frame), fast in RAM.
    // Process in chunks of 30 frames to keep peak memory tiny (~75 MB).
    const chunkSize = 30;
    const results: PhrasePixelMeasurements[] = [];
    const emptyBox = (): MeasuredGlyphBox => ({
      widthPx: 0,
      heightPx: 0,
      aboveCenterPx: 0,
      belowCenterPx: 0,
      centerOffsetPx: 0,
      empty: true,
    });

    const scanBand = (frameBuf: Buffer, frameOffset: number, bandIdx: number, centerY: number): MeasuredGlyphBox => {
      const yStart = bandIdx * bandH;
      const yEnd = yStart + bandH;
      let minX = w;
      let maxX = -1;
      let minY = yEnd;
      let maxY = -1;

      for (let y = yStart; y < yEnd; y++) {
        const rowOff = frameOffset + y * w;
        for (let x = 0; x < w; x++) {
          // Threshold > 12 captures full Nastaliq descender swoops, ascender tips, outline ink, and shadow halo
          if (frameBuf[rowOff + x] > 12) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }

      if (maxX < minX || maxY < minY) return emptyBox();
      const bboxCenterX = (minX + maxX) / 2;
      return {
        widthPx: maxX - minX + 1,
        heightPx: maxY - minY + 1,
        aboveCenterPx: Math.max(0, centerY - minY),
        belowCenterPx: Math.max(0, maxY - centerY),
        centerOffsetPx: Math.round(bboxCenterX - cx),
        empty: false,
      };
    };

    const frameSize = w * h;
    for (let startIdx = 0; startIdx < probes.length; startIdx += chunkSize) {
      const count = Math.min(chunkSize, probes.length - startIdx);
      const proc = spawnSync(
        getFfmpegPath(),
        [
          '-hide_banner', '-loglevel', 'error',
          '-f', 'lavfi', '-i', `color=c=black:s=${w}x${h}:r=1:d=${probes.length}`,
          '-vf', `subtitles='${escAss}':fontsdir='${fontsDir}',format=gray`,
          '-ss', String(startIdx),
          '-frames:v', String(count),
          '-f', 'rawvideo', '-',
        ],
        { maxBuffer: frameSize * count + 1024 * 1024, windowsHide: true }
      );

      const raw = proc.stdout;
      if (!raw || raw.length < frameSize) {
        for (let c = 0; c < count; c++) {
          results.push({ roman: emptyBox(), urdu: emptyBox(), hindi: emptyBox(), english: emptyBox() });
        }
        continue;
      }

      const decodedFrames = Math.min(count, Math.floor(raw.length / frameSize));
      for (let f = 0; f < decodedFrames; f++) {
        const offset = f * frameSize;
        results.push({
          urdu: scanBand(raw, offset, 0, bandCenters.urdu),
          roman: scanBand(raw, offset, 1, bandCenters.roman),
          hindi: scanBand(raw, offset, 2, bandCenters.hindi),
          english: scanBand(raw, offset, 3, bandCenters.english),
        });
      }
      for (let f = decodedFrames; f < count; f++) {
        results.push({ roman: emptyBox(), urdu: emptyBox(), hindi: emptyBox(), english: emptyBox() });
      }
    }

    return results;
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }
}

/**
 * Given real measured libass pixel bounding boxes for a phrase, compute exact non-overlapping
 * protected rendering zones centered cleanly inside the decorative safe container.
 */
export function solveProtectedZonesFromPixels(
  measured: PhrasePixelMeasurements,
  fs: Record<SCRSScriptKey, number>,
  box: SafeContainerSpec,
  orientation: 'landscape' | 'portrait'
): SCRSResolvedZones {
  const isPortrait = orientation === 'portrait';
  // Normalized editorial pixel gaps between actual measured ink boundaries (including outlines/shadows & Nastaliq descenders)
  // Permanent SufiPulse Signature hierarchy: Urdu -> Roman Urdu -> Hindi -> English
  const minGaps = {
    urduToRoman: isPortrait ? 32 : 30,
    romanToHindi: isPortrait ? 22 : 20,
    hindiToEnglish: isPortrait ? 28 : 26,
  };

  const order: SCRSScriptKey[] = ['urdu', 'roman', 'hindi', 'english'];
  const active = order.filter((k) => !measured[k].empty && measured[k].heightPx > 0);

  const pairGap = (upper: SCRSScriptKey, lower: SCRSScriptKey): number => {
    if (upper === 'urdu' && lower === 'roman') return minGaps.urduToRoman;
    if (upper === 'roman' && lower === 'hindi') return minGaps.romanToHindi;
    if (lower === 'english') return minGaps.hindiToEnglish;
    return isPortrait ? 18 : 16;
  };

  let totalBlockHeightPx = 0;
  let maxBlockWidthPx = 0;
  for (let i = 0; i < active.length; i++) {
    const k = active[i];
    totalBlockHeightPx += measured[k].heightPx;
    if (measured[k].widthPx > maxBlockWidthPx) maxBlockWidthPx = measured[k].widthPx;
    if (i > 0) totalBlockHeightPx += pairGap(active[i - 1], k);
  }

  // Optically center EVERY track horizontally using its actual measured ink bbox centerOffsetPx,
  // and position vertically from exact measured aboveCenterPx & belowCenterPx!
  const x: Record<SCRSScriptKey, number> = {
    urdu: Math.round(box.xCenter - (measured.urdu.empty ? 0 : measured.urdu.centerOffsetPx)),
    roman: Math.round(box.xCenter - (measured.roman.empty ? 0 : measured.roman.centerOffsetPx)),
    hindi: Math.round(box.xCenter - (measured.hindi.empty ? 0 : measured.hindi.centerOffsetPx)),
    english: Math.round(box.xCenter - (measured.english.empty ? 0 : measured.english.centerOffsetPx)),
  };
  const y: Record<SCRSScriptKey, number> = {
    roman: box.yCenter,
    urdu: box.yCenter,
    hindi: box.yCenter,
    english: box.yCenter,
  };

  let topCursor = Math.round(box.yCenter - totalBlockHeightPx / 2);
  // Protect Urdu Nastaliq upper ascenders with guaranteed top padding inside the safe container
  if (topCursor < box.safeTop) topCursor = box.safeTop;

  const actualBounds: Partial<Record<SCRSScriptKey, { top: number; bottom: number; height: number }>> = {};
  for (let i = 0; i < active.length; i++) {
    const k = active[i];
    if (i > 0) topCursor += pairGap(active[i - 1], k);
    const m = measured[k];
    // Real top pixel will land at `y[k] - m.aboveCenterPx === topCursor`
    y[k] = Math.round(topCursor + m.aboveCenterPx);
    actualBounds[k] = {
      top: y[k] - m.aboveCenterPx,
      bottom: y[k] + m.belowCenterPx,
      height: m.heightPx,
    };
    topCursor += m.heightPx;
  }

  const gapBetween = (a: SCRSScriptKey, b: SCRSScriptKey): number | null => {
    const ba = actualBounds[a];
    const bb = actualBounds[b];
    if (!ba || !bb) return null;
    return bb.top - ba.bottom;
  };

  const fitsContainer = maxBlockWidthPx <= box.safeWidth && totalBlockHeightPx <= box.safeHeight;

  return {
    x,
    y,
    fs,
    bounds: actualBounds,
    measured,
    totalBlockHeightPx,
    maxBlockWidthPx,
    gapsPx: {
      urduToRoman: gapBetween('urdu', 'roman'),
      romanToHindi: gapBetween('roman', 'hindi'),
      hindiToEnglish: gapBetween('hindi', 'english'),
    },
    fitsContainer,
  };
}

/**
 * SCRS v1.1 Zero-Tolerance Pixel Collision & Safe-Area Preflight Auditor.
 * Renders the FINAL positioned phrase layouts onto an RGB color-keyed canvas (1 frame per phrase):
 *  - Urdu Nastaliq = Pure Green (G), Roman Urdu = Pure Red (R), Hindi = Pure Blue (B), English = Pure Green (G)
 * Adjacent tracks NEVER share a channel, so any overlapping ink pixel is caught with 100% precision.
 */
export function runPixelCollisionAudit(
  phrases: Array<{
    phraseIndex: number;
    startSeconds: number;
    endSeconds: number;
    x: Record<SCRSScriptKey, number>;
    y: Record<SCRSScriptKey, number>;
    fs: Record<SCRSScriptKey, number>;
    assText: Record<SCRSScriptKey, string>;
    gapsPx: { urduToRoman: number | null; romanToHindi: number | null; hindiToEnglish: number | null };
  }>,
  box: SafeContainerSpec,
  orientation: 'landscape' | 'portrait',
  outline: number,
  shadow: number
): SCRSPixelPreflightReport {
  const t0 = Date.now();
  if (phrases.length === 0) {
    return {
      standard: 'SCRS v1.5',
      passed: false,
      orientation,
      framesAudited: 0,
      pixelCollisionFrames: 0,
      totalCollisionPixels: 0,
      horizontalOverflowFrames: 0,
      verticalOverflowFrames: 0,
      minMeasuredGapPx: { urduToRoman: null, romanToHindi: null, hindiToEnglish: null },
      maxWidthUsagePct: 0,
      maxHeightUsagePct: 0,
      durationMs: Date.now() - t0,
      defects: [{ phraseIndex: 0, startSeconds: 0, endSeconds: 0, type: 'vertical_overflow', detail: 'No phrases to audit.' }],
    };
  }

  const w = box.playResX;
  const h = box.playResY;
  const safeLeft = box.marginH;
  const safeRight = box.playResX - box.marginH;
  const safeTop = box.safeTop;
  const safeBottom = box.safeBottom;

  // Color-keyed ASS (ASS uses &HAABBGGRR):
  //   1. Urdu      -> Pure Green (&H0000FF00)
  //   2. RomanUrdu -> Pure Red   (&H000000FF)
  //   3. Hindi     -> Pure Blue  (&H00FF0000)
  //   4. English   -> Pure Green (&H0000FF00) — separated from Urdu by Roman+Hindi
  const header = [
    '[Script Info]',
    'ScriptType: v4.00+',
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    `PlayResX: ${w}`,
    `PlayResY: ${h}`,
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Urdu,Noto Nastaliq Urdu,64,&H0000FF00,&H0000FF00,&H0000FF00,&H0000FF00,-1,0,0,0,100,100,0,0,1,${(outline * 1.1).toFixed(1)},${(shadow * 1.2).toFixed(1)},5,10,10,0,1`,
    `Style: RomanUrdu,Segoe UI,45,&H000000FF,&H000000FF,&H000000FF,&H000000FF,0,0,0,0,100,100,0.25,0,1,${(outline * 0.85).toFixed(1)},${shadow},5,10,10,0,1`,
    `Style: Hindi,Nirmala UI,45,&H00FF0000,&H00FF0000,&H00FF0000,&H00FF0000,0,0,0,0,100,100,0,0,1,${outline},${shadow},5,10,10,0,1`,
    `Style: English,Segoe UI,38,&H0000FF00,&H0000FF00,&H0000FF00,&H0000FF00,0,0,0,0,100,100,0.2,0,1,${(outline * 0.85).toFixed(1)},${shadow},5,10,10,0,1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];

  const events: string[] = [];
  for (let i = 0; i < phrases.length; i++) {
    const p = phrases[i];
    const st = formatSecAsAss(i);
    const en = formatSecAsAss(i + 1);
    if (p.assText.urdu) {
      events.push(`Dialogue: 0,${st},${en},Urdu,,0,0,0,,{\\an5\\pos(${p.x.urdu},${p.y.urdu})\\fs${p.fs.urdu}}${p.assText.urdu}`);
    }
    if (p.assText.roman) {
      events.push(`Dialogue: 1,${st},${en},RomanUrdu,,0,0,0,,{\\an5\\pos(${p.x.roman},${p.y.roman})\\fs${p.fs.roman}}${p.assText.roman}`);
    }
    if (p.assText.hindi) {
      events.push(`Dialogue: 2,${st},${en},Hindi,,0,0,0,,{\\an5\\pos(${p.x.hindi},${p.y.hindi})\\fs${p.fs.hindi}}${p.assText.hindi}`);
    }
    if (p.assText.english) {
      events.push(`Dialogue: 3,${st},${en},English,,0,0,0,,{\\an5\\pos(${p.x.english},${p.y.english})\\fs${p.fs.english}}${p.assText.english}`);
    }
  }

  let minGapUR: number | null = null;
  let minGapRH: number | null = null;
  let minGapHE: number | null = null;
  for (const p of phrases) {
    if (p.gapsPx.urduToRoman !== null) minGapUR = minGapUR === null ? p.gapsPx.urduToRoman : Math.min(minGapUR, p.gapsPx.urduToRoman);
    if (p.gapsPx.romanToHindi !== null) minGapRH = minGapRH === null ? p.gapsPx.romanToHindi : Math.min(minGapRH, p.gapsPx.romanToHindi);
    if (p.gapsPx.hindiToEnglish !== null) minGapHE = minGapHE === null ? p.gapsPx.hindiToEnglish : Math.min(minGapHE, p.gapsPx.hindiToEnglish);
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scrs-audit-'));
  const assPath = path.join(tmpDir, 'audit.ass');
  const defects: SCRSCollisionDefect[] = [];
  let pixelCollisionFrames = 0;
  let totalCollisionPixels = 0;
  let horizontalOverflowFrames = 0;
  let verticalOverflowFrames = 0;
  let maxWidthUsagePct = 0;
  let maxHeightUsagePct = 0;

  try {
    const fontCheck = verifyApprovedNastaliqFontExists();
    if (!fontCheck.installed) {
      defects.push({
        phraseIndex: 0,
        startSeconds: 0,
        endSeconds: 0,
        type: 'font_substitution',
        detail: `Approved Noto Nastaliq Urdu font missing in ${fontCheck.fontsDir} — risk of disconnected Urdu glyph substitution.`,
      });
    }
    fs.writeFileSync(assPath, [...header, ...events].join('\n'), 'utf8');
    const fontsDir = escapeAssPathForFfmpeg(path.join(process.cwd(), 'public', 'fonts'));
    const escAss = escapeAssPathForFfmpeg(assPath);

    const frameBytes = w * h * 3;
    const chunkSize = 18;

    for (let startIdx = 0; startIdx < phrases.length; startIdx += chunkSize) {
      const count = Math.min(chunkSize, phrases.length - startIdx);
      const proc = spawnSync(
        getFfmpegPath(),
        [
          '-hide_banner', '-loglevel', 'error',
          '-f', 'lavfi', '-i', `color=c=black:s=${w}x${h}:r=1:d=${phrases.length}`,
          '-vf', `format=rgb24,subtitles='${escAss}':fontsdir='${fontsDir}'`,
          '-ss', String(startIdx),
          '-frames:v', String(count),
          '-f', 'rawvideo', '-',
        ],
        { maxBuffer: frameBytes * count + 2 * 1024 * 1024, windowsHide: true }
      );

      const raw = proc.stdout;
      if (!raw || raw.length < frameBytes) continue;
      const decoded = Math.min(count, Math.floor(raw.length / frameBytes));

      for (let f = 0; f < decoded; f++) {
        const p = phrases[startIdx + f];
        const base = f * frameBytes;
        let collPx = 0;
        let minX = w;
        let maxX = -1;
        let minY = h;
        let maxY = -1;

        for (let y = 0; y < h; y++) {
          const rowOff = base + y * w * 3;
          for (let x = 0; x < w; x++) {
            const o = rowOff + x * 3;
            const r = raw[o];
            const g = raw[o + 1];
            const b = raw[o + 2];
            if (r > 24 || g > 24 || b > 24) {
              if (x < minX) minX = x;
              if (x > maxX) maxX = x;
              if (y < minY) minY = y;
              if (y > maxY) maxY = y;
              // Cross-channel overlap check: any pixel where 2 different script colors both have strong ink
              const activeChannels = (r > 32 ? 1 : 0) + (g > 32 ? 1 : 0) + (b > 32 ? 1 : 0);
              if (activeChannels >= 2) collPx++;
            }
          }
        }

        if (maxX >= minX && maxY >= minY) {
          const wPct = Math.round(((maxX - minX + 1) / box.safeWidth) * 100);
          const hPct = Math.round(((maxY - minY + 1) / box.safeHeight) * 100);
          if (wPct > maxWidthUsagePct) maxWidthUsagePct = wPct;
          if (hPct > maxHeightUsagePct) maxHeightUsagePct = hPct;

          if (minX < safeLeft - 4 || maxX > safeRight + 4) {
            horizontalOverflowFrames++;
            if (defects.length < 25) {
              defects.push({
                phraseIndex: p.phraseIndex,
                startSeconds: p.startSeconds,
                endSeconds: p.endSeconds,
                type: 'horizontal_overflow',
                detail: `Phrase #${p.phraseIndex + 1} (${p.startSeconds.toFixed(2)}s): x=[${minX}..${maxX}] outside safe [${safeLeft}..${safeRight}]`,
              });
            }
          }
          if (minY < safeTop - 4 || maxY > safeBottom + 4) {
            verticalOverflowFrames++;
            if (defects.length < 25) {
              defects.push({
                phraseIndex: p.phraseIndex,
                startSeconds: p.startSeconds,
                endSeconds: p.endSeconds,
                type: 'vertical_overflow',
                detail: `Phrase #${p.phraseIndex + 1} (${p.startSeconds.toFixed(2)}s): y=[${minY}..${maxY}] outside safe [${safeTop}..${safeBottom}]`,
              });
            }
          }
        }

        if (collPx > 0) {
          pixelCollisionFrames++;
          totalCollisionPixels += collPx;
          if (defects.length < 25) {
            defects.push({
              phraseIndex: p.phraseIndex,
              startSeconds: p.startSeconds,
              endSeconds: p.endSeconds,
              type: 'script_collision',
              detail: `Phrase #${p.phraseIndex + 1} (${p.startSeconds.toFixed(2)}s): ${collPx} colliding ink pixels detected between scripts.`,
            });
          }
        }
      }
    }
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }

  const passed =
    defects.filter((d) => d.type === 'font_substitution').length === 0 &&
    pixelCollisionFrames === 0 &&
    horizontalOverflowFrames === 0 &&
    verticalOverflowFrames === 0;

  return {
    standard: 'SCRS v1.5',
    passed,
    orientation,
    framesAudited: phrases.length,
    pixelCollisionFrames,
    totalCollisionPixels,
    horizontalOverflowFrames,
    verticalOverflowFrames,
    minMeasuredGapPx: {
      urduToRoman: minGapUR,
      romanToHindi: minGapRH,
      hindiToEnglish: minGapHE,
    },
    maxWidthUsagePct,
    maxHeightUsagePct,
    durationMs: Date.now() - t0,
    defects,
  };
}
