import { NextRequest, NextResponse } from 'next/server';
import fs from 'node:fs';
import path from 'node:path';
import { requireAdmin } from '@/server/middleware/authenticate';
import {
  pipelineDraftStorage,
  isValidDraftId,
  getBaseDataDir,
  getDraftDir,
  computeFileSha256,
  DraftConcurrencyConflictError,
} from '@/server/storage/pipeline-draft-storage';
import { applyDefaultVideoParts } from '@/server/services/default-video-parts';
import { generateMultilingualPackage } from '@/server/services/multilingual-pipeline';
import { validateDraftVocalSynchronization } from '@/lib/hybrid-studio-integrity';
import { computeDiskBackedIntegritySummary } from '@/server/services/hybrid-studio-disk-verifier';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ draftId: string }> }
) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { draftId } = await params;
    if (!isValidDraftId(draftId)) {
      return NextResponse.json(
        { error: `Invalid draft ID format: "${draftId}"`, code: 'INVALID_DRAFT_ID', draftId },
        { status: 400 }
      );
    }

    const baseDataDir = getBaseDataDir();
    if (!fs.existsSync(baseDataDir)) {
      return NextResponse.json(
        { error: 'Draft storage directory unavailable', code: 'DRAFT_STORAGE_UNAVAILABLE' },
        { status: 500 }
      );
    }

    let draft = pipelineDraftStorage.getDraft(draftId);
    if (!draft) {
      return NextResponse.json(
        { error: `Pipeline draft not found: ${draftId}`, code: 'DRAFT_NOT_FOUND', draftId },
        { status: 404 }
      );
    }
    // Fresh drafts automatically receive the shared Canva Part B background / verified Part C promo.
    let dirty = applyDefaultVideoParts(draft);

    // State consistency self-healing:
    // 1. If masterTimeline exists with 0 lines while canonicalLyrics has text, populate initial vocal lines
    if (
      draft.masterTimeline &&
      (!draft.masterTimeline.lines || draft.masterTimeline.lines.length === 0) &&
      draft.canonicalLyrics?.text?.trim()
    ) {
      const seeded = generateMultilingualPackage(
        draft.masterTimeline,
        draft.canonicalLyrics.text,
        draft.primaryLanguage,
        (draft as any).multilingualCache
      );
      if (seeded.lines.length > 0) {
        draft.masterTimeline.lines = seeded.lines.map((pl, idx) => ({
          lineIndex: idx,
          vocalIndex: pl.vocalIndex || idx + 1,
          segmentId: 'seg_vocal',
          sourceVariantId: draft.activeVariantId || 'primary',
          sourceLineIndex: pl.lineIndex,
          startSeconds: pl.startSeconds,
          endSeconds: pl.endSeconds,
          text: pl.originalText,
          speaker: pl.speaker,
          section: pl.section,
          confidence: 0,
          urduNastaliq: pl.urduNastaliq,
          englishTranslation: pl.englishTranslation,
          romanUrdu: pl.romanUrdu,
          devanagariUrdu: pl.devanagariUrdu,
          isProductionDirection: false,
          words: [],
        }));
        dirty = true;
      }
    }

    // 2. Authoritative Critical 02 word-level timestamp & 4-language synchronization check
    const syncCheck = validateDraftVocalSynchronization(draft);
    const hasAlignedWords = syncCheck.wordSyncComplete;
    if (!hasAlignedWords && draft.downstreamStatus?.timestampsValid) {
      draft.downstreamStatus.timestampsValid = false;
      dirty = true;
    }

    // 3. Reconcile on-disk rendered 1080p video masters if formats registry was cleared
    const videoDir = path.join(getDraftDir(draftId), 'video');
    if (fs.existsSync(videoDir) && draft.video) {
      draft.video.formats = draft.video.formats || {};
      const rev = draft.currentRevision || 1;
      const specs = [
        { key: 'lyric_master_landscape', legacy: 'lyric_master', fmt: 'lyric_master', ori: 'landscape', w: 1920, h: 1080 },
        { key: 'clean_cinematic_landscape', legacy: 'clean_cinematic', fmt: 'clean_cinematic', ori: 'landscape', w: 1920, h: 1080 },
        { key: 'lyric_master_portrait', legacy: null, fmt: 'lyric_master', ori: 'portrait', w: 1080, h: 1920 },
        { key: 'clean_cinematic_portrait', legacy: null, fmt: 'clean_cinematic', ori: 'portrait', w: 1080, h: 1920 },
      ] as const;
      const partASec = Number(draft.video.partA?.durationSeconds || 5);
      const partBSec = Number(draft.masterAudio?.durationSeconds || 0);
      const partCSec = draft.video.partC?.enabled ? Number(draft.video.partC?.durationSeconds || 608) : 0;

      for (const s of specs) {
        const existingFmt: any = draft.video.formats[s.key];
        const expectedFile = path.join(videoDir, `video_${s.fmt}_${s.ori}_rev${rev}.mp4`);
        if (existingFmt?.outputPath && !fs.existsSync(existingFmt.outputPath)) {
          delete draft.video.formats[s.key];
          if (s.legacy) delete draft.video.formats[s.legacy];
          dirty = true;
        } else if (!existingFmt?.outputPath && fs.existsSync(expectedFile) && fs.statSync(expectedFile).size > 100_000) {
          const stat = fs.statSync(expectedFile);
          const restored: any = {
            format: s.key,
            outputPath: expectedFile,
            sha256: computeFileSha256(expectedFile),
            durationSeconds: partASec + partBSec + partCSec,
            hasBurnedSubtitles: s.fmt === 'lyric_master',
            partASeconds: partASec,
            partBSeconds: partBSec,
            partCSeconds: partCSec,
            width: s.w,
            height: s.h,
            verified: true,
            renderedAt: stat.mtime.toISOString(),
            subtitlesStale: s.fmt === 'lyric_master' && !hasAlignedWords,
          };
          draft.video.formats[s.key] = restored;
          if (s.legacy) draft.video.formats[s.legacy] = restored;
          draft.video.status = 'RENDERED';
          dirty = true;
        }
      }
    }

    if (dirty) {
      pipelineDraftStorage.saveDraft(draft);
    }
    const responseDraft = {
      ...draft,
      integritySummary: computeDiskBackedIntegritySummary(draft),
    };
    return NextResponse.json(
      { draft: responseDraft },
      {
        headers: {
          'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
          Pragma: 'no-cache',
          Expires: '0',
        },
      }
    );
  } catch (err: any) {
    return NextResponse.json({ error: err.message, code: 'DRAFT_STORAGE_UNAVAILABLE' }, { status: 500 });
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ draftId: string }> }
) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { draftId } = await params;
    if (!isValidDraftId(draftId)) {
      return NextResponse.json(
        { error: `Invalid draft ID format: "${draftId}"`, code: 'INVALID_DRAFT_ID', draftId },
        { status: 400 }
      );
    }

    const draft = pipelineDraftStorage.getDraft(draftId);
    if (!draft) {
      return NextResponse.json(
        { error: `Pipeline draft not found: ${draftId}`, code: 'DRAFT_NOT_FOUND', draftId },
        { status: 404 }
      );
    }

    const body = await request.json();
    const expectedStorageRevision =
      typeof body.expectedStorageRevision === 'number' ? body.expectedStorageRevision : undefined;

    let patchError: { error: string; code: string; status: number } | null = null;
    const { draft: updatedDraft } = pipelineDraftStorage.mutateDraftSync(
      draftId,
      (latest) => {
        const isPublished =
          (latest as any).publishingTx?.status === 'VISIBILITY_UNVEILED' ||
          latest.downstreamStatus?.approvalStatus === 'published';
        if (isPublished && (body.title || body.slug)) {
          patchError = {
            error: 'Canonical title and slug are frozen after publication.',
            code: 'CANONICAL_TITLE_FROZEN',
            status: 409,
          };
          return;
        }

        if (body.approvalStatus === 'approved_for_publishing') {
          const syncCheck = validateDraftVocalSynchronization(latest);
          if (!syncCheck.wordSyncComplete || !syncCheck.shaMatchesAudio) {
            patchError = {
              error: `Cannot approve a lyric video with incomplete caption alignment: ${syncCheck.reason || 'every vocal line requires verified word timestamps.'}`,
              code: 'CAPTION_ALIGNMENT_MISSING',
              status: 422,
            };
            return;
          }
        }

        if (body.title) latest.title = String(body.title).trim();
        if (body.slug) {
          const cleanSlug = String(body.slug)
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '');
          if (cleanSlug) latest.slug = cleanSlug;
        }
        if (body.canonicalLyrics) {
          latest.canonicalLyrics = {
            ...latest.canonicalLyrics,
            ...body.canonicalLyrics,
          };
          latest.canonicalLyricsReconciled = true;
          latest.canonicalLyricsReconciledAt = new Date().toISOString();
          if (latest.alignmentStatus?.qualityGates && typeof latest.canonicalLyrics.text === 'string') {
            const newVocalLineCount = latest.canonicalLyrics.text
              .split(/\r?\n/)
              .map((l) => l.trim())
              .filter(
                (t) =>
                  Boolean(t) &&
                  !t.startsWith('#') &&
                  !/^\[.*\]$/.test(t) &&
                  !/^\*\*\[(.*)\]\*\*$/.test(t) &&
                  !/^\*\*(.*):\*\*$/.test(t)
              ).length;
            latest.alignmentStatus.qualityGates.expectedLineCount = newVocalLineCount;
          }
        }
        if (body.activeVariantId && latest.variants[body.activeVariantId]) {
          latest.activeVariantId = body.activeVariantId;
        }
        if (body.approvalStatus) {
          latest.downstreamStatus.approvalStatus = body.approvalStatus;
          if (body.approvalStatus === 'approved_for_publishing') {
            latest.canonicalLyrics.status = 'APPROVED';
            latest.canonicalLyrics.approvedAt = new Date().toISOString();
            latest.canonicalLyrics.approvedBy = (auth as any)?.email || (auth as any)?.id || 'admin';
          }
        }
      },
      { expectedStorageRevision }
    );

    if (patchError) {
      const pe = patchError as { error: string; code: string; status: number };
      return NextResponse.json({ error: pe.error, code: pe.code }, { status: pe.status });
    }

    const responseDraft = {
      ...updatedDraft,
      integritySummary: computeDiskBackedIntegritySummary(updatedDraft),
    };
    return NextResponse.json({ draft: responseDraft });
  } catch (err: any) {
    if (err instanceof DraftConcurrencyConflictError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    }
    return NextResponse.json({ error: err.message, code: 'DRAFT_STORAGE_UNAVAILABLE' }, { status: 500 });
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ draftId: string }> }
) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { draftId } = await params;
    if (!isValidDraftId(draftId)) {
      return NextResponse.json(
        { error: `Invalid draft ID format: "${draftId}"`, code: 'INVALID_DRAFT_ID', draftId },
        { status: 400 }
      );
    }

    if (request.headers.get('x-confirm-draft-deletion') !== draftId) return NextResponse.json({ error: 'Explicit draft deletion confirmation required.', code: 'CONFIRMATION_REQUIRED' }, { status: 409 });
    const deleted = pipelineDraftStorage.deleteDraft(draftId);
    if (!deleted) {
      return NextResponse.json(
        { error: `Pipeline draft not found: ${draftId}`, code: 'DRAFT_NOT_FOUND', draftId },
        { status: 404 }
      );
    }
    return NextResponse.json({ success: true, deletedDraftId: draftId });
  } catch (err: any) {
    return NextResponse.json({ error: err.message, code: 'DRAFT_STORAGE_UNAVAILABLE' }, { status: 500 });
  }
}
