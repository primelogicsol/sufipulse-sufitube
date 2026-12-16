/**
 * server/services/auto-translation-service.ts
 *
 * Universal 4-Language Hydration, Contextual Poetic Translation & Self-Healing Translation Memory
 * for the SufiPulse Studio Production Apparatus (Sections 01–07).
 *
 * Ensures EVERY composition maintains four independently validated, synchronized language tracks:
 *   01. Urdu (`ur` / `Arab`)       — Pure Perso-Arabic Nastaliq, RTL, zero Latin/Devanagari contamination
 *   02. Roman Urdu (`en-rom`/`Latn`) — Consistent phonetic Roman Urdu & canonical mystical terminology
 *   03. Devanagari (`ur-deva`/`Deva`) — Pure phonetic Devanagari preserving original Urdu vocabulary
 *   04. English (`en` / `Latn`)    — Contextual English poetic translation (NEVER Roman Urdu!)
 */

import 'server-only';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { CanonicalLyricTruthRegistry, PipelineDraft } from '@/server/types/pipeline-draft';
import {
  devanagariToRoman,
  devanagariToUrdu,
  detectLanguageAndScript,
  normalizeRenderedCaptionLine,
  sanitizeLyricLine,
  toDevanagariUrdu,
  toRomanUrdu,
  toUrduNastaliq,
} from '@/lib/transliteration';
import {
  isQuadCacheEntryPoisoned,
  normalizeCanonicalRomanUrdu,
  validateDevanagariTrack,
  validateEnglishTrack,
  validateRomanUrduTrack,
  validateUrduTrack,
} from '@/lib/language-script-intelligence';
import {
  generateMultilingualPackage,
  translateSufiEnglish,
} from '@/server/services/multilingual-pipeline';
import {
  postRefineSufiEnglish,
  prepareVocalizedUrduForNllb,
  translatePoeticUrduClauseContextually,
} from '@/server/services/contextual-urdu-english-translator';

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

