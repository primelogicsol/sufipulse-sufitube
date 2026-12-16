/**
 * lib/hybrid-studio-dependencies.ts
 *
 * SufiPulse Hybrid Studio V1.0 — Work Package 04: Intelligent Production Dependency Graph & Fingerprints.
 *
 * Pure TypeScript module (zero Node `fs` or `node:crypto` imports) so identical dependency rules run on
 * both Server and Client Cockpit UI.
 *
 * Selective Invalidation Contract:
 *  - Change English translation            -> Invalidates subtitles & Lyric Masters ONLY (Clean Masters, WAV, Sync untouched)
 *  - Change Roman Urdu highlight colour    -> Invalidates Lyric Masters ONLY (Clean Masters, WAV, Sync untouched)
 *  - Change Portrait font size             -> Invalidates `lyric_master_portrait` ONLY (`lyric_master_landscape` & Clean Masters untouched)
 *  - Change Landscape font size            -> Invalidates `lyric_master_landscape` ONLY (`lyric_master_portrait` & Clean Masters untouched)
 *  - Change Part A thumbnail               -> Invalidates Part A & final assembly ONLY (Part B 324s & Part C 608s reused from cache via -c copy)
 *  - Change Part C promotional video       -> Invalidates Part C & final assembly ONLY (Part A & Part B 324s reused from cache via -c copy)
 *  - Change Master Audio                   -> Invalidates alignment and downstream audio-dependent outputs (preserves manual translations & Part C cache)
 *  - Browser refresh / failed stage retry  -> Invalidates NOTHING valid; retries failed or missing stage ONLY
 */

import type { MasterFormatKey } from './hybrid-studio-integrity';

export interface CaptionStyleOverrides {
  highlightGoldHex?: string;
  verticalOffsetPx?: number;
  landscape?: Partial<Record<'urdu' | 'roman' | 'hindi' | 'english', number>>;
  portrait?: Partial<Record<'urdu' | 'roman' | 'hindi' | 'english', number>>;
}

export interface DraftDependencyFingerprints {
  schemaVersion: 'HS-V1.0-DEP-1';
  masterAudio: string;
  vocalAlignment: string;
  multilingualTracks: string;
  captionBundleLandscape: string;
  captionBundlePortrait: string;
  partALandscape: string;
  partAPortrait: string;
  partBCleanLandscape: string;
  partBCleanPortrait: string;
  partBLyricLandscape: string;
  partBLyricPortrait: string;
  partCLandscape: string;
  partCPortrait: string;
  formats: Record<MasterFormatKey, string>;
}

export interface DependencyInvalidationDiff {
  masterAudioInvalidated: boolean;
  vocalAlignmentInvalidated: boolean;
  multilingualInvalidated: boolean;
  landscapeSubtitlesInvalidated: boolean;
  portraitSubtitlesInvalidated: boolean;
  invalidatedMasters: MasterFormatKey[];
  preservedMasters: MasterFormatKey[];
  reusableCachedSegments: {
    partALandscape: boolean;
    partAPortrait: boolean;
    partBCleanLandscape: boolean;
    partBCleanPortrait: boolean;
    partBLyricLandscape: boolean;
    partBLyricPortrait: boolean;
    partCLandscape: boolean;
    partCPortrait: boolean;
  };
}

/**
 * Fast, deterministic 128-bit pure-JS content fingerprint (4 independent 32-bit FNV/Murmur lanes -> 32 hex chars).
 * Zero Node crypto dependency so Client React components and Server services compute bit-identical hashes.
 */
export function computeDeterministicHash(input: unknown): string {
  const str = canonicalStringify(input);
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  let h3 = 0x85ebca6b;
  let h4 = 0xc2b2ae35;

  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ (c + ((i & 0xff) << 8)), 0x85ebca77);
    h3 = Math.imul(h3 ^ (c ^ (h1 >>> 13)), 0xc2b2ae3d);
    h4 = Math.imul(h4 ^ (c + (h2 >>> 11)), 0x27d4eb2f);
  }

  h1 ^= h1 >>> 16;
  h2 ^= h2 >>> 15;
  h3 ^= h3 >>> 16;
  h4 ^= h4 >>> 15;

  return [h1, h2, h3, h4].map((n) => (n >>> 0).toString(16).padStart(8, '0')).join('');
}

