/**
 * lib/studio-production-templates.ts
 *
 * SufiPulse Studio — Phase SC11:
 * Reusable Future Song Production Templates & Strict Preference Sanitization.
 *
 * Guarantees that templates NEVER retain song-specific lyrics, timings, audio files,
 * source URLs, approvals, publishing transactions, or private assets.
 */

import type {
  CompositionMode,
  PipelineDraft,
  VocalSyncOperatingMode,
} from '@/server/types/pipeline-draft';
import type { CaptionStyleOverrides } from '@/lib/hybrid-studio-dependencies';

export type BuiltInTemplateId =
  | 'standard_song'
  | 'extended_song'
  | 'multiple_extension_song'
  | 'instrumental_composition'
  | 'multilingual_sufi_song'
  | 'nasheed'
  | 'medley'
  | 'long_form_musical_composition'
  | 'custom_production';

export interface StudioProductionTemplatePreferences {
  compositionMode: CompositionMode;
  expectedPartCount: number;
  defaultCrossfadeSeconds: number;
  loudnessNormalizationTargetDb: number;
  vocalSyncOperatingMode: VocalSyncOperatingMode;
  isInstrumentalComposition: boolean;
  primaryLanguage: string;
  enabledLanguageTracks: Array<'urdu' | 'roman_urdu' | 'devanagari' | 'english'>;
  videoCaptionMode: 'progressive_word' | 'active_word_highlight' | 'vocal_phrase';
  captionStyleOverrides?: CaptionStyleOverrides;
  partAIntroDurationSeconds: number;
  partCOutroEnabled: boolean;
  enabledVideoOutputs: Array<
    | 'lyric_master_landscape'
    | 'clean_cinematic_landscape'
    | 'lyric_master_portrait'
    | 'clean_cinematic_portrait'
  >;
}

export interface StudioProductionTemplate {
  id: string;
  name: string;
  category: BuiltInTemplateId | 'user_saved';
  builtIn: boolean;
  description: string;
  recommendedFor: string;
  createdAt: string;
  updatedAt: string;
  preferences: StudioProductionTemplatePreferences;
}

const ALL_FOUR_LANGUAGES: StudioProductionTemplatePreferences['enabledLanguageTracks'] = [
  'urdu',
  'roman_urdu',
  'devanagari',
  'english',
];

const ALL_FOUR_VIDEOS: StudioProductionTemplatePreferences['enabledVideoOutputs'] = [
  'lyric_master_landscape',
  'clean_cinematic_landscape',
  'lyric_master_portrait',
  'clean_cinematic_portrait',
];

const CLEAN_ONLY_VIDEOS: StudioProductionTemplatePreferences['enabledVideoOutputs'] = [
  'clean_cinematic_landscape',
  'clean_cinematic_portrait',
];

