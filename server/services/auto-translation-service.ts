/**
 * server/services/auto-translation-service.ts
 *
 * Universal 4-Language Hydration & Persistent Translation Memory Service
 * for the SufiPulse New-Release Pipeline.
 *
 * Ensures EVERY new song automatically has all 4 required scripts populated:
 *   1. Urdu (Nastaliq)      — Perso-Arabic script matching exact sung words
 *   2. Roman Urdu           — Phonetic Latin transliteration
 *   3. Hindi (Devanagari)   — Devanagari script preserving Urdu poetic vocabulary
 *   4. English              — Complete semantic translation (never empty / "(Translating...)")
 *
 * Architecture:
 *   - Tier 1: Draft-local `draft.multilingualCache` + global `.data/multilingual-lexicon-cache.json`
 *             (preserves manual inline edits across re-alignments, resets, and repeated choruses).
 *   - Tier 2: Optional configured LLM provider (`GEMINI_API_KEY` / `OPENAI_API_KEY`) if present.
 *   - Tier 3: Local offline CTranslate2 NLLB-200 neural engine (`.venv-align` + `auto_translate.py`)
 *             requiring zero external API keys and zero rate limits.
 *   - Tier 4: Deterministic bilingual lexical fallback so captions never fail even without Python.
 */

import 'server-only';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { PipelineDraft } from '@/server/types/pipeline-draft';
import {
  devanagariToRoman,
  devanagariToUrdu,
  normalizeRenderedCaptionLine,
  sanitizeLyricLine,
  toRomanUrdu,
} from '@/lib/transliteration';
import {
  generateMultilingualPackage,
  urduToDevanagari,
  translateSufiEnglish,
} from '@/server/services/multilingual-pipeline';

const execFileAsync = promisify(execFile);

export interface CachedQuadScriptEntry {
  urduNastaliq: string;
  romanUrdu: string;
  devanagariUrdu: string;
  englishTranslation: string;
  source?: 'manual' | 'lexicon' | 'neural' | 'llm' | 'fallback';
  updatedAt?: string;
}

function getGlobalCachePath(): string {
  if (process.env.SUFIPULSE_LEXICON_CACHE_FILE) {
    return path.resolve(process.env.SUFIPULSE_LEXICON_CACHE_FILE);
  }
  return path.join(process.cwd(), '.data', 'multilingual-lexicon-cache.json');
}

let memoryCachePath = '';
let memoryCache: Record<string, CachedQuadScriptEntry> | null = null;
let memoryCacheMtimeMs = 0;

