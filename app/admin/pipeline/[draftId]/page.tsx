"use client";

import React, { useEffect, useState, useRef, useMemo } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { useAuth } from '../../../contexts/AuthContext';
import DashboardLayout from '../../../components/layout/DashboardLayout';
import ProgressiveCaptionPreview from '../../../components/pipeline/ProgressiveCaptionPreview';
import { YouTubeUploadPanel } from './YouTubeUploadPanel';
import { SocialDistributionPanel } from './SocialDistributionPanel';
import { StudioRecoveryPanel } from './StudioRecoveryPanel';
import { CoverCopyPanel } from './CoverCopyPanel';
import { MultiSourceAssemblyPanel } from './MultiSourceAssemblyPanel';
import { CanonicalSyncReconciliationPanel } from './CanonicalSyncReconciliationPanel';
import { RealWaveformCanvas } from './RealWaveformCanvas';
import { PrecisionAudioCuttingStudio } from './PrecisionAudioCuttingStudio';
import { VocalOnsetInstrumentalPanel } from './VocalOnsetInstrumentalPanel';
import { VirtualizedLyricEditor } from './VirtualizedLyricEditor';
import { StudioOperatorGuideModal } from './StudioOperatorGuideModal';
import { StudioTemplatesModal } from './StudioTemplatesModal';
import {
  computeUnifiedCockpitReadiness,
  translateStudioErrorToHumanLanguage,
} from '@/lib/studio-human-diagnostics';
import { getStudioEnvironmentDescriptor } from '@/lib/studio-environment-governance';
import {
  getAssemblyApprovalBlockReason,
  isMultiSourceMode,
  partIndexToLetter,
  resolveCompositionMode,
} from '@/lib/studio-multipart-assembly';
import {
  formatVocalOnsetClock,
  resolveVocalSyncOperatingMode,
} from '@/lib/vocal-onset-instrumental';
import {
  evaluateMasterFormatReadiness,
  evaluateMultilingualEditorialApproval,
  validateDraftVocalSynchronization,
  type MasterFormatKey,
} from '@/lib/hybrid-studio-integrity';
import { scanMultilingualCaptionDefects } from '@/lib/multilingual-defect-scanner';
import { toRomanUrdu } from '@/lib/transliteration';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Layers,
  Loader2,
  Music,
  Pause,
  Play,
  RefreshCw,
  Repeat,
  Scissors,
  Send,
  ShieldCheck,
  Sliders,
  Sparkles,
  Video,
  Video as VideoIcon,
  Wrench,
} from 'lucide-react';

type StudioStageId = 1 | 2 | 3 | 4 | 5;

