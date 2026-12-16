/**
 * server/types/pipeline-draft.ts
 *
 * Isolated data types for the New-Release Hybrid Studio pipeline.
 * Completely decoupled from historical catalog records.
 */

export type VariantRole =
  | 'primary'
  | 'alternate'
  | 'extension'
  | 'corrected_passage'
  | 'vocal_stem'
  | 'instrumental_stem';

export type CompositionMode = 'single' | 'multi_part' | 'composite' | 'medley';

export type MusicalSectionRole =
  | 'full_part'
  | 'intro'
  | 'verse'
  | 'chorus'
  | 'hook'
  | 'bridge'
  | 'instrumental'
  | 'outro'
  | 'medley_chapter';

export interface MedleyChapterMetadata {
  songTitle: string;
  lyricIdentity?: string;
  lyricist?: string;
  composer?: string;
  vocalist?: string;
  sourceProvenance?: string;
}

export interface MedleyChapterTimestampRecord extends MedleyChapterMetadata {
  chapterIndex: number;
  segmentId: string;
  sourceVariantId: string;
  startSeconds: number;
  endSeconds: number;
}

export interface AssemblyApprovalRecord {
  status: 'pending' | 'approved';
  continuityReviewed?: boolean;
  continuityReviewedAt?: string;
  continuityReviewedBy?: string;
  previewRenderedRevision?: number;
  previewSha256?: string;
  previewDurationSeconds?: number;
  approvedRevision?: number;
  approvedEdlFingerprint?: string;
  approvedMasterSha256?: string;
  approvedDurationSeconds?: number;
  approvedSegmentCount?: number;
  approvedAt?: string;
  approvedBy?: string;
  notes?: string;
}

export interface TimestampStructuralDefect {
  lineNumber: number;
  wordIndex?: number;
  code:
    | 'INVALID_START_END'
    | 'NON_POSITIVE_DURATION'
    | 'NON_CHRONOLOGICAL_LINE_ORDER'
    | 'EXCEEDS_MASTER_DURATION'
    | 'WORD_OUTSIDE_LINE_BOUNDS'
    | 'NON_MONOTONIC_WORD_SEQUENCE'
    | 'INVALID_SOURCE_TO_MASTER_MAPPING'
    | 'UNINTENDED_CUE_OVERLAP'
    | 'INSTRUMENTAL_INTERVAL_INTRUSION'
    | 'REMOVED_AUDIO_REGION_INTRUSION'
    | 'CROSSFADE_BOUNDARY_CONFLICT'
    | 'MISSING_WORD_TIMESTAMPS';
  message: string;
  startSeconds?: number;
  endSeconds?: number;
}

export interface TimestampStructuralIntegrityReport {
  passed: boolean;
  checkedLineCount: number;
  validLineCount: number;
  invalidLineCount: number;
  checkedWordCount: number;
  invalidWordCount: number;
  overlapCount: number;
  outOfBoundsCount: number;
  nonMonotonicCount: number;
  removedRegionClashCount: number;
  crossfadeClashCount: number;
  firstInvalidLineNumber: number | null;
  invalidLineNumbers: number[];
  defects: TimestampStructuralDefect[];
  autoReconciledProvenance?: Array<{
    lineNumber: number;
    action: string;
    requiresHumanReview: boolean;
    at: string;
  }>;
}

export interface AlignmentQualityGateTelemetry {
  passed: boolean;
  anchorCoverage: number;
  tokenCoverage: number;
  averageConfidence: number;
  requiredAnchorCoverage: number;
  requiredTokenCoverage: number;
  requiredAverageConfidence: number;
  /** Mandatory 4th Synchronization Gate (Section 16): Timestamp Structural Integrity */
  structuralIntegrityPassed?: boolean;
  structuralIntegrity?: TimestampStructuralIntegrityReport;
  anchoredLineCount?: number;
  expectedLineCount?: number;
  unmatchedLineIndices?: number[];
  detectedLanguage?: string;
  asrTranscriptPreview?: string;
  alignerVersion?: string;
  perSourceLineCounts?: Record<string, number>;
}