function canonicalStringify(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalStringify(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  const pairs: string[] = [];
  for (const k of keys) {
    if (obj[k] === undefined) continue;
    pairs.push(`${JSON.stringify(k)}:${canonicalStringify(obj[k])}`);
  }
  return `{${pairs.join(',')}}`;
}

function normalizeCanonicalLyricLinesForAlignment(rawText: string): string[] {
  return String(rawText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !/^\[.*\]$/.test(l));
}

export function hexColorToAssBgr(hexColor?: string): string {
  const cleaned = String(hexColor || '#FFC83D').trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) return '&H003DC8FF&';
  const r = cleaned.slice(0, 2).toUpperCase();
  const g = cleaned.slice(2, 4).toUpperCase();
  const b = cleaned.slice(4, 6).toUpperCase();
  return `&H00${b}${g}${r}&`;
}

export function computeDraftDependencyFingerprints(draft: any): DraftDependencyFingerprints {
  const variants = draft?.variants || {};
  const enabledSegments = Array.isArray(draft?.assembly?.segments)
    ? draft.assembly.segments
        .filter((s: any) => s && s.enabled)
        .map((s: any) => ({
          sourceVariantId: s.sourceVariantId,
          inSeconds: Number(s.inSeconds ?? s.sourceInSeconds ?? 0),
          outSeconds: Number(s.outSeconds ?? s.sourceOutSeconds ?? 0),
          destStart: Number(s.destinationStartSeconds ?? 0),
          gainDb: Number(s.gainDb || 0),
          normalizeLoudness: Boolean(s.normalizeLoudness),
          fadeInMs: Number(s.fadeInMs ?? Math.round(Number(s.fadeInSeconds || 0) * 1000)),
          fadeOutMs: Number(s.fadeOutMs ?? Math.round(Number(s.fadeOutSeconds || 0) * 1000)),
          pan: Number(s.pan || 0),
          silenceAfter: Number(s.intentionalSilenceAfterSeconds || 0),
          transitionType: String(s.transition?.type || 'cut'),
          transitionDur: Number(s.transition?.durationSeconds || 0),
          variantSha: variants[s.sourceVariantId]?.sha256 || variants[s.sourceVariantId]?.filePath || null,
        }))
    : [];

  // 1. Master WAV fingerprint
  const masterAudio = computeDeterministicHash({
    masterSha256: draft?.masterAudio?.sha256 || null,
    masterDuration: draft?.masterAudio?.durationSeconds ? Math.round(draft.masterAudio.durationSeconds * 100) / 100 : null,
    activeVariantId: draft?.activeVariantId || null,
    segments: enabledSegments,
  });

  // 2. Vocal Alignment fingerprint (depends ONLY on Master WAV audio + canonical sung lyric text)
  const vocalAlignment = computeDeterministicHash({
    audioSha: draft?.masterAudio?.sha256 || masterAudio,
    canonicalVocalLines: normalizeCanonicalLyricLinesForAlignment(draft?.canonicalLyrics?.text || ''),
  });

  // Extract synchronized vocal lines & tracks
  const vocalLines = Array.isArray(draft?.masterTimeline?.lines)
    ? draft.masterTimeline.lines.filter((l: any) => l && !l.isProductionDirection && String(l.text || '').trim())
    : [];

  const trackRows = vocalLines.map((l: any, idx: number) => ({
    i: idx,
    ur: String(l.urduNastaliq || '').trim(),
    rom: String(l.romanUrdu || '').trim(),
    hi: String(l.devanagariUrdu || '').trim(),
    en: String(l.englishTranslation || '').trim(),
  }));

  const timingRows = vocalLines.map((l: any, idx: number) => ({
    i: idx,
    s: Math.round(Number(l.startSeconds || 0) * 100) / 100,
    e: Math.round(Number(l.endSeconds || 0) * 100) / 100,
    w: Array.isArray(l.words)
      ? l.words.map((w: any) => [
          String(w.text || ''),
          Math.round(Number(w.startSeconds || 0) * 100) / 100,
          Math.round(Number(w.endSeconds || 0) * 100) / 100,
        ])
      : [],
  }));

  // 3. Multilingual 4-Track fingerprint
  const multilingualTracks = computeDeterministicHash({
    vocalAlignment,
    trackRows,
  });

  const captionMode = String(draft?.video?.captionMode || 'progressive_word');
  const styleOverrides: CaptionStyleOverrides = (draft?.video?.captionStyleOverrides as CaptionStyleOverrides) || {};
  const highlightGoldHex = (styleOverrides.highlightGoldHex || '#FFC83D').toUpperCase();

  // 4. Independent Landscape & Portrait Caption Bundle fingerprints
  const captionBundleLandscape = computeDeterministicHash({
    scrsVersion: 'SCRS v1.5',
    orientation: 'landscape',
    multilingualTracks,
    timingRows,
    captionMode,
    highlightGoldHex,
    baseSizes: {
      urdu: styleOverrides.landscape?.urdu ?? 82,
      roman: styleOverrides.landscape?.roman ?? 50,
      hindi: styleOverrides.landscape?.hindi ?? 50,
      english: styleOverrides.landscape?.english ?? 42,
    },
  });

  const captionBundlePortrait = computeDeterministicHash({
    scrsVersion: 'SCRS v1.5',
    orientation: 'portrait',
    multilingualTracks,
    timingRows,
    captionMode,
    highlightGoldHex,
    baseSizes: {
      urdu: styleOverrides.portrait?.urdu ?? 74,
      roman: styleOverrides.portrait?.roman ?? 46,
      hindi: styleOverrides.portrait?.hindi ?? 46,
      english: styleOverrides.portrait?.english ?? 38,
    },
  });

  // 5. Part A (Thumbnail / Video Opener) fingerprints
  const partA = draft?.video?.partA || {};
  const partAEnabled = partA.enabled !== false;
  const partADur = partAEnabled ? Number(partA.durationSeconds || 5.0) : 0;
  const partAAudioPolicy = String(partA.audioPolicy || 'suno_starts_at_part_b');
  const songStartsAtA = partAEnabled && partAAudioPolicy === 'suno_starts_at_part_a';

  const makePartAHash = (orientation: 'landscape' | 'portrait') =>
    computeDeterministicHash({
      orientation,
      enabled: partAEnabled,
      durationSeconds: partADur,
      mediaPath: partA.filePath || partA.thumbnailPath || null,
      mediaSha256: partA.sha256 || null,
      uploadedAt: partA.uploadedAt || null,
      mediaType: partA.mediaType || 'image',
      audioPolicy: partAAudioPolicy,
      songAudioSha: songStartsAtA ? draft?.masterAudio?.sha256 || masterAudio : null,
    });

  const partALandscape = makePartAHash('landscape');
  const partAPortrait = makePartAHash('portrait');

  // 6. Part B (Clean vs Burned Lyric Song Body) fingerprints
  const partB = draft?.video?.partB || {};
  const makePartBCleanHash = (orientation: 'landscape' | 'portrait') =>
    computeDeterministicHash({
      orientation,
      filePath: partB.filePath || null,
      sourceSha256: partB.sha256 || null,
      uploadedAt: partB.uploadedAt || null,
      playbackMode: partB.playbackMode || 'seamless_loop',
      loopStartSeconds: partB.loopStartSeconds ?? 0,
      loopEndSeconds: partB.loopEndSeconds ?? null,
      audioSha: draft?.masterAudio?.sha256 || masterAudio,
      songDuration: draft?.masterAudio?.durationSeconds
        ? Math.round(draft.masterAudio.durationSeconds * 100) / 100
        : null,
      songStartOffset: songStartsAtA ? partADur : 0,
    });

  const partBCleanLandscape = makePartBCleanHash('landscape');
  const partBCleanPortrait = makePartBCleanHash('portrait');

  const partBLyricLandscape = computeDeterministicHash({
    cleanBase: partBCleanLandscape,
    captions: captionBundleLandscape,
  });

  const partBLyricPortrait = computeDeterministicHash({
    cleanBase: partBCleanPortrait,
    captions: captionBundlePortrait,
  });

  // 7. Part C (Promotional Video) fingerprints
  const partC = draft?.video?.partC || {};
  const makePartCHash = (orientation: 'landscape' | 'portrait') =>
    computeDeterministicHash({
      orientation,
      enabled: partC.enabled !== false,
      filePath: partC.filePath || null,
      sourceSha256: partC.sha256 || null,
      uploadedAt: partC.uploadedAt || null,
      durationSeconds: partC.durationSeconds || 608.0,
      audioMode: partC.audioMode || 'preserve_canva_audio',
      playbackMode: partC.playbackMode || 'full_19_scenes',
      trimStartSeconds: partC.trimStartSeconds ?? 0,
      trimEndSeconds: partC.trimEndSeconds ?? null,
    });

  const partCLandscape = makePartCHash('landscape');
  const partCPortrait = makePartCHash('portrait');

  // 8. Four Final Video Master Fingerprints
  const formats: Record<MasterFormatKey, string> = {
    clean_cinematic_landscape: computeDeterministicHash({
      partA: partALandscape,
      partB: partBCleanLandscape,
      partC: partCLandscape,
    }),
    clean_cinematic_portrait: computeDeterministicHash({
      partA: partAPortrait,
      partB: partBCleanPortrait,
      partC: partCPortrait,
    }),
    lyric_master_landscape: computeDeterministicHash({
      partA: partALandscape,
      partACaptions: songStartsAtA ? captionBundleLandscape : null,
      partB: partBLyricLandscape,
      partC: partCLandscape,
    }),
    lyric_master_portrait: computeDeterministicHash({
      partA: partAPortrait,
      partACaptions: songStartsAtA ? captionBundlePortrait : null,
      partB: partBLyricPortrait,
      partC: partCPortrait,
    }),
  };

  return {
    schemaVersion: 'HS-V1.0-DEP-1',
    masterAudio,
    vocalAlignment,
    multilingualTracks,
    captionBundleLandscape,
    captionBundlePortrait,
    partALandscape,
    partAPortrait,
    partBCleanLandscape,
    partBCleanPortrait,
    partBLyricLandscape,
    partBLyricPortrait,
    partCLandscape,
    partCPortrait,
    formats,
  };
}

