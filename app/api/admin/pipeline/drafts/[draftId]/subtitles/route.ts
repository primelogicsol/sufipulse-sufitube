import { NextRequest, NextResponse } from 'next/server';
import path from 'node:path';
import fs from 'node:fs';
import { requireAdmin } from '@/server/middleware/authenticate';
import { pipelineDraftStorage } from '@/server/storage/pipeline-draft-storage';
import { generateMultilingualPackage } from '@/server/services/multilingual-pipeline';
import { exportAllSubtitles, type CaptionRenderMode } from '@/server/services/subtitle-generator';
import {
  buildPerformedPhrases,
  buildProgressiveStepsForPhrase,
  compileProgressiveQuadAss,
  SIGNATURE_CAPTION_STYLE,
  type AuthoritativeLayoutBundle,
} from '@/server/services/progressive-caption-engine';

export const dynamic = 'force-dynamic';

const VALID_MODES: CaptionRenderMode[] = ['progressive_word', 'active_word_highlight', 'vocal_phrase'];

function resolveCaptionMode(input?: unknown, fallback?: unknown): CaptionRenderMode {
  if (typeof input === 'string' && VALID_MODES.includes(input as CaptionRenderMode)) {
    return input as CaptionRenderMode;
  }
  if (typeof fallback === 'string' && VALID_MODES.includes(fallback as CaptionRenderMode)) {
    return fallback as CaptionRenderMode;
  }
  return 'progressive_word';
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

    const subDir = path.join(process.cwd(), '.data', 'pipeline-drafts', draftId, 'subtitles');
    const captionMode = resolveCaptionMode(
      request.nextUrl.searchParams.get('mode'),
      (draft.video as any)?.captionMode
    );
    const orientation = request.nextUrl.searchParams.get('orientation') === 'portrait' ? 'portrait' : 'landscape';

    let available: Array<{ fileName: string; sizeBytes: number; format: string }> = [];
    let validation: unknown = null;
    if (fs.existsSync(subDir)) {
      const files = fs.readdirSync(subDir);
      available = files.map((f) => ({
        fileName: f,
        sizeBytes: fs.statSync(path.join(subDir, f)).size,
        format: path.extname(f).replace('.', ''),
      }));
      const valPath = path.join(subDir, 'caption_validation.json');
      if (fs.existsSync(valPath)) {
        try {
          validation = JSON.parse(fs.readFileSync(valPath, 'utf8'));
        } catch {}
      }
    }

    // Build real-time progressive steps + load the authoritative FFmpeg/libass layout bundle
    // so the Cockpit Preview and Final Exported Video consume the EXACT same coordinates, sizes, and fonts.
    let progressiveSteps: ReturnType<typeof buildProgressiveStepsForPhrase> = [];
    let phraseCount = 0;
    let layoutBundle: AuthoritativeLayoutBundle | null = null;
    const layoutPath = path.join(subDir, `caption_layout_${orientation}.json`);
    if (fs.existsSync(layoutPath)) {
      try {
        layoutBundle = JSON.parse(fs.readFileSync(layoutPath, 'utf8'));
      } catch {}
    }

    if (draft.masterTimeline?.lines?.length) {
      const pkg = generateMultilingualPackage(
        structuredClone(draft.masterTimeline),
        draft.canonicalLyrics?.text,
        draft.primaryLanguage
      );
      const phrases = buildPerformedPhrases(pkg, orientation);
      phraseCount = phrases.length;
      progressiveSteps = phrases.flatMap((p) => buildProgressiveStepsForPhrase(p, captionMode));
      if (!layoutBundle || layoutBundle.phrases?.length !== phrases.length) {
        layoutBundle = compileProgressiveQuadAss(pkg, {
          orientation,
          mode: captionMode,
          enablePixelPreflight: false,
        }).layoutBundle;
      }
    }

    const fmtKey = orientation === 'portrait' ? 'lyric_master_portrait' : 'lyric_master_landscape';
    const renderedFmt = (draft.video?.formats as any)?.[fmtKey];
    const exportStatus = {
      partBVerified: Boolean(draft.video?.partB?.filePath && fs.existsSync(draft.video.partB.filePath)),
      exportedVideoExists: Boolean(renderedFmt?.outputPath && fs.existsSync(renderedFmt.outputPath)),
      exportedVideoFresh: Boolean(
        renderedFmt?.outputPath &&
          fs.existsSync(renderedFmt.outputPath) &&
          renderedFmt?.verified &&
          !renderedFmt?.subtitlesStale
      ),
      renderedAt: renderedFmt?.renderedAt || null,
      parityEngineVersion: SIGNATURE_CAPTION_STYLE.version,
    };

    return NextResponse.json({
      files: available,
      captionMode,
      orientation,
      phraseCount,
      progressiveSteps,
      layoutBundle,
      exportStatus,
      validation,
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

    if (!draft.masterTimeline?.lines?.length || !draft.masterTimeline.lines.some((line) => line.words?.length)) {
      return NextResponse.json(
        {
          error:
            'Caption timing not verified: master timeline has no source-aligned words. Run Auto-Sync Audio + Lyrics before compiling synchronized subtitles.',
          code: 'CAPTION_ALIGNMENT_MISSING',
        },
        { status: 422 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const captionMode = resolveCaptionMode(body?.captionMode, (draft.video as any)?.captionMode);

    const subDir = path.join(process.cwd(), '.data', 'pipeline-drafts', draftId, 'subtitles');
    const pkg = generateMultilingualPackage(
      draft.masterTimeline,
      draft.canonicalLyrics.text,
      draft.primaryLanguage
    );

    const exported = exportAllSubtitles(pkg, subDir, { captionMode });

    if (Array.isArray(draft.masterTimeline?.lines)) {
      pkg.lines.forEach((pl: any, i: number) => {
        const cue: any = draft.masterTimeline!.lines[i];
        if (!cue) return;
        if (pl.urduNastaliq) cue.urduNastaliq = pl.urduNastaliq;
        if (pl.englishTranslation) cue.englishTranslation = pl.englishTranslation;
        if (pl.romanUrdu) cue.romanUrdu = pl.romanUrdu;
        if (pl.devanagariUrdu) cue.devanagariUrdu = pl.devanagariUrdu;
      });
    }

    if (!draft.video) (draft as any).video = { status: 'PENDING', formats: {} };
    (draft.video as any).captionMode = captionMode;
    if (draft.video?.formats) {
      for (const [k, fmt] of Object.entries(draft.video.formats)) {
        if (k.startsWith('lyric_master') && fmt && typeof fmt === 'object') {
          (fmt as any).subtitlesStale = true;
        }
      }
    }

    draft.downstreamStatus.subtitlesValid = true;
    draft.downstreamStatus.videoValid = false;
    pipelineDraftStorage.saveDraft(draft);

    return NextResponse.json({
      success: true,
      captionMode,
      validation: exported.__validation,
      exportedLanguages: Object.keys(exported).filter((k) => k !== '__validation'),
      outputDirectory: subDir,
      dualSubtitleAssAvailable: true,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