export interface PerformedSourceLyricsRecord {
  identifiedAt: string;
  detectedLanguage: string;
  transcript: string;
  wordCount: number;
  matchedCanonicalLineIndices: number[];
  lines: Array<{
    index: number;
    text: string;
    matchedCanonicalText?: string;
    matchedCanonicalIndex?: number;
    startSeconds: number;
    endSeconds: number;
    confidence: number;
  }>;
}

export interface VariantSource {
  variantId: string;
  label: string; // e.g., 'Variant A', 'Variant B', 'Chorus Patch 1'
  role?: VariantRole;
  partOrder?: number;
  sourceType: 'suno_url' | 'audio_upload';
  sourceAssetId?: string; // Suno UUID if applicable
  sourceUrl?: string;     // https://suno.com/song/...
  filePath: string;       // local audio file path in .data/pipeline-drafts/{draftId}/audio/
  fileName: string;
  format: 'wav' | 'mp3' | 'm4a' | 'flac';
  durationSeconds: number;
  sampleRate: number;
  bitDepth?: number;
  channels: number;
  sha256: string;
  importedAt: string;
  lyricsText?: string;
  extractedLyrics?: string;
  silenceBounds?: {
    leadingSilenceEndSeconds: number;
    trailingSilenceStartSeconds: number;
    headRmsDb?: number;
    tailRmsDb?: number;
    integratedRmsDb?: number;
    peakDb?: number;
    estimatedBpm?: number;
    estimatedKey?: string;
  };
  performedLyrics?: PerformedSourceLyricsRecord;
  rawAlignment?: {
    lines: Array<{
      index: number;
      text: string;
      startSeconds: number;
      endSeconds: number;
      words: Array<{ text: string; startSeconds: number; endSeconds: number }>;
    }>;
    words: Array<{ text: string; startSeconds: number; endSeconds: number }>;
    alignmentQuality?: number;
  };
}

export type AssemblyTransitionType =
  | 'cut'
  | 'hard_cut'
  | 'gapless'
  | 'micro_fade'
  | 'crossfade'
  | 'beat_aligned'
  | 'zero_crossing'
  | 'intentional_silence'
  | 'custom_fade';

export interface AssemblyTransition {
  type: AssemblyTransitionType;
  durationSeconds?: number;
}

export type PrecisionCuttingOperationType =
  | 'cut_beginning'
  | 'cut_end'
  | 'cut_selected_region'
  | 'keep_selected_region'
  | 'split_at_playhead'
  | 'split_at_selection'
  | 'ripple_delete'
  | 'lift_delete'
  | 'multi_region_cut'
  | 'lyric_region_cut'
  | 'remove_repeated_chorus'
  | 'restore_removed_region'
  | 'restore_all_removed_regions'
  | 'reset_to_original';

export interface RemovedAudioRegionRecord {
  regionId: string;
  sourceVariantId: string;
  sourceLabel: string;
  sourceSha256: string;
  originalSourceDurationSeconds: number;
  sourceInSeconds: number;
  sourceOutSeconds: number;
  masterInSecondsAtRemoval: number;
  masterOutSecondsAtRemoval: number;
  durationSeconds: number;
  operation: PrecisionCuttingOperationType;
  editorScope: 'source' | 'master';
  transitionApplied?: AssemblyTransitionType;
  excludedLyricLineIndices?: number[];
  lyricPreview?: string;
  removedAt: string;
  removedBy: string;
  revision: number;
}

export interface AudioCuttingRevisionAudit {
  lastOperation?: PrecisionCuttingOperationType;
  lastEditorScope?: 'source' | 'master';
  lastTargetVariantId?: string;
  editedAt?: string;
  editedBy?: string;
  approvalStatus?: 'draft_edit' | 'preview_rendered' | 'auditioned' | 'approved';
  approvedAt?: string;
  approvedBy?: string;
}

