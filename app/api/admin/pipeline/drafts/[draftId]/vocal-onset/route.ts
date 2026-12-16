import { NextRequest, NextResponse } from 'next/server';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { requireAdmin } from '@/server/middleware/authenticate';
import {
  pipelineDraftStorage,
  getDraftDir,
  isValidDraftId,
} from '@/server/storage/pipeline-draft-storage';
import {
  buildSurgicallyAdjustedTimelineForOnset,
  detectVocalOnsetAndInstrumentalsForDraft,
} from '@/server/services/vocal-onset-instrumental-intelligence';
import {
  applyLastVocalEndToTimeline,
  applyLyricOffsetShiftToTimeline,
  applyManualLineTimingToTimeline,
  applyManualWordTimingToTimeline,
  buildInstrumentalMapFromTimeline,
  formatVocalOnsetClock,
  parseVocalOnsetInput,
  resolveVocalSyncOperatingMode,
} from '@/lib/vocal-onset-instrumental';
import { generateMultilingualPackage } from '@/server/services/multilingual-pipeline';
import { exportAllSubtitles } from '@/server/services/subtitle-generator';
import {
  validateDraftVocalSynchronization,
  validateTimestampStructuralIntegrity,
} from '@/lib/hybrid-studio-integrity';
import { runAutoAlignForDraft } from '@/server/services/auto-align-runner';
import { runRegionOrExtensionSyncForDraft } from '@/server/services/region-selective-aligner';
import { anchorTimelineToSourceVariants } from '@/server/services/authoritative-master-service';
import type {
  InstrumentalSectionKind,
  PipelineDraft,
  ReconciledMasterTimeline,
  TimingSyncHistoryLedger,
  TimingSyncHistorySnapshot,
  VocalOnsetAndInstrumentalConfig,
  VocalSyncOperatingMode,
} from '@/server/types/pipeline-draft';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_UNDO_HISTORY = 24;

function purgeCachedCaptionLayouts(draftId: string) {
  try {
    const subDir = path.join(getDraftDir(draftId), 'subtitles');
    if (!fs.existsSync(subDir)) return;
    for (const f of fs.readdirSync(subDir)) {
      if (f.startsWith('caption_layout_') || f === 'caption_validation.json') {
        fs.rmSync(path.join(subDir, f), { force: true });
      }
    }
  } catch {}
}

function markBurnedLyricMastersStale(draft: PipelineDraft) {
  if (draft.video?.formats) {
    for (const [k, fmt] of Object.entries(draft.video.formats)) {
      if (k.startsWith('lyric_master') && fmt && typeof fmt === 'object') {
        (fmt as any).subtitlesStale = true;
      }
    }
  }
}