/**
 * Compare two dependency snapshots and report the exact minimal invalidation set (WP04).
 */
export function diffDependencyInvalidations(
  before: DraftDependencyFingerprints,
  after: DraftDependencyFingerprints
): DependencyInvalidationDiff {
  const allFormats: MasterFormatKey[] = [
    'lyric_master_landscape',
    'clean_cinematic_landscape',
    'lyric_master_portrait',
    'clean_cinematic_portrait',
  ];
  const invalidatedMasters = allFormats.filter((k) => before.formats[k] !== after.formats[k]);
  const preservedMasters = allFormats.filter((k) => before.formats[k] === after.formats[k]);

  return {
    masterAudioInvalidated: before.masterAudio !== after.masterAudio,
    vocalAlignmentInvalidated: before.vocalAlignment !== after.vocalAlignment,
    multilingualInvalidated: before.multilingualTracks !== after.multilingualTracks,
    landscapeSubtitlesInvalidated: before.captionBundleLandscape !== after.captionBundleLandscape,
    portraitSubtitlesInvalidated: before.captionBundlePortrait !== after.captionBundlePortrait,
    invalidatedMasters,
    preservedMasters,
    reusableCachedSegments: {
      partALandscape: before.partALandscape === after.partALandscape,
      partAPortrait: before.partAPortrait === after.partAPortrait,
      partBCleanLandscape: before.partBCleanLandscape === after.partBCleanLandscape,
      partBCleanPortrait: before.partBCleanPortrait === after.partBCleanPortrait,
      partBLyricLandscape: before.partBLyricLandscape === after.partBLyricLandscape,
      partBLyricPortrait: before.partBLyricPortrait === after.partBLyricPortrait,
      partCLandscape: before.partCLandscape === after.partCLandscape,
      partCPortrait: before.partCPortrait === after.partCPortrait,
    },
  };
}