export interface AssemblySegmentEDL {
  segmentId: string;
  label?: string;
  sectionRole?: MusicalSectionRole;
  medleyChapter?: MedleyChapterMetadata;
  sourceVariantId: string;
  sourceInSeconds: number;
  sourceOutSeconds: number;
  destinationStartSeconds: number;
  manualDestinationTimestamp?: boolean;
  transition: AssemblyTransition;
  trackType: 'full_mix' | 'vocal_stem' | 'instrumental_stem';
  gainDb?: number;
  normalizeLoudness?: boolean;
  appliedNormalizationDb?: number;
  fadeInSeconds?: number;
  fadeOutSeconds?: number;
  pan?: number;
  intentionalSilenceAfterSeconds?: number;
  excludedLineIndexes?: number[];
  enabled: boolean;
}

export interface AssemblyPreviewAudioRecord {
  filePath: string;
  sha256: string;
  durationSeconds: number;
  edlVersion: number;
  edlFingerprint: string;
  renderedAt: string;
}

export interface AudioAssemblyEDL {
  version: number;
  updatedAt: string;
  loudnessNormalizationTargetDb?: number;
  segments: AssemblySegmentEDL[];
  removedSegments?: AssemblySegmentEDL[];
  /** Nondestructive Removed Source Regions registry (Sections 10 & 11) with full source timestamps & SHA-256 provenance. */
  removedRegions?: RemovedAudioRegionRecord[];
  /** Audit & workflow metadata for Precision Audio Cutting Studio (Sections 10 & 14). */
  cuttingAudit?: AudioCuttingRevisionAudit;
  previewAudio?: AssemblyPreviewAudioRecord | null;
}

export interface ReconciledWord {
  text: string;
  startSeconds: number;
  endSeconds: number;
  sourceVariantId: string;
  sourceStartSeconds: number;
  sourceEndSeconds: number;
  /** Protects manually verified word timing from being overwritten by automatic re-sync. */
  manualTimingLocked?: boolean;
}

export interface ReconciledLine {
  lineIndex: number;
  vocalIndex?: number;
  segmentId: string;
  sourceVariantId: string;
  sourceLineIndex: number;
  startSeconds: number;
  endSeconds: number;
  text: string;
  speaker?: string; // e.g. "शायर" | "रब" | "नौजवान" | "कोरस"
  section?: string; // e.g. "आग़ाज़ | पुर-असरार सुकूत, गहरी सरगोशी"
  alignmentMode?: string;
  confidence?: number;
  /** Protects manually verified line & word timing in Hybrid / Manual modes. */
  manualTimingLocked?: boolean;
  manualTimingUpdatedAt?: string;
  /** Set true if an audio cut clipped across a locked manual boundary and requires operator revalidation. */
  needsRevalidationAfterAudioEdit?: boolean;
  urduNastaliq?: string;
  englishTranslation?: string;
  romanUrdu?: string;
  devanagariUrdu?: string;
  isProductionDirection: boolean;
  words: ReconciledWord[];
}

export type VocalSyncOperatingMode = 'automatic' | 'manual' | 'hybrid';

export type InstrumentalSectionKind = 'introduction' | 'bridge' | 'vocal_pause' | 'ending';

export interface InstrumentalIntervalRecord {
  id: string;
  kind: InstrumentalSectionKind;
  startSeconds: number;
  endSeconds: number;
  source: 'auto_detected' | 'admin_override';
  label?: string;
  sourceVariantId?: string;
  sourceStartSeconds?: number;
  sourceEndSeconds?: number;
}