export const BUILT_IN_STUDIO_TEMPLATES: ReadonlyArray<StudioProductionTemplate> = [
  {
    id: 'standard_song',
    name: 'Standard Song',
    category: 'standard_song',
    builtIn: true,
    description: 'Single complete recording with Hybrid vocal sync, 4-language captions, and all 4 video masters.',
    recommendedFor: 'Complete 3–7 minute single-file studio recordings',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    preferences: {
      compositionMode: 'single',
      expectedPartCount: 1,
      defaultCrossfadeSeconds: 0,
      loudnessNormalizationTargetDb: -14,
      vocalSyncOperatingMode: 'hybrid',
      isInstrumentalComposition: false,
      primaryLanguage: 'ur',
      enabledLanguageTracks: ALL_FOUR_LANGUAGES,
      videoCaptionMode: 'progressive_word',
      partAIntroDurationSeconds: 5,
      partCOutroEnabled: false,
      enabledVideoOutputs: ALL_FOUR_VIDEOS,
    },
  },
  {
    id: 'extended_song',
    name: 'Extended Song (Part 1 + Part 2)',
    category: 'extended_song',
    builtIn: true,
    description: 'Two-part sequential composition with 1.5s crossfade seam protection and locked Part 1 sync.',
    recommendedFor: 'Songs extended with a Part 2 continuation recording',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    preferences: {
      compositionMode: 'multi_part',
      expectedPartCount: 2,
      defaultCrossfadeSeconds: 1.5,
      loudnessNormalizationTargetDb: -14,
      vocalSyncOperatingMode: 'hybrid',
      isInstrumentalComposition: false,
      primaryLanguage: 'ur',
      enabledLanguageTracks: ALL_FOUR_LANGUAGES,
      videoCaptionMode: 'progressive_word',
      partAIntroDurationSeconds: 5,
      partCOutroEnabled: false,
      enabledVideoOutputs: ALL_FOUR_VIDEOS,
    },
  },
  {
    id: 'multiple_extension_song',
    name: 'Multiple Extension Song (Part A/B/C/D+)',
    category: 'multiple_extension_song',
    builtIn: true,
    description: 'Multi-part architecture for 3 or more sequential extensions with overlap deduplication.',
    recommendedFor: 'Extended Qawwali or Kalam built across 3+ Suno or studio parts',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    preferences: {
      compositionMode: 'multi_part',
      expectedPartCount: 3,
      defaultCrossfadeSeconds: 2.0,
      loudnessNormalizationTargetDb: -14,
      vocalSyncOperatingMode: 'hybrid',
      isInstrumentalComposition: false,
      primaryLanguage: 'ur',
      enabledLanguageTracks: ALL_FOUR_LANGUAGES,
      videoCaptionMode: 'progressive_word',
      partAIntroDurationSeconds: 5,
      partCOutroEnabled: false,
      enabledVideoOutputs: ALL_FOUR_VIDEOS,
    },
  },
  {
    id: 'instrumental_composition',
    name: 'Instrumental Composition',
    category: 'instrumental_composition',
    builtIn: true,
    description: 'Pure instrumental audio workflow bypassing lyric caption tracks and rendering Clean 16:9 & 9:16 masters.',
    recommendedFor: 'Sufi flute, rabab, santoor, ambient zikr, or instrumental interludes',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    preferences: {
      compositionMode: 'single',
      expectedPartCount: 1,
      defaultCrossfadeSeconds: 0,
      loudnessNormalizationTargetDb: -14,
      vocalSyncOperatingMode: 'manual',
      isInstrumentalComposition: true,
      primaryLanguage: 'ur',
      enabledLanguageTracks: [],
      videoCaptionMode: 'vocal_phrase',
      partAIntroDurationSeconds: 5,
      partCOutroEnabled: false,
      enabledVideoOutputs: CLEAN_ONLY_VIDEOS,
    },
  },
  {
    id: 'multilingual_sufi_song',
    name: 'Multilingual Sufi Song',
    category: 'multilingual_sufi_song',
    builtIn: true,
    description: 'Signature SufiPulse quad-script production (Urdu Nastaliq, Roman Urdu, Devanagari, English).',
    recommendedFor: 'Flagship Sufi Kalam, Arifana Kalam, and classical ghazals',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    preferences: {
      compositionMode: 'single',
      expectedPartCount: 1,
      defaultCrossfadeSeconds: 0,
      loudnessNormalizationTargetDb: -14,
      vocalSyncOperatingMode: 'hybrid',
      isInstrumentalComposition: false,
      primaryLanguage: 'ur',
      enabledLanguageTracks: ALL_FOUR_LANGUAGES,
      videoCaptionMode: 'progressive_word',
      partAIntroDurationSeconds: 5,
      partCOutroEnabled: false,
      enabledVideoOutputs: ALL_FOUR_VIDEOS,
    },
  },
  {
    id: 'nasheed',
    name: 'Nasheed',
    category: 'nasheed',
    builtIn: true,
    description: 'Vocal-forward devotional Nasheed preset with crisp word-level golden vocal highlighting.',
    recommendedFor: 'A cappella or percussion-backed devotional Nasheeds and Hamd/Naat',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    preferences: {
      compositionMode: 'single',
      expectedPartCount: 1,
      defaultCrossfadeSeconds: 0,
      loudnessNormalizationTargetDb: -13,
      vocalSyncOperatingMode: 'hybrid',
      isInstrumentalComposition: false,
      primaryLanguage: 'ur',
      enabledLanguageTracks: ALL_FOUR_LANGUAGES,
      videoCaptionMode: 'progressive_word',
      partAIntroDurationSeconds: 5,
      partCOutroEnabled: false,
      enabledVideoOutputs: ALL_FOUR_VIDEOS,
    },
  },
  {
    id: 'medley',
    name: 'Medley Composition',
    category: 'medley',
    builtIn: true,
    description: 'Assembles multiple independent compositions while preserving chapter provenance and smooth crossfades.',
    recommendedFor: 'Sufi tributes, multi-kalam suites, and thematic compilations',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    preferences: {
      compositionMode: 'medley',
      expectedPartCount: 3,
      defaultCrossfadeSeconds: 2.5,
      loudnessNormalizationTargetDb: -14,
      vocalSyncOperatingMode: 'hybrid',
      isInstrumentalComposition: false,
      primaryLanguage: 'ur',
      enabledLanguageTracks: ALL_FOUR_LANGUAGES,
      videoCaptionMode: 'progressive_word',
      partAIntroDurationSeconds: 5,
      partCOutroEnabled: false,
      enabledVideoOutputs: ALL_FOUR_VIDEOS,
    },
  },
  {
    id: 'long_form_musical_composition',
    name: 'Long-Form Musical Composition (10–30+ min)',
    category: 'long_form_musical_composition',
    builtIn: true,
    description: 'Optimized for 10+ minute compositions with multi-part assembly, section locking, and checkpointed rendering.',
    recommendedFor: 'Extended Sama sessions, long-form Qawwali, and multi-movement works',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    preferences: {
      compositionMode: 'multi_part',
      expectedPartCount: 3,
      defaultCrossfadeSeconds: 2.0,
      loudnessNormalizationTargetDb: -14,
      vocalSyncOperatingMode: 'hybrid',
      isInstrumentalComposition: false,
      primaryLanguage: 'ur',
      enabledLanguageTracks: ALL_FOUR_LANGUAGES,
      videoCaptionMode: 'progressive_word',
      partAIntroDurationSeconds: 5,
      partCOutroEnabled: false,
      enabledVideoOutputs: ALL_FOUR_VIDEOS,
    },
  },
  {
    id: 'custom_production',
    name: 'Custom Production (Composite / Multi-Take)',
    category: 'custom_production',
    builtIn: true,
    description: 'Multi-variant composite mode allowing verse/chorus selection across multiple alternate takes.',
    recommendedFor: 'Custom editorial arrangements combining best verses from multiple takes',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    preferences: {
      compositionMode: 'composite',
      expectedPartCount: 2,
      defaultCrossfadeSeconds: 1.0,
      loudnessNormalizationTargetDb: -14,
      vocalSyncOperatingMode: 'hybrid',
      isInstrumentalComposition: false,
      primaryLanguage: 'ur',
      enabledLanguageTracks: ALL_FOUR_LANGUAGES,
      videoCaptionMode: 'progressive_word',
      partAIntroDurationSeconds: 5,
      partCOutroEnabled: false,
      enabledVideoOutputs: ALL_FOUR_VIDEOS,
    },
  },
];

