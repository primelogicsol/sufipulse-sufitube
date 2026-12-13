import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import type { CMSRelease } from '@/lib/cms-storage';
import type { PipelineDraft } from '@/server/types/pipeline-draft';
import { getDraftDir } from '@/server/storage/pipeline-draft-storage';
import { normalizeRenderedCaptionLine } from '@/lib/transliteration';

export const STUDIO_CANONICAL_LANGUAGES = ['ur', 'en-rom', 'hi', 'en'] as const;
export type StudioCanonicalLanguage = (typeof STUDIO_CANONICAL_LANGUAGES)[number];

const PERSO_ARABIC_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const DEVANAGARI_RE = /[\u0900-\u097F]/;

function formatCmsCueTime(seconds: number): string {
  const totalMs = Math.max(0, Math.round(seconds * 1000));
  const hh = Math.floor(totalMs / 3600000);
  const mm = Math.floor((totalMs % 3600000) / 60000);
  const ss = Math.floor((totalMs % 60000) / 1000);
  const ms = totalMs % 1000;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

function normalizeMatchKey(text: string): string {
  return String(text || '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, '')
    .replace(/[\\/*#_"“”'‘’`~!?,،.۔।॥;:()\[\]{}\-–—]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isMetadataOrHeaderLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (/^#{1,6}\s+/.test(trimmed)) return true;
  if (/^(\*{1,2})?[\[\(][^\]\)]+[\]\)](\*{1,2})?$/.test(trimmed)) return true;
  if (/^[A-Za-z\s]{2,24}:\s*$/.test(trimmed)) return true;
  return false;
}

function loadManuscriptParagraphs(draft: PipelineDraft): string[][] {
  let candidateText = '';
  try {
    const quadPath = path.join(getDraftDir(draft.draftId), 'manuscript_literary_quad.json');
    if (fs.existsSync(quadPath)) {
      const parsed = JSON.parse(fs.readFileSync(quadPath, 'utf8'));
      if (typeof parsed?.originalManuscriptText === 'string' && /\n\s*\n/.test(parsed.originalManuscriptText)) {
        candidateText = parsed.originalManuscriptText;
      }
    }
  } catch {
    // Fall back to draft.canonicalLyrics.text if manuscript_literary_quad.json is absent
  }

  if (!candidateText && typeof draft.canonicalLyrics?.text === 'string' && /\n\s*\n/.test(draft.canonicalLyrics.text)) {
    candidateText = draft.canonicalLyrics.text;
  }
  if (!candidateText) return [];

  const rawBlocks = candidateText.replace(/\r\n?/g, '\n').split(/\n[ \t]*\n+/);
  const paragraphs: string[][] = [];
  for (const block of rawBlocks) {
    const cleanLines = block
      .split('\n')
      .map((l) => l.replace(/\\\s*$/, '').trim())
      .filter((l) => !isMetadataOrHeaderLine(l))
      .map(normalizeMatchKey)
      .filter(Boolean);
    if (cleanLines.length > 0) {
      paragraphs.push(cleanLines);
    }
  }
  return paragraphs;
}

/**
 * Segments the performed vocal lines into poetic stanza groups (arrays of indices into `vocalLines`),
 * preserving 100% of what the singer actually sings in exact vocal order while restoring stanza breaks.
 */
function segmentPerformedVocalStanzas(
  draft: PipelineDraft,
  vocalLines: NonNullable<PipelineDraft['masterTimeline']>['lines']
): number[][] {
  if (vocalLines.length === 0) return [];
  const paragraphs = loadManuscriptParagraphs(draft);

  const matchedParagraphForLine: Array<number | null> = new Array(vocalLines.length).fill(null);
  if (paragraphs.length > 1) {
    let cursor = 0;
    for (let i = 0; i < vocalLines.length; i++) {
      const l = vocalLines[i];
      const candidates = [
        normalizeMatchKey(l.text || ''),
        normalizeMatchKey(l.devanagariUrdu || ''),
        normalizeMatchKey(l.urduNastaliq || ''),
        normalizeMatchKey(l.romanUrdu || ''),
        normalizeMatchKey(l.englishTranslation || ''),
      ].filter(Boolean);

      let found: number | null = null;
      // 1. Prefer current paragraph or immediate forward paragraphs
      for (let p = cursor; p < Math.min(paragraphs.length, cursor + 4); p++) {
        if (paragraphs[p].some((pl) => candidates.includes(pl))) {
          found = p;
          break;
        }
      }
      // 2. Otherwise search remaining forward paragraphs
      if (found === null) {
        for (let p = cursor + 4; p < paragraphs.length; p++) {
          if (paragraphs[p].some((pl) => candidates.includes(pl))) {
            found = p;
            break;
          }
        }
      }
      // 3. Otherwise search earlier paragraphs (e.g. repeated chorus refrain)
      if (found === null) {
        for (let p = 0; p < cursor; p++) {
          if (paragraphs[p].some((pl) => candidates.includes(pl))) {
            found = p;
            break;
          }
        }
      }
      if (found !== null) {
        matchedParagraphForLine[i] = found;
        if (found >= cursor) cursor = found;
      }
    }
  }

  const stanzas: number[][] = [[]];
  for (let i = 0; i < vocalLines.length; i++) {
    const currentStanza = stanzas[stanzas.length - 1];
    if (currentStanza.length === 0) {
      currentStanza.push(i);
      continue;
    }

    const prevIdx = currentStanza[currentStanza.length - 1];
    const prevPara = matchedParagraphForLine[prevIdx];
    const curPara = matchedParagraphForLine[i];
    const pauseSeconds = Math.max(0, (vocalLines[i].startSeconds || 0) - (vocalLines[prevIdx].endSeconds || 0));

    let shouldSplit = false;
    if (paragraphs.length > 1 && prevPara !== null && curPara !== null) {
      if (curPara !== prevPara) {
        shouldSplit = true;
      } else {
        // Detect back-to-back repeated stanza/chorus within the same paragraph (e.g. 4-line chorus sung twice)
        const firstInStanzaKey = normalizeMatchKey(
          vocalLines[currentStanza[0]].urduNastaliq || vocalLines[currentStanza[0]].text || ''
        );
        const curKey = normalizeMatchKey(vocalLines[i].urduNastaliq || vocalLines[i].text || '');
        const paraLen = paragraphs[curPara]?.length || 4;
        if (currentStanza.length >= Math.max(2, paraLen) && firstInStanzaKey && curKey === firstInStanzaKey) {
          shouldSplit = true;
        }
      }
    } else {
      // Acoustic + quatrain fallback when raw lyrics had no blank lines
      if (pauseSeconds >= 2.2 || (currentStanza.length >= 4 && pauseSeconds >= 0.35) || currentStanza.length >= 6) {
        shouldSplit = true;
      }
    }

    if (shouldSplit) {
      stanzas.push([i]);
    } else {
      currentStanza.push(i);
    }
  }

  return stanzas.filter((s) => s.length > 0);
}

function getLineTextForLanguage(
  line: NonNullable<PipelineDraft['masterTimeline']>['lines'][number],
  lang: StudioCanonicalLanguage
): string {
  switch (lang) {
    case 'ur':
      return normalizeRenderedCaptionLine(line.urduNastaliq || '');
    case 'en-rom':
      return normalizeRenderedCaptionLine(line.romanUrdu || '');
    case 'hi':
      return normalizeRenderedCaptionLine(line.devanagariUrdu || '');
    case 'en':
      return normalizeRenderedCaptionLine(line.englishTranslation || '');
  }
}

export function doesTextMatchPrimaryLanguageScript(text: string, primaryLanguage: string): boolean {
  const trimmed = String(text || '').trim();
  if (!trimmed) return false;
  if (primaryLanguage === 'ur' || primaryLanguage === 'ar' || primaryLanguage === 'fa' || primaryLanguage === 'ks') {
    return PERSO_ARABIC_RE.test(trimmed) && !DEVANAGARI_RE.test(trimmed);
  }
  if (primaryLanguage === 'hi') {
    return DEVANAGARI_RE.test(trimmed);
  }
  return true;
}

export function resolveMasterSongStartOffsetSeconds(
  draft: PipelineDraft,
  selectedMaster?: { partASeconds?: number } | null
): number {
  const partA = draft.video?.partA;
  if (partA?.enabled === false || partA?.audioPolicy === 'suno_starts_at_part_a') {
    return 0;
  }
  if (typeof selectedMaster?.partASeconds === 'number' && Number.isFinite(selectedMaster.partASeconds)) {
    return Math.max(0, selectedMaster.partASeconds);
  }
  return Math.max(0, Number(partA?.durationSeconds ?? 5));
}

export interface StudioCmsMultilingualPayload {
  availableLanguages: StudioCanonicalLanguage[];
  defaultLanguage: string;
  canonicalLyrics: NonNullable<CMSRelease['canonicalLyrics']>;
  lyrics: Record<string, string>;
  lyricsStructure: NonNullable<CMSRelease['lyricsStructure']>;
  subtitlesAvailable: boolean;
  subtitleLanguages: StudioCanonicalLanguage[];
  subtitleLanguageStatuses: NonNullable<CMSRelease['subtitleLanguageStatuses']>;
  subtitleCues: NonNullable<CMSRelease['subtitleCues']>;
  subtitleTranslations: NonNullable<CMSRelease['subtitleTranslations']>;
  masterTimingVersion: number;
  partAOffsetSeconds: number;
}

export function buildStudioCmsMultilingualPayload(
  draft: PipelineDraft,
  selectedMaster: { partASeconds?: number } | null | undefined,
  actor: string,
  nowIso: string
): StudioCmsMultilingualPayload {
  const vocalLines = (draft.masterTimeline?.lines || []).filter(
    (l) => !l.isProductionDirection && String(l.text || '').trim().length > 0
  );
  const stanzas = segmentPerformedVocalStanzas(draft, vocalLines);
  const primaryLanguage: StudioCanonicalLanguage = STUDIO_CANONICAL_LANGUAGES.includes(
    draft.primaryLanguage as StudioCanonicalLanguage
  )
    ? (draft.primaryLanguage as StudioCanonicalLanguage)
    : 'ur';

  const poemByLang: Record<StudioCanonicalLanguage, string> = {
    ur: '',
    'en-rom': '',
    hi: '',
    en: '',
  };
  const lyricsStructure: NonNullable<CMSRelease['lyricsStructure']> = {
    ur: [],
    'en-rom': [],
    hi: [],
    en: [],
  };

  for (const lang of STUDIO_CANONICAL_LANGUAGES) {
    const stanzaStrings: string[] = [];
    const blocks: NonNullable<CMSRelease['lyricsStructure']>[string] = [];

    stanzas.forEach((indices, stanzaIdx) => {
      const stanzaLines = indices
        .map((lineIdx) => getLineTextForLanguage(vocalLines[lineIdx], lang))
        .filter(Boolean);
      if (stanzaLines.length === 0) return;
      stanzaStrings.push(stanzaLines.join('\n'));

      const blockType: 'intro' | 'verse' | 'outro' =
        stanzaIdx === 0 && stanzas.length >= 4
          ? 'intro'
          : stanzaIdx === stanzas.length - 1 && stanzas.length >= 4
            ? 'outro'
            : 'verse';

      blocks.push({
        id: `studio_stanza_${lang}_${String(stanzaIdx + 1).padStart(2, '0')}`,
        type: blockType,
        heading: '',
        lines: stanzaLines,
        order: stanzaIdx + 1,
        isPublished: true,
      });
    });

    poemByLang[lang] = stanzaStrings.join('\n\n');
    lyricsStructure[lang] = blocks;
  }

  // Resolve Canonical Original Lyrics (Part I) strictly in the primaryLanguage script
  const canonicalPrimaryText =
    poemByLang[primaryLanguage] ||
    (doesTextMatchPrimaryLanguageScript(draft.canonicalLyrics?.text || '', primaryLanguage)
      ? normalizeRenderedCaptionLine(draft.canonicalLyrics.text)
      : poemByLang.ur);

  const partAOffsetSeconds = resolveMasterSongStartOffsetSeconds(draft, selectedMaster);
  const subtitleCues: NonNullable<CMSRelease['subtitleCues']> = [];
  const subtitleTranslations: NonNullable<CMSRelease['subtitleTranslations']> = {
    ur: {},
    'en-rom': {},
    hi: {},
    en: {},
  };

  vocalLines.forEach((line, idx) => {
    const cueNumber = idx + 1;
    const cueId = `studio_cue_${String(cueNumber).padStart(3, '0')}`;
    const startSec = Math.max(0, Number(line.startSeconds || 0) + partAOffsetSeconds);
    const endSec = Math.max(startSec + 0.05, Number(line.endSeconds || startSec + 0.5) + partAOffsetSeconds);

    subtitleCues.push({
      id: cueId,
      cueNumber,
      startTime: formatCmsCueTime(startSec),
      endTime: formatCmsCueTime(endSec),
      sourceType: 'manual',
      active: true,
    });

    for (const lang of STUDIO_CANONICAL_LANGUAGES) {
      subtitleTranslations[lang][cueId] = getLineTextForLanguage(line, lang);
    }
  });

  const lyrics: Record<string, string> = {
    ur: poemByLang.ur,
    'en-rom': poemByLang['en-rom'],
    hi: poemByLang.hi,
    en: poemByLang.en,
    urdu: poemByLang.ur,
    roman_urdu: poemByLang['en-rom'],
    hindi: poemByLang.hi,
    english: poemByLang.en,
  };

  const subtitleLanguageStatuses: NonNullable<CMSRelease['subtitleLanguageStatuses']> = {
    ur: 'verified',
    'en-rom': 'verified',
    hi: 'verified',
    en: 'verified',
  };

  return {
    availableLanguages: [...STUDIO_CANONICAL_LANGUAGES],
    defaultLanguage: primaryLanguage,
    canonicalLyrics: {
      text: canonicalPrimaryText,
      primaryLanguage,
      languages: [...STUDIO_CANONICAL_LANGUAGES],
      source: 'MANUAL',
      status: 'APPROVED',
      approvedAt: nowIso,
      approvedBy: actor,
    },
    lyrics,
    lyricsStructure,
    subtitlesAvailable: subtitleCues.length > 0,
    subtitleLanguages: [...STUDIO_CANONICAL_LANGUAGES],
    subtitleLanguageStatuses,
    subtitleCues,
    subtitleTranslations,
    masterTimingVersion: draft.currentRevision || 1,
    partAOffsetSeconds,
  };
}