export interface VocalOnsetAndInstrumentalConfig {
  /** Three permanent operating modes: Automatic, Manual, or Hybrid (Recommended Default). */
  operatingMode?: VocalSyncOperatingMode;
  /** Verified first vocal onset timestamp in seconds (e.g. 15.48 -> 00:15.48). All 4 caption lines stay invisible before this point. */
  firstVocalOnsetSeconds: number;
  firstVocalOnsetSource: 'auto_detected' | 'admin_playhead' | 'admin_waveform' | 'admin_manual';
  /** Protects manually verified vocal onset from automatic overwrite during re-sync. */
  lockedFirstVocalOnset?: boolean;
  firstVocalSourceSeconds?: number;
  /** Master SHA-256 & revision against which this vocal onset was detected or verified. */
  masterSha256?: string;
  masterRevision?: number;
  /** End timestamp of the final sung vocal word (start of instrumental ending / outro). */
  lastVocalEndSeconds?: number;
  lockedLastVocalEnd?: boolean;
  lastVocalEndSourceSeconds?: number;
  /** Flagged true when master audio changes after manual overrides so administrator can confirm remapped timings. */
  needsRevalidationAfterAudioEdit?: boolean;
  captionsDuringIntro: 'hidden';
  goldenHighlightPolicy: 'verified_vocals_only';
  instrumentalIntervals: InstrumentalIntervalRecord[];
  updatedAt: string;
  updatedBy?: string;
}

export interface TimingSyncHistorySnapshot {
  id: string;
  label: string;
  createdAt: string;
  masterSha256?: string;
  masterRevision?: number;
  vocalOnsetConfig?: VocalOnsetAndInstrumentalConfig;
  lines: ReconciledLine[];
}

export interface TimingSyncHistoryLedger {
  masterSha256?: string;
  masterRevision?: number;
  originalBaseline?: TimingSyncHistorySnapshot;
  undoStack: TimingSyncHistorySnapshot[];
  redoStack: TimingSyncHistorySnapshot[];
}

export interface ReconciledMasterTimeline {
  revision: number;
  durationSeconds: number;
  alignedToMasterSha256?: string;
  alignedCanonicalLyricsSha256?: string;
  alignerVersion?: string;
  vocalOnsetConfig?: VocalOnsetAndInstrumentalConfig;
  lines: ReconciledLine[];
  words: ReconciledWord[];
  stats: {
    lineCount: number;
    wordCount: number;
    overlapCount: number;
    crossfadeBoundaryWarnings: number;
  };
  validation: {
    isMonotonic: boolean;
    boundaryClashes: string[];
    confidenceScore: number;
  };
}

export interface AIQualityAnomaly {
  id: string;
  severity: 'info' | 'warning' | 'critical';
  type:
    | 'awkward_silence'
    | 'vocal_clip_or_distortion'
    | 'abrupt_cutoff'
    | 'mispronunciation_detected'
    | 'rhythm_stumble'
    | 'weak_instrumental';
  variantId: string;
  startSeconds: number;
  endSeconds: number;
  description: string;
  suggestedReplacement?: {
    suggestedVariantId: string;
    sourceInSeconds: number;
    sourceOutSeconds: number;
    confidence: number;
    reason: string;
  };
}

export interface AssemblyRevisionRecord {
  revision: number;
  updatedAt: string;
  changeNote: string;
  edl: AudioAssemblyEDL;
  timelineSnapshot?: ReconciledMasterTimeline;
  excludedCanonicalVocalIndicesSnapshot?: number[];
  masterWavPath?: string;
  masterDurationSeconds?: number;
  masterSha256?: string;
}

export interface PublishingTransactionRecord {
  txId: string;
  status:
    | 'NOT_STARTED'
    | 'PRIVATE_UPLOAD_INITIATED'
    | 'PRIVATE_UPLOAD_COMPLETED'
    | 'CAPTIONS_UPLOADED'
    | 'CMS_RECORD_COMMITTED'
    | 'VISIBILITY_UNVEILED'
    | 'FAILED'
    | 'RECONCILED';
  youtubeVideoId?: string;
  youtubePrivacyStatus?: 'private' | 'unlisted' | 'public';
  captionTrackStatus?: Record<string, 'pending' | 'uploaded' | 'failed'>;
  cmsReleaseId?: string;
  publishedUrl?: string;
  lastAttemptAt: string;
  history: Array<{
    timestamp: string;
    step: string;
    status: 'success' | 'failure' | 'retry';
    details?: string;
  }>;
}

