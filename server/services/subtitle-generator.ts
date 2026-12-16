/**
 * server/services/subtitle-generator.ts
 *
 * Synchronized Multilingual Subtitle Compiler for SufiPulse Pipeline.
 * 
 * Features:
 *  - Nastaliq Arabic script typography (Noto Nastaliq Urdu / Segoe UI) with proper RTL shaping.
 *  - Exact Karaoke \k duration reconciliation (sum of \k durations === line total duration to the centisecond).
 *  - Dual-Subtitle ASS (Calligraphy/Nastaliq on top + English translation below).
 *  - Standard WebVTT (.vtt) and SubRip (.srt).
 */

import fs from 'node:fs';
import path from 'node:path';
import type { MultilingualPackage, MultilingualLineEntry } from './multilingual-pipeline';
import { normalizeRenderedCaptionLine } from '@/lib/transliteration';
import type { CaptionStyleOverrides } from '@/lib/hybrid-studio-dependencies';
import {
  buildPerformedPhrases,
  buildProgressiveStepsForPhrase,
  compileProgressiveQuadAss,
  formatRomanActiveWordAss,
  getSafeContainer,
  type CaptionRenderMode,
  type CaptionIntegrityReport,
} from './progressive-caption-engine';

export type { CaptionRenderMode, CaptionIntegrityReport };

export interface SubtitleCompileResult {
  vtt: string;
  srt: string;
  ass: string;
}