function filterHealthyCacheEntries(
  rawObj: Record<string, CachedQuadScriptEntry>
): Record<string, CachedQuadScriptEntry> {
  const clean: Record<string, CachedQuadScriptEntry> = {};
  const deferredManuals: Array<[string, CachedQuadScriptEntry]> = [];

  for (const [k, v] of Object.entries(rawObj)) {
    if (!k || !v || typeof v !== 'object') continue;
    // Manual operator entries (full or partial single-track overrides) are preserved & promoted to normalized key
    if (v.source === 'manual') {
      const hasAnyField = Boolean(
        v.urduNastaliq || v.romanUrdu || v.devanagariUrdu || v.englishTranslation
      );
      if (
        hasAnyField &&
        (!v.urduNastaliq || validateUrduTrack(v.urduNastaliq).valid) &&
        (!v.romanUrdu || validateRomanUrduTrack(v.romanUrdu).valid) &&
        (!v.devanagariUrdu || validateDevanagariTrack(v.devanagariUrdu).valid) &&
        (!v.englishTranslation || validateEnglishTrack(v.englishTranslation, v.romanUrdu).valid)
      ) {
        deferredManuals.push([k, v]);
      }
      continue;
    }
    if (!isQuadCacheEntryPoisoned(v)) {
      // Reject non-manual entries keyed by Roman Urdu where stale NLLB runs mis-spelled Urdu/Devanagari (`کھود` instead of `خود`)
      if (detectLanguageAndScript(k).isRomanUrdu) {
        const expectedUr = normalizeRenderedCaptionLine(toUrduNastaliq(k));
        const expectedDeva = normalizeRenderedCaptionLine(toDevanagariUrdu(k));
        if (
          normalizeRenderedCaptionLine(v.urduNastaliq) !== expectedUr ||
          normalizeRenderedCaptionLine(v.devanagariUrdu) !== expectedDeva
        ) {
          continue;
        }
      }
      clean[k] = v;
    }
  }

  // Apply manual locks last so partial manual overrides merge cleanly onto normalized keys and NEVER lose to auto entries
  for (const [k, v] of deferredManuals) {
    const normKey = normalizeVerseCacheKey(k);
    const base = clean[normKey] || clean[k] || ({} as Partial<CachedQuadScriptEntry>);
    const merged: CachedQuadScriptEntry = {
      urduNastaliq: v.urduNastaliq || base.urduNastaliq || '',
      romanUrdu: v.romanUrdu || base.romanUrdu || '',
      devanagariUrdu: v.devanagariUrdu || base.devanagariUrdu || '',
      englishTranslation: v.englishTranslation || base.englishTranslation || '',
      source: 'manual',
      updatedAt: v.updatedAt || base.updatedAt || new Date().toISOString(),
    };
    clean[k] = merged;
    if (normKey) {
      clean[normKey] = merged;
    }
  }

  return clean;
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
      const sanitized = filterHealthyCacheEntries(parsed);
      memoryCache = sanitized;
      memoryCachePath = cachePath;
      memoryCacheMtimeMs = stat.mtimeMs;
      return sanitized;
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
      if (v.source !== 'manual' && isQuadCacheEntryPoisoned(v)) {
        continue;
      }
      const prev = merged[k];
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

/**
 * Explicitly purge any historically poisoned entries (mixed-script leaks or Roman-Urdu-as-English)
 * from `.data/multilingual-lexicon-cache.json` on disk while preserving 100% of clean & manual entries.
 */
export function purgePoisonedGlobalMultilingualCache(): {
  removedCount: number;
  keptCount: number;
} {
  const cachePath = getGlobalCachePath();
  if (!fs.existsSync(cachePath)) return { removedCount: 0, keptCount: 0 };
  const raw = JSON.parse(fs.readFileSync(cachePath, 'utf8')) || {};
  const rawCount = Object.keys(raw).length;
  const healthy = filterHealthyCacheEntries(raw);
  const keptCount = Object.keys(healthy).length;
  const removedCount = Math.max(0, rawCount - keptCount);
  if (removedCount > 0) {
    const tmp = `${cachePath}.tmp_${process.pid}_${Date.now()}`;
    fs.writeFileSync(tmp, JSON.stringify(healthy, null, 2), 'utf8');
    fs.renameSync(tmp, cachePath);
    memoryCache = healthy;
    memoryCachePath = cachePath;
    memoryCacheMtimeMs = fs.statSync(cachePath).mtimeMs;
  }
  return { removedCount, keptCount };
}

function cleanEnglishOutput(raw: string): string {
  const out = sanitizeLyricLine(raw)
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
  options: { includeUrdu?: boolean; includeHindi?: boolean; srcLangs?: string[] } = {}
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
          srcLangs: options.srcLangs,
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

/**
 * Section 04 — Build the authoritative 9-layer Single Source of Lyrical Truth Registry for a draft.
 */
export function buildCanonicalLyricTruthRegistry(draft: PipelineDraft): CanonicalLyricTruthRegistry {
  const originalAuthoredPoetry =
    draft.canonicalLyrics?.originalManuscriptText || draft.canonicalLyrics?.text || '';
  const submittedProductionLyrics = draft.canonicalLyrics?.text || '';

  const variantTranscripts = Object.values(draft.variants || {})
    .sort((a, b) => (a.partOrder ?? 999) - (b.partOrder ?? 999))
    .map((v) => v?.performedLyrics?.transcript?.trim())
    .filter(Boolean);

  const vocalLines = (draft.masterTimeline?.lines || []).filter(
    (l) => !l.isProductionDirection && sanitizeLyricLine(l.text)
  );

  const approvedCanonicalPerformedLyrics = vocalLines.map((l) => l.text).join('\n');
  const actualPerformedLyrics =
    variantTranscripts.length > 0
      ? variantTranscripts.join('\n\n')
      : approvedCanonicalPerformedLyrics;

  const urLines = vocalLines.map((l) => String(l.urduNastaliq || '').trim());
  const romLines = vocalLines.map((l) => String(l.romanUrdu || '').trim());
  const devaLines = vocalLines.map((l) => String(l.devanagariUrdu || '').trim());
  const enLines = vocalLines.map((l) => String(l.englishTranslation || '').trim());

  const urValid = vocalLines.length > 0 && urLines.every((s) => validateUrduTrack(s).valid);
  const romValid = vocalLines.length > 0 && romLines.every((s) => validateRomanUrduTrack(s).valid);
  const devaValid = vocalLines.length > 0 && devaLines.every((s) => validateDevanagariTrack(s).valid);
  const enValid =
    vocalLines.length > 0 &&
    enLines.every((s, idx) => validateEnglishTrack(s, romLines[idx]).valid);

  const detectedDoc = detectLanguageAndScript(submittedProductionLyrics || approvedCanonicalPerformedLyrics);
  const totalVerifiedWords = vocalLines.reduce(
    (sum, l) => sum + (Array.isArray(l.words) ? l.words.length : 0),
    0
  );

  return {
    updatedAt: new Date().toISOString(),
    sourceLanguage: detectedDoc.language,
    sourceScript: detectedDoc.script,
    originalAuthoredPoetry,
    submittedProductionLyrics,
    actualPerformedLyrics,
    approvedCanonicalPerformedLyrics,
    urduRepresentation: {
      trackCode: 'ur',
      languageIdentity: 'ur',
      scriptIdentity: 'Arab',
      direction: 'rtl',
      validated: urValid,
      lineCount: urLines.filter(Boolean).length,
      text: urLines.join('\n'),
    },
    romanUrduRepresentation: {
      trackCode: 'en-rom',
      languageIdentity: 'ur',
      scriptIdentity: 'Latn',
      direction: 'ltr',
      validated: romValid,
      lineCount: romLines.filter(Boolean).length,
      text: romLines.join('\n'),
    },
    devanagariRepresentation: {
      trackCode: 'ur-deva',
      languageIdentity: 'ur',
      scriptIdentity: 'Deva',
      direction: 'ltr',
      validated: devaValid,
      lineCount: devaLines.filter(Boolean).length,
      text: devaLines.join('\n'),
    },
    englishContextualTranslation: {
      trackCode: 'en',
      languageIdentity: 'en',
      scriptIdentity: 'Latn',
      direction: 'ltr',
      validated: enValid,
      lineCount: enLines.filter(Boolean).length,
      text: enLines.join('\n'),
    },
    validatedSynchronizedTimestamps: {
      alignedToMasterSha256: draft.masterTimeline?.alignedToMasterSha256,
      totalPerformedLines: vocalLines.length,
      totalVerifiedWords,
      monotonic: draft.masterTimeline?.validation?.isMonotonic ?? true,
    },
  };
}

/**
 * Hydrates all 4 independent language tracks (`urduNastaliq`, `romanUrdu`, `devanagariUrdu`, `englishTranslation`)
 * on `draft.masterTimeline.lines`, purges any poisoned draft cache entries, and persists clean representations.
 */
export async function hydrateDraftMultilingualLines(
  draft: PipelineDraft,
  options: { forceRefreshAuto?: boolean } = {}
): Promise<{ updatedLineCount: number; neuralTranslatedCount: number }> {
  const timelineLines = draft.masterTimeline?.lines || [];
  if (!timelineLines.length) {
    return { updatedLineCount: 0, neuralTranslatedCount: 0 };
  }

  const rawDraftCache: Record<string, CachedQuadScriptEntry> =
    ((draft as any).multilingualCache && typeof (draft as any).multilingualCache === 'object'
      ? (draft as any).multilingualCache
      : {});
  const draftCache = filterHealthyCacheEntries(rawDraftCache);
  const globalCache = readGlobalMultilingualCache();

  // Step 1: Sanitize all raw lyric lines (strip Suno trailing `\`), and when forceRefreshAuto is requested,
  // clear non-manual auto-generated cue fields so stale NLLB hallucinations cannot survive in basePkg!
  for (const cue of timelineLines as any[]) {
    if (cue.isProductionDirection) continue;
    cue.text = sanitizeLyricLine(cue.text);
    const key = normalizeVerseCacheKey(cue.text);
    const isManualLocked =
      draftCache[key]?.source === 'manual' ||
      draftCache[cue.text]?.source === 'manual' ||
      globalCache[key]?.source === 'manual' ||
      globalCache[cue.text]?.source === 'manual';

    if (options.forceRefreshAuto && !isManualLocked) {
      cue.urduNastaliq = '';
      cue.romanUrdu = '';
      cue.devanagariUrdu = '';
      cue.englishTranslation = '';
    } else {
      if (cue.urduNastaliq) cue.urduNastaliq = sanitizeLyricLine(cue.urduNastaliq);
      if (cue.romanUrdu) cue.romanUrdu = sanitizeLyricLine(cue.romanUrdu);
      if (cue.devanagariUrdu) cue.devanagariUrdu = sanitizeLyricLine(cue.devanagariUrdu);
      if (cue.englishTranslation) cue.englishTranslation = sanitizeLyricLine(cue.englishTranslation);
    }
    if (Array.isArray(cue.words)) {
      for (const w of cue.words) {
        if (w?.text) w.text = sanitizeLyricLine(w.text);
      }
    }
  }

  // Preserve original literary manuscript separately (Section 04 Layer 01)
  if (draft.canonicalLyrics?.text) {
    if (!draft.canonicalLyrics.originalManuscriptText) {
      draft.canonicalLyrics.originalManuscriptText = draft.canonicalLyrics.text;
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
    draft.primaryLanguage,
    draftCache
  );
  const baseByLineIndex = new Map<number, (typeof basePkg.lines)[number]>();
  for (const bl of basePkg.lines) {
    baseByLineIndex.set(bl.lineIndex, bl);
  }

  const vocalCues = timelineLines.filter((c: any) => !c.isProductionDirection && sanitizeLyricLine(c.text));

  // Step 2: Merge existing validated tracks, clean caches, deterministic bidirectional transliteration,
  // and Tier-1 contextual poetic Urdu->English clause grammar
  const uniqueMissingNeural = new Map<
    string,
    { nllbInput: string; srcLang: 'urd_Arab' | 'eng_Latn'; romanRef: string; isEnglishSource: boolean }
  >();

  vocalCues.forEach((cue: any, vIdx: number) => {
    const rawCueText = String(cue.text || '');
    const raw = sanitizeLyricLine(rawCueText);
    const key = normalizeVerseCacheKey(raw);
    const manualDraftEntry = [draftCache[rawCueText], draftCache[key], draftCache[raw]].find((e) => e?.source === 'manual');
    const manualGlobalEntry = [globalCache[rawCueText], globalCache[key], globalCache[raw]].find((e) => e?.source === 'manual');
    const draftEntry = manualDraftEntry || draftCache[rawCueText] || draftCache[key] || draftCache[raw];
    const globalEntry = manualGlobalEntry || globalCache[rawCueText] || globalCache[key] || globalCache[raw];
    const cached =
      draftEntry?.source === 'manual'
        ? draftEntry
        : globalEntry?.source === 'manual'
        ? globalEntry
        : draftEntry || globalEntry;
    const isManualLocked = cached?.source === 'manual';
    const baseLine = baseByLineIndex.get(cue.lineIndex);

    const detected = detectLanguageAndScript(raw);
    const isUrduFamilySource =
      detected.language === 'ur' || detected.script === 'Arab' || detected.script === 'Deva';
    const force = options.forceRefreshAuto === true && !isManualLocked;

    const isPureUr = (s?: string) => validateUrduTrack(s).valid;
    const isPureRom = (s?: string) => validateRomanUrduTrack(s).valid;
    const isPureDeva = (s?: string) => validateDevanagariTrack(s).valid;
    const isPureEn = (s?: string, romRef?: string) => validateEnglishTrack(s, romRef).valid;

    // Track 02: Roman Urdu
    const nextRoman =
      (isManualLocked && isPureRom(cached?.romanUrdu) ? cached!.romanUrdu : '') ||
      (!force && isPureRom(cached?.romanUrdu) ? cached!.romanUrdu : '') ||
      (!force && isManualLocked && isPureRom(cue.romanUrdu) ? cue.romanUrdu : '') ||
      (isPureRom(baseLine?.romanUrdu) ? baseLine!.romanUrdu : '') ||
      (detected.script === 'Deva' ? devanagariToRoman(raw) : toRomanUrdu(raw));

    // Track 01: Pure Urdu Nastaliq
    const canUseAutoCachedUr =
      !force &&
      isPureUr(cached?.urduNastaliq) &&
      !detected.isRomanUrdu;
    const nextUrdu =
      (isManualLocked && isPureUr(cached?.urduNastaliq) ? cached!.urduNastaliq : '') ||
      (canUseAutoCachedUr ? cached!.urduNastaliq : '') ||
      (!force && isManualLocked && isPureUr(cue.urduNastaliq) ? cue.urduNastaliq : '') ||
      (isPureUr(baseLine?.urduNastaliq) ? baseLine!.urduNastaliq! : '') ||
      (detected.script === 'Arab'
        ? toUrduNastaliq(raw)
        : detected.script === 'Deva'
        ? devanagariToUrdu(raw)
        : isUrduFamilySource
        ? toUrduNastaliq(raw)
        : '');

    // Track 03: Pure Urdu-Preserving Devanagari (NEVER Hindi neural synonym translation!)
    const canUseAutoCachedDeva =
      !force &&
      isPureDeva(cached?.devanagariUrdu) &&
      !detected.isRomanUrdu &&
      cached?.source !== 'neural';
    const nextDeva =
      (isManualLocked && isPureDeva(cached?.devanagariUrdu) ? cached!.devanagariUrdu : '') ||
      (canUseAutoCachedDeva ? cached!.devanagariUrdu : '') ||
      (!force && isManualLocked && isPureDeva(cue.devanagariUrdu) ? cue.devanagariUrdu : '') ||
      (isPureDeva(baseLine?.devanagariUrdu) ? baseLine!.devanagariUrdu : '') ||
      (detected.script === 'Deva'
        ? raw
        : isUrduFamilySource
        ? toDevanagariUrdu(raw)
        : nextUrdu
        ? toDevanagariUrdu(nextUrdu)
        : '');

    const prevRomanText =
      vIdx > 0 ? toRomanUrdu(vocalCues[vIdx - 1].romanUrdu || vocalCues[vIdx - 1].text) : undefined;
    const nextRomanText =
      vIdx + 1 < vocalCues.length
        ? toRomanUrdu(vocalCues[vIdx + 1].romanUrdu || vocalCues[vIdx + 1].text)
        : undefined;

    // Track 04: Contextual English Translation (strictly rejects Roman Urdu!)
    const contextualEn = isUrduFamilySource
      ? translatePoeticUrduClauseContextually({
          rawText: raw,
          urduText: nextUrdu,
          romanText: nextRoman,
          prevRomanText,
          nextRomanText,
        }) || ''
      : '';

    const nextEn =
      (isManualLocked && isPureEn(cached?.englishTranslation, nextRoman)
        ? cached!.englishTranslation
        : '') ||
      (force && isPureEn(contextualEn, nextRoman) ? contextualEn : '') ||
      (!force && isPureEn(cue.englishTranslation, nextRoman) ? cue.englishTranslation : '') ||
      (!force && isPureEn(cached?.englishTranslation, nextRoman) ? cached!.englishTranslation : '') ||
      (!force && isPureEn(baseLine?.englishTranslation, nextRoman) ? baseLine!.englishTranslation : '') ||
      (isPureEn(contextualEn, nextRoman) ? contextualEn : '') ||
      (isPureEn(baseLine?.englishTranslation, nextRoman) ? baseLine!.englishTranslation : '') ||
      (detected.isEnglish && !detected.isRomanUrdu ? raw : '');

    cue.urduNastaliq = nextUrdu;
    cue.romanUrdu = nextRoman;
    cue.devanagariUrdu = nextDeva;
    cue.englishTranslation = nextEn;

    const needEnFromUrdu = !isPureEn(nextEn, nextRoman) && isPureUr(nextUrdu);
    const needUrduFromGenuineEn =
      detected.isEnglish && !detected.isRomanUrdu && !isPureUr(nextUrdu);

    if ((needEnFromUrdu || needUrduFromGenuineEn) && !uniqueMissingNeural.has(key)) {
      uniqueMissingNeural.set(key, {
        nllbInput: needUrduFromGenuineEn
          ? raw
          : prepareVocalizedUrduForNllb(nextUrdu, nextRoman),
        srcLang: needUrduFromGenuineEn ? 'eng_Latn' : 'urd_Arab',
        romanRef: nextRoman,
        isEnglishSource: needUrduFromGenuineEn,
      });
    }
  });

  // Step 3: Batch-translate remaining lines via local offline NLLB-200 (`urd_Arab -> eng_Latn`)
  let neuralTranslatedCount = 0;
  if (uniqueMissingNeural.size > 0) {
    const keys = Array.from(uniqueMissingNeural.keys());
    const items = keys.map((k) => uniqueMissingNeural.get(k)!);
    const inputs = items.map((it) => it.nllbInput);
    const srcLangs = items.map((it) => it.srcLang);
    const anyEnglishSource = items.some((it) => it.isEnglishSource);

    const neuralOut = await runLocalNeuralTranslationBatch(inputs, {
      includeUrdu: anyEnglishSource,
      includeHindi: false, // Track 03 Devanagari ALWAYS derives phonetically from Urdu to preserve Urdu vocabulary!
      srcLangs,
    });

    if (neuralOut && neuralOut.length === keys.length) {
      keys.forEach((key, i) => {
        const out = neuralOut[i];
        const req = items[i];
        if (!out) return;

        const refinedEn = postRefineSufiEnglish(cleanEnglishOutput(out.en), req.romanRef);
        const enValid = validateEnglishTrack(refinedEn, req.romanRef).valid;
        if (enValid) neuralTranslatedCount++;

        for (const cue of vocalCues as any[]) {
          if (normalizeVerseCacheKey(cue.text) !== key) continue;
          if (!validateEnglishTrack(cue.englishTranslation, cue.romanUrdu).valid && enValid) {
            cue.englishTranslation = refinedEn;
          }
          if (req.isEnglishSource && !validateUrduTrack(cue.urduNastaliq).valid && validateUrduTrack(out.ur).valid) {
            const cleanUr = toUrduNastaliq(out.ur);
            cue.urduNastaliq = cleanUr;
            cue.romanUrdu = toRomanUrdu(cleanUr);
            cue.devanagariUrdu = toDevanagariUrdu(cleanUr);
          }
        }
      });
    }
  }

  // Step 4: Final caption-line normalization & clean cache persistence
  const newGlobalEntries: Record<string, CachedQuadScriptEntry> = {};
  let updatedLineCount = 0;

  for (let vIdx = 0; vIdx < vocalCues.length; vIdx++) {
    const cue = vocalCues[vIdx];
    const raw = sanitizeLyricLine(cue.text);
    if (!raw) continue;
    const key = normalizeVerseCacheKey(raw);

    if (!validateRomanUrduTrack(cue.romanUrdu).valid) {
      cue.romanUrdu = toRomanUrdu(raw);
    }
    if (!validateUrduTrack(cue.urduNastaliq).valid) {
      cue.urduNastaliq = toUrduNastaliq(raw);
    }
    if (!validateDevanagariTrack(cue.devanagariUrdu).valid) {
      cue.devanagariUrdu = toDevanagariUrdu(cue.urduNastaliq || raw);
    }
    if (!validateEnglishTrack(cue.englishTranslation, cue.romanUrdu).valid) {
      const prevRom = vIdx > 0 ? vocalCues[vIdx - 1].romanUrdu : undefined;
      const nextRom = vIdx + 1 < vocalCues.length ? vocalCues[vIdx + 1].romanUrdu : undefined;
      const fallbackEn = translateSufiEnglish(raw, { prevRomanText: prevRom, nextRomanText: nextRom });
      if (validateEnglishTrack(fallbackEn, cue.romanUrdu).valid) {
        cue.englishTranslation = fallbackEn;
      }
    }

    const existing =
      [draftCache[key], draftCache[raw]].find((e) => e?.source === 'manual') ||
      draftCache[key] ||
      draftCache[raw];
    const isManualEntry = existing?.source === 'manual';

    cue.urduNastaliq = normalizeRenderedCaptionLine(cue.urduNastaliq);
    cue.romanUrdu = normalizeRenderedCaptionLine(
      isManualEntry ? cue.romanUrdu : normalizeCanonicalRomanUrdu(cue.romanUrdu)
    );
    cue.devanagariUrdu = normalizeRenderedCaptionLine(cue.devanagariUrdu);
    cue.englishTranslation = normalizeRenderedCaptionLine(cue.englishTranslation);
    const entry: CachedQuadScriptEntry = {
      urduNastaliq: cue.urduNastaliq || '',
      romanUrdu: cue.romanUrdu || '',
      devanagariUrdu: cue.devanagariUrdu || '',
      englishTranslation: cue.englishTranslation || '',
      source: isManualEntry ? 'manual' : neuralTranslatedCount > 0 ? 'neural' : 'lexicon',
      updatedAt: new Date().toISOString(),
    };

    if (!isQuadCacheEntryPoisoned(entry)) {
      draftCache[key] = entry;
      if (raw !== key && draftCache[raw]) {
        draftCache[raw] = entry;
      }
      newGlobalEntries[key] = entry;
    }
    updatedLineCount++;
  }

  (draft as any).multilingualCache = draftCache;
  draft.canonicalLyricsRegistry = buildCanonicalLyricTruthRegistry(draft);
  if (Object.keys(newGlobalEntries).length > 0) {
    writeGlobalMultilingualCache(newGlobalEntries);
  }

  return { updatedLineCount, neuralTranslatedCount };
}

/** Record operator's manual 4-script inline edits into both draft & global cache so they are never lost. */
export function recordManualMultilingualEdits(draft: PipelineDraft, lines: any[]): void {
  const rawDraftCache: Record<string, CachedQuadScriptEntry> =
    ((draft as any).multilingualCache && typeof (draft as any).multilingualCache === 'object'
      ? (draft as any).multilingualCache
      : {});
  const draftCache = filterHealthyCacheEntries(rawDraftCache);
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
    if (!isQuadCacheEntryPoisoned(entry)) {
      draftCache[key] = entry;
      globalUpdates[key] = entry;
    }
  }

  (draft as any).multilingualCache = draftCache;
  draft.canonicalLyricsRegistry = buildCanonicalLyricTruthRegistry(draft);
  if (Object.keys(globalUpdates).length > 0) {
    writeGlobalMultilingualCache(globalUpdates);
  }
}