export interface VideoPartAThumbnailConfig {
  enabled?: boolean;
  durationSeconds?: number; // Introductory screen duration, default: 5.0s
  sourceType?: 'uploaded_image' | 'uploaded_video' | 'canva_image' | 'video_frame' | 'default_banner';
  filePath?: string;
  fileName?: string;
  thumbnailPath?: string;
  thumbnailMode?: 'first_frame' | 'custom_frame' | 'custom_upload';
  thumbnailTimestampSeconds?: number;
  independentYouTubeThumbnailPath?: string;
  audioPolicy?: 'silence' | 'ambient' | 'suno_starts_at_part_b' | 'suno_starts_at_part_a' | 'preserve_part_a_audio';
  hasAudio?: boolean;
  uploadedAt?: string;
  // Legacy / visual fallbacks
  canvaDesignId?: string;
  canvaUrl?: string;
  title?: string;
  mediaType?: 'image' | 'video';
  playbackDurationSeconds?: number;
  playbackMode?: any;
  loopStartSeconds?: number;
  loopEndSeconds?: number;
  width?: number;
  height?: number;
  validationStatus?: 'VALID' | 'FAILED' | 'PENDING';
  validationError?: string;
}

export interface VideoPartBSongConfig {
  enabled?: boolean;
  canvaDesignId: string;
  canvaUrl: string;
  title: string;
  filePath?: string;
  fileName?: string;
  sourceDurationSeconds?: number; // e.g. 4.0s
  targetDurationSeconds?: number; // exact match to Suno master audio, e.g. 285.16s
  playbackMode: 'seamless_loop' | 'freeze_last_frame' | 'stretch' | 'custom_range';
  loopStartSeconds?: number;
  loopEndSeconds?: number;
  hasBurnedSubtitles?: boolean;
  uploadedAt?: string;
  // Legacy fallback if promo passed to partB
  sceneCount?: number;
  formattedDuration?: string;
  durationSeconds?: number;
  audioMode?: any;
  width?: number;
  height?: number;
  hasAudio?: boolean;
  validationStatus?: 'VALID' | 'FAILED' | 'PENDING';
  validationError?: string;
}

export interface VideoPartCPromoConfig {
  enabled: boolean;
  canvaDesignId: string;
  canvaUrl: string;
  title: string;
  sceneCount: number;
  filePath?: string;
  fileName?: string;
  durationSeconds?: number; // e.g. 608.0s (10:08)
  formattedDuration?: string;
  width?: number;
  height?: number;
  hasAudio?: boolean;
  validationStatus?: 'VALID' | 'FAILED' | 'PENDING';
  validationError?: string;
  audioMode: 'preserve_canva_audio' | 'crossfade' | 'mute';
  playbackMode: 'full_19_scenes' | 'trimmed';
  trimStartSeconds?: number;
  trimEndSeconds?: number;
  uploadedAt?: string;
}

// Backward compatibility legacy interfaces
export interface CanvaPartAConfig extends VideoPartBSongConfig {
  mediaType?: 'image' | 'video';
  thumbnailPath?: string;
  playbackDurationSeconds?: number;
  thumbnailMode?: 'first_frame' | 'custom_frame' | 'custom_upload';
  thumbnailTimestampSeconds?: number;
  width?: number;
  height?: number;
  validationStatus?: 'VALID' | 'FAILED' | 'PENDING';
  validationError?: string;
}

export interface CanvaPartBConfig extends VideoPartCPromoConfig {}

export interface CanonicalLyricTrackRepresentation {
  trackCode: 'ur' | 'en-rom' | 'ur-deva' | 'en';
  languageIdentity: 'ur' | 'en';
  scriptIdentity: 'Arab' | 'Latn' | 'Deva';
  direction: 'rtl' | 'ltr';
  validated: boolean;
  lineCount: number;
  text: string;
}

/**
 * Section 04 — Single Source of Lyrical Truth (9-Layer Authoritative Canonical Lyric Registry).
 */