export function formatVttTime(seconds: number): string {
  const totalMs = Math.max(0, Math.round(seconds * 1000));
  const hh = Math.floor(totalMs / 3600000);
  const mm = Math.floor((totalMs % 3600000) / 60000);
  const ss = Math.floor((totalMs % 60000) / 1000);
  const ms = totalMs % 1000;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

export function formatSrtTime(seconds: number): string {
  return formatVttTime(seconds).replace('.', ',');
}

export function formatAssTime(seconds: number): string {
  const totalMs = Math.max(0, Math.round(seconds * 1000));
  const h = Math.floor(totalMs / 3600000);
  const mm = Math.floor((totalMs % 3600000) / 60000);
  const ss = Math.floor((totalMs % 60000) / 1000);
  const cs = Math.floor((totalMs % 1000) / 10);
  return `${h}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function getTextForLanguage(line: MultilingualLineEntry, langCode: string): string {
  if (line.isProductionDirection) return '';
  let raw = '';
  // STRICT NO-FALLBACK INVARIANT: Never substitute `line.originalText` for a missing language track!
  switch (langCode) {
    case 'ur':
      raw = line.urduNastaliq || '';
      break;
    case 'en':
      raw = line.englishTranslation || '';
      break;
    case 'en-rom':
      raw = line.romanUrdu || '';
      break;
    case 'ur-deva':
      raw = line.devanagariUrdu || '';
      break;
    default:
      raw = line.additionalLanguages?.[langCode] || '';
      break;
  }
  return normalizeRenderedCaptionLine(raw);
}

function clampEntryAgainstVocalOnsetConfig(
  entry: MultilingualLineEntry,
  pkg: MultilingualPackage
): { start: number; end: number } | null {
  const cfg = pkg.vocalOnsetConfig;
  const minOnset = Math.max(0, Number(cfg?.firstVocalOnsetSeconds || 0));
  const maxLastEnd =
    cfg?.lockedLastVocalEnd && typeof cfg?.lastVocalEndSeconds === 'number'
      ? Number(cfg.lastVocalEndSeconds)
      : pkg.masterDurationSeconds > 0
      ? pkg.masterDurationSeconds
      : Infinity;

  let start = Math.max(minOnset, Number(entry.startSeconds || 0));
  let end = Math.min(maxLastEnd, Number(entry.endSeconds || 0));

  if (Array.isArray(cfg?.instrumentalIntervals)) {
    for (const iv of cfg!.instrumentalIntervals) {
      if (iv.source !== 'admin_override' || iv.kind === 'introduction') continue;
      if (start >= iv.startSeconds - 0.01 && end <= iv.endSeconds + 0.01) {
        return null;
      }
      if (start < iv.startSeconds && end > iv.startSeconds && end <= iv.endSeconds) {
        end = iv.startSeconds;
      } else if (start >= iv.startSeconds && start < iv.endSeconds && end > iv.endSeconds) {
        start = iv.endSeconds;
      }
    }
  }

  if (end <= start + 0.02) return null;
  if (pkg.masterDurationSeconds > 0 && start >= pkg.masterDurationSeconds - 0.02) return null;
  return { start, end };
}

export function compileVtt(pkg: MultilingualPackage, langCode: string): string {
  const lines: string[] = ['WEBVTT', `NOTE Language: ${langCode}`, `NOTE Revision: ${pkg.revision}`, ''];

  let cueIdx = 1;
  for (const entry of pkg.lines) {
    const text = getTextForLanguage(entry, langCode);
    if (!text) continue;
    const win = clampEntryAgainstVocalOnsetConfig(entry, pkg);
    if (!win) continue;

    const start = formatVttTime(win.start);
    const end = formatVttTime(win.end);

    lines.push(String(cueIdx));
    lines.push(`${start} --> ${end}`);
    lines.push(text);
    lines.push('');
    cueIdx++;
  }

  return lines.join('\n');
}

export function compileSrt(pkg: MultilingualPackage, langCode: string): string {
  const lines: string[] = [];

  let cueIdx = 1;
  for (const entry of pkg.lines) {
    const text = getTextForLanguage(entry, langCode);
    if (!text) continue;
    const win = clampEntryAgainstVocalOnsetConfig(entry, pkg);
    if (!win) continue;

    const start = formatSrtTime(win.start);
    const end = formatSrtTime(win.end);

    lines.push(String(cueIdx));
    lines.push(`${start} --> ${end}`);
    lines.push(text);
    lines.push('');
    cueIdx++;
  }

  return lines.join('\n');
}

/**
 * Builds single-track or dual-track Advanced SubStation Alpha (.ass) strictly adhering to SCRS v1.5:
 *  - Complete poetic sentences displayed from cue onset to cue end.
 *  - Urdu Nastaliq (`ur`), Devanagari (`ur-deva`), and English (`en`) remain 100% Static White (&H00FFFFFF&).
 *  - Roman Urdu (`en-rom`) displays the complete sentence in White (&H00FFFFFF&) and highlights ONLY
 *    the currently sung word in Gold (#FFC83D -> &H003DC8FF&) using verified vocal timestamps.
 */
export function compileAss(
  pkg: MultilingualPackage,
  options?: {
    dualSubtitle?: boolean;
    primaryLang?: string;
    secondaryLang?: string;
    enableKaraoke?: boolean;
    orientation?: 'landscape' | 'portrait';
    captionMode?: CaptionRenderMode;
  }
): string {
  const dual = options?.dualSubtitle !== false;
  const primLang = options?.primaryLang || 'ur';
  const secLang = options?.secondaryLang || 'en';
  const enableRomanHighlight = options?.enableKaraoke !== false && (options?.captionMode ?? 'progressive_word') !== 'vocal_phrase';
  const orientation = options?.orientation || 'landscape';
  const isPortrait = orientation === 'portrait';
  const box = getSafeContainer(orientation);

  const playResX = isPortrait ? 1080 : 1920;
  const playResY = isPortrait ? 1920 : 1080;
  const marginH = Math.round(playResX * 0.075);

  const fontForLang = (lang: string): { name: string; size: number; bold: number } => {
    if (lang === 'ur') return { name: 'Noto Nastaliq Urdu', size: isPortrait ? 52 : 60, bold: -1 };
    if (lang === 'ur-deva') return { name: 'Nirmala UI', size: isPortrait ? 42 : 48, bold: 0 };
    if (lang === 'en-rom') return { name: 'Segoe UI', size: isPortrait ? 42 : 48, bold: 0 };
    return { name: 'Segoe UI', size: isPortrait ? 36 : 42, bold: 0 };
  };

  const primFont = fontForLang(primLang);
  const secFont = fontForLang(secLang);

  const doc: string[] = [
    '[Script Info]',
    '; Script generated by SufiPulse Signature Caption Engine (SCRS v1.5)',
    `Title: SufiPulse Release Master (Rev ${pkg.revision}) [${orientation.toUpperCase()}]`,
    'ScriptType: v4.00+',
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    'YCbCr Matrix: TV.709',
    `PlayResX: ${playResX}`,
    `PlayResY: ${playResY}`,
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Mystic_Primary,${primFont.name},${primFont.size},&H00FFFFFF,&H003DC8FF,&H0008080A,&HA0000000,${primFont.bold},0,0,0,100,100,0,0,1,3.0,1.4,5,${marginH},${marginH},0,1`,
    `Style: Mystic_Secondary,${secFont.name},${secFont.size},&H00FFFFFF,&H00FFFFFF,&H0008080A,&HA0000000,${secFont.bold},0,0,0,100,100,0,0,1,2.5,1.2,5,${marginH},${marginH},0,1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];

  const xCenter = Math.round(playResX * 0.50);
  const yMid = Math.round(playResY * 0.50);

  // Exclusive Roman Urdu word-level golden highlighting on `en-rom.ass` single-track exports
  if (!dual && primLang === 'en-rom') {
    const phrases = buildPerformedPhrases(pkg, orientation);
    const mode: CaptionRenderMode = enableRomanHighlight ? 'progressive_word' : 'vocal_phrase';
    for (const phrase of phrases) {
      const steps = buildProgressiveStepsForPhrase(phrase, mode);
      for (const step of steps) {
        if (!step.romanText) continue;
        const start = formatAssTime(step.startSeconds);
        const end = formatAssTime(step.endSeconds);
        if (start === end) continue;
        const formatted = formatRomanActiveWordAss(
          step.fullRomanText || step.romanText,
          enableRomanHighlight ? step.activeRomanWordIndex : null,
          primFont.size,
          box.safeWidth
        );
        doc.push(`Dialogue: 0,${start},${end},Mystic_Primary,,0,0,0,,{\\an5\\pos(${xCenter},${yMid})}${formatted}`);
      }
    }
    return doc.join('\n');
  }

  for (const entry of pkg.lines) {
    if (entry.isProductionDirection) continue;

    const start = formatAssTime(entry.startSeconds);
    const end = formatAssTime(entry.endSeconds);
    if (start === end) continue;

    const primText = getTextForLanguage(entry, primLang);
    const secText = getTextForLanguage(entry, secLang);
    if (!primText && !secText) continue;

    if (dual && secText && primText) {
      const urduLineBreakCount = primText.match(/\\N|\n/g)?.length || 0;
      const engLineBreakCount = secText.match(/\\N|\n/g)?.length || 0;

      const urduCharWrapThreshold = isPortrait ? 26 : 48;
      const engCharWrapThreshold = isPortrait ? 30 : 54;

      const urduLines = Math.max(1, urduLineBreakCount + 1 + (primText.length > urduCharWrapThreshold ? 1 : 0));
      const engLines = Math.max(1, engLineBreakCount + 1 + (secText.length > engCharWrapThreshold ? 1 : 0));

      const urduLineHeight = isPortrait ? 62 : 70;
      const engLineHeight = isPortrait ? 38 : 44;
      const interLangGap = isPortrait ? 34 : 32;

      const hUrdu = urduLines * urduLineHeight;
      const hEng = engLines * engLineHeight;
      const hTotal = hUrdu + interLangGap + hEng;
      const yTop = yMid - Math.round(hTotal / 2);
      const yUrdu = Math.round(yTop + hUrdu / 2);
      const yEnglish = Math.round(yTop + hUrdu + interLangGap + hEng / 2);

      doc.push(`Dialogue: 0,${start},${end},Mystic_Primary,,0,0,0,,{\\an5\\pos(${xCenter},${yUrdu})}${primText}`);
      doc.push(`Dialogue: 1,${start},${end},Mystic_Secondary,,0,0,0,,{\\an5\\pos(${xCenter},${yEnglish})}${secText}`);
    } else {
      const activeText = primText || secText;
      const styleName = primText ? 'Mystic_Primary' : 'Mystic_Secondary';
      doc.push(`Dialogue: 0,${start},${end},${styleName},,0,0,0,,{\\an5\\pos(${xCenter},${yMid})}${activeText}`);
    }
  }

  return doc.join('\n');
}


export function compileQuadMusicAss(
  pkg: MultilingualPackage,
  orientation: 'landscape' | 'portrait' = 'landscape',
  mode: CaptionRenderMode = 'progressive_word'
): string {
  return compileProgressiveQuadAss(pkg, { orientation, mode }).ass;
}

export interface CaptionValidationBundle {
  mode: CaptionRenderMode;
  landscape: CaptionIntegrityReport;
  portrait: CaptionIntegrityReport;
  passed: boolean;
  updatedAt: string;
}

export function exportAllSubtitles(
  pkg: MultilingualPackage,
  outputDir: string,
  options?: { captionMode?: CaptionRenderMode; styleOverrides?: CaptionStyleOverrides }
): Record<string, SubtitleCompileResult> & { __validation?: CaptionValidationBundle } {
  fs.mkdirSync(outputDir, { recursive: true });

  const captionMode: CaptionRenderMode = options?.captionMode || 'progressive_word';
  const results: Record<string, SubtitleCompileResult> & { __validation?: CaptionValidationBundle } = {};
  const langCodes = Object.keys(pkg.languages);

  for (const lang of langCodes) {
    const vtt = compileVtt(pkg, lang);
    const srt = compileSrt(pkg, lang);
    const ass = compileAss(pkg, {
      dualSubtitle: false,
      primaryLang: lang,
      enableKaraoke: captionMode !== 'vocal_phrase',
      captionMode,
    });

    fs.writeFileSync(path.join(outputDir, `${lang}.vtt`), vtt, 'utf8');
    fs.writeFileSync(path.join(outputDir, `${lang}.srt`), srt, 'utf8');
    fs.writeFileSync(path.join(outputDir, `${lang}.ass`), ass, 'utf8');

    results[lang] = { vtt, srt, ass };
  }

  // SCRS v1.0 Pixel-Measured Progressive 4-Language Music Master (16:9 Landscape)
  const landscapeCompiled = compileProgressiveQuadAss(pkg, {
    orientation: 'landscape',
    mode: captionMode,
    enablePixelPreflight: true,
    styleOverrides: options?.styleOverrides,
  });
  fs.writeFileSync(path.join(outputDir, 'master_quad_roman_english_urdu_hindi.ass'), landscapeCompiled.ass, 'utf8');

  // SCRS v1.0 Pixel-Measured Progressive 4-Language Music Master (9:16 Portrait)
  const portraitCompiled = compileProgressiveQuadAss(pkg, {
    orientation: 'portrait',
    mode: captionMode,
    enablePixelPreflight: true,
    styleOverrides: options?.styleOverrides,
  });
  fs.writeFileSync(path.join(outputDir, 'master_quad_roman_english_urdu_hindi_portrait.ass'), portraitCompiled.ass, 'utf8');

  // Keep legacy filenames synchronized so all existing routes and drafts use the progressive engine automatically.
  fs.writeFileSync(path.join(outputDir, 'master_triple_roman_english_hindi.ass'), landscapeCompiled.ass, 'utf8');
  fs.writeFileSync(path.join(outputDir, 'master_triple_roman_english_hindi_portrait.ass'), portraitCompiled.ass, 'utf8');
  fs.writeFileSync(path.join(outputDir, 'master_dual_urdu_english.ass'), landscapeCompiled.ass, 'utf8');
  fs.writeFileSync(path.join(outputDir, 'master_dual_urdu_english_portrait.ass'), portraitCompiled.ass, 'utf8');

  const validation: CaptionValidationBundle = {
    mode: captionMode,
    landscape: landscapeCompiled.report,
    portrait: portraitCompiled.report,
    passed: landscapeCompiled.report.passed && portraitCompiled.report.passed,
    updatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(outputDir, 'caption_validation.json'), JSON.stringify(validation, null, 2), 'utf8');
  // Persist authoritative pixel-measured layout bundles so Cockpit Preview and FFmpeg Export share
  // ONE single source of truth for font sizes, safe boxes, colors, and exact (x, y) coordinates.
  fs.writeFileSync(
    path.join(outputDir, 'caption_layout_landscape.json'),
    JSON.stringify(landscapeCompiled.layoutBundle, null, 2),
    'utf8'
  );
  fs.writeFileSync(
    path.join(outputDir, 'caption_layout_portrait.json'),
    JSON.stringify(portraitCompiled.layoutBundle, null, 2),
    'utf8'
  );
  results.__validation = validation;

  return results;
}