function makeTimingSnapshot(draft: PipelineDraft, label: string): TimingSyncHistorySnapshot {
  return {
    id: `snap_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    label,
    createdAt: new Date().toISOString(),
    masterSha256: draft.masterAudio?.sha256,
    masterRevision: draft.currentRevision,
    vocalOnsetConfig:
      draft.vocalOnsetConfig || draft.masterTimeline?.vocalOnsetConfig
        ? structuredClone(draft.vocalOnsetConfig || draft.masterTimeline?.vocalOnsetConfig)
        : undefined,
    lines: structuredClone(draft.masterTimeline?.lines || []),
  };
}

function pushUndoSnapshotOnDraft(latest: PipelineDraft, label: string) {
  if (!latest.masterTimeline) return;
  const masterSha = latest.masterAudio?.sha256;
  let ledger: TimingSyncHistoryLedger = latest.timingHistory || {
    masterSha256: masterSha,
    masterRevision: latest.currentRevision,
    undoStack: [],
    redoStack: [],
  };
  if (ledger.masterSha256 && masterSha && ledger.masterSha256 !== masterSha) {
    ledger = {
      masterSha256: masterSha,
      masterRevision: latest.currentRevision,
      undoStack: [],
      redoStack: [],
    };
  }
  const snap = makeTimingSnapshot(latest, label);
  if (!ledger.originalBaseline) {
    ledger.originalBaseline = structuredClone(snap);
  }
  ledger.undoStack = [...(ledger.undoStack || []).slice(-(MAX_UNDO_HISTORY - 1)), snap];
  ledger.redoStack = [];
  latest.timingHistory = ledger;
}

function computeSourceSecondsFromMaster(draft: PipelineDraft, masterSeconds: number): number | undefined {
  const segs = (draft.assembly?.segments || []).filter((s) => s.enabled);
  if (segs.length === 0) return undefined;
  for (const s of segs) {
    const v = draft.variants?.[s.sourceVariantId];
    const segLen = Math.max(0, (s.sourceOutSeconds || v?.durationSeconds || 0) - s.sourceInSeconds);
    if (masterSeconds >= s.destinationStartSeconds && masterSeconds <= s.destinationStartSeconds + segLen + 0.05) {
      return Number((s.sourceInSeconds + (masterSeconds - s.destinationStartSeconds)).toFixed(3));
    }
  }
  return Number((segs[0].sourceInSeconds + masterSeconds).toFixed(3));
}

function finalizeAndReexportIfValid(draftId: string, updated: PipelineDraft) {
  purgeCachedCaptionLayouts(draftId);
  const structural = validateTimestampStructuralIntegrity(updated);
  const syncCheck = validateDraftVocalSynchronization(updated);
  if (syncCheck.wordSyncComplete && updated.masterTimeline) {
    const pkg = generateMultilingualPackage(
      structuredClone(updated.masterTimeline),
      updated.canonicalLyrics.text,
      updated.primaryLanguage,
      (updated as any).multilingualCache
    );
    exportAllSubtitles(pkg, path.join(getDraftDir(draftId), 'subtitles'), {
      captionMode: (updated.video as any)?.captionMode,
    });
  }
  return { structural, syncCheck };
}

function summarizeHistoryState(draft: PipelineDraft) {
  const h = draft.timingHistory;
  const sameMaster = !h?.masterSha256 || h.masterSha256 === draft.masterAudio?.sha256;
  return {
    canUndo: Boolean(sameMaster && h?.undoStack && h.undoStack.length > 0),
    canRedo: Boolean(sameMaster && h?.redoStack && h.redoStack.length > 0),
    canRestoreOriginal: Boolean(sameMaster && h?.originalBaseline),
    undoCount: sameMaster ? h?.undoStack?.length || 0 : 0,
    redoCount: sameMaster ? h?.redoStack?.length || 0 : 0,
    lastUndoLabel:
      sameMaster && h?.undoStack?.length ? h.undoStack[h.undoStack.length - 1].label : null,
  };
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ draftId: string }> }
) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  const { draftId } = await params;
  if (!isValidDraftId(draftId)) {
    return NextResponse.json({ error: 'Invalid draft ID' }, { status: 400 });
  }
  const draft = pipelineDraftStorage.getDraft(draftId);
  if (!draft) {
    return NextResponse.json({ error: 'Draft not found' }, { status: 404 });
  }

  const probeAcoustic = request.nextUrl.searchParams.get('probe') === '1';
  const duration = Number(
    draft.masterAudio?.durationSeconds || draft.masterTimeline?.durationSeconds || 0
  );
  const vocalLines = (draft.masterTimeline?.lines || []).filter(
    (l) => !l.isProductionDirection && String(l.text || '').trim()
  );

  const effectiveConfig = probeAcoustic
    ? detectVocalOnsetAndInstrumentalsForDraft(draft).config
    : draft.vocalOnsetConfig ||
      draft.masterTimeline?.vocalOnsetConfig ||
      buildInstrumentalMapFromTimeline({
        lines: vocalLines,
        durationSeconds: duration,
      });

  const lockedLineCount = vocalLines.filter((l) => l.manualTimingLocked).length;
  const firstLine = vocalLines[0] || null;

  return NextResponse.json(
    {
      success: true,
      durationSeconds: duration,
      operatingMode: resolveVocalSyncOperatingMode(effectiveConfig),
      vocalOnsetConfig: effectiveConfig,
      formattedOnset: formatVocalOnsetClock(effectiveConfig.firstVocalOnsetSeconds),
      lockedLineCount,
      totalVocalLines: vocalLines.length,
      history: summarizeHistoryState(draft),
      structuralIntegrity: validateTimestampStructuralIntegrity(draft),
      firstLine: firstLine
        ? {
            vocalIndex: firstLine.vocalIndex || 1,
            text: firstLine.text,
            startSeconds: firstLine.startSeconds,
            endSeconds: firstLine.endSeconds,
            alignmentMode: firstLine.alignmentMode || 'unknown',
            confidence: Number(firstLine.confidence || 0),
            manualTimingLocked: Boolean(firstLine.manualTimingLocked),
            words: firstLine.words || [],
          }
        : null,
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ draftId: string }> }
) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  const { draftId } = await params;
  if (!isValidDraftId(draftId)) {
    return NextResponse.json({ error: 'Invalid draft ID' }, { status: 400 });
  }
  const draft = pipelineDraftStorage.getDraft(draftId);
  if (!draft) {
    return NextResponse.json({ error: 'Draft not found' }, { status: 404 });
  }

  const body = await request.json().catch(() => ({}));
  const action = String(body?.action || 'set_first_vocal_onset');
  const actor = (auth as any)?.email || (auth as any)?.id || 'admin';
  const maxDuration = Number(
    draft.masterAudio?.durationSeconds || draft.masterTimeline?.durationSeconds || 0
  );

  // 0. Set Operating Mode (`automatic` | `manual` | `hybrid`)
  if (action === 'set_operating_mode') {
    const rawMode = String(body?.operatingMode || 'hybrid');
    const operatingMode: VocalSyncOperatingMode =
      rawMode === 'automatic' || rawMode === 'manual' || rawMode === 'hybrid'
        ? rawMode
        : 'hybrid';

    const { draft: updated } = pipelineDraftStorage.mutateDraftSync(draftId, (latest) => {
      const base =
        latest.vocalOnsetConfig ||
        latest.masterTimeline?.vocalOnsetConfig ||
        buildInstrumentalMapFromTimeline({
          lines: latest.masterTimeline?.lines || [],
          durationSeconds: maxDuration,
        });
      const nextCfg: VocalOnsetAndInstrumentalConfig = {
        ...base,
        operatingMode,
        updatedAt: new Date().toISOString(),
        updatedBy: actor,
      };
      latest.vocalOnsetConfig = nextCfg;
      if (latest.masterTimeline) {
        latest.masterTimeline.vocalOnsetConfig = nextCfg;
      }
    });

    return NextResponse.json({
      success: true,
      operatingMode,
      vocalOnsetConfig: updated.vocalOnsetConfig,
      history: summarizeHistoryState(updated),
      draft: updated,
    });
  }

  // 1. Auto-Detect Vocal Onset & Instrumental Map (Respects Hybrid / Manual Locks unless explicitly unlocked!)
  if (action === 'auto_detect') {
    const currentCfg = draft.vocalOnsetConfig || draft.masterTimeline?.vocalOnsetConfig;
    const mode = resolveVocalSyncOperatingMode(currentCfg);
    if (
      (mode === 'manual' || currentCfg?.lockedFirstVocalOnset) &&
      body?.overrideLock !== true
    ) {
      return NextResponse.json(
        {
          error:
            mode === 'manual'
              ? 'Vocal synchronization is in Manual mode. Switch to Hybrid or Automatic mode (or unlock vocal onset) before running automatic onset replacement.'
              : 'First vocal onset is manually locked. Uncheck "Lock manually verified vocal onset" first if you want Auto-Detect to replace it.',
          code: 'VOCAL_ONSET_LOCKED',
        },
        { status: 409 }
      );
    }

    const detected = detectVocalOnsetAndInstrumentalsForDraft(draft);
    const shouldApply = body?.apply !== false && Boolean(draft.masterTimeline);

    if (!shouldApply || !draft.masterTimeline) {
      return NextResponse.json({
        success: true,
        detectedFirstVocalOnsetSeconds: detected.detectedFirstVocalOnsetSeconds,
        formattedOnset: formatVocalOnsetClock(detected.detectedFirstVocalOnsetSeconds),
        envelopeSource: detected.envelopeSource,
        vocalOnsetConfig: detected.config,
      });
    }

    const surgical = buildSurgicallyAdjustedTimelineForOnset(
      draft,
      detected.detectedFirstVocalOnsetSeconds,
      'auto_detected',
      actor
    );
    surgical.timeline.vocalOnsetConfig = {
      ...detected.config,
      operatingMode: mode,
      firstVocalOnsetSeconds: detected.detectedFirstVocalOnsetSeconds,
      firstVocalOnsetSource: 'auto_detected',
      lockedFirstVocalOnset: false,
      masterSha256: draft.masterAudio?.sha256,
      masterRevision: draft.currentRevision,
      updatedBy: actor,
      updatedAt: new Date().toISOString(),
    };

    const { draft: updated } = await pipelineDraftStorage.updateDraftAtomically(draftId, (latest) => {
      pushUndoSnapshotOnDraft(latest, 'Before Auto-Detect Vocal Onset');
      latest.masterTimeline = surgical.timeline;
      latest.vocalOnsetConfig = surgical.timeline.vocalOnsetConfig;
      markBurnedLyricMastersStale(latest);
    });

    const { structural } = finalizeAndReexportIfValid(draftId, updated);
    return NextResponse.json({
      success: true,
      detectedFirstVocalOnsetSeconds: detected.detectedFirstVocalOnsetSeconds,
      formattedOnset: formatVocalOnsetClock(detected.detectedFirstVocalOnsetSeconds),
      envelopeSource: detected.envelopeSource,
      adjustedLineIndices: surgical.adjustedLineIndices,
      preservedSubsequentLineCount: surgical.preservedSubsequentLineCount,
      vocalOnsetConfig: updated.vocalOnsetConfig,
      history: summarizeHistoryState(updated),
      structuralIntegrity: structural,
      draft: updated,
    });
  }

  // 2. Set First Vocal Onset (Playhead / Waveform Drag / Manual Input) + Lock Toggle
  if (action === 'set_first_vocal_onset') {
    const parsed = parseVocalOnsetInput(body?.firstVocalOnsetSeconds ?? body?.timeInput);
    if (parsed === null || parsed < 0) {
      return NextResponse.json(
        { error: 'Enter a valid vocal onset timestamp (e.g. 15.48 or 00:15.48).' },
        { status: 400 }
      );
    }
    if (maxDuration > 0 && parsed >= maxDuration - 0.25) {
      return NextResponse.json(
        {
          error: `First vocal onset (${formatVocalOnsetClock(
            parsed
          )}) must be less than the master audio duration (${formatVocalOnsetClock(maxDuration)}).`,
        },
        { status: 422 }
      );
    }

    const sourceRaw = String(body?.source || 'admin_manual');
    const source: VocalOnsetAndInstrumentalConfig['firstVocalOnsetSource'] =
      sourceRaw === 'admin_playhead' || sourceRaw === 'admin_waveform'
        ? sourceRaw
        : 'admin_manual';
    const lockOnset = body?.lockOnset !== false;
    const srcSec = computeSourceSecondsFromMaster(draft, parsed);

    if (!draft.masterTimeline) {
      const standaloneCfg: VocalOnsetAndInstrumentalConfig = {
        operatingMode: resolveVocalSyncOperatingMode(draft.vocalOnsetConfig),
        firstVocalOnsetSeconds: parsed,
        firstVocalOnsetSource: source,
        lockedFirstVocalOnset: lockOnset,
        firstVocalSourceSeconds: srcSec,
        masterSha256: draft.masterAudio?.sha256,
        masterRevision: draft.currentRevision,
        captionsDuringIntro: 'hidden',
        goldenHighlightPolicy: 'verified_vocals_only',
        instrumentalIntervals:
          parsed >= 0.25
            ? [
                {
                  id: 'inst_intro',
                  kind: 'introduction',
                  startSeconds: 0,
                  endSeconds: parsed,
                  source: 'admin_override',
                  label: `Instrumental introduction (${parsed.toFixed(2)}s)`,
                },
              ]
            : [],
        updatedAt: new Date().toISOString(),
        updatedBy: actor,
      };
      const { draft: updated } = pipelineDraftStorage.mutateDraftSync(draftId, (latest) => {
        latest.vocalOnsetConfig = standaloneCfg;
      });
      return NextResponse.json({
        success: true,
        adjustedLineIndices: [],
        preservedSubsequentLineCount: 0,
        vocalOnsetConfig: standaloneCfg,
        formattedOnset: formatVocalOnsetClock(parsed),
        history: summarizeHistoryState(updated),
        draft: updated,
      });
    }

    const surgical = buildSurgicallyAdjustedTimelineForOnset(draft, parsed, source, actor);
    if (surgical.timeline.vocalOnsetConfig) {
      surgical.timeline.vocalOnsetConfig.lockedFirstVocalOnset = lockOnset;
      surgical.timeline.vocalOnsetConfig.firstVocalSourceSeconds = srcSec;
      surgical.timeline.vocalOnsetConfig.masterRevision = draft.currentRevision;
      surgical.timeline.vocalOnsetConfig.operatingMode = resolveVocalSyncOperatingMode(
        draft.vocalOnsetConfig || draft.masterTimeline.vocalOnsetConfig
      );
    }

    const { draft: updated } = await pipelineDraftStorage.updateDraftAtomically(draftId, (latest) => {
      pushUndoSnapshotOnDraft(latest, `Set First Vocal Onset (${formatVocalOnsetClock(parsed)})`);
      latest.masterTimeline = surgical.timeline;
      latest.vocalOnsetConfig = surgical.timeline.vocalOnsetConfig;
      markBurnedLyricMastersStale(latest);
    });

    const { structural } = finalizeAndReexportIfValid(draftId, updated);
    const firstVocalLine = (updated.masterTimeline?.lines || []).find(
      (l) => !l.isProductionDirection && String(l.text || '').trim()
    );

    return NextResponse.json({
      success: true,
      firstVocalOnsetSeconds: parsed,
      formattedOnset: formatVocalOnsetClock(parsed),
      adjustedLineIndices: surgical.adjustedLineIndices,
      preservedSubsequentLineCount: surgical.preservedSubsequentLineCount,
      vocalOnsetConfig: updated.vocalOnsetConfig,
      firstLine: firstVocalLine || null,
      history: summarizeHistoryState(updated),
      structuralIntegrity: structural,
      draft: updated,
    });
  }

  // 3. Toggle Vocal Onset Lock Without Changing Timestamp
  if (action === 'toggle_onset_lock') {
    const locked = body?.locked === true;
    const { draft: updated } = pipelineDraftStorage.mutateDraftSync(draftId, (latest) => {
      const base =
        latest.vocalOnsetConfig ||
        latest.masterTimeline?.vocalOnsetConfig ||
        buildInstrumentalMapFromTimeline({
          lines: latest.masterTimeline?.lines || [],
          durationSeconds: maxDuration,
        });
      const nextCfg: VocalOnsetAndInstrumentalConfig = {
        ...base,
        lockedFirstVocalOnset: locked,
        updatedAt: new Date().toISOString(),
        updatedBy: actor,
      };
      latest.vocalOnsetConfig = nextCfg;
      if (latest.masterTimeline) latest.masterTimeline.vocalOnsetConfig = nextCfg;
    });
    return NextResponse.json({
      success: true,
      vocalOnsetConfig: updated.vocalOnsetConfig,
      history: summarizeHistoryState(updated),
      draft: updated,
    });
  }

  // 4. Set Last Vocal End (`Set Last Vocal End from Playhead` or input)
  if (action === 'set_last_vocal_end') {
    if (!draft.masterTimeline) {
      return NextResponse.json({ error: 'Render or sync Master Timeline first.' }, { status: 422 });
    }
    const parsed = parseVocalOnsetInput(body?.lastVocalEndSeconds ?? body?.timeInput);
    if (parsed === null || parsed <= 0.2) {
      return NextResponse.json({ error: 'Enter a valid Last Vocal End timestamp.' }, { status: 400 });
    }
    const clampedEnd = maxDuration > 0 ? Math.min(maxDuration, parsed) : parsed;
    const lockLastEnd = body?.lockLastEnd !== false;

    const nextTimeline = applyLastVocalEndToTimeline(draft.masterTimeline, clampedEnd, {
      lockLastEnd,
      updatedBy: actor,
      masterSha256: draft.masterAudio?.sha256,
      masterRevision: draft.currentRevision,
    });
    if (nextTimeline.vocalOnsetConfig) {
      nextTimeline.vocalOnsetConfig.lastVocalEndSourceSeconds = computeSourceSecondsFromMaster(
        draft,
        clampedEnd
      );
    }

    const { draft: updated } = await pipelineDraftStorage.updateDraftAtomically(draftId, (latest) => {
      pushUndoSnapshotOnDraft(latest, `Set Last Vocal End (${formatVocalOnsetClock(clampedEnd)})`);
      latest.masterTimeline = nextTimeline;
      latest.vocalOnsetConfig = nextTimeline.vocalOnsetConfig;
      markBurnedLyricMastersStale(latest);
    });

    const { structural } = finalizeAndReexportIfValid(draftId, updated);
    return NextResponse.json({
      success: true,
      lastVocalEndSeconds: clampedEnd,
      formattedLastVocalEnd: formatVocalOnsetClock(clampedEnd),
      vocalOnsetConfig: updated.vocalOnsetConfig,
      history: summarizeHistoryState(updated),
      structuralIntegrity: structural,
      draft: updated,
    });
  }

  // 5. Mark & Save Instrumental Region (`Mark Instrumental IN` / `OUT` -> `Save Instrumental Region`)
  if (action === 'add_instrumental_interval' || action === 'save_instrumental_region') {
    const startSec = parseVocalOnsetInput(body?.startSeconds);
    const endSec = parseVocalOnsetInput(body?.endSeconds);
    const kindRaw = String(body?.kind || 'bridge') as InstrumentalSectionKind;
    const kind: InstrumentalSectionKind = ['introduction', 'bridge', 'vocal_pause', 'ending'].includes(
      kindRaw
    )
      ? kindRaw
      : 'bridge';

    if (startSec === null || endSec === null || endSec <= startSec + 0.15) {
      return NextResponse.json(
        { error: 'Instrumental OUT must be at least 0.15s after Instrumental IN.' },
        { status: 400 }
      );
    }

    const { draft: updated } = pipelineDraftStorage.mutateDraftSync(draftId, (latest) => {
      pushUndoSnapshotOnDraft(
        latest,
        `Mark Instrumental Region [${formatVocalOnsetClock(startSec)}–${formatVocalOnsetClock(endSec)}]`
      );
      const base =
        latest.vocalOnsetConfig ||
        latest.masterTimeline?.vocalOnsetConfig ||
        buildInstrumentalMapFromTimeline({
          lines: latest.masterTimeline?.lines || [],
          durationSeconds: maxDuration,
        });
      const newIv = {
        id: `inst_admin_${crypto.randomBytes(3).toString('hex')}`,
        kind,
        startSeconds: startSec,
        endSeconds: maxDuration > 0 ? Math.min(maxDuration, endSec) : endSec,
        source: 'admin_override' as const,
        label:
          String(body?.label || '').trim() ||
          `${kind === 'bridge' ? 'Instrumental bridge' : kind === 'ending' ? 'Instrumental ending' : 'Vocal pause'} (${(
            endSec - startSec
          ).toFixed(2)}s)`,
      };
      const nextIntervals = [...(base.instrumentalIntervals || []), newIv].sort(
        (a, b) => a.startSeconds - b.startSeconds
      );
      const nextCfg: VocalOnsetAndInstrumentalConfig = {
        ...base,
        instrumentalIntervals: nextIntervals,
        updatedAt: new Date().toISOString(),
        updatedBy: actor,
      };
      latest.vocalOnsetConfig = nextCfg;
      if (latest.masterTimeline) {
        latest.masterTimeline.vocalOnsetConfig = nextCfg;
      }
      markBurnedLyricMastersStale(latest);
    });

    const { structural } = finalizeAndReexportIfValid(draftId, updated);
    return NextResponse.json({
      success: true,
      vocalOnsetConfig: updated.vocalOnsetConfig,
      history: summarizeHistoryState(updated),
      structuralIntegrity: structural,
      draft: updated,
    });
  }

  // 6. Remove Instrumental Region Override
  if (action === 'remove_instrumental_interval') {
    const intervalId = String(body?.intervalId || '');
    const { draft: updated } = pipelineDraftStorage.mutateDraftSync(draftId, (latest) => {
      pushUndoSnapshotOnDraft(latest, 'Remove Instrumental Region');
      const base = latest.vocalOnsetConfig || latest.masterTimeline?.vocalOnsetConfig;
      if (!base) return;
      const nextCfg: VocalOnsetAndInstrumentalConfig = {
        ...base,
        instrumentalIntervals: (base.instrumentalIntervals || []).filter(
          (iv) => iv.id !== intervalId
        ),
        updatedAt: new Date().toISOString(),
        updatedBy: actor,
      };
      latest.vocalOnsetConfig = nextCfg;
      if (latest.masterTimeline) {
        latest.masterTimeline.vocalOnsetConfig = nextCfg;
      }
      markBurnedLyricMastersStale(latest);
    });
    const { structural } = finalizeAndReexportIfValid(draftId, updated);
    return NextResponse.json({
      success: true,
      vocalOnsetConfig: updated.vocalOnsetConfig,
      history: summarizeHistoryState(updated),
      structuralIntegrity: structural,
      draft: updated,
    });
  }

  // 7. Set Lyric Line Start / End (`Set Lyric Line Start from Playhead` / `Set Lyric Line End from Playhead`)
  if (action === 'set_line_timing') {
    if (!draft.masterTimeline) {
      return NextResponse.json({ error: 'Master timeline is not available yet.' }, { status: 422 });
    }
    const lineIndex = Number(body?.lineIndex);
    if (!Number.isInteger(lineIndex) || lineIndex < 0 || !draft.masterTimeline.lines[lineIndex]) {
      return NextResponse.json({ error: 'Select a valid lyric line.' }, { status: 400 });
    }
    const startSec =
      body?.startSeconds !== undefined ? parseVocalOnsetInput(body.startSeconds) : undefined;
    const endSec =
      body?.endSeconds !== undefined ? parseVocalOnsetInput(body.endSeconds) : undefined;
    if (startSec === null || endSec === null) {
      return NextResponse.json(
        { error: 'Enter valid timestamp(s) in decimal seconds or MM:SS.ss.' },
        { status: 400 }
      );
    }

    const nextTimeline = applyManualLineTimingToTimeline(draft.masterTimeline, lineIndex, {
      startSeconds: startSec,
      endSeconds: endSec,
      lockLine: body?.lockLine !== false,
    });

    const { draft: updated } = await pipelineDraftStorage.updateDraftAtomically(draftId, (latest) => {
      pushUndoSnapshotOnDraft(latest, `Edit Line #${lineIndex + 1} Timing`);
      latest.masterTimeline = nextTimeline;
      markBurnedLyricMastersStale(latest);
    });

    const { structural } = finalizeAndReexportIfValid(draftId, updated);
    return NextResponse.json({
      success: true,
      line: updated.masterTimeline?.lines[lineIndex],
      history: summarizeHistoryState(updated),
      structuralIntegrity: structural,
      draft: updated,
    });
  }

  // 8. Set Individual Word Timing (`Set Individual Word Timing` — exact golden Roman Urdu highlighting!)
  if (action === 'set_word_timing') {
    if (!draft.masterTimeline) {
      return NextResponse.json({ error: 'Master timeline is not available yet.' }, { status: 422 });
    }
    const lineIndex = Number(body?.lineIndex);
    const wordIndex = Number(body?.wordIndex);
    if (
      !Number.isInteger(lineIndex) ||
      !Number.isInteger(wordIndex) ||
      !draft.masterTimeline.lines[lineIndex]?.words?.[wordIndex]
    ) {
      return NextResponse.json({ error: 'Select a valid lyric line and word.' }, { status: 400 });
    }

    const startSec =
      body?.startSeconds !== undefined ? parseVocalOnsetInput(body.startSeconds) : undefined;
    const endSec =
      body?.endSeconds !== undefined ? parseVocalOnsetInput(body.endSeconds) : undefined;
    if (startSec === null || endSec === null) {
      return NextResponse.json(
        { error: 'Enter valid word timestamp(s) in decimal seconds or MM:SS.ss.' },
        { status: 400 }
      );
    }

    const nextTimeline = applyManualWordTimingToTimeline(
      draft.masterTimeline,
      lineIndex,
      wordIndex,
      {
        startSeconds: startSec,
        endSeconds: endSec,
        lockWord: body?.lockWord !== false,
      }
    );

    const { draft: updated } = await pipelineDraftStorage.updateDraftAtomically(draftId, (latest) => {
      pushUndoSnapshotOnDraft(
        latest,
        `Edit Line #${lineIndex + 1} Word #${wordIndex + 1} Timing`
      );
      latest.masterTimeline = nextTimeline;
      markBurnedLyricMastersStale(latest);
    });

    const { structural } = finalizeAndReexportIfValid(draftId, updated);
    return NextResponse.json({
      success: true,
      line: updated.masterTimeline?.lines[lineIndex],
      history: summarizeHistoryState(updated),
      structuralIntegrity: structural,
      draft: updated,
    });
  }

  // 9. Lock / Unlock Verified Lyric Line Timing (`Lock Manually Verified Timing`)
  if (action === 'toggle_line_lock' || action === 'bulk_lock_lines') {
    if (!draft.masterTimeline) {
      return NextResponse.json({ error: 'Master timeline is not available yet.' }, { status: 422 });
    }
    const indices: number[] =
      action === 'bulk_lock_lines' && Array.isArray(body?.lineIndices)
        ? body.lineIndices.map((n: any) => Number(n)).filter((n: number) => Number.isInteger(n))
        : [Number(body?.lineIndex)];
    const locked = body?.locked !== false;

    const { draft: updated } = pipelineDraftStorage.mutateDraftSync(draftId, (latest) => {
      if (!latest.masterTimeline) return;
      const now = new Date().toISOString();
      for (const idx of indices) {
        const line = latest.masterTimeline.lines[idx];
        if (!line) continue;
        line.manualTimingLocked = locked;
        line.manualTimingUpdatedAt = locked ? now : undefined;
        if (locked) {
          line.needsRevalidationAfterAudioEdit = false;
        } else if (Array.isArray(line.words)) {
          line.words = line.words.map((w) => ({ ...w, manualTimingLocked: false }));
        }
      }
    });

    return NextResponse.json({
      success: true,
      locked,
      lineIndices: indices,
      history: summarizeHistoryState(updated),
      draft: updated,
    });
  }

  // 10. Shift Selected Lyrics or Shift All Lyrics
  if (action === 'shift_lyrics') {
    if (!draft.masterTimeline) {
      return NextResponse.json({ error: 'Master timeline is not available yet.' }, { status: 422 });
    }
    const delta = parseVocalOnsetInput(body?.deltaSeconds ?? body?.offsetInput, {
      allowNegative: true,
    });
    if (delta === null || Math.abs(delta) < 0.005) {
      return NextResponse.json(
        { error: 'Enter a non-zero shift offset (e.g. +0.35, -0.50, or -00:01.20).' },
        { status: 400 }
      );
    }
    const scope = body?.scope === 'all' ? 'all' : 'selected';
    const selectedLineIndices: number[] = Array.isArray(body?.selectedLineIndices)
      ? body.selectedLineIndices.map((n: any) => Number(n)).filter((n: number) => Number.isInteger(n))
      : [];
    if (scope === 'selected' && selectedLineIndices.length === 0) {
      return NextResponse.json({ error: 'Select one or more lyric lines to shift.' }, { status: 400 });
    }

    const shifted = applyLyricOffsetShiftToTimeline(draft.masterTimeline, delta, {
      scope,
      selectedLineIndices,
      includeLocked: body?.includeLocked === true,
    });

    const { draft: updated } = await pipelineDraftStorage.updateDraftAtomically(draftId, (latest) => {
      pushUndoSnapshotOnDraft(
        latest,
        `${scope === 'all' ? 'Shift All Lyrics' : `Shift ${selectedLineIndices.length} Selected Lyrics`} (${
          delta >= 0 ? '+' : ''
        }${delta.toFixed(2)}s)`
      );
      latest.masterTimeline = shifted.timeline;
      markBurnedLyricMastersStale(latest);
    });

    const { structural } = finalizeAndReexportIfValid(draftId, updated);
    return NextResponse.json({
      success: true,
      shiftedCount: shifted.shiftedCount,
      skippedLockedCount: shifted.skippedLockedCount,
      history: summarizeHistoryState(updated),
      structuralIntegrity: structural,
      draft: updated,
    });
  }

  // 11. Re-Sync Unlocked Lyrics Only (Preserves all locked manual overrides 100%!)
  if (action === 'resync_unlocked_only') {
    if (!draft.masterAudio) {
      return NextResponse.json({ error: 'Master Audio is required before re-syncing.' }, { status: 422 });
    }
    pipelineDraftStorage.mutateDraftSync(draftId, (latest) => {
      pushUndoSnapshotOnDraft(latest, 'Before Re-Sync Unlocked Lyrics Only');
    });
    try {
      const res = await runAutoAlignForDraft(draftId, {
        forceRealign: true,
        unlockedOnly: true,
      });
      const updated = pipelineDraftStorage.getDraft(draftId)!;
      return NextResponse.json({
        success: true,
        alignment: res,
        history: summarizeHistoryState(updated),
        structuralIntegrity: validateTimestampStructuralIntegrity(updated),
        draft: updated,
      });
    } catch (err: any) {
      const updated = pipelineDraftStorage.getDraft(draftId)!;
      return NextResponse.json(
        {
          error: err?.message || 'Re-sync stopped at quality gate; your locked timings remain safe.',
          code: err?.code,
          history: summarizeHistoryState(updated),
          structuralIntegrity: validateTimestampStructuralIntegrity(updated),
          draft: updated,
        },
        { status: err?.status || 422 }
      );
    }
  }

  // 12. Undo / Redo / Restore Original Timing
  if (action === 'undo_timing' || action === 'redo_timing' || action === 'restore_original_timing') {
    if (!draft.masterTimeline || !draft.timingHistory) {
      return NextResponse.json(
        { error: 'No timing history is available to restore on this master revision.' },
        { status: 422 }
      );
    }

    let restoredLabel = '';
    const { draft: updated } = await pipelineDraftStorage.updateDraftAtomically(draftId, (latest) => {
      const h = latest.timingHistory;
      if (!h || !latest.masterTimeline) return;

      if (action === 'undo_timing') {
        const target = h.undoStack.pop();
        if (!target) throw new Error('Nothing to undo.');
        h.redoStack.push(makeTimingSnapshot(latest, `Redo after ${target.label}`));
        latest.masterTimeline.lines = structuredClone(target.lines);
        latest.masterTimeline.words = target.lines
          .filter((l) => !l.isProductionDirection)
          .flatMap((l) => l.words || []);
        if (target.vocalOnsetConfig) {
          latest.vocalOnsetConfig = structuredClone(target.vocalOnsetConfig);
          latest.masterTimeline.vocalOnsetConfig = structuredClone(target.vocalOnsetConfig);
        }
        restoredLabel = target.label;
      } else if (action === 'redo_timing') {
        const target = h.redoStack.pop();
        if (!target) throw new Error('Nothing to redo.');
        h.undoStack.push(makeTimingSnapshot(latest, `Undo ${target.label}`));
        latest.masterTimeline.lines = structuredClone(target.lines);
        latest.masterTimeline.words = target.lines
          .filter((l) => !l.isProductionDirection)
          .flatMap((l) => l.words || []);
        if (target.vocalOnsetConfig) {
          latest.vocalOnsetConfig = structuredClone(target.vocalOnsetConfig);
          latest.masterTimeline.vocalOnsetConfig = structuredClone(target.vocalOnsetConfig);
        }
        restoredLabel = target.label;
      } else {
        const base = h.originalBaseline;
        if (!base) throw new Error('No original synchronization baseline stored yet.');
        h.undoStack.push(makeTimingSnapshot(latest, 'Before Restore Original Timing'));
        h.redoStack = [];
        latest.masterTimeline.lines = structuredClone(base.lines);
        latest.masterTimeline.words = base.lines
          .filter((l) => !l.isProductionDirection)
          .flatMap((l) => l.words || []);
        if (base.vocalOnsetConfig) {
          latest.vocalOnsetConfig = structuredClone(base.vocalOnsetConfig);
          latest.masterTimeline.vocalOnsetConfig = structuredClone(base.vocalOnsetConfig);
        }
        restoredLabel = base.label;
      }
      markBurnedLyricMastersStale(latest);
    });

    const { structural } = finalizeAndReexportIfValid(draftId, updated);
    return NextResponse.json({
      success: true,
      restoredLabel,
      vocalOnsetConfig: updated.vocalOnsetConfig,
      history: summarizeHistoryState(updated),
      structuralIntegrity: structural,
      draft: updated,
    });
  }

  // 13. Lock or Unlock Entire Approved Recording, Specific Section, Source Recording Part, or Line Range (SC04)
  if (action === 'lock_scope') {
    if (!draft.masterTimeline) {
      return NextResponse.json({ error: 'Master timeline is not available yet.' }, { status: 422 });
    }
    const locked = body?.locked !== false;
    const scope = String(body?.scope || 'entire_recording'); // 'entire_recording' | 'section' | 'source_variant' | 'line_range'
    const sectionName = body?.sectionName ? String(body.sectionName).trim() : '';
    const sourceVariantId = body?.sourceVariantId ? String(body.sourceVariantId).trim() : '';
    const fromVocalIndex = Number(body?.fromVocalIndex || 1);
    const toVocalIndex = Number(body?.toVocalIndex || 999999);
    const now = new Date().toISOString();

    let affectedCount = 0;
    const { draft: updated } = await pipelineDraftStorage.updateDraftAtomically(draftId, (latest) => {
      if (!latest.masterTimeline) return;
      pushUndoSnapshotOnDraft(
        latest,
        `${locked ? 'Lock' : 'Unlock'} ${scope === 'entire_recording' ? 'Entire Recording' : scope}`
      );
      for (let i = 0; i < latest.masterTimeline.lines.length; i++) {
        const line = latest.masterTimeline.lines[i];
        if (!line || line.isProductionDirection) continue;
        const vIdx = line.vocalIndex || i + 1;
        const matches =
          scope === 'entire_recording' ||
          (scope === 'section' && sectionName && String(line.section || '').trim() === sectionName) ||
          (scope === 'source_variant' && sourceVariantId && line.sourceVariantId === sourceVariantId) ||
          (scope === 'line_range' && vIdx >= fromVocalIndex && vIdx <= toVocalIndex);
        if (!matches) continue;

        line.manualTimingLocked = locked;
        line.manualTimingUpdatedAt = locked ? now : undefined;
        if (Array.isArray(line.words)) {
          line.words = line.words.map((w) => ({ ...w, manualTimingLocked: locked }));
        }
        affectedCount++;
      }
      if (locked) {
        anchorTimelineToSourceVariants(latest, { autoLockVerifiedLines: false });
      }
    });

    return NextResponse.json({
      success: true,
      locked,
      scope,
      affectedCount,
      history: summarizeHistoryState(updated),
      draft: updated,
    });
  }

  // 14. Synchronize Newly Added Extension Only or Selected Region Only (SC01 BUG-01, SC04, SC13)
  if (action === 'sync_extension_only' || action === 'sync_selected_region') {
    if (!draft.masterAudio) {
      return NextResponse.json({ error: 'Master Audio is required before synchronizing.' }, { status: 422 });
    }
    pipelineDraftStorage.mutateDraftSync(draftId, (latest) => {
      pushUndoSnapshotOnDraft(
        latest,
        action === 'sync_extension_only' ? 'Before Extension-Only Sync' : 'Before Selected-Region Sync'
      );
    });
    try {
      const res = await runRegionOrExtensionSyncForDraft(draftId, {
        mode: action === 'sync_extension_only' ? 'extension_only' : 'selected_region',
        extensionLyricsText: body?.extensionLyricsText ? String(body.extensionLyricsText) : undefined,
        selectedLineIndices: Array.isArray(body?.selectedLineIndices)
          ? body.selectedLineIndices.map((n: any) => Number(n))
          : undefined,
        regionStartSeconds:
          typeof body?.regionStartSeconds === 'number' ? body.regionStartSeconds : undefined,
        regionEndSeconds:
          typeof body?.regionEndSeconds === 'number' ? body.regionEndSeconds : undefined,
        model: body?.model ? String(body.model) : undefined,
      });
      const updated = pipelineDraftStorage.getDraft(draftId)!;
      return NextResponse.json({
        success: true,
        ...res,
        history: summarizeHistoryState(updated),
        structuralIntegrity: validateTimestampStructuralIntegrity(updated),
        draft: updated,
      });
    } catch (err: any) {
      const updated = pipelineDraftStorage.getDraft(draftId)!;
      return NextResponse.json(
        {
          error: err?.message || 'Selective synchronization failed; existing locked timings remain intact.',
          code: err?.code,
          history: summarizeHistoryState(updated),
          structuralIntegrity: validateTimestampStructuralIntegrity(updated),
          draft: updated,
        },
        { status: err?.status || 422 }
      );
    }
  }

  return NextResponse.json({ error: `Unsupported action: ${action}` }, { status: 400 });
}