export interface CanonicalLyricTruthRegistry {
  updatedAt: string;
  sourceLanguage: 'ur' | 'en' | 'mixed' | 'unknown';
  sourceScript: 'Arab' | 'Deva' | 'Latn' | 'Mixed' | 'Neutral';
  /** 01. Original authored poetry */
  originalAuthoredPoetry: string;
  /** 02. Submitted production lyrics */
  submittedProductionLyrics: string;
  /** 03. Actual performed lyrics (ASR / per-source vocal performance capture) */
  actualPerformedLyrics: string;
  /** 04. Approved canonical performed lyrics (master source for all 4 displayed tracks) */
  approvedCanonicalPerformedLyrics: string;
  /** 05. Urdu representation (Nastaliq, RTL) */
  urduRepresentation: CanonicalLyricTrackRepresentation;
  /** 06. Roman Urdu representation (Latin phonetic Urdu) */
  romanUrduRepresentation: CanonicalLyricTrackRepresentation;
  /** 07. Devanagari representation (Urdu vocabulary in Devanagari script) */
  devanagariRepresentation: CanonicalLyricTrackRepresentation;
  /** 08. English contextual translation */
  englishContextualTranslation: CanonicalLyricTrackRepresentation;
  /** 09. Validated synchronized timestamps */
  validatedSynchronizedTimestamps: {
    alignedToMasterSha256?: string;
    totalPerformedLines: number;
    totalVerifiedWords: number;
    monotonic: boolean;
  };
}

export interface MultilingualEditorialApprovalRecord {
  status: 'pending' | 'approved';
  approvedLinesFingerprint?: string;
  approvedLineCount?: number;
  approvedAt?: string;
  approvedBy?: string;
  representativeFramesRenderedAt?: string;
  representativeFramePaths?: string[];
  notes?: string;
}

export interface LastKnownWorkingConfigurationSnapshot {
  capturedAt: string;
  reason: string;
  compositionMode: CompositionMode;
  expectedPartCount?: number;
  primaryLanguage: string;
  availableLanguages: string[];
  captionMode?: string;
  captionStyleOverrides?: any;
  partA?: VideoPartAThumbnailConfig;
  partB?: VideoPartBSongConfig;
  partC?: VideoPartCPromoConfig;
}