/**
 * Sanitizes a live `PipelineDraft` into pure reusable preferences (`SC11`).
 * Explicitly strips ALL song-specific lyrics, timings, audio files, source URLs,
 * editorial/human approvals, YouTube IDs, and local disk paths!
 */
export function extractSanitizedTemplatePreferencesFromDraft(
  draft: PipelineDraft
): StudioProductionTemplatePreferences {
  const segs = draft.assembly?.segments || [];
  const crossfadeSeg = segs.find((s) => s.transition?.type === 'crossfade' && (s.transition.durationSeconds || 0) > 0);
  const rawOverrides = (draft.video as any)?.captionStyleOverrides as CaptionStyleOverrides | undefined;

  // Deep-copy ONLY numeric/boolean typography overrides; never carry file paths!
  const cleanOverrides: CaptionStyleOverrides | undefined = rawOverrides
    ? JSON.parse(
        JSON.stringify({
          highlightGoldHex: rawOverrides.highlightGoldHex,
          verticalOffsetPx: rawOverrides.verticalOffsetPx,
          landscape: rawOverrides.landscape
            ? {
                urdu: rawOverrides.landscape.urdu,
                roman: rawOverrides.landscape.roman,
                hindi: rawOverrides.landscape.hindi,
                english: rawOverrides.landscape.english,
              }
            : undefined,
          portrait: rawOverrides.portrait
            ? {
                urdu: rawOverrides.portrait.urdu,
                roman: rawOverrides.portrait.roman,
                hindi: rawOverrides.portrait.hindi,
                english: rawOverrides.portrait.english,
              }
            : undefined,
        })
      )
    : undefined;

  const isInstrumental = Boolean((draft as any).isInstrumentalComposition);

  return {
    compositionMode: draft.compositionMode || 'single',
    expectedPartCount: Math.max(1, Number(draft.expectedPartCount || (draft.compositionMode === 'multi_part' ? 2 : 1))),
    defaultCrossfadeSeconds: crossfadeSeg?.transition?.durationSeconds
      ? Number(crossfadeSeg.transition.durationSeconds)
      : draft.compositionMode === 'multi_part'
      ? 1.5
      : 0,
    loudnessNormalizationTargetDb: Number(draft.assembly?.loudnessNormalizationTargetDb ?? -14),
    vocalSyncOperatingMode: draft.vocalOnsetConfig?.operatingMode || 'hybrid',
    isInstrumentalComposition: isInstrumental,
    primaryLanguage: String(draft.primaryLanguage || 'ur'),
    enabledLanguageTracks: isInstrumental ? [] : [...ALL_FOUR_LANGUAGES],
    videoCaptionMode: ((draft.video as any)?.captionMode as any) || 'progressive_word',
    ...(cleanOverrides ? { captionStyleOverrides: cleanOverrides } : {}),
    partAIntroDurationSeconds: Math.max(0, Number(draft.video?.partA?.durationSeconds ?? 5)),
    partCOutroEnabled: Boolean(draft.video?.partC?.enabled),
    enabledVideoOutputs: isInstrumental ? [...CLEAN_ONLY_VIDEOS] : [...ALL_FOUR_VIDEOS],
  };
}

/**
 * Verifies that a serialized template object contains zero leaked song-specific fields.
 */
export function verifyTemplateContainsZeroSongData(template: StudioProductionTemplate): {
  clean: boolean;
  violations: string[];
} {
  const forbiddenKeys = [
    'canonicalLyrics',
    'masterTimeline',
    'masterAudio',
    'variants',
    'publishingTx',
    'youtubeVideoId',
    'sunoUrl',
    'filePath',
    'outputPath',
    'editorialApproval',
    'timingHistory',
  ];
  const rawJson = JSON.stringify(template);
  const violations: string[] = [];
  for (const key of forbiddenKeys) {
    if (rawJson.includes(`"${key}"`)) {
      violations.push(`Forbidden song-specific key "${key}" detected in template.`);
    }
  }
  if (/https?:\/\/suno\.com\/song\//i.test(rawJson)) {
    violations.push('Leaked private Suno song URL detected in template.');
  }
  if (/\.data[\\/]+pipeline-drafts/i.test(rawJson)) {
    violations.push('Leaked local draft file path detected in template.');
  }
  return { clean: violations.length === 0, violations };
}
