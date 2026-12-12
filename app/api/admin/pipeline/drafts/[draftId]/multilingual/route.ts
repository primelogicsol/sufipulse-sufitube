import { NextRequest, NextResponse } from 'next/server';
import path from 'node:path';
import { requireAdmin } from '@/server/middleware/authenticate';
import { pipelineDraftStorage, getDraftDir } from '@/server/storage/pipeline-draft-storage';
import { generateMultilingualPackage } from '@/server/services/multilingual-pipeline';
import { hydrateDraftMultilingualLines } from '@/server/services/auto-translation-service';
import { exportAllSubtitles } from '@/server/services/subtitle-generator';
import { validateDraftVocalSynchronization } from '@/lib/hybrid-studio-integrity';

export const dynamic = 'force-dynamic';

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
      return NextResponse.json({
        error: 'Master audio must be rendered before generating multilingual translations',
      }, { status: 400 });
    }

    const pkg = generateMultilingualPackage(
      structuredClone(draft.masterTimeline),
      draft.canonicalLyrics.text,
      draft.primaryLanguage,
      (draft as any).multilingualCache
    );

    return NextResponse.json({ success: true, package: pkg });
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
      return NextResponse.json({
        error: 'Master audio must be rendered before generating multilingual translations',
      }, { status: 400 });
    }

    const body = await request.json().catch(() => ({}));
    const action = String(body.action || 'generate');

    if (action === 'generate') {
      // Ensure timeline has decomposed vocal lines if empty
      const seededPkg = generateMultilingualPackage(
        draft.masterTimeline,
        draft.canonicalLyrics.text,
        draft.primaryLanguage,
        (draft as any).multilingualCache
      );
      if (!draft.masterTimeline.lines?.length && seededPkg.lines.length) {
        draft.masterTimeline.lines = seededPkg.lines.map((pl, idx) => ({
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
          confidence: pl.confidence ?? 0,
          urduNastaliq: pl.urduNastaliq,
          englishTranslation: pl.englishTranslation,
          romanUrdu: pl.romanUrdu,
          devanagariUrdu: pl.devanagariUrdu,
          isProductionDirection: false,
          words: [],
        }));
      }

      const hydration = await hydrateDraftMultilingualLines(draft, {
        forceRefreshAuto: body.force !== false,
      });

      const pkg = generateMultilingualPackage(
        structuredClone(draft.masterTimeline),
        draft.canonicalLyrics.text,
        draft.primaryLanguage,
        (draft as any).multilingualCache
      );

      const syncCheck = validateDraftVocalSynchronization(draft);
      const hasVerifiedWords = Boolean(syncCheck.wordSyncComplete && syncCheck.shaMatchesAudio);

      if (hasVerifiedWords) {
        const subDir = path.join(getDraftDir(draftId), 'subtitles');
        exportAllSubtitles(pkg, subDir, { captionMode: (draft.video as any)?.captionMode });
      }

      const hydratedLines = draft.masterTimeline.lines;
      const hydratedCache = (draft as any).multilingualCache;
      await pipelineDraftStorage.updateDraftAtomically(draftId, (latest) => {
        if (latest.masterTimeline) {
          latest.masterTimeline.lines = hydratedLines;
        }
        (latest as any).multilingualCache = {
          ...((latest as any).multilingualCache || {}),
          ...(hydratedCache || {}),
        };
        if (hasVerifiedWords) {
          latest.downstreamStatus.subtitlesValid = true;
          if (latest.video?.formats) {
            for (const [k, fmt] of Object.entries(latest.video.formats)) {
              if (k.startsWith('lyric_master') && fmt && typeof fmt === 'object') {
                (fmt as any).subtitlesStale = true;
              }
            }
          }
        }
      });

      return NextResponse.json({
        success: true,
        package: pkg,
        hydration,
        timingVerified: hasVerifiedWords,
        subtitlesRecompiled: hasVerifiedWords,
        warning: hasVerifiedWords
          ? undefined
          : 'All 4 language scripts are ready. Run Auto-Sync Audio + Lyrics to synchronize word-level vocal timing.',
      });
    }

    return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