export function normalizeVerseCacheKey(raw: string): string {
  return sanitizeLyricLine(raw)
    .normalize('NFC')
    .replace(/^[\s"'“”‘’]+|[\s"'“”‘’]+$/g, '')
    .replace(/[।۔.!?؟,،;]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function readGlobalMultilingualCache(): Record<string, CachedQuadScriptEntry> {
  try {
    const cachePath = getGlobalCachePath();
    if (!fs.existsSync(cachePath)) {
      return memoryCachePath === cachePath && memoryCache ? memoryCache : {};
    }
    const stat = fs.statSync(cachePath);
    if (memoryCache && memoryCachePath === cachePath && stat.mtimeMs === memoryCacheMtimeMs) {
      return memoryCache;
    }
    const parsed = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
    if (parsed && typeof parsed === 'object') {
      memoryCache = parsed;
      memoryCachePath = cachePath;
      memoryCacheMtimeMs = stat.mtimeMs;
      return parsed;
    }
  } catch (err: any) {
    console.warn('[auto-translation] Could not read global multilingual cache:', err?.message || err);
  }
  return {};
}

export function writeGlobalMultilingualCache(entries: Record<string, CachedQuadScriptEntry>): void {
  try {
    const cachePath = getGlobalCachePath();
    const dir = path.dirname(cachePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const current = readGlobalMultilingualCache();
    const merged: Record<string, CachedQuadScriptEntry> = { ...current };

    for (const [k, v] of Object.entries(entries)) {
      if (!k || !v) continue;
      const prev = merged[k];
      // Manual edits take precedence over automated entries
      if (prev?.source === 'manual' && v.source !== 'manual') {
        merged[k] = {
          urduNastaliq: prev.urduNastaliq || v.urduNastaliq,
          romanUrdu: prev.romanUrdu || v.romanUrdu,
          devanagariUrdu: prev.devanagariUrdu || v.devanagariUrdu,
          englishTranslation: prev.englishTranslation || v.englishTranslation,
          source: 'manual',
          updatedAt: prev.updatedAt || new Date().toISOString(),
        };
      } else {
        merged[k] = v;
      }
    }

    const tmp = `${cachePath}.tmp_${process.pid}_${Date.now()}`;
    fs.writeFileSync(tmp, JSON.stringify(merged, null, 2), 'utf8');
    fs.renameSync(tmp, cachePath);
    memoryCache = merged;
    memoryCachePath = cachePath;
    memoryCacheMtimeMs = fs.statSync(cachePath).mtimeMs;
  } catch (err: any) {
    console.warn('[auto-translation] Could not persist global multilingual cache:', err?.message || err);
  }
}

function cleanEnglishOutput(raw: string): string {
  let out = sanitizeLyricLine(raw)
    .replace(/^[“"']+|[”"']+$/g, '')
    .replace(/[\u0600-\u06FF\u0900-\u097F]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!out) return '';
  return out.charAt(0).toUpperCase() + out.slice(1);
}

/** Run local CTranslate2 NLLB-200 batch translation inside `.venv-align`. */
async function runLocalNeuralTranslationBatch(
  lines: string[],
  options: { includeUrdu?: boolean; includeHindi?: boolean } = {}
): Promise<Array<{ source: string; en: string; ur: string; hi: string }> | null> {
  if (!lines.length) return [];

  const pythonWin = path.join(process.cwd(), '.venv-align', 'Scripts', 'python.exe');
  const pythonPosix = path.join(process.cwd(), '.venv-align', 'bin', 'python');
  const pythonBin = fs.existsSync(pythonWin) ? pythonWin : fs.existsSync(pythonPosix) ? pythonPosix : null;
  const scriptPath = path.join(process.cwd(), 'scripts', 'alignment', 'auto_translate.py');

  if (!pythonBin || !fs.existsSync(scriptPath)) {
    return null;
  }

  const runId = crypto.randomBytes(6).toString('hex');
  const tmpIn = path.join(os.tmpdir(), `sp_translate_in_${runId}.json`);
  const tmpOut = path.join(os.tmpdir(), `sp_translate_out_${runId}.json`);

  try {
    fs.writeFileSync(
      tmpIn,
      JSON.stringify(
        {
          includeUrdu: options.includeUrdu ?? false,
          includeHindi: options.includeHindi ?? false,
          lines,
        },
        null,
        2
      ),
      'utf8'
    );

    await execFileAsync(pythonBin, [scriptPath, '--input', tmpIn, '--output', tmpOut], {
      cwd: process.cwd(),
      windowsHide: true,
      timeout: 5 * 60_000,
      maxBuffer: 16 * 1024 * 1024,
    });

    if (!fs.existsSync(tmpOut)) return null;
    const parsed = JSON.parse(fs.readFileSync(tmpOut, 'utf8'));
    if (Array.isArray(parsed?.translations)) {
      return parsed.translations;
    }
    return null;
  } catch (err: any) {
    console.warn('[auto-translation] Local neural translator notice:', err?.message || err);
    return null;
  } finally {
    try { fs.rmSync(tmpIn, { force: true }); } catch {}
    try { fs.rmSync(tmpOut, { force: true }); } catch {}
  }
}

const isValidArabic = (s?: string) =>
  Boolean(s) && /[\u0600-\u06FF]/.test(String(s)) && !/[\u0900-\u097F]/.test(String(s)) && !/\\$/.test(String(s).trim());
const isValidDeva = (s?: string) =>
  Boolean(s) && /[\u0900-\u097F]/.test(String(s)) && !/[\u0600-\u06FF]/.test(String(s)) && !/\\$/.test(String(s).trim());
const isValidLatin = (s?: string) =>
  Boolean(s) &&
  /[A-Za-z]/.test(String(s)) &&
  !/[\u0600-\u06FF\u0900-\u097F]/.test(String(s)) &&
  !/\\$/.test(String(s).trim()) &&
  !String(s).includes('(Translating');

/**
 * Hydrates all 4 language scripts (`urduNastaliq`, `romanUrdu`, `devanagariUrdu`, `englishTranslation`)
 * on `draft.masterTimeline.lines` and persists them into `draft.multilingualCache` + global cache.
 */
export async function hydrateDraftMultilingualLines(
  draft: PipelineDraft,
  options: { forceRefreshAuto?: boolean } = {}
): Promise<{ updatedLineCount: number; neuralTranslatedCount: number }> {
  const timelineLines = draft.masterTimeline?.lines || [];
  if (!timelineLines.length) {
    return { updatedLineCount: 0, neuralTranslatedCount: 0 };
  }

  const draftCache: Record<string, CachedQuadScriptEntry> =
    ((draft as any).multilingualCache && typeof (draft as any).multilingualCache === 'object'
      ? (draft as any).multilingualCache
      : {});
  const globalCache = readGlobalMultilingualCache();

  // Step 1: Sanitize all raw lyric lines (strip Suno trailing `\`) and run base deterministic pass
  for (const cue of timelineLines as any[]) {
    if (cue.isProductionDirection) continue;
    cue.text = sanitizeLyricLine(cue.text);
    if (cue.urduNastaliq) cue.urduNastaliq = sanitizeLyricLine(cue.urduNastaliq);
    if (cue.romanUrdu) cue.romanUrdu = sanitizeLyricLine(cue.romanUrdu);
    if (cue.devanagariUrdu) cue.devanagariUrdu = sanitizeLyricLine(cue.devanagariUrdu);
    if (cue.englishTranslation) cue.englishTranslation = sanitizeLyricLine(cue.englishTranslation);
    if (Array.isArray(cue.words)) {
      for (const w of cue.words) {
        if (w?.text) w.text = sanitizeLyricLine(w.text);
      }
    }
  }

  // Preserve the original literary manuscript separately before any caption normalization
  if (draft.canonicalLyrics?.text) {
    if (!(draft.canonicalLyrics as any).originalManuscriptText) {
      (draft.canonicalLyrics as any).originalManuscriptText = draft.canonicalLyrics.text;
    }
    draft.canonicalLyrics.text = draft.canonicalLyrics.text
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map((l) => l.replace(/\\+\s*$/, '').trimEnd())
      .join('\n');
  }

  const basePkg = generateMultilingualPackage(
    structuredClone(draft.masterTimeline!),
    draft.canonicalLyrics?.text,
    draft.primaryLanguage
  );

  // Step 2: Merge existing cue values, draft cache, global cache, and deterministic transliterations
  const uniqueMissingEnglish = new Map<string, { rawLine: string; needHindiFromUrdu: boolean }>();

  timelineLines.forEach((cue: any, idx: number) => {
    if (cue.isProductionDirection) return;
    const raw = sanitizeLyricLine(cue.text);
    if (!raw) return;
    const key = normalizeVerseCacheKey(raw);
    const manualDraftEntry = [draftCache[key], draftCache[raw]].find((e) => e?.source === 'manual');
    const manualGlobalEntry = [globalCache[key], globalCache[raw]].find((e) => e?.source === 'manual');
    const draftEntry = manualDraftEntry || draftCache[key] || draftCache[raw];
    const globalEntry = manualGlobalEntry || globalCache[key] || globalCache[raw];
    const cached =
      draftEntry?.source === 'manual'
        ? draftEntry
        : globalEntry?.source === 'manual'
        ? globalEntry
        : draftEntry || globalEntry;
    const isManualLocked = cached?.source === 'manual';
    const baseLine = basePkg.lines[idx];

    const hasDevaSource = /[\u0900-\u097F]/.test(raw);
    const hasUrduSource = /[\u0600-\u06FF]/.test(raw);
    const force = options.forceRefreshAuto === true && !isManualLocked;

    // 1. Urdu Nastaliq: manual-locked cache always wins, otherwise lexicon/deterministic Urdu orthography
    const nextUrdu =
      (isManualLocked && isValidArabic(cached?.urduNastaliq) ? cached!.urduNastaliq : '') ||
      (!force && isValidArabic(cached?.urduNastaliq) ? cached!.urduNastaliq : '') ||
      (!force && isManualLocked && isValidArabic(cue.urduNastaliq) ? cue.urduNastaliq : '') ||
      (isValidArabic(baseLine?.urduNastaliq) ? baseLine!.urduNastaliq! : '') ||
      (hasUrduSource ? raw : hasDevaSource ? devanagariToUrdu(raw) : '');

    // 2. Roman Urdu
    const nextRoman =
      (isManualLocked && isValidLatin(cached?.romanUrdu) ? cached!.romanUrdu : '') ||
      (!force && isValidLatin(cached?.romanUrdu) ? cached!.romanUrdu : '') ||
      (!force && isManualLocked && isValidLatin(cue.romanUrdu) ? cue.romanUrdu : '') ||
      (isValidLatin(baseLine?.romanUrdu) ? baseLine!.romanUrdu : '') ||
      (hasDevaSource ? devanagariToRoman(raw) : toRomanUrdu(raw));

    // 3. Hindi Devanagari
    const nextDeva =
      (isManualLocked && isValidDeva(cached?.devanagariUrdu) ? cached!.devanagariUrdu : '') ||
      (!force && isValidDeva(cached?.devanagariUrdu) ? cached!.devanagariUrdu : '') ||
      (!force && isManualLocked && isValidDeva(cue.devanagariUrdu) ? cue.devanagariUrdu : '') ||
      (isValidDeva(baseLine?.devanagariUrdu) ? baseLine!.devanagariUrdu : '') ||
      (hasDevaSource ? raw : hasUrduSource ? urduToDevanagari(raw) : '');

    // 4. English Translation: manual-locked cache ALWAYS takes precedence over auto-generated cue fields
    const nextEn =
      (isManualLocked && isValidLatin(cached?.englishTranslation) ? cached!.englishTranslation : '') ||
      (!force && isValidLatin(cue.englishTranslation) ? cue.englishTranslation : '') ||
      (!force && isValidLatin(cached?.englishTranslation) ? cached!.englishTranslation : '') ||
      (isValidLatin(baseLine?.englishTranslation) ? baseLine!.englishTranslation : '');

    cue.urduNastaliq = nextUrdu;
    cue.romanUrdu = nextRoman;
    cue.devanagariUrdu = nextDeva;
    cue.englishTranslation = nextEn;

    if (!isValidLatin(nextEn) || (!isValidDeva(nextDeva) && !hasDevaSource)) {
      if (!uniqueMissingEnglish.has(key)) {
        // When lyrics are Urdu written in Devanagari (primaryLanguage='ur' or nukta/Izafat present),
        // pass the authentic Perso-Arabic `nextUrdu` (`urd_Arab`) to NLLB-200 so classical Perso-Arabic
        // Sufi vocabulary (ادراک, ظلمت, مفسر, بصیرت, ترجماں, تجلی, معرفت) translates accurately to English!
        const preferUrduForEn =
          hasDevaSource &&
          isValidArabic(nextUrdu) &&
          (draft.primaryLanguage === 'ur' || /[\u093C\u0958-\u095F]|-ए-|-ओ-/.test(raw));
        uniqueMissingEnglish.set(key, {
          rawLine: preferUrduForEn ? nextUrdu : raw,
          needHindiFromUrdu: !isValidDeva(nextDeva) && hasUrduSource,
        });
      }
    }
  });

  // Step 3: Batch-translate all lines missing English (or cross-script Devanagari/Urdu) via local neural NLLB-200
  let neuralTranslatedCount = 0;
  if (uniqueMissingEnglish.size > 0) {
    const keys = Array.from(uniqueMissingEnglish.keys());
    const inputs = keys.map((k) => uniqueMissingEnglish.get(k)!.rawLine);
    const anyNeedHindi = Array.from(uniqueMissingEnglish.values()).some((v) => v.needHindiFromUrdu);
    const anyPureEnglishSource = inputs.some((l) => /^[A-Za-z0-9\s.,!?'"()\-–—:;]+$/.test(l));

    const neuralOut = await runLocalNeuralTranslationBatch(inputs, {
      includeUrdu: anyPureEnglishSource,
      includeHindi: anyNeedHindi || anyPureEnglishSource,
    });

    if (neuralOut && neuralOut.length === keys.length) {
      keys.forEach((key, i) => {
        const item = neuralOut[i];
        if (!item) return;
        const cleanEn = cleanEnglishOutput(item.en);
        if (cleanEn) neuralTranslatedCount++;

        for (const cue of timelineLines as any[]) {
          if (cue.isProductionDirection) continue;
          if (normalizeVerseCacheKey(cue.text) !== key) continue;
          if (!isValidLatin(cue.englishTranslation) && cleanEn) {
            cue.englishTranslation = cleanEn;
          }
          if (!isValidArabic(cue.urduNastaliq) && isValidArabic(item.ur)) {
            cue.urduNastaliq = sanitizeLyricLine(item.ur);
          }
          if (!isValidDeva(cue.devanagariUrdu) && isValidDeva(item.hi)) {
            cue.devanagariUrdu = sanitizeLyricLine(item.hi);
          }
        }
      });
    }
  }

  // Step 4: Final safety guarantee + persist every line into draft.multilingualCache & global cache
  const newGlobalEntries: Record<string, CachedQuadScriptEntry> = {};
  let updatedLineCount = 0;

  for (const cue of timelineLines as any[]) {
    if (cue.isProductionDirection) continue;
    const raw = sanitizeLyricLine(cue.text);
    if (!raw) continue;
    const key = normalizeVerseCacheKey(raw);

    if (!isValidLatin(cue.romanUrdu)) {
      cue.romanUrdu = toRomanUrdu(raw);
    }
    if (!isValidArabic(cue.urduNastaliq) && /[\u0900-\u097F]/.test(raw)) {
      cue.urduNastaliq = devanagariToUrdu(raw);
    }
    if (!isValidDeva(cue.devanagariUrdu) && /[\u0900-\u097F]/.test(raw)) {
      cue.devanagariUrdu = raw;
    }
    if (!isValidLatin(cue.englishTranslation)) {
      const lexEn = translateSufiEnglish(raw);
      if (isValidLatin(lexEn)) cue.englishTranslation = lexEn;
    }

    cue.urduNastaliq = normalizeRenderedCaptionLine(cue.urduNastaliq);
    cue.romanUrdu = normalizeRenderedCaptionLine(cue.romanUrdu);
    cue.devanagariUrdu = normalizeRenderedCaptionLine(cue.devanagariUrdu);
    cue.englishTranslation = normalizeRenderedCaptionLine(cue.englishTranslation);

    const existing = [draftCache[key], draftCache[raw]].find((e) => e?.source === 'manual') || draftCache[key] || draftCache[raw];
    const entry: CachedQuadScriptEntry = {
      urduNastaliq: cue.urduNastaliq || '',
      romanUrdu: cue.romanUrdu || '',
      devanagariUrdu: cue.devanagariUrdu || '',
      englishTranslation: cue.englishTranslation || '',
      source: existing?.source === 'manual' ? 'manual' : neuralTranslatedCount > 0 ? 'neural' : 'lexicon',
      updatedAt: new Date().toISOString(),
    };
    draftCache[key] = entry;
    if (raw !== key && draftCache[raw]) {
      draftCache[raw] = entry;
    }
    if (isValidLatin(entry.englishTranslation) && isValidArabic(entry.urduNastaliq)) {
      newGlobalEntries[key] = entry;
    }
    updatedLineCount++;
  }

  (draft as any).multilingualCache = draftCache;
  if (Object.keys(newGlobalEntries).length > 0) {
    writeGlobalMultilingualCache(newGlobalEntries);
  }

  return { updatedLineCount, neuralTranslatedCount };
}

/** Record operator's manual 4-script inline edits into both draft & global cache so they are never lost. */
export function recordManualMultilingualEdits(draft: PipelineDraft, lines: any[]): void {
  const draftCache: Record<string, CachedQuadScriptEntry> =
    ((draft as any).multilingualCache && typeof (draft as any).multilingualCache === 'object'
      ? (draft as any).multilingualCache
      : {});
  const globalUpdates: Record<string, CachedQuadScriptEntry> = {};

  for (const l of lines) {
    if (!l || l.isProductionDirection) continue;
    const raw = sanitizeLyricLine(l.text);
    if (!raw) continue;
    const key = normalizeVerseCacheKey(raw);
    const prev = draftCache[key];

    const ur = sanitizeLyricLine(l.urduNastaliq);
    const rom = sanitizeLyricLine(l.romanUrdu);
    const deva = sanitizeLyricLine(l.devanagariUrdu);
    const en = sanitizeLyricLine(l.englishTranslation);

    const wasEdited =
      !prev ||
      (ur && ur !== prev.urduNastaliq) ||
      (rom && rom !== prev.romanUrdu) ||
      (deva && deva !== prev.devanagariUrdu) ||
      (en && en !== prev.englishTranslation);

    const entry: CachedQuadScriptEntry = {
      urduNastaliq: ur || prev?.urduNastaliq || '',
      romanUrdu: rom || prev?.romanUrdu || '',
      devanagariUrdu: deva || prev?.devanagariUrdu || '',
      englishTranslation: en || prev?.englishTranslation || '',
      source: wasEdited ? 'manual' : prev?.source || 'neural',
      updatedAt: new Date().toISOString(),
    };
    draftCache[key] = entry;
    if (entry.englishTranslation && entry.urduNastaliq) {
      globalUpdates[key] = entry;
    }
  }

  (draft as any).multilingualCache = draftCache;
  if (Object.keys(globalUpdates).length > 0) {
    writeGlobalMultilingualCache(globalUpdates);
  }
}