export interface PipelineDraft {
  draftId: string; // Isolated UUID
  initialSourceAssetId?: string; // Metadata only, not imported audio
  slug: string;
  title: string;
  primaryLanguage: string;
  availableLanguages: string[];
  canonicalLyrics: {
    text: string;
    originalManuscriptText?: string;
    language: string;
    status: 'DRAFT' | 'REVIEWED' | 'APPROVED';
    approvedAt?: string;
    approvedBy?: string;
    thematicSubtitle?: string;
    structured?: any;
  };
  /** Section 04 — Nine-layer authoritative Single Source of Lyrical Truth registry. */
  canonicalLyricsRegistry?: CanonicalLyricTruthRegistry;
  /** Mandatory human editorial approval record for the complete 4-language lyric package prior to video rendering. */
  multilingualApproval?: MultilingualEditorialApprovalRecord;
  /** Monotonically increasing storage write revision for optimistic concurrency protection (Critical 01 — HS-14). */
  storageRevision?: number;
  /** Disk-backed authoritative synchronization & 4-format readiness snapshot computed by the server. */
  integritySummary?: any;
  /** Deterministic dependency graph fingerprints for selective invalidation (WP04). */
  artifactFingerprints?: any;
  /** Production composition mode: 'single' for one recording, 'multi_part' for multi-part Suno compositions. */
  compositionMode?: CompositionMode;
  /** Expected number of recording parts when compositionMode === 'multi_part'. */
  expectedPartCount?: number;
  /** Mandatory combined-master assembly sign-off record before synchronization/video production in multi-part mode. */
  assemblyApproval?: AssemblyApprovalRecord;
  /** Explicit flag indicating the operator selected or confirmed the draft's composition mode. */
  compositionModeConfirmed?: boolean;
  /** Explicit flag indicating canonical lyrics were reconciled against the assembled recording(s). */
  canonicalLyricsReconciled?: boolean;
  canonicalLyricsReconciledAt?: string;
  /** Canonical lyric 1-based vocal indices excluded because their corresponding audio passage was cut (Sections 15 & 17). */
  excludedCanonicalVocalIndices?: number[];
  variants: Record<string, VariantSource>;
  activeVariantId: string;
  assembly: AudioAssemblyEDL;
  currentRevision: number;
  assemblyRevisions: AssemblyRevisionRecord[];
  masterAudio: {
    format: 'wav';
    sampleRate: number;
    bitDepth: number;
    channels: number;
    durationSeconds: number;
    filePath: string;
    sha256: string;
    renderedAt: string;
    assemblyRevision?: number;
    edlFingerprint?: string;
    sourceChecksums?: Record<string, string>;
    chapters?: MedleyChapterTimestampRecord[];
    provenance?: {
      compositionMode: CompositionMode;
      segmentCount: number;
      uniqueSourceCount: number;
      engineUsed: 'native_pcm_wav' | 'ffmpeg';
      approvedAt?: string;
      approvedBy?: string;
    };
  } | null;
  masterTimeline: ReconciledMasterTimeline | null;
  /** Automated production chain status (align -> subtitles -> 4 masters) + live Production Intelligence telemetry (WP08). */
  productionStatus?: {
    state: 'running' | 'done' | 'failed' | 'cancelled';
    stage: string;
    failedStage?: string | null;
    message?: string;
    error?: string | null;
    completed?: string[];
    startedAt?: string;
    updatedAt?: string;
    telemetry?: any;
  };
  /** Background caption alignment status (vocal isolation + speech alignment). */
  alignmentStatus?: {
    state: 'running' | 'done' | 'failed';
    message?: string;
    code?: string;
    startedAt?: string;
    updatedAt?: string;
    alignedLineCount?: number;
    qualityGates?: AlignmentQualityGateTelemetry;
  };
  stems: {
    hasSeparateStems: boolean;
    vocalStemPath?: string;
    instrumentalStemPath?: string;
  };
  qualityAnomalies: AIQualityAnomaly[];
  downstreamStatus: {
    timestampsValid: boolean;
    subtitlesValid: boolean;
    videoValid: boolean;
    approvalStatus:
      | 'draft'
      | 'assembly_pending_review'
      | 'ready_for_video'
      | 'approved_for_publishing'
      | 'published';
  };
  publishingTx: PublishingTransactionRecord | null;
  video?: {
    status: 'PENDING' | 'RENDERING' | 'RENDERED' | 'FAILED';
    renderedAt?: string;
    activeFormat?: 'lyric_master' | 'clean_cinematic';
    activeOrientation?: 'landscape' | 'portrait';
    captionMode?: string;
    captionStyleOverrides?: any;
    partA?: VideoPartAThumbnailConfig;
    partB?: VideoPartBSongConfig;
    partC?: VideoPartCPromoConfig;
    legacyPartA?: any;
    legacyPartB?: any;
    formats: Record<
      string,
      {
        format: string;
        outputPath: string;
        sha256?: string;
        durationSeconds: number;
        hasBurnedSubtitles: boolean;
        partASeconds?: number;
        partBSeconds?: number;
        partCSeconds?: number;
        width?: number;
        height?: number;
        verified?: boolean;
        renderedAt?: string;
        subtitlesStale?: boolean;
        dependencyStale?: boolean;
        dependencyFingerprint?: string;
        cleanBaseFingerprint?: string;
        assemblyMethod?: string;
        encoderUsed?: string;
        cacheHits?: number;
        cacheMisses?: number;
      }
    >;
  };
  /** Authoritative Vocal Onset & Instrumental Recognition configuration (intro, bridges, pauses, ending). */
  vocalOnsetConfig?: VocalOnsetAndInstrumentalConfig;
  /** Durable server-persisted Undo / Redo / Restore Original Timing history for manual vocal sync interventions. */
  timingHistory?: TimingSyncHistoryLedger;
  /** Last known good Studio configuration snapshot for one-click recovery from accidental config edits (Section 03 #14). */
  lastKnownWorkingConfig?: LastKnownWorkingConfigurationSnapshot;
  createdAt: string;
  updatedAt: string;
}
