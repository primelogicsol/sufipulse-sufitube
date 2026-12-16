import { NextRequest, NextResponse } from 'next/server';
import crypto from 'node:crypto';
import path from 'node:path';
import { requireAdmin } from '@/server/middleware/authenticate';
import {
  DraftConcurrencyConflictError,
  getDraftDir,
  pipelineDraftStorage,
} from '@/server/storage/pipeline-draft-storage';
import { generateMultilingualPackage } from '@/server/services/multilingual-pipeline';
import {
  hydrateDraftMultilingualLines,
  recordManualMultilingualEdits,
} from '@/server/services/auto-translation-service';
import { anchorTimelineToSourceVariants } from '@/server/services/authoritative-master-service';
import { sanitizeLyricLine } from '@/lib/transliteration';
import { exportAllSubtitles } from '@/server/services/subtitle-generator';
import {
  parseCanonicalPoemDocument,
  alignVocalPhrasesToTimeline,
} from '@/server/services/lyric-parser';
import { validateDraftVocalSynchronization } from '@/lib/hybrid-studio-integrity';

export const dynamic = 'force-dynamic';

function didLineTimestampsChange(prevLine: any, nextLine: any): boolean {
  if (!prevLine) return true;
  if (Math.abs(Number(prevLine.startSeconds || 0) - Number(nextLine.startSeconds || 0)) >= 0.009) return true;
  if (Math.abs(Number(prevLine.endSeconds || 0) - Number(nextLine.endSeconds || 0)) >= 0.009) return true;
  const pw = Array.isArray(prevLine.words) ? prevLine.words : [];
  const nw = Array.isArray(nextLine.words) ? nextLine.words : [];
  if (pw.length !== nw.length) return true;
  for (let i = 0; i < pw.length; i++) {
    if (Math.abs(Number(pw[i].startSeconds || 0) - Number(nw[i].startSeconds || 0)) >= 0.009) return true;
    if (Math.abs(Number(pw[i].endSeconds || 0) - Number(nw[i].endSeconds || 0)) >= 0.009) return true;
  }
  return false;
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ draftId: string }> }
) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { draftId } = await params;
    const draft = pipelineDraftStorage.getDraft(draftId);
    if (!draft) return NextResponse.json({ error: 'Draft not found' }, { status: 404 });

    if (!draft.masterTimeline) {
      return NextResponse.json(
        { error: 'Master audio must be rendered before accessing timeline' },
        { status: 400 }
      );
    }

    return NextResponse.json({
      success: true,
      storageRevision: draft.storageRevision,
      masterTimeline: draft.masterTimeline,
      masterAudio: draft.masterAudio,
      canonicalLyrics: draft.canonicalLyrics,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ draftId: string }> }
) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { draftId } = await params;
    const draft = pipelineDraftStorage.getDraft(draftId);
    if (!draft) return NextResponse.json({ error: 'Draft not found' }, { status: 404 });

    if (!draft.masterTimeline) {
      return NextResponse.json(
        { error: 'Master audio must be rendered before updating timeline' },
        { status: 400 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const action = String(body.action || 'save_lines');
    const expectedStorageRevision =
      typeof body.expectedStorageRevision === 'number' ? body.expectedStorageRevision : undefined;

    if (
      expectedStorageRevision !== undefined &&
      typeof draft.storageRevision === 'number' &&
      draft.storageRevision !== expectedStorageRevision
    ) {
      return NextResponse.json(
        {
          error: `Timeline save rejected due to concurrent edit (expected storageRevision=${expectedStorageRevision}, found ${draft.storageRevision}). Reload latest draft state.`,
          code: 'CONCURRENT_DRAFT_EDIT',
          currentStorageRevision: draft.storageRevision,
        },
        { status: 409 }
      );
    }

    const masterDuration =
      draft.masterTimeline.durationSeconds || draft.masterAudio?.durationSeconds || 285.2;

    if (action === 'save_lines') {
      const incomingLines = Array.isArray(body.lines) ? body.lines : [];
      if (incomingLines.length === 0) {
        return NextResponse.json({ error: 'No lines provided' }, { status: 400 });
      }

      if (body.audioAlignmentReviewed !== true) {
        return NextResponse.json(
          {
            error:
              'Review the actual recording against every lyric cue and confirm audioAlignmentReviewed before saving synchronized captions.',
            code: 'AUDIO_REVIEW_REQUIRED',
          },
          { status: 422 }
        );
      }

      const prevLines = draft.masterTimeline.lines || [];
      const nowIso = new Date().toISOString();

      // Auto-clamp word timestamps to parent line boundaries so millisecond jitter never rejects a valid cue
      incomingLines.forEach((l: any) => {
        const lStart = Number(l.startSeconds) || 0;
        const lEnd = Number(l.endSeconds) || lStart + 1.5;
        if (Array.isArray(l.words)) {
          l.words.forEach((w: any) => {
            let wStart = Number.isFinite(Number(w.startSeconds)) ? Number(w.startSeconds) : lStart;
            let wEnd = Number.isFinite(Number(w.endSeconds)) ? Number(w.endSeconds) : lEnd;
            if (wStart < lStart) wStart = lStart;
            if (wEnd > lEnd) wEnd = lEnd;
            if (wEnd <= wStart) wEnd = Math.min(lEnd, Number((wStart + 0.05).toFixed(2)));
            w.startSeconds = Number(wStart.toFixed(2));
            w.endSeconds = Number(wEnd.toFixed(2));
          });
        }
      });

      const invalid = incomingLines.find(
        (l: any) =>
          !Number.isFinite(Number(l.startSeconds)) ||
          !Number.isFinite(Number(l.endSeconds)) ||
          Number(l.startSeconds) < 0 ||
          Number(l.endSeconds) <= Number(l.startSeconds) ||
          Number(l.endSeconds) > masterDuration + 0.05 ||
          !String(l.text || '').trim() ||
          !Array.isArray(l.words) ||
          l.words.length === 0 ||
          l.words.some(
            (w: any) =>
              !Number.isFinite(Number(w.startSeconds)) ||
              !Number.isFinite(Number(w.endSeconds)) ||
              Number(w.startSeconds) < Number(l.startSeconds) - 0.05 ||
              Number(w.endSeconds) > Number(l.endSeconds) + 0.05 ||
              Number(w.endSeconds) <= Number(w.startSeconds) ||
              !String(w.text || '').trim()
          )
      );
      if (invalid) {
        return NextResponse.json(
          {
            error: `Reviewed lyric cue #${invalid.vocalIndex || invalid.lineIndex || ''} ("${String(
              invalid.text || ''
            ).slice(0, 30)}") requires valid timestamps within audio duration.`,
            code: 'INVALID_WORD_ALIGNMENT',
          },
          { status: 422 }
        );
      }

      let anyTimingChanged = false;
      const cleaned = incomingLines.map((l: any, idx: number) => {
        const start = Math.max(0, Number(l.startSeconds) || 0);
        const end = Math.min(masterDuration, Math.max(start + 0.1, Number(l.endSeconds) || start + 1.5));
        const lineStart = Number(start.toFixed(2));
        const lineEnd = Number(end.toFixed(2));

        const words = Array.isArray(l.words)
          ? l.words.map((w: any) => {
              let wStart = Math.max(lineStart, Number(w.startSeconds) || lineStart);
              let wEnd = Math.min(lineEnd, Number(w.endSeconds) || lineEnd);
              if (wEnd <= wStart) {
                wEnd = Math.min(lineEnd, Number((wStart + 0.05).toFixed(2)));
              }
              return {
                ...w,
                text: String(w.text || '').trim(),
                startSeconds: Number(wStart.toFixed(2)),
                endSeconds: Number(wEnd.toFixed(2)),
              };
            })
          : [];

        const prev = prevLines[idx];
        const lineTimingChanged = didLineTimestampsChange(prev, {
          startSeconds: lineStart,
          endSeconds: lineEnd,
          words,
        });
        if (lineTimingChanged) anyTimingChanged = true;

        // BUG-02 + SC04: Automatically lock any line whose timestamps were manually nudged/edited!
        const autoLocked =
          l.manualTimingLocked === true || (lineTimingChanged && body.preserveUnlocked !== true);

        return {
          lineIndex: idx,
          vocalIndex: l.vocalIndex || idx + 1,
          segmentId: l.segmentId || prev?.segmentId || 'seg_vocal',
          sourceVariantId: l.sourceVariantId || prev?.sourceVariantId || draft.activeVariantId || 'primary',
          sourceLineIndex: l.sourceLineIndex ?? prev?.sourceLineIndex ?? idx,
          startSeconds: lineStart,
          endSeconds: lineEnd,
          text: sanitizeLyricLine(l.text),
          speaker: l.speaker || 'शायर',
          section: l.section || 'आग़ाज़',
          alignmentMode: l.alignmentMode || (autoLocked ? 'manual' : undefined),
          confidence: Number.isFinite(Number(l.confidence)) ? Number(l.confidence) : 0,
          manualTimingLocked: autoLocked,
          manualTimingUpdatedAt: lineTimingChanged
            ? nowIso
            : l.manualTimingUpdatedAt || prev?.manualTimingUpdatedAt,
          urduNastaliq: sanitizeLyricLine(l.urduNastaliq) || undefined,
          englishTranslation: sanitizeLyricLine(l.englishTranslation) || undefined,
          romanUrdu: sanitizeLyricLine(l.romanUrdu) || undefined,
          devanagariUrdu: sanitizeLyricLine(l.devanagariUrdu) || undefined,
          isProductionDirection: false,
          words: autoLocked
            ? words.map((w: any) => ({
                ...w,
                manualTimingLocked: lineTimingChanged ? true : Boolean(w.manualTimingLocked),
              }))
            : words,
        };
      });

      let overlaps = 0;
      for (let i = 1; i < cleaned.length; i++) {
        if (cleaned[i].startSeconds < cleaned[i - 1].endSeconds) {
          overlaps++;
        }
      }
      if (overlaps > 0) {
        return NextResponse.json(
          { error: 'Overlapping lyric cues require correction before approval.', code: 'OVERLAPPING_CAPTIONS' },
          { status: 422 }
        );
      }

      const previousLinesSnapshot = structuredClone(prevLines);
      draft.masterTimeline.lines = cleaned;
      draft.masterTimeline.words = cleaned.flatMap((line: any) => line.words);
      draft.masterTimeline.stats = {
        lineCount: cleaned.length,
        wordCount: cleaned.reduce((acc: number, l: any) => acc + l.words.length, 0),
        overlapCount: overlaps,
        crossfadeBoundaryWarnings: 0,
      };

      recordManualMultilingualEdits(draft, cleaned);
      await hydrateDraftMultilingualLines(draft);

      const subDir = path.join(getDraftDir(draftId), 'subtitles');
      const pkg = generateMultilingualPackage(
        draft.masterTimeline,
        draft.canonicalLyrics.text,
        draft.primaryLanguage,
        (draft as any).multilingualCache
      );

      if (Array.isArray(draft.masterTimeline?.lines)) {
        pkg.lines.forEach((pl: any, i: number) => {
          const cue: any = draft.masterTimeline!.lines[i];
          if (!cue) return;
          if (!cue.urduNastaliq && pl.urduNastaliq) cue.urduNastaliq = pl.urduNastaliq;
          if (!cue.englishTranslation && pl.englishTranslation) cue.englishTranslation = pl.englishTranslation;
          if (!cue.romanUrdu && pl.romanUrdu) cue.romanUrdu = pl.romanUrdu;
          if (!cue.devanagariUrdu && pl.devanagariUrdu) cue.devanagariUrdu = pl.devanagariUrdu;
        });
      }

      const exported = exportAllSubtitles(pkg, subDir, { captionMode: (draft.video as any)?.captionMode });
      const syncCheck = validateDraftVocalSynchronization(draft);
      const updatedTimeline = draft.masterTimeline;
      const updatedCache = (draft as any).multilingualCache;

      const { draft: committed } = await pipelineDraftStorage.updateDraftAtomically(
        draftId,
        (latest) => {
          // Push Undo history when timestamps change
          if (anyTimingChanged) {
            const ledger = latest.timingHistory || {
              masterSha256: latest.masterAudio?.sha256,
              masterRevision: latest.currentRevision,
              undoStack: [],
              redoStack: [],
            };
            const snap = {
              id: `snap_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
              label: String(body.changeLabel || 'Manual lyric timing edit'),
              createdAt: nowIso,
              masterSha256: latest.masterAudio?.sha256,
              masterRevision: latest.currentRevision,
              vocalOnsetConfig: latest.vocalOnsetConfig
                ? structuredClone(latest.vocalOnsetConfig)
                : undefined,
              lines: previousLinesSnapshot,
            };
            if (!ledger.originalBaseline) ledger.originalBaseline = structuredClone(snap);
            ledger.undoStack = [...(ledger.undoStack || []).slice(-23), snap];
            ledger.redoStack = [];
            latest.timingHistory = ledger;
          }

          latest.masterTimeline = updatedTimeline;
          (latest as any).multilingualCache = {
            ...((latest as any).multilingualCache || {}),
            ...(updatedCache || {}),
          };

          if (anyTimingChanged) {
            anchorTimelineToSourceVariants(latest, { autoLockVerifiedLines: false });
          }

          // SC05 + SC09 Granular Downstream Invalidation:
          // - Translation-only edits NEVER invalidate `masterAudio`, `timestampsValid`, or `clean_cinematic_*` video masters!
          // - Only burned-in `lyric_master_*` videos become `subtitlesStale = true`.
          if (anyTimingChanged) {
            latest.downstreamStatus.timestampsValid = syncCheck.wordSyncComplete;
          }
          latest.downstreamStatus.subtitlesValid = Boolean(
            syncCheck.wordSyncComplete && exported.__validation?.passed
          );

          let hasLyricMaster = false;
          if (latest.video?.formats) {
            for (const [k, fmt] of Object.entries(latest.video.formats)) {
              if (k.startsWith('lyric_master') && fmt && typeof fmt === 'object') {
                (fmt as any).subtitlesStale = true;
                hasLyricMaster = true;
              }
            }
          }
          if (hasLyricMaster) {
            latest.downstreamStatus.videoValid = false;
          }
        },
        { expectedStorageRevision }
      );

      return NextResponse.json({
        success: true,
        timingChanged: anyTimingChanged,
        translationOnlyEdit: !anyTimingChanged,
        storageRevision: committed.storageRevision,
        masterTimeline: committed.masterTimeline,
        package: pkg,
        draft: committed,
      });
    }

    if (action === 'reset_alignment') {
      const backupVerified = validateDraftVocalSynchronization(draft).wordSyncComplete
        ? structuredClone(draft.masterTimeline)
        : undefined;

      const doc = parseCanonicalPoemDocument(draft.canonicalLyrics.text);
      const aligned = alignVocalPhrasesToTimeline(doc.vocalLines, masterDuration);

      draft.masterTimeline.lines = aligned.map((v, idx) => ({
        lineIndex: idx,
        vocalIndex: v.vocalIndex,
        segmentId: 'seg_vocal',
        sourceVariantId: draft.activeVariantId || 'primary',
        sourceLineIndex: v.lineIndex,
        startSeconds: v.startSeconds || 0,
        endSeconds: v.endSeconds || 0,
        text: v.text,
        speaker: v.speaker,
        section: v.section,
        confidence: v.confidence ?? 0,
        urduNastaliq: v.urduNastaliq,
        englishTranslation: v.englishTranslation,
        romanUrdu: v.romanUrdu,
        devanagariUrdu: v.devanagariUrdu,
        isProductionDirection: false,
        words: [],
      }));

      draft.masterTimeline.words = [];
      draft.masterTimeline.stats = {
        lineCount: draft.masterTimeline.lines.length,
        wordCount: 0,
        overlapCount: 0,
        crossfadeBoundaryWarnings: 0,
      };

      await hydrateDraftMultilingualLines(draft);

      const subDir = path.join(getDraftDir(draftId), 'subtitles');
      const pkg = generateMultilingualPackage(
        draft.masterTimeline,
        draft.canonicalLyrics.text,
        draft.primaryLanguage,
        (draft as any).multilingualCache
      );
      exportAllSubtitles(pkg, subDir, { captionMode: (draft.video as any)?.captionMode });

      const resetTimeline = draft.masterTimeline;
      const hydratedCache = (draft as any).multilingualCache;

      const { draft: committed } = await pipelineDraftStorage.updateDraftAtomically(
        draftId,
        (latest) => {
          if (backupVerified) {
            (latest as any).lastVerifiedMasterTimeline = backupVerified;
          }
          latest.masterTimeline = resetTimeline;
          (latest as any).multilingualCache = {
            ...((latest as any).multilingualCache || {}),
            ...(hydratedCache || {}),
          };
          latest.downstreamStatus.timestampsValid = false;
          latest.downstreamStatus.subtitlesValid = false;
          latest.downstreamStatus.videoValid = false;
          if (latest.video?.formats) {
            for (const [k, fmt] of Object.entries(latest.video.formats)) {
              if (k.startsWith('lyric_master') && fmt && typeof fmt === 'object') {
                (fmt as any).subtitlesStale = true;
              }
            }
          }
          latest.downstreamStatus.approvalStatus = 'assembly_pending_review';
        },
        { expectedStorageRevision }
      );

      return NextResponse.json({
        success: true,
        storageRevision: committed.storageRevision,
        warning:
          'Proportional lyric timing is an unverified preview, not synchronized captions. Review against actual audio before rendering.',
        masterTimeline: draft.masterTimeline,
        package: pkg,
        draft: committed,
      });
    }

    return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  } catch (err: any) {
    if (err instanceof DraftConcurrencyConflictError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    }
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