/**
 * Mutate a draft in-place to apply strictly selective downstream invalidation from `before` -> `current`.
 * Never invalidates Clean Cinematic masters for caption-only edits and never touches `source: 'manual'` translations.
 */
export function applySelectiveInvalidationToDraft(
  draft: any,
  previousFingerprints?: DraftDependencyFingerprints | null
): {
  fingerprints: DraftDependencyFingerprints;
  diff: DependencyInvalidationDiff | null;
} {
  const prev = previousFingerprints || (draft?.artifactFingerprints as DraftDependencyFingerprints | undefined) || null;
  const next = computeDraftDependencyFingerprints(draft);
  draft.artifactFingerprints = next;

  if (!prev || prev.schemaVersion !== 'HS-V1.0-DEP-1') {
    return { fingerprints: next, diff: null };
  }

  const diff = diffDependencyInvalidations(prev, next);
  const formats = draft?.video?.formats;
  if (formats && typeof formats === 'object') {
    if (diff.landscapeSubtitlesInvalidated) {
      if (formats.lyric_master_landscape) formats.lyric_master_landscape.subtitlesStale = true;
      if (formats.lyric_master) formats.lyric_master.subtitlesStale = true;
    }
    if (diff.portraitSubtitlesInvalidated) {
      if (formats.lyric_master_portrait) formats.lyric_master_portrait.subtitlesStale = true;
    }
    for (const invKey of diff.invalidatedMasters) {
      const isCaptionOnly =
        invKey === 'lyric_master_landscape'
          ? diff.landscapeSubtitlesInvalidated &&
            diff.reusableCachedSegments.partALandscape &&
            diff.reusableCachedSegments.partBCleanLandscape &&
            diff.reusableCachedSegments.partCLandscape
          : invKey === 'lyric_master_portrait'
          ? diff.portraitSubtitlesInvalidated &&
            diff.reusableCachedSegments.partAPortrait &&
            diff.reusableCachedSegments.partBCleanPortrait &&
            diff.reusableCachedSegments.partCPortrait
          : false;

      if (!isCaptionOnly && formats[invKey]) {
        formats[invKey].dependencyStale = true;
      }
    }
  }

  if (diff.invalidatedMasters.length > 0 && draft?.downstreamStatus) {
    draft.downstreamStatus.videoValid = false;
  }

  return { fingerprints: next, diff };
}