export default function PipelineCockpitPage() {
  const params = useParams();
  const draftId = params?.draftId as string;

  const { user } = useAuth();
  const isAdmin = user?.role?.includes('admin') ?? false;

  const [draft, setDraft] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const draftLoadedRef = useRef(false);
  const autoHydratedDraftRef = useRef<string | null>(null);

  // Five-Stage Guided Workspace Router (`SC02`: non-blocking navigation across all 5 stages)
  const [activeStage, setActiveStage] = useState<StudioStageId>(1);
  const [showRecoveryDrawer, setShowRecoveryDrawer] = useState(false);
  const [showTemplatesModal, setShowTemplatesModal] = useState(false);
  const [isHelpOpen, setIsHelpOpen] = useState(false);

  // Audio Playback, Before/After Source vs. Master Comparison (`SC03`), & Waveform Scrubber
  const [isPlayingAudio, setIsPlayingAudio] = useState(false);
  const [audioCurrentTime, setAudioCurrentTime] = useState(0);
  const [audioDuration, setAudioDuration] = useState(285.2);
  const [audioCompareSource, setAudioCompareSource] = useState<'master' | 'original_source'>('master');
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const phraseStopTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // Multilingual & Sync State
  const [generatingMulti, setGeneratingMulti] = useState(false);
  const [compilingSubtitles, setCompilingSubtitles] = useState(false);
  const [approvingFourLang, setApprovingFourLang] = useState(false);
  const [autoAligning, setAutoAligning] = useState(false);
  const [editingLines, setEditingLines] = useState<any[]>([]);
  const [lowConfidenceFilterOnly, setLowConfidenceFilterOnly] = useState<boolean>(false);

  // Video State & Configurable Typography (`SC06`)
  const [videoFormat, setVideoFormat] = useState<'lyric_master' | 'clean_cinematic'>('lyric_master');
  const [videoOrientation, setVideoOrientation] = useState<'landscape' | 'portrait'>('landscape');
  const [renderingVideo, setRenderingVideo] = useState(false);
  const [renderingSingleKey, setRenderingSingleKey] = useState<string | null>(null);
  const [showAdvancedVideoAssets, setShowAdvancedVideoAssets] = useState(false);
  const [showTypographyControls, setShowTypographyControls] = useState(false);
  const [captionFontScale, setCaptionFontScale] = useState<number>(1.0);
  const [captionVerticalOffsetPx, setCaptionVerticalOffsetPx] = useState<number>(0);
  const [savingTypography, setSavingTypography] = useState(false);

  // Part A: Thumbnail Introduction State
  const [partADuration, setPartADuration] = useState<number>(5.0);
  const [partADurationPreset, setPartADurationPreset] = useState<'3' | '5' | '10' | 'custom'>('5');
  const [customThumbTimestamp, setCustomThumbTimestamp] = useState<string>('0.0');
  const [extractingThumbnail, setExtractingThumbnail] = useState(false);
  const [customThumbFile, setCustomThumbFile] = useState<File | null>(null);
  const [uploadingCustomThumb, setUploadingCustomThumb] = useState(false);
  const [showCustomThumbStudio, setShowCustomThumbStudio] = useState(false);

  // Part B: Main Song Visual Loop State
  const [partBFile, setPartBFile] = useState<File | null>(null);
  const [uploadingPartB, setUploadingPartB] = useState(false);
  const [partBPlaybackMode, setPartBPlaybackMode] = useState<
    'seamless_loop' | 'freeze_last_frame' | 'stretch' | 'custom_range'
  >('seamless_loop');
  const [partBLoopStart, setPartBLoopStart] = useState<number>(0);
  const [partBLoopEnd, setPartBLoopEnd] = useState<number>(4);
  const [savingPartBPlayback, setSavingPartBPlayback] = useState(false);
  const [showReplacePartB, setShowReplacePartB] = useState(false);
  const [renderingPartBPreview, setRenderingPartBPreview] = useState(false);

  // Part C: Optional Promotional Video State
  const [partCFile, setPartCFile] = useState<File | null>(null);
  const [uploadingPartC, setUploadingPartC] = useState(false);
  const [linkingSharedPartC, setLinkingSharedPartC] = useState(false);
  const [partCEnabled, setPartCEnabled] = useState(false);
  const [savingPartCEnabled, setSavingPartCEnabled] = useState(false);
  const [partCPlaybackMode, setPartCPlaybackMode] = useState<'full_19_scenes' | 'trimmed'>('full_19_scenes');
  const [partCAudioMode, setPartCAudioMode] = useState<'preserve_canva_audio' | 'crossfade' | 'mute'>('preserve_canva_audio');
  const [showReplacePartC, setShowReplacePartC] = useState(false);

  // Audio Ingestion & Extension Drawer State (Lazy-opened when Master WAV exists to cut initial DOM/network load!)
  const [showIngestDrawer, setShowIngestDrawer] = useState(false);
  const [showAssemblyDrawer, setShowAssemblyDrawer] = useState(false);
  const [variantSourceMode, setVariantSourceMode] = useState<'url' | 'file'>('url');
  const [variantLabel, setVariantLabel] = useState('');
  const [sunoUrl, setSunoUrl] = useState('');
  const [sunoProviderStatus, setSunoProviderStatus] = useState<'checking' | 'configured' | 'missing' | 'unknown'>('unknown');
  const [audioRightsConfirmed, setAudioRightsConfirmed] = useState(false);
  const [sunoDuration, setSunoDuration] = useState('');
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [uploadingVariant, setUploadingVariant] = useState(false);
  const [replaceTarget, setReplaceTarget] = useState<{ variantId: string; label: string } | null>(null);
  const [ingestRoleMode, setIngestRoleMode] = useState<'extension' | 'variant'>('extension');
  const [extensionOverlapSec, setExtensionOverlapSec] = useState<string>('1.50');
  const [extensionTrimInSec, setExtensionTrimInSec] = useState<string>('0.00');
  const ingestFormRef = useRef<HTMLFormElement | null>(null);
  const sunoUrlInputRef = useRef<HTMLInputElement | null>(null);
  const cuttingStudioContainerRef = useRef<HTMLDivElement | null>(null);
  const scrubberDeckRef = useRef<HTMLDivElement | null>(null);
  const [scrubberSelectedLineIdx, setScrubberSelectedLineIdx] = useState<number>(0);
  const [cuttingStudioOpen, setCuttingStudioOpen] = useState(false);
  const [cuttingStudioScope, setCuttingStudioScope] = useState<'source' | 'master'>('master');
  const [cuttingStudioVariantId, setCuttingStudioVariantId] = useState<string | undefined>(undefined);
  const [renderingMaster, setRenderingMaster] = useState(false);
  const [productionStage, setProductionStage] = useState<
    'idle' | 'fetching' | 'master' | 'aligning' | 'subtitles' | 'render1' | 'render2' | 'render3' | 'render4' | 'complete' | 'failed'
  >('idle');

  // Human Approval Gate
  const [approvalConfirmed, setApprovalConfirmed] = useState(false);
  const [approvalNotes, setApprovalNotes] = useState('');
  const [savingApproval, setSavingApproval] = useState(false);

  // Canonical Title / Slug Editing
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleInput, setTitleInput] = useState('');
  const [slugInput, setSlugInput] = useState('');
  const [savingTitle, setSavingTitle] = useState(false);
  const [titleError, setTitleError] = useState<string | null>(null);

  // Only check Suno provider when the URL ingest drawer is actually visible (`BUG-06` + `SC10`)
  const shouldCheckSunoProvider =
    variantSourceMode === 'url' && (showIngestDrawer || !draft?.masterAudio?.filePath);
  useEffect(() => {
    if (!shouldCheckSunoProvider) return;
    const controller = new AbortController();
    setSunoProviderStatus('checking');
    fetch('/api/admin/studio-settings/private-production', {
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error('Could not check audio provider');
        const settings = await response.json();
        if (!controller.signal.aborted) {
          setSunoProviderStatus(
            settings.renewableSunoConnected ||
              settings.streamConfigured ||
              settings.localSunoBrowserAvailable
              ? 'configured'
              : 'missing'
          );
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setSunoProviderStatus('unknown');
      });
    return () => controller.abort();
  }, [draftId, shouldCheckSunoProvider]);

  const handleSaveTitle = async () => {
    const title = titleInput.trim();
    const slug = slugInput.trim();
    if (!title) {
      setTitleError('Canonical title cannot be empty.');
      return;
    }
    try {
      setSavingTitle(true);
      setTitleError(null);
      const res = await fetch(`/api/admin/pipeline/drafts/${draftId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          slug: slug || undefined,
          expectedStorageRevision: draft?.storageRevision,
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || `Save failed (${res.status})`);
      setDraft(d.draft);
      setEditingTitle(false);
    } catch (err: any) {
      setTitleError(err.message || 'Failed to save title');
    } finally {
      setSavingTitle(false);
    }
  };

  const fetchDraft = async (opts?: { silent?: boolean }) => {
    if (!draftId) return;
    try {
      if (!opts?.silent && !draftLoadedRef.current) {
        setLoading(true);
      }
      const res = await fetch(`/api/admin/pipeline/drafts/${draftId}?_t=${Date.now()}`, {
        cache: 'no-store',
        headers: { 'Cache-Control': 'no-cache, no-store, must-revalidate' },
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(`Failed to load draft (${res.status}): ${d.error || res.statusText}`);
      }
      const data = await res.json();
      if (
        !draftLoadedRef.current &&
        data.draft?.initialSourceAssetId &&
        !Object.values(data.draft.variants || {}).some((v: any) => v.sourceType === 'audio_upload')
      ) {
        setSunoUrl('https://suno.com/song/' + data.draft.initialSourceAssetId);
        setVariantLabel('Variant A');
        setShowIngestDrawer(true);
      }
      draftLoadedRef.current = true;
      setDraft(data.draft);

      if (data.draft?.productionStatus?.stage) {
        const stageMap: Record<string, any> = {
          align: 'aligning',
          subtitles: 'subtitles',
          render1: 'render1',
          render2: 'render2',
          render3: 'render3',
          render4: 'render4',
          complete: 'complete',
          failed: 'failed',
        };
        const mapped = stageMap[data.draft.productionStatus.stage];
        if (mapped) setProductionStage(mapped);
      }
      if (data.draft?.downstreamStatus?.approvalStatus === 'approved_for_publishing') {
        setApprovalConfirmed(true);
      }
      if (data.draft?.video?.activeFormat) {
        setVideoFormat(data.draft.video.activeFormat);
      }
      if (data.draft?.video?.activeOrientation) {
        setVideoOrientation(data.draft.video.activeOrientation);
      }
      const curStyle = data.draft?.video?.captionStyleOverrides;
      if (typeof curStyle?.landscape?.roman === 'number') {
        setCaptionFontScale(Number((curStyle.landscape.roman / 50).toFixed(2)));
      }
      if (typeof curStyle?.verticalOffsetPx === 'number') {
        setCaptionVerticalOffsetPx(curStyle.verticalOffsetPx);
      }
      if (typeof data.draft?.video?.partA?.durationSeconds === 'number') {
        const sec = data.draft.video.partA.durationSeconds;
        setPartADuration(sec);
        setPartADurationPreset([3, 5, 10].includes(sec) ? (String(sec) as any) : 'custom');
      }
      if (data.draft?.video?.partB?.playbackMode) {
        setPartBPlaybackMode(data.draft.video.partB.playbackMode);
      }
      if (typeof data.draft?.video?.partB?.loopStartSeconds === 'number') {
        setPartBLoopStart(data.draft.video.partB.loopStartSeconds);
      }
      if (typeof data.draft?.video?.partB?.loopEndSeconds === 'number') {
        setPartBLoopEnd(data.draft.video.partB.loopEndSeconds);
      }
      if (typeof data.draft?.video?.partA?.thumbnailTimestampSeconds === 'number') {
        setCustomThumbTimestamp(String(data.draft.video.partA.thumbnailTimestampSeconds));
      }
      setPartCEnabled(data.draft?.video?.partC?.enabled === true);
      if (data.draft?.video?.partC?.playbackMode) {
        setPartCPlaybackMode(data.draft.video.partC.playbackMode);
      }
      if (data.draft?.video?.partC?.audioMode) {
        setPartCAudioMode(data.draft.video.partC.audioMode);
      }
      if (data.draft?.masterTimeline?.lines) {
        setEditingLines(data.draft.masterTimeline.lines);
      }
      if (data.draft?.masterAudio?.durationSeconds || data.draft?.masterTimeline?.durationSeconds) {
        setAudioDuration(
          data.draft.masterAudio?.durationSeconds || data.draft.masterTimeline?.durationSeconds
        );
      }

      const rawServerLines: any[] = data.draft?.masterTimeline?.lines || [];
      const needsAutoHydration =
        rawServerLines.length > 0 &&
        !data.draft?.isInstrumentalComposition &&
        data.draft?.alignmentStatus?.state !== 'running' &&
        data.draft?.productionStatus?.state !== 'running' &&
        rawServerLines.some(
          (l: any) =>
            !l.isProductionDirection &&
            l.text?.trim() &&
            (!l.englishTranslation?.trim() || !l.urduNastaliq?.trim())
        );
      if (needsAutoHydration && autoHydratedDraftRef.current !== draftId) {
        autoHydratedDraftRef.current = draftId;
        setGeneratingMulti(true);
        fetch(`/api/admin/pipeline/drafts/${draftId}/multilingual`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'generate', force: false }),
        })
          .then((r) => (r.ok ? fetchDraft({ silent: true }) : undefined))
          .catch(() => {})
          .finally(() => setGeneratingMulti(false));
      }
    } catch (err: any) {
      if (!draftLoadedRef.current) {
        setError(err.message || 'Error fetching draft');
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    draftLoadedRef.current = false;
    autoHydratedDraftRef.current = null;
    if (isAdmin && draftId) {
      void fetchDraft();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin, draftId]);

  const alignmentRunning = draft?.alignmentStatus?.state === 'running';
  useEffect(() => {
    if (!alignmentRunning || !draftId) return;
    const t = setInterval(async () => {
      try {
        const res = await fetch(`/api/admin/pipeline/drafts/${draftId}?_t=${Date.now()}`, {
          cache: 'no-store',
        });
        if (!res.ok) return;
        const data = await res.json();
        if (data.draft?.alignmentStatus?.state !== 'running') {
          await fetchDraft({ silent: true });
        }
      } catch {}
    }, 8000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [alignmentRunning, draftId]);

  const serverProduction = draft?.productionStatus;
  useEffect(() => {
    if (!serverProduction) return;
    const map: Record<string, any> = {
      align: 'aligning',
      subtitles: 'subtitles',
      render1: 'render1',
      render2: 'render2',
      render3: 'render3',
      render4: 'render4',
      complete: 'complete',
      failed: 'failed',
    };
    const mapped = map[serverProduction.stage];
    if (mapped) setProductionStage(mapped);
  }, [serverProduction?.stage, serverProduction?.state, serverProduction?.updatedAt]);

  const productionRunning = serverProduction?.state === 'running';
  useEffect(() => {
    if (!productionRunning || !draftId) return;
    const t = setInterval(() => {
      void fetchDraft({ silent: true });
    }, 6000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productionRunning, draftId]);

  // Persistent Audio Player Controllers
  const toggleAudio = () => {
    if (!audioRef.current) return;
    if (isPlayingAudio) {
      audioRef.current.pause();
      setIsPlayingAudio(false);
      if (phraseStopTimeoutRef.current) {
        clearTimeout(phraseStopTimeoutRef.current);
        phraseStopTimeoutRef.current = null;
      }
    } else {
      audioRef.current
        .play()
        .then(() => setIsPlayingAudio(true))
        .catch(() => {});
    }
  };

  const handleAudioTimeUpdate = () => {
    if (audioRef.current) {
      setAudioCurrentTime(audioRef.current.currentTime);
    }
  };

  const handleSeekAudio = (timeSec: number) => {
    if (audioRef.current) {
      audioRef.current.currentTime = timeSec;
      setAudioCurrentTime(timeSec);
    }
  };

  const handlePlayPhrase = (startSec: number, endSec: number) => {
    if (!audioRef.current) return;
    if (phraseStopTimeoutRef.current) {
      clearTimeout(phraseStopTimeoutRef.current);
      phraseStopTimeoutRef.current = null;
    }
    audioRef.current.currentTime = Math.max(0, startSec);
    audioRef.current
      .play()
      .then(() => {
        setIsPlayingAudio(true);
        const durMs = Math.max(400, (endSec - startSec) * 1000);
        phraseStopTimeoutRef.current = setTimeout(() => {
          if (audioRef.current) {
            audioRef.current.pause();
            setIsPlayingAudio(false);
          }
        }, durMs);
      })
      .catch(() => {});
  };

  const handleProduceAllMasters = async () => {
    if (!draftId) return;
    setAutoAligning(true);
    setProductionStage('aligning');
    try {
      const res = await fetch(`/api/admin/pipeline/drafts/${draftId}/produce`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      await fetchDraft();
      if (!res.ok) throw new Error(data.error || 'Could not start production');
    } catch (err: any) {
      setProductionStage('failed');
      alert(`Could not start production: ${err.message}`);
    } finally {
      setAutoAligning(false);
    }
  };

  const handleStopProduction = async () => {
    if (!draftId) return;
    try {
      await fetch(`/api/admin/pipeline/drafts/${draftId}/produce`, { method: 'DELETE' });
      await fetchDraft();
    } catch (err: any) {
      alert(`Could not stop production: ${err.message}`);
    }
  };

  const handleAutoAlignOnly = async (opts?: { forceRealign?: boolean; forceTranscribe?: boolean }) => {
    if (!draftId || !draft?.masterAudio?.filePath) return;
    const blockReason = getAssemblyApprovalBlockReason(draft);
    if (blockReason) {
      alert(`Assembly approval required first:\n${blockReason}`);
      return;
    }
    setAutoAligning(true);
    try {
      const res = await fetch(`/api/admin/pipeline/drafts/${draftId}/auto-align`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          forceRealign: Boolean(opts?.forceRealign),
          forceTranscribe: Boolean(opts?.forceTranscribe),
          unlockedOnly: true,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Auto-sync failed');
      await fetchDraft();
    } catch (err: any) {
      await fetchDraft({ silent: true });
      alert(`Vocal sync notice: ${err.message}`);
    } finally {
      setAutoAligning(false);
    }
  };

  // Add Variant / Extension (`0–15s` overlap crossfade)
  const handleAddVariant = async (e: React.FormEvent) => {
    e.preventDefault();
    const existingImportedCount = Object.values(draft?.variants || {}).filter(
      (v: any) => v?.sourceType === 'audio_upload'
    ).length;
    const baseMode = resolveCompositionMode(draft);
    const activeMode =
      !replaceTarget && existingImportedCount >= 1
        ? isMultiSourceMode(baseMode)
          ? baseMode
          : ingestRoleMode === 'variant'
          ? 'composite'
          : 'multi_part'
        : baseMode;
    const submitterWantsProduce =
      (e.nativeEvent as SubmitEvent).submitter?.getAttribute('data-produce') === 'true';
    const importOnly =
      isMultiSourceMode(activeMode) ||
      existingImportedCount >= 1 ||
      Boolean(replaceTarget) ||
      (variantSourceMode === 'url' && !submitterWantsProduce);

    if (
      variantSourceMode === 'url' &&
      (!sunoUrl.trim() ||
        !audioRightsConfirmed ||
        sunoProviderStatus === 'missing' ||
        sunoProviderStatus === 'checking')
    ) {
      return;
    }
    if (variantSourceMode === 'file' && !audioFile) return;

    const parsedOverlap =
      !replaceTarget && existingImportedCount >= 1 && ingestRoleMode === 'extension'
        ? Math.max(0, Math.min(15, parseFloat(extensionOverlapSec) || 0))
        : 0;
    const parsedTrimIn =
      !replaceTarget && existingImportedCount >= 1 && ingestRoleMode === 'extension'
        ? Math.max(0, parseFloat(extensionTrimInSec) || 0)
        : 0;

    try {
      setUploadingVariant(true);
      if (variantSourceMode === 'url' && !importOnly) setProductionStage('fetching');
      let res: Response;
      const defaultLabel = replaceTarget
        ? replaceTarget.label
        : isMultiSourceMode(activeMode) || existingImportedCount >= 1
        ? activeMode === 'medley'
          ? `Song ${existingImportedCount + 1}`
          : activeMode === 'composite'
          ? `Variant ${partIndexToLetter(existingImportedCount)}`
          : `Part ${partIndexToLetter(existingImportedCount)} (Extension)`
        : `Variant ${Object.keys(draft?.variants || {}).length + 1}`;

      if (variantSourceMode === 'file' && audioFile) {
        const headers: Record<string, string> = {
          'Content-Type': 'application/octet-stream',
          'x-file-name': encodeURIComponent(audioFile.name),
          'x-label': encodeURIComponent(variantLabel.trim() || defaultLabel),
          'x-composition-mode': activeMode,
          'x-import-only': importOnly ? 'true' : 'false',
          'x-overlap-seconds': String(parsedOverlap),
          'x-trim-in-seconds': String(parsedTrimIn),
        };
        if (replaceTarget?.variantId) {
          headers['x-replace-variant-id'] = replaceTarget.variantId;
        }
        res = await fetch(`/api/admin/pipeline/drafts/${draftId}/upload-variant`, {
          method: 'POST',
          headers,
          body: audioFile,
        });
      } else {
        const payload = {
          rightsConfirmed: audioRightsConfirmed,
          importOnly,
          compositionMode: activeMode,
          overlapSeconds: parsedOverlap,
          trimInSeconds: parsedTrimIn,
          ...(replaceTarget?.variantId ? { replaceVariantId: replaceTarget.variantId } : {}),
          sourceType: 'suno_url',
          sunoUrl: sunoUrl.trim(),
          duration: sunoDuration.trim() || undefined,
          label: variantLabel.trim() || defaultLabel,
          role:
            existingImportedCount >= 1
              ? ingestRoleMode === 'variant'
                ? 'variant'
                : 'extension'
              : 'primary',
        };
        const sendImport = (confirmDownloadAssetId?: string) =>
          fetch('/api/admin/pipeline/drafts/' + draftId + '/upload-variant', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...payload, confirmDownloadAssetId }),
          });
        res = await sendImport();
        if (res.status === 402) {
          const credit = await res.clone().json().catch(() => ({}));
          const assetId = payload.sunoUrl.match(
            /[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i
          )?.[0];
          if (
            credit.code === 'DOWNLOAD_CREDIT_APPROVAL_REQUIRED' &&
            assetId &&
            credit.sourceAssetId === assetId
          ) {
            if (
              !window.confirm(
                'Suno requires one download credit to unlock this recording (' +
                  payload.label +
                  '). Spend one credit and import it?'
              )
            ) {
              setProductionStage('idle');
              return;
            }
            res = await sendImport(assetId);
          }
        }
      }

      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        const errCode = d.code ? `[${d.code}] ` : '';
        throw new Error(`${errCode}${d.error || 'Failed to import audio variant'}`);
      }

      const imported = await res.json();
      const fetchedFromSuno = variantSourceMode === 'url';
      setSunoUrl('');
      setSunoDuration('');
      setVariantLabel('');
      setAudioFile(null);
      setReplaceTarget(null);
      setShowIngestDrawer(false);

      if (imported.needsMasterRender && !imported.handoff?.assemblyApprovalRequired) {
        if (fetchedFromSuno) setProductionStage('master');
        await fetch('/api/admin/pipeline/drafts/' + draftId + '/render-master', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            expectedVariantId: imported.variant.variantId,
            autoProduce: false,
          }),
        });
        await fetchDraft();
        setProductionStage('idle');
        return;
      }

      if (imported.handoff) {
        await fetchDraft();
        if (imported.handoff.state === 'started' || imported.handoff.state === 'already_running') {
          setProductionStage('aligning');
          return;
        }
        if (imported.handoff.state === 'imported_only') {
          setShowAssemblyDrawer(true);
          setProductionStage('idle');
          return;
        }
        if (imported.handoff.state === 'not_selected') {
          setProductionStage('idle');
          return;
        }
      }

      await fetchDraft();
    } catch (err: any) {
      if (variantSourceMode === 'url') setProductionStage('failed');
      alert(`Error importing recording: ${err.message}`);
    } finally {
      setUploadingVariant(false);
    }
  };

  const handleRenderMaster = async (variantId?: string) => {
    try {
      setRenderingMaster(true);
      const res = await fetch(`/api/admin/pipeline/drafts/${draftId}/render-master`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(variantId ? { selectVariantId: variantId } : {}),
          autoProduce: false,
        }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Render master audio failed');
      }
      await fetchDraft();
    } catch (err: any) {
      alert(`Master Audio Render failed: ${err.message}`);
    } finally {
      setRenderingMaster(false);
    }
  };

  const handleQuickUploadAudio = async (file: File | null) => {
    if (!file) return;
    try {
      setUploadingVariant(true);
      const res = await fetch(`/api/admin/pipeline/drafts/${draftId}/upload-variant`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'x-file-name': encodeURIComponent(file.name),
          'x-label': encodeURIComponent('Part A (Primary Recording)'),
        },
        body: file,
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Upload failed');
      }
      const imported = await res.json();
      if (imported.needsMasterRender) {
        await fetch(`/api/admin/pipeline/drafts/${draftId}/render-master`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            expectedVariantId: imported.variant.variantId,
            autoProduce: false,
          }),
        });
      }
      await fetchDraft();
    } catch (err: any) {
      alert(`Audio import failed: ${err.message}`);
    } finally {
      setUploadingVariant(false);
    }
  };

  const handleGenerateMultilingual = async () => {
    try {
      setGeneratingMulti(true);
      const res = await fetch(`/api/admin/pipeline/drafts/${draftId}/multilingual`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'generate', force: true }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Failed to generate multilingual package');
      }
      await fetchDraft();
    } catch (err: any) {
      alert(`Multilingual generation failed: ${err.message}`);
    } finally {
      setGeneratingMulti(false);
    }
  };

  const handleApproveFourLanguagePackage = async (approve = true) => {
    try {
      setApprovingFourLang(true);
      const res = await fetch(`/api/admin/pipeline/drafts/${draftId}/multilingual`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: approve ? 'approve_package' : 'revoke_approval' }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Could not update 4-language editorial approval');
      await fetchDraft({ silent: true });
    } catch (err: any) {
      alert(`Editorial approval blocked: ${err.message}`);
    } finally {
      setApprovingFourLang(false);
    }
  };

  const handleCompileSubtitles = async () => {
    try {
      setCompilingSubtitles(true);
      const res = await fetch(`/api/admin/pipeline/drafts/${draftId}/subtitles`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Failed to compile subtitles');
      }
      await fetchDraft({ silent: true });
    } catch (err: any) {
      alert(`Subtitle compilation failed: ${err.message}`);
    } finally {
      setCompilingSubtitles(false);
    }
  };

  const handleSaveTypographyOverrides = async () => {
    try {
      setSavingTypography(true);
      const scale = Math.max(0.75, Math.min(1.35, Number(captionFontScale) || 1.0));
      const offset = Math.max(-180, Math.min(180, Number(captionVerticalOffsetPx) || 0));
      const res = await fetch(`/api/admin/pipeline/drafts/${draftId}/subtitles`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          styleOverrides: {
            verticalOffsetPx: offset,
            landscape: {
              urdu: Math.round(82 * scale),
              roman: Math.round(50 * scale),
              hindi: Math.round(50 * scale),
              english: Math.round(42 * scale),
            },
            portrait: {
              urdu: Math.round(74 * scale),
              roman: Math.round(46 * scale),
              hindi: Math.round(46 * scale),
              english: Math.round(38 * scale),
            },
          },
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Failed to save typography preferences');
      await fetchDraft({ silent: true });
    } catch (err: any) {
      alert(`Typography update failed: ${err.message}`);
    } finally {
      setSavingTypography(false);
    }
  };

  const handleSelectVideoCombo = async (
    fmt: 'lyric_master' | 'clean_cinematic',
    ori: 'landscape' | 'portrait'
  ) => {
    setVideoFormat(fmt);
    setVideoOrientation(ori);
    try {
      await fetch(`/api/admin/pipeline/drafts/${draftId}/render-video`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'save_preferences', format: fmt, orientation: ori }),
      });
    } catch {}
  };

  const handleRenderSpecificVideoFormat = async (
    fmt: 'lyric_master' | 'clean_cinematic',
    ori: 'landscape' | 'portrait'
  ) => {
    const key = `${fmt}_${ori}`;
    try {
      setRenderingVideo(true);
      setRenderingSingleKey(key);
      setVideoFormat(fmt);
      setVideoOrientation(ori);
      const res = await fetch(`/api/admin/pipeline/drafts/${draftId}/render-video`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          format: fmt,
          orientation: ori,
          partADurationSeconds: partADuration,
          partBPlaybackMode,
          partCEnabled,
          partCAudioMode,
        }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Failed to render master video');
      }
      await fetchDraft();
    } catch (err: any) {
      alert(`Video rendering failed: ${err.message}`);
    } finally {
      setRenderingVideo(false);
      setRenderingSingleKey(null);
    }
  };

  const handleRenderPartBPreview = async () => {
    try {
      setRenderingPartBPreview(true);
      const res = await fetch(`/api/admin/pipeline/drafts/${draftId}/part-b-preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orientation: videoOrientation }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || `Preview render failed (${res.status})`);
      await fetchDraft();
    } catch (err: any) {
      alert(`Part B preview failed: ${err.message}`);
    } finally {
      setRenderingPartBPreview(false);
    }
  };

  const handleUpdatePartADuration = async (sec: number) => {
    setPartADuration(sec);
    setPartADurationPreset([3, 5, 10].includes(sec) ? (String(sec) as any) : 'custom');
    try {
      await fetch(`/api/admin/pipeline/drafts/${draftId}/part-a`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ durationSeconds: sec }),
      });
      await fetchDraft({ silent: true });
    } catch {}
  };

  const handleUpdatePartAAudioPolicy = async (
    audioPolicy: 'suno_starts_at_part_b' | 'suno_starts_at_part_a' | 'preserve_part_a_audio'
  ) => {
    try {
      const res = await fetch(`/api/admin/pipeline/drafts/${draftId}/part-a`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ audioPolicy }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Failed to update Part A audio policy');
      }
      await fetchDraft({ silent: true });
    } catch (err: any) {
      alert(`Part A audio setting failed: ${err.message}`);
    }
  };

  const handleUploadCustomThumbnail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customThumbFile) return;
    try {
      setUploadingCustomThumb(true);
      const res = await fetch(`/api/admin/pipeline/drafts/${draftId}/part-a?asset=thumbnail`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'x-thumbnail-upload': 'true',
          'x-file-name': encodeURIComponent(customThumbFile.name),
        },
        body: customThumbFile,
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Failed to upload custom media');
      }
      await fetchDraft();
      setCustomThumbFile(null);
      setShowCustomThumbStudio(false);
    } catch (err: any) {
      alert(`Media upload failed: ${err.message}`);
    } finally {
      setUploadingCustomThumb(false);
    }
  };

  const handleExtractThumbnailFrame = async (timestampSec: number) => {
    try {
      setExtractingThumbnail(true);
      const res = await fetch(`/api/admin/pipeline/drafts/${draftId}/part-a`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'extract_thumbnail_frame',
          timestampSeconds: timestampSec,
        }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Failed to extract thumbnail frame');
      }
      await fetchDraft();
    } catch (err: any) {
      alert(`Thumbnail extraction failed: ${err.message}`);
    } finally {
      setExtractingThumbnail(false);
    }
  };

  const handleUpdatePartBPlayback = async (
    mode: 'seamless_loop' | 'freeze_last_frame' | 'stretch' | 'custom_range'
  ) => {
    setPartBPlaybackMode(mode);
    try {
      setSavingPartBPlayback(true);
      const res = await fetch(`/api/admin/pipeline/drafts/${draftId}/part-b`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          playbackMode: mode,
          loopStartSeconds: partBLoopStart,
          loopEndSeconds: partBLoopEnd,
        }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Failed to update Part B playback mode');
      }
      await fetchDraft({ silent: true });
    } catch (err: any) {
      alert(`Error updating Part B playback mode: ${err.message}`);
    } finally {
      setSavingPartBPlayback(false);
    }
  };

  const handleUploadPartBTheme = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!partBFile) return;
    try {
      setUploadingPartB(true);
      const res = await fetch(`/api/admin/pipeline/drafts/${draftId}/part-b`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'x-file-name': encodeURIComponent(partBFile.name),
          'x-title': encodeURIComponent(draft?.video?.partB?.title || 'Part B Background Visual'),
        },
        body: partBFile,
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Failed to attach Part B background visual');
      }
      await fetchDraft();
      setPartBFile(null);
      setShowReplacePartB(false);
    } catch (err: any) {
      alert(`Part B upload failed: ${err.message}`);
    } finally {
      setUploadingPartB(false);
    }
  };

  const handleSetPartCEnabled = async (enabled: boolean) => {
    if (
      !enabled &&
      !window.confirm(
        'Exclude Part C from this draft? The protected source remains intact on disk.'
      )
    ) {
      return;
    }
    setSavingPartCEnabled(true);
    try {
      const res = await fetch(`/api/admin/pipeline/drafts/${draftId}/part-c`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled, confirmPartC: !enabled }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not save Part C selection');
      setPartCEnabled(enabled);
      await fetchDraft({ silent: true });
    } catch (err: any) {
      alert(`Part C selection failed: ${err.message}`);
    } finally {
      setSavingPartCEnabled(false);
    }
  };

  const handleUseSharedPartCAsset = async () => {
    try {
      setLinkingSharedPartC(true);
      const res = await fetch(`/api/admin/pipeline/drafts/${draftId}/part-c`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'use_shared_asset', confirmPartC: true }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Failed to link shared asset');
      }
      await fetchDraft();
    } catch (err: any) {
      alert(`Failed to link shared Part C asset: ${err.message}`);
    } finally {
      setLinkingSharedPartC(false);
    }
  };

  const handleUpdatePartCSettings = async (
    pMode?: 'full_19_scenes' | 'trimmed',
    aMode?: 'preserve_canva_audio' | 'crossfade' | 'mute'
  ) => {
    const nextP = pMode || partCPlaybackMode;
    const nextA = aMode || partCAudioMode;
    if (pMode) setPartCPlaybackMode(pMode);
    if (aMode) setPartCAudioMode(aMode);
    try {
      await fetch(`/api/admin/pipeline/drafts/${draftId}/part-c`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playbackMode: nextP, audioMode: nextA }),
      });
      await fetchDraft({ silent: true });
    } catch {}
  };

  const handleUploadPartC = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!partCFile) return;
    try {
      setUploadingPartC(true);
      const res = await fetch(`/api/admin/pipeline/drafts/${draftId}/part-c`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'x-file-name': encodeURIComponent(partCFile.name),
          'x-confirm-part-c-replacement': 'true',
          'x-playback-mode': partCPlaybackMode,
          'x-audio-mode': partCAudioMode,
        },
        body: partCFile,
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Failed to attach Part C MP4');
      }
      await fetchDraft();
      setPartCFile(null);
      setShowReplacePartC(false);
    } catch (err: any) {
      alert(`Part C upload failed: ${err.message}`);
    } finally {
      setUploadingPartC(false);
    }
  };

  const handleSaveApproval = async () => {
    if (!approvalConfirmed) {
      alert('Review the final video and confirm approval first.');
      return;
    }
    try {
      setSavingApproval(true);
      const res = await fetch(`/api/admin/pipeline/drafts/${draftId}/approve-final`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          confirmFinalApproval: true,
          videoFormat,
          orientation: videoOrientation,
          notes: approvalNotes,
        }),
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error || 'Final approval failed validation');
      await fetchDraft();
      window.location.assign(result.cmsUrl || '/admin/cms-releases');
    } catch (err: any) {
      alert(`Approval blocked: ${err.message}`);
    } finally {
      setSavingApproval(false);
    }
  };

  // Derived Readiness, Metrics & Scanner State
  const editorialApproval = useMemo(
    () => (draft ? evaluateMultilingualEditorialApproval(draft) : { approved: false, reason: '' }),
    [draft]
  );

  const defectScan = useMemo(
    () =>
      scanMultilingualCaptionDefects({
        lines: editingLines,
        vocalOnsetConfig: draft?.vocalOnsetConfig || draft?.masterTimeline?.vocalOnsetConfig,
        isInstrumentalComposition: Boolean(draft?.isInstrumentalComposition),
      }),
    [editingLines, draft?.vocalOnsetConfig, draft?.masterTimeline?.vocalOnsetConfig, draft?.isInstrumentalComposition]
  );

  if (!isAdmin) {
    return (
      <DashboardLayout>
        <div className="p-8 text-center text-white/60">Admin authorization required.</div>
      </DashboardLayout>
    );
  }

  if (loading) {
    return (
      <DashboardLayout>
        <div className="p-16 text-center text-white/50">Loading SufiPulse Studio...</div>
      </DashboardLayout>
    );
  }

  if (error || !draft) {
    return (
      <DashboardLayout>
        <div className="p-12 text-center space-y-4">
          <AlertCircle className="w-10 h-10 text-red-400 mx-auto" />
          <p className="text-white text-lg">{error || 'Draft not found'}</p>
          <Link href="/admin/pipeline" className="text-amber-400 hover:underline text-sm">
            &larr; Back to Pipeline Dashboard
          </Link>
        </div>
      </DashboardLayout>
    );
  }

  const unifiedReadiness = computeUnifiedCockpitReadiness(draft);
  const envDescriptor = getStudioEnvironmentDescriptor();
  const isApproved = unifiedReadiness.readyForHumanPublishApproval;
  const isPublished =
    draft.publishingTx?.status === 'VISIBILITY_UNVEILED' || unifiedReadiness.isPublished;
  const hasMasterAudio = Boolean(draft.masterAudio?.filePath);
  const isInstrumental = Boolean(draft.isInstrumentalComposition);
  const compositionMode = resolveCompositionMode(draft);
  const multiSourceActive = isMultiSourceMode(compositionMode);
  const assemblyBlockedReason = getAssemblyApprovalBlockReason(draft);
  const enabledSegments = (draft.assembly?.segments || []).filter((s: any) => s.enabled);
  const genuineVariants = Object.values(draft.variants || {}).filter(
    (v: any) => v && v.sourceType === 'audio_upload'
  ) as any[];
  const primaryOriginalVariant =
    (draft.activeVariantId && draft.variants?.[draft.activeVariantId]) || genuineVariants[0] || null;
  const onlyReferenceTone =
    enabledSegments.length > 0 &&
    enabledSegments.every((s: any) => draft.variants?.[s.sourceVariantId]?.sourceType === 'suno_url');

  const syncValidation = validateDraftVocalSynchronization(draft);
  const vocalLines = editingLines.filter(
    (l: any) => l && !l.isProductionDirection && String(l.text || '').trim()
  );
  const verifiedWordLineCount = vocalLines.filter(
    (l: any) => Array.isArray(l.words) && l.words.length > 0
  ).length;
  const onsetSec = Number(
    draft.vocalOnsetConfig?.firstVocalOnsetSeconds ??
      draft.masterTimeline?.vocalOnsetConfig?.firstVocalOnsetSeconds ??
      0
  );
  const operatingMode = resolveVocalSyncOperatingMode(
    draft.vocalOnsetConfig || draft.masterTimeline?.vocalOnsetConfig
  );
  const masterDurationSec = Number(draft.masterAudio?.durationSeconds || audioDuration || 0);

  const stage1Ready = unifiedReadiness.audioMasterReady && !assemblyBlockedReason;
  const stage2Ready = isInstrumental || Boolean(draft.downstreamStatus?.timestampsValid && syncValidation.wordSyncComplete);
  const stage3Ready = isInstrumental || Boolean(editorialApproval.approved && defectScan.passed);
  const stage4Ready = unifiedReadiness.allFourVideosReady;
  const stage5Ready = isApproved;

  const activeAudioMediaSrc =
    audioCompareSource === 'original_source' && primaryOriginalVariant
      ? `/api/admin/pipeline/drafts/${draftId}/media?asset=variant_audio&variantId=${encodeURIComponent(
          primaryOriginalVariant.variantId
        )}`
      : `/api/admin/pipeline/drafts/${draftId}/media?asset=master_audio&v=${encodeURIComponent(
          draft.masterAudio?.sha256 || ''
        )}`;

  const stageDefs: Array<{
    id: StudioStageId;
    code: string;
    title: string;
    subtitle: string;
    ready: boolean;
    statusText: string;
  }> = [
    {
      id: 1,
      code: '01',
      title: 'Audio',
      subtitle: 'Audio & Extensions',
      ready: stage1Ready,
      statusText: stage1Ready
        ? `${formatVocalOnsetClock(masterDurationSec)} Ready`
        : assemblyBlockedReason
        ? 'Approve Assembly'
        : 'Import Audio',
    },
    {
      id: 2,
      code: '02',
      title: 'Vocal Sync',
      subtitle: 'Vocal Synchronization',
      ready: stage2Ready,
      statusText: isInstrumental
        ? 'Instrumental'
        : stage2Ready
        ? `${verifiedWordLineCount}/${vocalLines.length} Verified`
        : 'Needs Sync',
    },
    {
      id: 3,
      code: '03',
      title: 'Languages',
      subtitle: '4-Script Lyrics & Preview',
      ready: stage3Ready,
      statusText: isInstrumental
        ? 'Bypassed'
        : editorialApproval.approved
        ? '4/4 Approved'
        : defectScan.passed
        ? 'Sign-Off Ready'
        : `${defectScan.blockingCount} Defects`,
    },
    {
      id: 4,
      code: '04',
      title: 'Video',
      subtitle: '4-Format Video Studio',
      ready: stage4Ready,
      statusText: stage4Ready ? '4/4 Ready' : productionRunning ? 'Rendering…' : 'Ready to Render',
    },
    {
      id: 5,
      code: '05',
      title: 'Publish',
      subtitle: 'Approval & Publishing',
      ready: stage5Ready,
      statusText: isPublished ? 'Published' : isApproved ? 'CMS Approved' : 'Human Gate',
    },
  ];

  return (
    <DashboardLayout>
      <div className="mx-auto max-w-[1380px] space-y-5 px-4 sm:px-6 py-6">
        {/* Persistent Hidden Master/Source Audio Element (never unmounts across stage switches!) */}
        {hasMasterAudio && (
          <audio
            ref={audioRef}
            src={activeAudioMediaSrc}
            onTimeUpdate={handleAudioTimeUpdate}
            onLoadedMetadata={() => {
              if (audioRef.current?.duration && !isNaN(audioRef.current.duration)) {
                setAudioDuration(audioRef.current.duration);
              }
            }}
            onEnded={() => setIsPlayingAudio(false)}
            className="hidden"
          />
        )}

        {/* ─── PERSISTENT STUDIO HEADER (`SC02`) ───────────────────────────── */}
        <header
          data-testid="studio-five-stage-header"
          className="rounded-2xl border border-white/15 bg-gradient-to-br from-neutral-900/95 via-neutral-950 to-black p-4 sm:p-5 space-y-4 shadow-xl"
        >
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="space-y-1.5 min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Link
                  href="/admin/pipeline"
                  className="inline-flex items-center gap-1 text-white/60 hover:text-white transition-colors"
                >
                  <ArrowLeft className="w-3.5 h-3.5" /> Pipeline
                </Link>
                <span className="text-white/25">•</span>
                <span className="font-mono text-amber-400 bg-amber-500/10 px-2 py-0.5 rounded border border-amber-500/20">
                  {draft.draftId}
                </span>
                <span className="font-mono text-white/50">Rev {draft.currentRevision}</span>
                <span
                  data-testid="studio-edition-governance-badge"
                  className="text-[10px] font-mono font-bold text-emerald-300 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/25"
                >
                  {envDescriptor.badgeLabel}
                </span>
                {draft.appliedTemplateName && (
                  <span className="text-[10px] font-mono text-cyan-200 bg-cyan-500/15 px-2 py-0.5 rounded border border-cyan-400/30">
                    Preset: {draft.appliedTemplateName}
                  </span>
                )}
              </div>

              {editingTitle ? (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <input
                    type="text"
                    autoFocus
                    value={titleInput}
                    onChange={(e) => setTitleInput(e.target.value)}
                    placeholder="Canonical song title"
                    className="rounded-lg border border-white/20 bg-black px-3 py-1.5 text-sm font-bold text-white"
                  />
                  <input
                    type="text"
                    value={slugInput}
                    onChange={(e) => setSlugInput(e.target.value)}
                    placeholder="canonical-slug"
                    className="rounded-lg border border-white/15 bg-black px-2.5 py-1.5 text-xs font-mono text-white"
                  />
                  <button
                    type="button"
                    disabled={savingTitle}
                    onClick={handleSaveTitle}
                    className="rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-bold text-black"
                  >
                    {savingTitle ? 'Saving…' : 'Save'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingTitle(false)}
                    className="rounded-lg border border-white/15 px-2.5 py-1.5 text-xs text-white/70"
                  >
                    Cancel
                  </button>
                  {titleError && <span className="text-xs text-red-400">{titleError}</span>}
                </div>
              ) : (
                <div className="flex flex-wrap items-baseline gap-2.5">
                  <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight">
                    {draft.title}
                  </h1>
                  <button
                    type="button"
                    onClick={() => {
                      setTitleInput(draft.title);
                      setSlugInput(draft.slug);
                      setTitleError(null);
                      setEditingTitle(true);
                    }}
                    className="text-[11px] text-amber-400 hover:text-amber-300 underline"
                  >
                    Edit title
                  </button>
                </div>
              )}
            </div>

            {/* Studio Header Global Actions */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="open-studio-templates-btn"
                onClick={() => setShowTemplatesModal(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 px-3 py-1.5 text-xs font-semibold text-white transition-colors"
              >
                <Layers className="w-3.5 h-3.5 text-amber-400" />
                <span>Templates</span>
              </button>

              <button
                type="button"
                data-testid="toggle-recovery-drawer-btn"
                onClick={() => setShowRecoveryDrawer((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
                  showRecoveryDrawer || unifiedReadiness.audioAccidentallyOverCut
                    ? 'border-cyan-400 bg-cyan-500/20 text-cyan-100'
                    : 'border-cyan-500/30 bg-cyan-500/10 text-cyan-200 hover:bg-cyan-500/20'
                }`}
              >
                <Wrench className="w-3.5 h-3.5" />
                <span>Recovery &amp; Jobs</span>
              </button>

              <Link
                href="/admin/pipeline/health"
                data-testid="cockpit-health-center-link"
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 px-3 py-1.5 text-xs font-semibold text-white/85"
              >
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                <span>Health</span>
              </Link>

              <button
                type="button"
                data-testid="open-operator-guide-btn"
                onClick={() => setIsHelpOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/35 bg-amber-500/10 hover:bg-amber-500/20 px-3 py-1.5 text-xs font-semibold text-amber-200"
              >
                <BookOpen className="w-3.5 h-3.5 text-amber-400" />
                <span>Operator Guide</span>
              </button>
            </div>
          </div>

          {/* Live Quick Metrics Strip + Persistent Mini Transport */}
          <div
            data-testid="studio-quick-metrics-bar"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-black/55 px-3.5 py-2 text-xs"
          >
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-white/75">
              <span>
                Vocal onset:{' '}
                <strong className="font-mono text-emerald-300">
                  {formatVocalOnsetClock(onsetSec)}
                </strong>
              </span>
              <span className="text-white/25">•</span>
              <span>
                Duration:{' '}
                <strong className="font-mono text-amber-300">
                  {hasMasterAudio ? formatVocalOnsetClock(masterDurationSec) : 'Pending'}
                </strong>
              </span>
              <span className="text-white/25">•</span>
              <span>
                Verified lines:{' '}
                <strong className="font-mono text-white">
                  {verifiedWordLineCount} / {vocalLines.length}
                </strong>
              </span>
              <span className="text-white/25">•</span>
              <span>
                Mode:{' '}
                <strong className="font-mono uppercase text-cyan-300">{operatingMode}</strong>
              </span>
            </div>

            {hasMasterAudio && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={toggleAudio}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 px-2.5 py-1 text-[11px] font-bold text-black"
                >
                  {isPlayingAudio ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                  <span className="font-mono">
                    {formatVocalOnsetClock(audioCurrentTime)} / {formatVocalOnsetClock(masterDurationSec)}
                  </span>
                </button>
              </div>
            )}
          </div>

          {/* 5-Stage Guided Navigation Bar */}
          <nav
            aria-label="Studio production stages"
            data-testid="studio-stage-nav"
            className="grid grid-cols-2 sm:grid-cols-5 gap-2"
          >
            {stageDefs.map((s) => {
              const isCurrent = activeStage === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  data-testid={`studio-stage-tab-${s.id}`}
                  aria-current={isCurrent ? 'step' : undefined}
                  onClick={() => setActiveStage(s.id)}
                  className={`rounded-xl border p-2.5 text-left transition-all flex flex-col justify-between gap-1.5 ${
                    isCurrent
                      ? 'border-amber-400 bg-amber-500/15 shadow-md shadow-amber-500/10'
                      : s.ready
                      ? 'border-emerald-500/25 bg-emerald-500/[0.05] hover:border-emerald-400/45'
                      : 'border-white/10 bg-white/[0.025] hover:border-white/25'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-extrabold text-white">
                      {s.code} · {s.title}
                    </span>
                    {s.ready ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    ) : (
                      <span className="w-2 h-2 rounded-full bg-amber-400/70 shrink-0" />
                    )}
                  </div>
                  <div className="flex items-center justify-between gap-1 text-[10.5px]">
                    <span className="text-white/50 truncate">{s.subtitle}</span>
                    <span
                      data-testid={
                        s.id === 1
                          ? 'cockpit-stage-pill-audio'
                          : s.id === 3
                          ? 'cockpit-stage-pill-subtitles'
                          : s.id === 4
                          ? 'cockpit-stage-pill-video'
                          : s.id === 5
                          ? 'cockpit-stage-pill-approval'
                          : undefined
                      }
                      className={`font-mono font-semibold shrink-0 ${
                        s.ready ? 'text-emerald-300' : 'text-amber-300'
                      }`}
                    >
                      {s.statusText}
                    </span>
                  </div>
                </button>
              );
            })}
          </nav>
        </header>

        {/* Integrated Self-Service Diagnostics, Durable Jobs & Recovery Drawer (`SC07` + `SC08`) */}
        {(showRecoveryDrawer || unifiedReadiness.audioAccidentallyOverCut) && (
          <StudioRecoveryPanel
            draftId={draftId}
            intakeRevision={draft.storageRevision}
            onRefresh={() => void fetchDraft({ silent: true })}
            onNavigateToSection={(sec) => {
              if (sec === 'sync_panel') setActiveStage(2);
              else if (sec === 'inline_translations') setActiveStage(3);
              else if (sec === 'publishing_panel') setActiveStage(5);
            }}
          />
        )}

        {/* Publication Live Banner */}
        {isPublished && (
          <div className="rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-xs">
              <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
              <div>
                <div className="font-bold text-white">Release Live &amp; Unveiled</div>
                <div className="text-white/70 font-mono">
                  YouTube: {draft.publishingTx?.youtubeVideoId} • CMS: {draft.publishingTx?.cmsReleaseId}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ═══════════════════════════════════════════════════════════════════
            STAGE 01 · AUDIO AND EXTENSIONS (`SC02`, `SC03`)
           ═══════════════════════════════════════════════════════════════════ */}
        {activeStage === 1 && (
          <section data-testid="studio-stage-1-audio" className="space-y-5">
            <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
                <div className="flex items-center gap-2">
                  <Music className="w-5 h-5 text-amber-400" />
                  <div>
                    <h2 className="text-base font-bold text-white">
                      Stage 01 · Master Audio, Cutting &amp; Extensions
                    </h2>
                    <p className="text-xs text-white/55">
                      Import Suno or local WAV/MP3, cut unwanted passages, append Part 2+ extensions with overlap crossfades, and compare Before vs. After.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-testid="add-song-extension-top-btn"
                    onClick={() => {
                      setReplaceTarget(null);
                      setIngestRoleMode('extension');
                      setShowIngestDrawer((v) => !v);
                      setTimeout(() => sunoUrlInputRef.current?.focus(), 120);
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-black text-xs font-extrabold shadow transition-colors"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>{hasMasterAudio ? '+ Add Extension / Part 2' : '+ Import Recording'}</span>
                  </button>

                  {hasMasterAudio && (
                    <button
                      type="button"
                      data-testid="master-edit-cut-audio-btn"
                      onClick={() => {
                        setCuttingStudioScope('master');
                        setCuttingStudioOpen((v) => !v);
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-black text-xs font-extrabold shadow transition-colors"
                    >
                      <Scissors className="w-3.5 h-3.5" />
                      <span>{cuttingStudioOpen ? 'Hide Audio Cutter' : 'Edit & Cut Audio'}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void handleRenderMaster()}
                    disabled={
                      renderingMaster ||
                      Object.keys(draft.variants || {}).length === 0 ||
                      onlyReferenceTone
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-amber-500/40 bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 text-xs font-semibold disabled:opacity-45"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${renderingMaster ? 'animate-spin' : ''}`} />
                    <span>{renderingMaster ? 'Rendering WAV…' : 'Re-render Master WAV'}</span>
                  </button>
                </div>
              </div>

              {/* Authoritative Master Audio Player + Before/After Source Comparison Toggle (`SC03`) */}
              {hasMasterAudio ? (
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/[0.04] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={toggleAudio}
                        className="w-10 h-10 rounded-full bg-emerald-500 hover:bg-emerald-400 text-black flex items-center justify-center shrink-0 shadow-lg"
                      >
                        {isPlayingAudio ? (
                          <Pause className="w-5 h-5 fill-current" />
                        ) : (
                          <Play className="w-5 h-5 fill-current ml-0.5" />
                        )}
                      </button>
                      <div>
                        <div className="text-sm font-semibold text-white">
                          {audioCompareSource === 'master'
                            ? 'Authoritative Edited Master WAV'
                            : `Original Untrimmed Source (${primaryOriginalVariant?.label || 'Part A'})`}
                        </div>
                        <div className="text-xs text-white/60 font-mono">
                          {audioCompareSource === 'master'
                            ? `${draft.masterAudio.durationSeconds.toFixed(2)}s (${formatVocalOnsetClock(
                                draft.masterAudio.durationSeconds
                              )}) • 48kHz / 16-bit PCM WAV`
                            : `${Number(primaryOriginalVariant?.durationSeconds || 0).toFixed(2)}s Original Source`}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {primaryOriginalVariant && (
                        <div
                          data-testid="before-after-audio-compare-toggle"
                          className="inline-flex rounded-lg border border-white/15 bg-black/60 p-0.5 text-[11px]"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setIsPlayingAudio(false);
                              setAudioCompareSource('master');
                            }}
                            className={`px-2.5 py-1 rounded font-semibold ${
                              audioCompareSource === 'master'
                                ? 'bg-emerald-500 text-black'
                                : 'text-white/70 hover:text-white'
                            }`}
                          >
                            After (Master {draft.masterAudio.durationSeconds.toFixed(1)}s)
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setIsPlayingAudio(false);
                              setAudioCompareSource('original_source');
                            }}
                            className={`px-2.5 py-1 rounded font-semibold ${
                              audioCompareSource === 'original_source'
                                ? 'bg-amber-400 text-black'
                                : 'text-white/70 hover:text-white'
                            }`}
                          >
                            Before (Source {Number(primaryOriginalVariant.durationSeconds).toFixed(1)}s)
                          </button>
                        </div>
                      )}

                      <a
                        href={`/api/admin/pipeline/drafts/${draftId}/media?asset=master_audio`}
                        download={`${draft.slug}-master.wav`}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-white/15 bg-white/5 text-xs text-white/80 hover:text-white"
                      >
                        <Download className="w-3.5 h-3.5" /> WAV
                      </a>
                    </div>
                  </div>

                  <RealWaveformCanvas
                    draftId={draftId}
                    target={audioCompareSource === 'original_source' && primaryOriginalVariant ? 'variant' : 'master'}
                    variantId={
                      audioCompareSource === 'original_source' && primaryOriginalVariant
                        ? primaryOriginalVariant.variantId
                        : undefined
                    }
                    shaKey={
                      audioCompareSource === 'original_source' && primaryOriginalVariant
                        ? primaryOriginalVariant.sha256
                        : draft.masterAudio?.sha256
                    }
                    height={68}
                    currentTimeSeconds={audioCurrentTime}
                    durationOverride={
                      audioCompareSource === 'original_source' && primaryOriginalVariant
                        ? primaryOriginalVariant.durationSeconds
                        : draft.masterAudio?.durationSeconds
                    }
                    firstVocalOnsetSeconds={onsetSec}
                    instrumentalIntervals={
                      draft.vocalOnsetConfig?.instrumentalIntervals ??
                      draft.masterTimeline?.vocalOnsetConfig?.instrumentalIntervals
                    }
                    onSeek={handleSeekAudio}
                  />
                </div>
              ) : onlyReferenceTone ? (
                <div className="p-4 rounded-xl border border-amber-500/40 bg-amber-500/[0.06] space-y-2.5 text-xs">
                  <div className="font-semibold text-amber-300">Genuine audio file needed</div>
                  <p className="text-white/70">
                    Upload the genuine MP3/WAV recording or fetch from Suno below to build the lossless 48kHz Master WAV.
                  </p>
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 text-black font-semibold cursor-pointer hover:bg-amber-400">
                    {uploadingVariant ? 'Uploading…' : 'Upload Genuine MP3 / WAV'}
                    <input
                      type="file"
                      accept="audio/*,.mp3,.wav,.m4a,.flac"
                      disabled={uploadingVariant}
                      className="hidden"
                      onChange={(e) => {
                        void handleQuickUploadAudio(e.target.files?.[0] || null);
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>
              ) : (
                <div className="p-4 rounded-xl border border-dashed border-amber-500/35 bg-amber-500/[0.04] text-xs text-amber-200">
                  {assemblyBlockedReason
                    ? `Multi-part assembly pending review: ${assemblyBlockedReason}`
                    : 'Import your first audio recording below to build the 48kHz Master WAV.'}
                </div>
              )}

              {/* Imported Recordings Summary Cards */}
              {Object.keys(draft.variants || {}).length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-semibold uppercase tracking-wider text-white/55">
                    Imported Audio Sources ({Object.keys(draft.variants || {}).length})
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                    {Object.values(draft.variants || {}).map((v: any) => (
                      <div
                        key={v.variantId}
                        className="p-3 rounded-xl border border-white/10 bg-white/[0.03] flex flex-wrap items-center justify-between gap-2 text-xs"
                      >
                        <div>
                          <div className="font-semibold text-white">{v.label}</div>
                          <div className="text-white/45 font-mono text-[11px]">
                            {v.durationSeconds.toFixed(2)}s • {String(v.format || 'wav').toUpperCase()} • {v.sampleRate}Hz
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {v.sourceType !== 'suno_url' && (
                            <button
                              type="button"
                              data-testid={`source-card-edit-cut-${v.variantId}`}
                              onClick={() => {
                                setCuttingStudioScope('source');
                                setCuttingStudioVariantId(v.variantId);
                                setCuttingStudioOpen(true);
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-rose-400/40 bg-rose-500/15 hover:bg-rose-500/25 px-2.5 py-1 text-[11px] font-bold text-rose-100"
                            >
                              <Scissors className="w-3 h-3" /> Cut Source
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setReplaceTarget({ variantId: v.variantId, label: v.label });
                              setVariantLabel(v.label);
                              setShowIngestDrawer(true);
                            }}
                            className="rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 px-2.5 py-1 text-[11px] text-white/75"
                          >
                            Replace
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Contextual Extension / Audio Importer Drawer */}
              {(showIngestDrawer || !hasMasterAudio || Boolean(replaceTarget)) && (() => {
                const hasExistingGenuineRecording = genuineVariants.length > 0;
                const nextPartLetter = partIndexToLetter(genuineVariants.length);
                return (
                  <form
                    ref={ingestFormRef}
                    data-testid="add-extension-or-variant-form"
                    onSubmit={handleAddVariant}
                    className="rounded-xl border border-cyan-400/35 bg-gradient-to-br from-cyan-950/30 via-neutral-900/90 to-black p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-extrabold uppercase tracking-wider text-cyan-200">
                        {replaceTarget
                          ? `Replace Source: ${replaceTarget.label}`
                          : hasExistingGenuineRecording
                          ? `Add Song Extension (Part ${nextPartLetter}) or Alternate Variant`
                          : 'Import First Recording (Suno or File Upload)'}
                      </span>
                      <div className="flex items-center gap-2">
                        <div className="inline-flex rounded-lg border border-white/15 bg-black/60 p-0.5 text-[11px]">
                          <button
                            type="button"
                            onClick={() => setVariantSourceMode('url')}
                            className={`px-2.5 py-1 rounded font-semibold ${
                              variantSourceMode === 'url'
                                ? 'bg-amber-500 text-black'
                                : 'text-white/65 hover:text-white'
                            }`}
                          >
                            Fetch from Suno
                          </button>
                          <button
                            type="button"
                            onClick={() => setVariantSourceMode('file')}
                            className={`px-2.5 py-1 rounded font-semibold ${
                              variantSourceMode === 'file'
                                ? 'bg-amber-500 text-black'
                                : 'text-white/65 hover:text-white'
                            }`}
                          >
                            Upload Audio
                          </button>
                        </div>
                        {hasMasterAudio && (
                          <button
                            type="button"
                            onClick={() => {
                              setShowIngestDrawer(false);
                              setReplaceTarget(null);
                            }}
                            className="text-xs text-white/50 hover:text-white px-1.5"
                          >
                            ✕
                          </button>
                        )}
                      </div>
                    </div>

                    {hasExistingGenuineRecording && !replaceTarget && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                        <button
                          type="button"
                          data-testid="ingest-role-extension-btn"
                          onClick={() => setIngestRoleMode('extension')}
                          className={`rounded-xl border p-2.5 text-left ${
                            ingestRoleMode === 'extension'
                              ? 'border-cyan-400 bg-cyan-500/15 text-white'
                              : 'border-white/10 bg-white/[0.03] text-white/65'
                          }`}
                        >
                          <div className="font-bold text-cyan-200">
                            Song Extension (Part {nextPartLetter} Continuation)
                          </div>
                          <p className="text-[10.5px] text-white/65 mt-0.5">
                            Appends after Part A with overlap crossfade; automatically locks &amp; protects Part A&apos;s verified lyric timings.
                          </p>
                        </button>
                        <button
                          type="button"
                          data-testid="ingest-role-variant-btn"
                          onClick={() => setIngestRoleMode('variant')}
                          className={`rounded-xl border p-2.5 text-left ${
                            ingestRoleMode === 'variant'
                              ? 'border-amber-400 bg-amber-500/15 text-white'
                              : 'border-white/10 bg-white/[0.03] text-white/65'
                          }`}
                        >
                          <div className="font-bold text-amber-200">Alternate Variant / Composite Take</div>
                          <p className="text-[10.5px] text-white/65 mt-0.5">
                            Imports as an alternate take for verse/chorus composite assembly.
                          </p>
                        </button>
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                      <input
                        type="text"
                        value={variantLabel}
                        onChange={(e) => setVariantLabel(e.target.value)}
                        placeholder={
                          hasExistingGenuineRecording && ingestRoleMode === 'extension'
                            ? `Part ${nextPartLetter} (Extension)`
                            : 'Label (e.g. Part A)'
                        }
                        className="sm:col-span-3 rounded-xl border border-white/15 bg-black/55 px-3 py-2 text-xs text-white"
                      />
                      {variantSourceMode === 'url' ? (
                        <>
                          <input
                            ref={sunoUrlInputRef}
                            data-testid="extension-suno-url-input"
                            type="url"
                            required
                            value={sunoUrl}
                            onChange={(e) => setSunoUrl(e.target.value)}
                            placeholder="https://suno.com/song/25817792-..."
                            className="sm:col-span-6 rounded-xl border border-white/15 bg-black/55 px-3 py-2 text-xs text-white font-mono"
                          />
                          <input
                            type="text"
                            value={sunoDuration}
                            onChange={(e) => setSunoDuration(e.target.value)}
                            placeholder="Duration (opt)"
                            className="sm:col-span-3 rounded-xl border border-white/15 bg-black/55 px-3 py-2 text-xs text-white font-mono"
                          />
                        </>
                      ) : (
                        <input
                          type="file"
                          required
                          accept="audio/*,.mp3,.wav,.m4a,.aac,.flac"
                          onChange={(e) => setAudioFile(e.target.files?.[0] || null)}
                          className="sm:col-span-9 rounded-xl border border-white/15 bg-black/55 px-3 py-1.5 text-xs text-white"
                        />
                      )}
                    </div>

                    {hasExistingGenuineRecording && !replaceTarget && ingestRoleMode === 'extension' && (
                      <div
                        data-testid="extension-overlap-controls"
                        className="rounded-xl border border-cyan-400/30 bg-black/50 p-3 space-y-2 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-bold text-cyan-200">
                            Seam Overlap / Crossfade (0–15s)
                          </span>
                          <div className="flex flex-wrap items-center gap-1">
                            {['0.00', '0.80', '1.50', '2.50', '4.00'].map((val) => (
                              <button
                                key={val}
                                type="button"
                                onClick={() => setExtensionOverlapSec(val)}
                                className={`rounded border px-2 py-0.5 font-mono text-[10.5px] ${
                                  Number(extensionOverlapSec) === Number(val)
                                    ? 'border-cyan-400 bg-cyan-500/25 text-cyan-100 font-bold'
                                    : 'border-white/10 bg-white/5 text-white/70'
                                }`}
                              >
                                {val}s
                              </button>
                            ))}
                          </div>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <label className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1.5">
                            <span className="text-[11px] text-white/75">Crossfade Duration:</span>
                            <input
                              type="number"
                              data-testid="extension-overlap-seconds-input"
                              min={0}
                              max={15}
                              step={0.1}
                              value={extensionOverlapSec}
                              onChange={(e) => setExtensionOverlapSec(e.target.value)}
                              className="w-16 rounded border border-white/20 bg-black px-2 py-0.5 text-right text-xs font-mono font-bold text-cyan-300"
                            />
                          </label>
                          <label className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1.5">
                            <span className="text-[11px] text-white/75">Trim Part {nextPartLetter} Lead-In:</span>
                            <input
                              type="number"
                              data-testid="extension-trimin-seconds-input"
                              min={0}
                              max={120}
                              step={0.1}
                              value={extensionTrimInSec}
                              onChange={(e) => setExtensionTrimInSec(e.target.value)}
                              className="w-16 rounded border border-white/20 bg-black px-2 py-0.5 text-right text-xs font-mono font-bold text-amber-300"
                            />
                          </label>
                        </div>
                      </div>
                    )}

                    {variantSourceMode === 'url' && (
                      <label className="flex items-start gap-2 text-[11px] text-white/75 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={audioRightsConfirmed}
                          onChange={(e) => setAudioRightsConfirmed(e.target.checked)}
                        />
                        <span>I own this recording or have permission to import it.</span>
                      </label>
                    )}

                    <button
                      type="submit"
                      data-testid="submit-extension-or-variant-btn"
                      disabled={
                        uploadingVariant ||
                        (variantSourceMode === 'url'
                          ? !sunoUrl.trim() ||
                            !audioRightsConfirmed ||
                            sunoProviderStatus === 'missing' ||
                            sunoProviderStatus === 'checking'
                          : !audioFile)
                      }
                      className="w-full py-2.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-black text-xs font-extrabold disabled:opacity-45"
                    >
                      {uploadingVariant
                        ? 'Importing audio…'
                        : replaceTarget
                        ? `Replace "${replaceTarget.label}"`
                        : hasExistingGenuineRecording && ingestRoleMode === 'extension'
                        ? `Import Extension (Part ${nextPartLetter}) with ${Number(extensionOverlapSec || 0).toFixed(2)}s Overlap`
                        : 'Import Audio Recording'}
                    </button>
                  </form>
                );
              })()}

              {/* Precision Audio Cutting Studio (opens inline on demand) */}
              {cuttingStudioOpen && !onlyReferenceTone && (
                <div ref={cuttingStudioContainerRef}>
                  <PrecisionAudioCuttingStudio
                    draft={draft}
                    draftId={draftId}
                    initialScope={cuttingStudioScope}
                    initialVariantId={cuttingStudioVariantId}
                    onClose={() => setCuttingStudioOpen(false)}
                    onDraftUpdated={() => void fetchDraft({ silent: true })}
                  />
                </div>
              )}

              {/* Multi-Source Master Assembly & Composition Mode EDL (auto-open for multi-part, collapsible for approved single) */}
              <div className="pt-2 border-t border-white/10 space-y-3">
                {!multiSourceActive && !assemblyBlockedReason && (
                  <button
                    type="button"
                    data-testid="toggle-assembly-edl-drawer-btn"
                    onClick={() => setShowAssemblyDrawer((v) => !v)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-white/75 hover:text-amber-300"
                  >
                    {showAssemblyDrawer ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                    <span>
                      Composition Modes &amp; Multi-Source Master Assembly Editor (Single / Multi-Part / Composite / Medley)
                    </span>
                  </button>
                )}

                {(multiSourceActive || Boolean(assemblyBlockedReason) || showAssemblyDrawer) && (
                  <MultiSourceAssemblyPanel
                    draft={draft}
                    draftId={draftId}
                    onDraftUpdated={() => void fetchDraft({ silent: true })}
                    onOpenPrecisionAudioCutter={(opts) => {
                      setCuttingStudioScope(opts.scope);
                      if (opts.variantId) setCuttingStudioVariantId(opts.variantId);
                      setCuttingStudioOpen(true);
                    }}
                    onAuditionMasterAt={(sec) => {
                      setAudioCompareSource('master');
                      handleSeekAudio(sec);
                      if (audioRef.current && !isPlayingAudio) {
                        audioRef.current.play().then(() => setIsPlayingAudio(true)).catch(() => {});
                      }
                    }}
                    onRequestAddOrReplaceSource={(opts) => {
                      if (opts?.replaceVariantId) {
                        setReplaceTarget({
                          variantId: opts.replaceVariantId,
                          label: opts.replaceLabel || 'Source',
                        });
                        setVariantLabel(opts.replaceLabel || '');
                      } else {
                        setReplaceTarget(null);
                        setIngestRoleMode('extension');
                      }
                      setShowIngestDrawer(true);
                    }}
                    onStartApprovedProduction={() => void handleProduceAllMasters()}
                    productionBusy={uploadingVariant || autoAligning || productionRunning}
                  />
                )}
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setActiveStage(2)}
                className="inline-flex items-center gap-2 rounded-xl bg-amber-500 hover:bg-amber-400 px-4 py-2.5 text-xs font-extrabold text-black shadow-lg"
              >
                <span>Continue to Stage 02 · Vocal Sync</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </section>
        )}

        {/* ═══════════════════════════════════════════════════════════════════
            STAGE 02 · VOCAL SYNCHRONIZATION (`SC02`, `SC04`)
           ═══════════════════════════════════════════════════════════════════ */}
        {activeStage === 2 && (
          <section data-testid="studio-stage-2-sync" className="space-y-5">
            {!hasMasterAudio ? (
              <div className="rounded-2xl border border-amber-400/40 bg-amber-950/30 p-5 flex flex-wrap items-center justify-between gap-3 text-xs">
                <span className="text-amber-200 font-semibold">
                  {assemblyBlockedReason || 'Render or approve your Master WAV in Stage 01 before synchronizing vocals.'}
                </span>
                <button
                  type="button"
                  onClick={() => setActiveStage(1)}
                  className="rounded-xl bg-amber-500 px-3.5 py-2 font-bold text-black"
                >
                  ← Go to Stage 01 · Audio
                </button>
              </div>
            ) : (
              <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-5 space-y-5">
                {/* Master Waveform Scrubber */}
                <div className="p-4 rounded-xl border border-white/10 bg-black/45 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={toggleAudio}
                        className="w-9 h-9 rounded-full bg-amber-500 hover:bg-amber-400 text-black flex items-center justify-center shrink-0 shadow"
                      >
                        {isPlayingAudio ? (
                          <Pause className="w-4 h-4 fill-current" />
                        ) : (
                          <Play className="w-4 h-4 fill-current ml-0.5" />
                        )}
                      </button>
                      <div>
                        <div className="text-xs font-bold text-white uppercase tracking-wider">
                          Master Waveform Scrubber &amp; Vocal Onset Deck
                        </div>
                        <div className="text-[11px] text-white/60 font-mono">
                          {formatVocalOnsetClock(audioCurrentTime)} / {formatVocalOnsetClock(audioDuration)}
                        </div>
                      </div>
                    </div>

                    {(() => {
                      const activeLine = editingLines.find(
                        (l) =>
                          audioCurrentTime >= l.startSeconds &&
                          audioCurrentTime <= l.endSeconds &&
                          !l.isProductionDirection
                      );
                      if (!activeLine) {
                        return (
                          <span className="text-xs text-white/45 font-mono">
                            {audioCurrentTime < onsetSec
                              ? `Instrumental Intro (${formatVocalOnsetClock(onsetSec)} vocal onset — captions hidden)`
                              : 'Instrumental / Vocal Pause'}
                          </span>
                        );
                      }
                      return (
                        <div className="px-3 py-1 rounded-lg bg-amber-500/15 border border-amber-500/35 text-amber-200 text-xs">
                          <span className="font-bold text-amber-400 font-mono mr-2">
                            #{activeLine.vocalIndex || activeLine.lineIndex + 1}
                          </span>
                          <span>{toRomanUrdu(activeLine.romanUrdu) || toRomanUrdu(activeLine.text)}</span>
                        </div>
                      );
                    })()}
                  </div>

                  <RealWaveformCanvas
                    draftId={draftId}
                    target="master"
                    shaKey={draft?.masterAudio?.sha256}
                    height={70}
                    currentTimeSeconds={audioCurrentTime}
                    durationOverride={audioDuration}
                    firstVocalOnsetSeconds={onsetSec}
                    instrumentalIntervals={
                      draft?.vocalOnsetConfig?.instrumentalIntervals ??
                      draft?.masterTimeline?.vocalOnsetConfig?.instrumentalIntervals
                    }
                    onFirstVocalOnsetChange={async (sec) => {
                      try {
                        await fetch(
                          `/api/admin/pipeline/drafts/${encodeURIComponent(draftId)}/vocal-onset`,
                          {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                              action: 'set_first_vocal_onset',
                              firstVocalOnsetSeconds: sec,
                              source: 'admin_waveform',
                              lockOnset: true,
                            }),
                          }
                        );
                        void fetchDraft({ silent: true });
                      } catch {}
                    }}
                    onSeek={handleSeekAudio}
                  />
                </div>

                {/* Authoritative Vocal Synchronization Control (Automatic / Manual / Hybrid) */}
                <div ref={scrubberDeckRef}>
                  <VocalOnsetInstrumentalPanel
                    draft={draft}
                    draftId={draftId}
                    variant="full_scrubber_deck"
                    currentPlayheadSeconds={audioCurrentTime}
                    selectedLineIndex={scrubberSelectedLineIdx}
                    onSelectLineIndex={(idx) => setScrubberSelectedLineIdx(idx)}
                    onAuditionRange={(startSec, endSec) => {
                      if (endSec !== undefined && endSec > startSec) {
                        handlePlayPhrase(startSec, endSec);
                      } else {
                        handleSeekAudio(startSec);
                      }
                    }}
                    onDraftUpdated={() => void fetchDraft({ silent: true })}
                  />
                </div>

                {/* 4 Sacred Synchronization Quality Gates & Canonical Lyrics Reconciliation */}
                <CanonicalSyncReconciliationPanel
                  draft={draft}
                  draftId={draftId}
                  hasMasterAudio={hasMasterAudio}
                  assemblyBlockedReason={assemblyBlockedReason}
                  audioCurrentTime={audioCurrentTime}
                  audioDuration={audioDuration}
                  editingLines={editingLines}
                  onReplaceEditingLines={(nextLines) => setEditingLines(nextLines)}
                  onDraftUpdated={() => void fetchDraft({ silent: true })}
                  autoAligning={autoAligning}
                  onRunForceRealign={async (opts) => {
                    await handleAutoAlignOnly(opts);
                  }}
                  lowConfidenceFilterOnly={lowConfidenceFilterOnly}
                  onToggleLowConfidenceFilter={setLowConfidenceFilterOnly}
                />
              </div>
            )}

            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => setActiveStage(1)}
                className="rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 px-4 py-2 text-xs font-semibold text-white"
              >
                ← Back to 01 · Audio
              </button>
              <button
                type="button"
                onClick={() => setActiveStage(3)}
                className="inline-flex items-center gap-2 rounded-xl bg-amber-500 hover:bg-amber-400 px-4 py-2.5 text-xs font-extrabold text-black shadow-lg"
              >
                <span>Continue to Stage 03 · Languages</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </section>
        )}

        {/* ═══════════════════════════════════════════════════════════════════
            STAGE 03 · MULTILINGUAL LYRICS & PREVIEW (`SC02`, `SC05`, `SC10`)
           ═══════════════════════════════════════════════════════════════════ */}
        {activeStage === 3 && (
          <section data-testid="studio-stage-3-languages" className="space-y-5">
            {isInstrumental ? (
              <div className="rounded-2xl border border-emerald-400/35 bg-emerald-950/25 p-6 text-center space-y-2 text-xs">
                <div className="text-sm font-bold text-emerald-300">
                  Instrumental Composition Preset Active
                </div>
                <p className="text-white/70">
                  Lyric caption tracks are bypassed for instrumental compositions. Proceed directly to Stage 04 · Video to render Clean Cinematic 16:9 and 9:16 masters.
                </p>
              </div>
            ) : (
              <>
                {/* Prominent 1-Click Four-Language Editorial Approval & Action Bar (`BUG-05`) */}
                <div className="rounded-2xl border border-white/15 bg-neutral-900/90 p-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-bold text-white">
                        Stage 03 · Four-Language Lyrics, 7-Check Scanner &amp; Live Preview
                      </h2>
                      <span
                        className={`rounded-full border px-2.5 py-0.5 text-[10.5px] font-bold ${
                          editorialApproval.approved
                            ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300'
                            : 'border-amber-400/45 bg-amber-500/15 text-amber-200'
                        }`}
                      >
                        {editorialApproval.approved
                          ? '4-Language Package Approved'
                          : 'Editorial Approval Required Before Lyric Video Render'}
                      </span>
                    </div>
                    <p className="text-xs text-white/55">
                      Editing translations or transliterations updates subtitle exports only — it never invalidates your Master WAV or Clean video masters.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={generatingMulti || !hasMasterAudio}
                      onClick={() => void handleGenerateMultilingual()}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 px-3 py-2 text-xs font-semibold text-white disabled:opacity-45"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                      <span>{generatingMulti ? 'Hydrating 4 Tracks…' : 'Heal / Refresh 4 Tracks'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={compilingSubtitles || !hasMasterAudio}
                      onClick={() => void handleCompileSubtitles()}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-blue-400/35 bg-blue-500/15 hover:bg-blue-500/25 px-3 py-2 text-xs font-semibold text-blue-200 disabled:opacity-45"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{compilingSubtitles ? 'Compiling…' : 'Compile Subtitles'}</span>
                    </button>

                    {editorialApproval.approved ? (
                      <button
                        type="button"
                        disabled={approvingFourLang}
                        onClick={() => void handleApproveFourLanguagePackage(false)}
                        className="rounded-xl border border-red-400/35 bg-red-500/15 hover:bg-red-500/25 px-3 py-2 text-xs font-semibold text-red-200"
                      >
                        Revoke Approval
                      </button>
                    ) : (
                      <button
                        type="button"
                        data-testid="approve-four-language-package-stage3-btn"
                        disabled={approvingFourLang || !defectScan.passed || vocalLines.length === 0}
                        onClick={() => void handleApproveFourLanguagePackage(true)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 px-4 py-2 text-xs font-extrabold text-black shadow disabled:opacity-45"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        <span>
                          {approvingFourLang ? 'Approving…' : 'Approve 4-Language Package'}
                        </span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Authoritative 16:9 / 9:16 Quad-Script Caption Preview */}
                {hasMasterAudio && (
                  <ProgressiveCaptionPreview
                    draftId={draftId}
                    audioCurrentTime={audioCurrentTime}
                    isPlayingAudio={isPlayingAudio}
                    draftUpdatedAt={draft?.updatedAt}
                    onSeek={handleSeekAudio}
                    onModeChanged={() => void fetchDraft({ silent: true })}
                  />
                )}

                {/* Virtualized 4-Language & Word-Timing Cue Editor (`SC10` + `BUG-02`) */}
                <VirtualizedLyricEditor
                  draftId={draftId}
                  lines={editingLines}
                  storageRevision={draft.storageRevision}
                  masterDurationSeconds={masterDurationSec || 450}
                  audioCurrentTime={audioCurrentTime}
                  vocalOnsetConfig={draft.vocalOnsetConfig || draft.masterTimeline?.vocalOnsetConfig}
                  isInstrumentalComposition={isInstrumental}
                  onAuditionSegment={(s, e) => handlePlayPhrase(s, e)}
                  onSeekToTime={handleSeekAudio}
                  onDraftUpdated={(nextDraft) => {
                    if (nextDraft) {
                      setDraft(nextDraft);
                      if (nextDraft.masterTimeline?.lines) {
                        setEditingLines(nextDraft.masterTimeline.lines);
                      }
                    } else {
                      void fetchDraft({ silent: true });
                    }
                  }}
                />

                {/* Complete Subtitle Export Bar (`BUG-07` + `SC05`: All 4 .vtt, 4 .srt, and Quad/Dual .ass Masters) */}
                {vocalLines.length > 0 && (
                  <div
                    data-testid="complete-subtitle-exports-bar"
                    className="rounded-xl border border-white/10 bg-black/45 p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <span className="font-semibold text-white/75">
                      Download Synchronized Subtitles (.VTT · .SRT · .ASS):
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
                      {(['ur', 'en-rom', 'ur-deva', 'en'] as const).map((lang) => (
                        <React.Fragment key={lang}>
                          <a
                            href={`/api/admin/pipeline/drafts/${draftId}/media?asset=subtitle&lang=${lang}&ext=vtt`}
                            download={`${draft.slug}-${lang}.vtt`}
                            className="rounded border border-white/15 bg-white/5 hover:bg-white/15 px-2 py-1 text-white"
                          >
                            {lang}.vtt
                          </a>
                          <a
                            href={`/api/admin/pipeline/drafts/${draftId}/media?asset=subtitle&lang=${lang}&ext=srt`}
                            download={`${draft.slug}-${lang}.srt`}
                            className="rounded border border-white/15 bg-white/5 hover:bg-white/15 px-2 py-1 text-white/80"
                          >
                            {lang}.srt
                          </a>
                        </React.Fragment>
                      ))}
                      <a
                        href={`/api/admin/pipeline/drafts/${draftId}/media?asset=subtitle&lang=master_quad_roman_english_urdu_hindi&ext=ass`}
                        download={`${draft.slug}-quad-16x9.ass`}
                        className="rounded border border-amber-400/40 bg-amber-500/15 hover:bg-amber-500/25 px-2.5 py-1 font-bold text-amber-200"
                      >
                        quad_16x9.ass
                      </a>
                      <a
                        href={`/api/admin/pipeline/drafts/${draftId}/media?asset=subtitle&lang=master_quad_roman_english_urdu_hindi_portrait&ext=ass`}
                        download={`${draft.slug}-quad-9x16.ass`}
                        className="rounded border border-amber-400/40 bg-amber-500/15 hover:bg-amber-500/25 px-2.5 py-1 font-bold text-amber-200"
                      >
                        quad_9x16.ass
                      </a>
                    </div>
                  </div>
                )}
              </>
            )}

            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => setActiveStage(2)}
                className="rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 px-4 py-2 text-xs font-semibold text-white"
              >
                ← Back to 02 · Vocal Sync
              </button>
              <button
                type="button"
                onClick={() => setActiveStage(4)}
                className="inline-flex items-center gap-2 rounded-xl bg-amber-500 hover:bg-amber-400 px-4 py-2.5 text-xs font-extrabold text-black shadow-lg"
              >
                <span>Continue to Stage 04 · Video</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </section>
        )}

        {/* ═══════════════════════════════════════════════════════════════════
            STAGE 04 · VIDEO PRODUCTION (`SC02`, `SC06`, `BUG-05`, `BUG-07`)
           ═══════════════════════════════════════════════════════════════════ */}
        {activeStage === 4 && (
          <section data-testid="studio-stage-4-video" className="space-y-5">
            <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-5 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
                <div className="flex items-center gap-2">
                  <Video className="w-5 h-5 text-amber-400" />
                  <div>
                    <h2 className="text-base font-bold text-white">
                      Stage 04 · Four-Format 1080p Video Production Studio
                    </h2>
                    <p className="text-xs text-white/55">
                      Render 16:9 Landscape and 9:16 Portrait × Lyric Master and Clean Cinematic independently or in one smart batch.
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowTypographyControls((v) => !v)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 px-3 py-1.5 text-xs font-semibold text-white"
                  >
                    <Sliders className="w-3.5 h-3.5 text-amber-400" />
                    <span>Caption Typography &amp; Position</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAdvancedVideoAssets((v) => !v)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 px-3 py-1.5 text-xs font-semibold text-white"
                  >
                    <ImageIcon className="w-3.5 h-3.5 text-emerald-400" />
                    <span>{showAdvancedVideoAssets ? 'Hide Part A/B/C Visuals' : 'Configure Part A / B / C Visuals'}</span>
                  </button>
                </div>
              </div>

              {/* Actionable Inline Dependency Gate Banner (`BUG-05` + `SC02`) */}
              {!isInstrumental && (!stage2Ready || !editorialApproval.approved) && (
                <div
                  data-testid="video-inline-dependency-banner"
                  className="rounded-xl border border-amber-400/45 bg-amber-950/35 p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                >
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-bold text-amber-200">
                        {!stage2Ready
                          ? 'Vocal Synchronization Needed Before Lyric Master Rendering'
                          : '4-Language Editorial Sign-Off Required Before Burned Lyric Video Rendering'}
                      </div>
                      <p className="text-white/75 mt-0.5">
                        {!stage2Ready
                          ? 'Clean Cinematic masters can render anytime, while burned-in Lyric Masters require verified word synchronization.'
                          : defectScan.passed
                          ? 'All 4 language tracks passed the 7-Check Scanner! Approve the 4-language package with 1 click right here to unlock Lyric Master rendering.'
                          : `${defectScan.blockingCount} caption defect(s) require review in Stage 03 before approving the 4-language package.`}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {!stage2Ready ? (
                      <button
                        type="button"
                        onClick={() => setActiveStage(2)}
                        className="rounded-xl bg-amber-500 hover:bg-amber-400 px-3.5 py-2 font-bold text-black"
                      >
                        Go to 02 · Vocal Sync →
                      </button>
                    ) : defectScan.passed ? (
                      <button
                        type="button"
                        data-testid="approve-four-language-package-stage4-btn"
                        disabled={approvingFourLang}
                        onClick={() => void handleApproveFourLanguagePackage(true)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 px-3.5 py-2 font-extrabold text-black"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>{approvingFourLang ? 'Approving…' : 'Approve 4-Language Package Now'}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setActiveStage(3)}
                        className="rounded-xl bg-amber-500 hover:bg-amber-400 px-3.5 py-2 font-bold text-black"
                      >
                        Review in 03 · Languages →
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Configurable Subtitle Typography & Vertical Position Controls (`SC06`) */}
              {showTypographyControls && (
                <div
                  data-testid="subtitle-typography-controls"
                  className="rounded-xl border border-amber-400/30 bg-black/55 p-4 space-y-3 text-xs"
                >
                  <div className="font-bold text-amber-300">
                    Subtitle Typography Scale &amp; Safe Vertical Position Override
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                    <label className="space-y-1">
                      <span className="text-white/70">Font Size Scale (0.75× – 1.35×):</span>
                      <input
                        type="number"
                        step={0.05}
                        min={0.75}
                        max={1.35}
                        value={captionFontScale}
                        onChange={(e) => setCaptionFontScale(parseFloat(e.target.value) || 1.0)}
                        className="w-full rounded-lg border border-white/15 bg-black px-3 py-1.5 font-mono text-white"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-white/70">Vertical Offset px (-180 to +180):</span>
                      <input
                        type="number"
                        step={5}
                        min={-180}
                        max={180}
                        value={captionVerticalOffsetPx}
                        onChange={(e) => setCaptionVerticalOffsetPx(parseInt(e.target.value, 10) || 0)}
                        className="w-full rounded-lg border border-white/15 bg-black px-3 py-1.5 font-mono text-white"
                      />
                    </label>
                    <button
                      type="button"
                      disabled={savingTypography || !hasMasterAudio}
                      onClick={() => void handleSaveTypographyOverrides()}
                      className="rounded-xl bg-amber-500 hover:bg-amber-400 px-4 py-2 font-bold text-black disabled:opacity-45"
                    >
                      {savingTypography ? 'Applying…' : 'Apply & Recompile Subtitles'}
                    </button>
                  </div>
                </div>
              )}

              {/* Unified Four-Format Production Matrix with Independent Per-Format Render/Retry (`SC06`) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {[
                  {
                    key: 'lyric_master_landscape' as MasterFormatKey,
                    fmt: 'lyric_master' as const,
                    ori: 'landscape' as const,
                    name: 'Landscape Lyric',
                    res: '1920 × 1080 (16:9)',
                    cc: 'Burned 4-Script CC',
                  },
                  {
                    key: 'clean_cinematic_landscape' as MasterFormatKey,
                    fmt: 'clean_cinematic' as const,
                    ori: 'landscape' as const,
                    name: 'Landscape Clean',
                    res: '1920 × 1080 (16:9)',
                    cc: 'Clean Canvas (No Burn)',
                  },
                  {
                    key: 'lyric_master_portrait' as MasterFormatKey,
                    fmt: 'lyric_master' as const,
                    ori: 'portrait' as const,
                    name: 'Portrait Lyric',
                    res: '1080 × 1920 (9:16)',
                    cc: 'Mobile 4-Script CC',
                  },
                  {
                    key: 'clean_cinematic_portrait' as MasterFormatKey,
                    fmt: 'clean_cinematic' as const,
                    ori: 'portrait' as const,
                    name: 'Portrait Clean',
                    res: '1080 × 1920 (9:16)',
                    cc: 'Clean Canvas (No Burn)',
                  },
                ].map((m) => {
                  const selected = videoFormat === m.fmt && videoOrientation === m.ori;
                  const readiness = evaluateMasterFormatReadiness(draft, m.key);
                  const isThisRendering = renderingSingleKey === m.key;
                  const status = isThisRendering ? 'RENDERING' : readiness.status;
                  const lyricBlocked =
                    m.fmt === 'lyric_master' && (!stage2Ready || !editorialApproval.approved);

                  return (
                    <div
                      key={m.key}
                      data-testid={`video-format-card-${m.key}`}
                      className={`rounded-xl border p-3.5 flex flex-col justify-between gap-3 transition-all ${
                        selected
                          ? 'border-amber-400 bg-amber-500/10'
                          : 'border-white/10 bg-black/40'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => void handleSelectVideoCombo(m.fmt, m.ori)}
                        className="text-left space-y-1"
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-xs font-bold text-white">{m.name}</span>
                          <span
                            className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded border ${
                              status === 'READY'
                                ? 'border-emerald-400/35 bg-emerald-500/15 text-emerald-300'
                                : 'border-amber-400/35 bg-amber-500/15 text-amber-200'
                            }`}
                          >
                            {status}
                          </span>
                        </div>
                        <div className="text-xs font-mono text-white/85">{m.res}</div>
                        <div className="text-[11px] text-white/55">{m.cc}</div>
                      </button>

                      <button
                        type="button"
                        disabled={
                          renderingVideo ||
                          productionRunning ||
                          !hasMasterAudio ||
                          lyricBlocked
                        }
                        onClick={() => void handleRenderSpecificVideoFormat(m.fmt, m.ori)}
                        className="w-full rounded-lg border border-white/20 bg-white/10 hover:bg-amber-500 hover:text-black px-2.5 py-1.5 text-[11px] font-bold text-white disabled:opacity-40 transition-colors"
                      >
                        {isThisRendering
                          ? 'Rendering…'
                          : status === 'READY'
                          ? 'Re-render This Format'
                          : 'Render This Format'}
                      </button>
                    </div>
                  );
                })}
              </div>

              {/* Dynamic Three-Part Duration Planner (`BUG-07` fixed — zero hardcoded `(4:45.2)`!) */}
              {(() => {
                const aSec = Number(partADuration || 0);
                const bSec = Number(draft?.masterAudio?.durationSeconds || 0);
                const cSec = partCEnabled ? Number(draft?.video?.partC?.durationSeconds || 608) : 0;
                const total = Math.max(0.1, aSec + bSec + cSec);
                return (
                  <div
                    data-testid="three-part-duration-planner"
                    className="p-3.5 rounded-xl border border-white/15 bg-black/45 space-y-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-white/80 uppercase tracking-wider text-[11px] flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-amber-400" />
                        Dynamic Video Runtime Planner
                      </span>
                      <span className="font-mono text-amber-300 font-bold">
                        {formatVocalOnsetClock(total)} ({total.toFixed(2)}s total)
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 text-[11px] font-mono text-center">
                      <div className="p-2 rounded bg-amber-500/10 border border-amber-500/20 text-amber-300">
                        <span className="block font-semibold">Part A · Opener</span>
                        <span>{aSec.toFixed(1)}s ({formatVocalOnsetClock(aSec)})</span>
                      </div>
                      <div className="p-2 rounded bg-emerald-500/10 border border-emerald-500/20 text-emerald-300">
                        <span className="block font-semibold">Part B · Master Song</span>
                        <span>
                          {bSec.toFixed(2)}s ({formatVocalOnsetClock(bSec)})
                        </span>
                      </div>
                      <div className="p-2 rounded bg-blue-500/10 border border-blue-500/20 text-blue-300">
                        <span className="block font-semibold">Part C · Outro</span>
                        <span>
                          {partCEnabled ? `${cSec.toFixed(1)}s (${formatVocalOnsetClock(cSec)})` : 'Excluded (0.0s)'}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* Primary Batch Production CTA + Stop Button */}
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => void handleProduceAllMasters()}
                  disabled={
                    renderingVideo ||
                    productionRunning ||
                    autoAligning ||
                    uploadingVariant ||
                    !hasMasterAudio ||
                    (!isInstrumental && !editorialApproval.approved)
                  }
                  className="flex-1 py-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-black font-extrabold text-xs shadow-lg transition-colors disabled:opacity-45 flex items-center justify-center gap-2"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>
                    {productionRunning
                      ? `Producing 4 Video Masters (${productionStage})…`
                      : 'Produce All 4 Video Masters (Smart Skip Healthy Formats)'}
                  </span>
                </button>
                {productionRunning && (
                  <button
                    type="button"
                    onClick={() => void handleStopProduction()}
                    className="rounded-xl border border-red-400/50 bg-red-500/20 hover:bg-red-500/30 px-4 py-3 text-xs font-bold text-red-200"
                  >
                    Stop Render
                  </button>
                )}
              </div>

              {/* Configurable Part A / Part B / Part C Visual Assets Drawer (`SC06`) */}
              {showAdvancedVideoAssets && (
                <div className="rounded-xl border border-white/15 bg-black/45 p-4 space-y-4 text-xs">
                  {/* Part A */}
                  <div className="p-3.5 rounded-xl border border-amber-500/25 bg-amber-500/5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-amber-300 flex items-center gap-1.5">
                        {draft?.video?.partA?.mediaType === 'video' ? (
                          <VideoIcon className="w-4 h-4" />
                        ) : (
                          <ImageIcon className="w-4 h-4" />
                        )}
                        Part A · Opening Screen / Cover Thumbnail ({partADuration.toFixed(1)}s)
                      </span>
                      <div className="flex items-center gap-1.5">
                        {[3, 5, 10].map((sec) => (
                          <button
                            key={sec}
                            type="button"
                            onClick={() => void handleUpdatePartADuration(sec)}
                            className={`px-2.5 py-1 rounded border text-[11px] ${
                              partADuration === sec && partADurationPreset !== 'custom'
                                ? 'border-amber-400 bg-amber-500/20 text-white font-bold'
                                : 'border-white/15 bg-white/5 text-white/65'
                            }`}
                          >
                            {sec}s
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() => void handleUpdatePartAAudioPolicy('suno_starts_at_part_b')}
                          className={`px-2.5 py-1 rounded border text-[11px] ${
                            draft?.video?.partA?.audioPolicy !== 'suno_starts_at_part_a'
                              ? 'border-amber-400 bg-amber-500/20 text-white'
                              : 'border-white/15 text-white/60'
                          }`}
                        >
                          Silent Intro
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleUpdatePartAAudioPolicy('suno_starts_at_part_a')}
                          className={`px-2.5 py-1 rounded border text-[11px] ${
                            draft?.video?.partA?.audioPolicy === 'suno_starts_at_part_a'
                              ? 'border-amber-400 bg-amber-500/20 text-white'
                              : 'border-white/15 text-white/60'
                          }`}
                        >
                          Song + Captions
                        </button>
                      </div>
                    </div>

                    <CoverCopyPanel
                      draftId={draftId}
                      revision={draft?.video?.partA?.uploadedAt || draft?.video?.partA?.thumbnailPath || ''}
                    />

                    <button
                      type="button"
                      onClick={() => setShowCustomThumbStudio((v) => !v)}
                      className="text-[11px] text-amber-300 underline"
                    >
                      {showCustomThumbStudio ? 'Hide Custom Opener Upload' : 'Upload Custom Cover Image / Video Opener'}
                    </button>

                    {showCustomThumbStudio && (
                      <form onSubmit={handleUploadCustomThumbnail} className="flex flex-wrap items-center gap-2 pt-1">
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp,video/mp4,video/quicktime,video/webm"
                          onChange={(e) => setCustomThumbFile(e.target.files?.[0] || null)}
                          className="text-[11px] text-white/75"
                        />
                        <button
                          type="submit"
                          disabled={!customThumbFile || uploadingCustomThumb}
                          className="rounded-lg bg-emerald-500 px-3 py-1.5 text-[11px] font-bold text-black disabled:opacity-45"
                        >
                          {uploadingCustomThumb ? 'Uploading…' : 'Attach Opener'}
                        </button>
                        <input
                          type="number"
                          step="0.5"
                          min="0"
                          value={customThumbTimestamp}
                          onChange={(e) => setCustomThumbTimestamp(e.target.value)}
                          className="w-16 rounded border border-white/20 bg-black px-2 py-1 font-mono text-[11px]"
                        />
                        <button
                          type="button"
                          disabled={extractingThumbnail}
                          onClick={() => void handleExtractThumbnailFrame(parseFloat(customThumbTimestamp) || 0)}
                          className="rounded border border-white/20 bg-white/10 px-2.5 py-1 text-[11px]"
                        >
                          Extract Frame
                        </button>
                      </form>
                    )}
                  </div>

                  {/* Part B */}
                  <div className="p-3.5 rounded-xl border border-emerald-500/25 bg-emerald-500/5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-emerald-300 flex items-center gap-1.5">
                        <Repeat className="w-4 h-4" />
                        Part B · Main Song Visual Background ({partBPlaybackMode})
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {(['seamless_loop', 'freeze_last_frame', 'stretch', 'custom_range'] as const).map((pm) => (
                          <button
                            key={pm}
                            type="button"
                            disabled={savingPartBPlayback}
                            onClick={() => void handleUpdatePartBPlayback(pm)}
                            className={`px-2.5 py-1 rounded border text-[11px] ${
                              partBPlaybackMode === pm
                                ? 'border-emerald-400 bg-emerald-500/20 text-white font-bold'
                                : 'border-white/15 bg-white/5 text-white/65'
                            }`}
                          >
                            {pm.replace(/_/g, ' ')}
                          </button>
                        ))}
                        <button
                          type="button"
                          disabled={renderingPartBPreview || !hasMasterAudio}
                          onClick={() => void handleRenderPartBPreview()}
                          className="rounded border border-emerald-400/40 bg-emerald-500/20 px-2.5 py-1 text-[11px] font-semibold text-emerald-200"
                        >
                          {renderingPartBPreview ? 'Rendering Preview…' : 'Render Part B Preview'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowReplacePartB((v) => !v)}
                          className="text-[11px] text-emerald-300 underline"
                        >
                          Replace Loop
                        </button>
                      </div>
                    </div>
                    {showReplacePartB && (
                      <form onSubmit={handleUploadPartBTheme} className="flex flex-wrap items-center gap-2">
                        <input
                          type="file"
                          accept="video/mp4,video/quicktime,image/png,image/jpeg"
                          onChange={(e) => setPartBFile(e.target.files?.[0] || null)}
                          className="text-[11px]"
                        />
                        <button
                          type="submit"
                          disabled={!partBFile || uploadingPartB}
                          className="rounded-lg bg-emerald-500 px-3 py-1.5 text-[11px] font-bold text-black disabled:opacity-45"
                        >
                          {uploadingPartB ? 'Uploading…' : 'Attach Visual'}
                        </button>
                      </form>
                    )}
                  </div>

                  {/* Part C */}
                  <div className="p-3.5 rounded-xl border border-blue-500/25 bg-blue-500/5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="inline-flex items-center gap-2 font-bold text-blue-200 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={partCEnabled}
                          disabled={savingPartCEnabled}
                          onChange={(e) => void handleSetPartCEnabled(e.target.checked)}
                        />
                        <span>Part C · Optional Promotional Outro Video</span>
                      </label>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={linkingSharedPartC}
                          onClick={() => void handleUseSharedPartCAsset()}
                          className="rounded border border-blue-400/35 bg-blue-500/15 px-2.5 py-1 text-[11px] text-blue-200"
                        >
                          Link Shared Outro
                        </button>
                        {(['preserve_canva_audio', 'crossfade', 'mute'] as const).map((am) => (
                          <button
                            key={am}
                            type="button"
                            onClick={() => void handleUpdatePartCSettings(undefined, am)}
                            className={`px-2 py-1 rounded border text-[10.5px] ${
                              partCAudioMode === am
                                ? 'border-blue-400 bg-blue-500/20 text-white'
                                : 'border-white/15 text-white/60'
                            }`}
                          >
                            {am === 'preserve_canva_audio' ? 'Keep Audio' : am}
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() => setShowReplacePartC((v) => !v)}
                          className="text-[11px] text-blue-300 underline"
                        >
                          Replace MP4
                        </button>
                      </div>
                    </div>
                    {showReplacePartC && (
                      <form onSubmit={handleUploadPartC} className="flex flex-wrap items-center gap-2">
                        <input
                          type="file"
                          accept="video/mp4"
                          onChange={(e) => setPartCFile(e.target.files?.[0] || null)}
                          className="text-[11px]"
                        />
                        <button
                          type="submit"
                          disabled={!partCFile || uploadingPartC}
                          className="rounded-lg bg-blue-500 px-3 py-1.5 text-[11px] font-bold text-white"
                        >
                          {uploadingPartC ? 'Uploading…' : 'Attach Outro MP4'}
                        </button>
                      </form>
                    )}
                  </div>
                </div>
              )}

              {/* Selected Video Format In-Browser Preview & Provenance Trace (`SC06`) */}
              {(() => {
                const comboKey = `${videoFormat}_${videoOrientation}` as MasterFormatKey;
                const formatsMap = draft?.video?.formats || {};
                const comboReadiness = evaluateMasterFormatReadiness(draft, comboKey);
                const comboMeta =
                  formatsMap[comboKey] ||
                  (videoOrientation === 'landscape' ? formatsMap[videoFormat] : null);
                const isComboReady = Boolean(
                  comboMeta?.outputPath && comboReadiness.status !== 'NOT RENDERED'
                );

                return (
                  <div className="space-y-3 pt-3 border-t border-white/10">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-white">
                        Preview: {videoOrientation === 'portrait' ? '9:16 Portrait' : '16:9 Landscape'} •{' '}
                        {videoFormat === 'lyric_master' ? 'Lyric Master' : 'Clean Cinematic'}
                      </span>
                      <span
                        data-testid="video-provenance-trace"
                        className="font-mono text-[10.5px] text-white/55"
                      >
                        Audio SHA: {String(draft.masterAudio?.sha256 || '—').slice(0, 10)} • Sync Rev:{' '}
                        {draft.currentRevision} • Editorial:{' '}
                        {String(draft.multilingualApproval?.approvedLinesFingerprint || '—').slice(0, 10)}
                      </span>
                    </div>

                    {isComboReady ? (
                      <div className="flex justify-center bg-black/60 rounded-xl p-3 border border-white/10">
                        <video
                          key={`${videoFormat}_${videoOrientation}_${comboMeta?.sha256 || draft?.updatedAt}`}
                          controls
                          className={`rounded-lg border border-white/15 bg-black shadow-2xl ${
                            videoOrientation === 'portrait'
                              ? 'max-h-[520px] aspect-[9/16]'
                              : 'w-full max-w-4xl aspect-video'
                          }`}
                          src={`/api/admin/pipeline/drafts/${draftId}/media?asset=master_video&format=${videoFormat}&orientation=${videoOrientation}`}
                        />
                      </div>
                    ) : (
                      <div className="rounded-xl border border-dashed border-white/20 bg-black/30 p-8 text-center text-xs text-white/55">
                        Selected format ({videoOrientation} {videoFormat.replace('_', ' ')}) has not been rendered yet. Click &ldquo;Render This Format&rdquo; on its card above.
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>

            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => setActiveStage(3)}
                className="rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 px-4 py-2 text-xs font-semibold text-white"
              >
                ← Back to 03 · Languages
              </button>
              <button
                type="button"
                onClick={() => setActiveStage(5)}
                className="inline-flex items-center gap-2 rounded-xl bg-amber-500 hover:bg-amber-400 px-4 py-2.5 text-xs font-extrabold text-black shadow-lg"
              >
                <span>Continue to Stage 05 · Publish</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </section>
        )}

        {/* ═══════════════════════════════════════════════════════════════════
            STAGE 05 · APPROVAL AND PUBLISHING (`SC02`, `SC12`, `BUG-08` FIXED)
           ═══════════════════════════════════════════════════════════════════ */}
        {activeStage === 5 && (
          <section data-testid="studio-stage-5-publish" className="space-y-5">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* 1. Mandatory Human Approval Gate */}
              <div className="rounded-2xl border border-purple-500/35 bg-purple-500/[0.04] p-6 space-y-4">
                <div className="flex items-center justify-between border-b border-purple-500/20 pb-3">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-5 h-5 text-purple-400" />
                    <h2 className="text-base font-bold text-white">1. Mandatory Human Approval Gate</h2>
                  </div>
                  {isApproved && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                      <CheckCircle2 className="w-3.5 h-3.5" /> Transferred to CMS
                    </span>
                  )}
                </div>

                <p className="text-xs text-white/65 leading-relaxed">
                  Validates master audio continuity, vocal synchronization, 4-language editorial approval, and rendered video masters, then transfers an authoritative record to CMS Releases. Never auto-publishes externally.
                </p>

                <label className="flex items-start gap-3 cursor-pointer rounded-xl border border-purple-500/25 bg-black/35 p-3">
                  <input
                    type="checkbox"
                    checked={Boolean(approvalConfirmed)}
                    onChange={(e) => setApprovalConfirmed(e.target.checked)}
                    className="mt-0.5 w-4 h-4 rounded border-purple-400"
                  />
                  <span className="text-xs text-white/85">
                    I have reviewed the rendered audio/video master and approve transfer to CMS Releases.
                  </span>
                </label>

                <textarea
                  rows={2}
                  value={approvalNotes}
                  onChange={(e) => setApprovalNotes(e.target.value)}
                  placeholder="Optional editorial review notes…"
                  className="w-full rounded-xl border border-purple-500/25 bg-black/45 p-2.5 text-xs text-white"
                />

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void handleSaveApproval()}
                    disabled={savingApproval}
                    className="flex-1 py-2.5 px-4 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold disabled:opacity-50 flex items-center justify-center gap-2"
                  >
                    {savingApproval ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" /> Validating &amp; Saving to CMS…
                      </>
                    ) : isApproved ? (
                      'Re-Validate & Update CMS Release'
                    ) : (
                      'Approve Final & Transfer to CMS'
                    )}
                  </button>
                  {isApproved && (
                    <Link
                      href={`/admin/cms-releases/${draft.downstreamStatus?.cmsReleaseId || 'studio_' + draftId}`}
                      className="py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1"
                    >
                      Open CMS Release <ExternalLink className="w-3.5 h-3.5" />
                    </Link>
                  )}
                </div>
              </div>

              {/* 2. Private-First Publishing & Distribution Engine */}
              <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-6 space-y-4">
                <div className="flex items-center gap-2 border-b border-white/10 pb-3">
                  <Send className="w-5 h-5 text-amber-400" />
                  <h2 className="text-base font-bold text-white">
                    2. Private-First YouTube &amp; Distribution Engine
                  </h2>
                </div>

                {isApproved ? (
                  <div className="space-y-3">
                    <YouTubeUploadPanel
                      draftId={draftId}
                      cmsReleaseId={draft.downstreamStatus?.cmsReleaseId || 'studio_' + draftId}
                      onLinked={() => void fetchDraft({ silent: true })}
                    />
                    <SocialDistributionPanel
                      draftId={draftId}
                      youtubeVideoId={draft.publishingTx?.youtubeVideoId}
                      title={draft.title}
                      playhead={audioCurrentTime}
                      onSeek={handleSeekAudio}
                      onAudition={(start, end) => handlePlayPhrase(start, end)}
                    />
                  </div>
                ) : (
                  <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 p-4 text-xs text-amber-200 leading-relaxed">
                    Complete the <strong>Mandatory Human Approval Gate</strong> on the left first. Once approved and transferred to CMS Releases, idempotent <strong>Private-First YouTube Upload</strong> (preventing duplicate uploads across retries) unlocks here.
                  </div>
                )}
              </div>
            </div>

            <div className="flex justify-start">
              <button
                type="button"
                onClick={() => setActiveStage(4)}
                className="rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 px-4 py-2 text-xs font-semibold text-white"
              >
                ← Back to 04 · Video
              </button>
            </div>
          </section>
        )}

        {/* Integrated Modals (`SC11` Templates & `SC16` Operator Guide) */}
        <StudioOperatorGuideModal
          open={isHelpOpen}
          onClose={() => setIsHelpOpen(false)}
          onJumpToStage={(st) => setActiveStage(st)}
        />
        <StudioTemplatesModal
          open={showTemplatesModal}
          draftId={draftId}
          appliedTemplateId={draft.appliedTemplateId}
          onClose={() => setShowTemplatesModal(false)}
          onTemplateApplied={(nextDraft) => {
            if (nextDraft) setDraft(nextDraft);
            else void fetchDraft({ silent: true });
          }}
        />
      </div>
    </DashboardLayout>
  );
}
