import { NextRequest, NextResponse } from 'next/server';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import { requireAdmin } from '@/server/middleware/authenticate';
import { pipelineDraftStorage, getDraftDir } from '@/server/storage/pipeline-draft-storage';
import { generateMultilingualPackage } from '@/server/services/multilingual-pipeline';
import { hydrateDraftMultilingualLines } from '@/server/services/auto-translation-service';
import { exportAllSubtitles, type CaptionRenderMode } from '@/server/services/subtitle-generator';
import { validateDraftVocalSynchronization } from '@/lib/hybrid-studio-integrity';
import {
  applySelectiveInvalidationToDraft,
  type CaptionStyleOverrides,
} from '@/lib/hybrid-studio-dependencies';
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

    const subDir = path.join(getDraftDir(draftId), 'subtitles');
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
      const timelineForPkg = structuredClone(draft.masterTimeline);
      if (draft.vocalOnsetConfig && !timelineForPkg.vocalOnsetConfig) {
        timelineForPkg.vocalOnsetConfig = draft.vocalOnsetConfig;
      }
      const pkg = generateMultilingualPackage(
        timelineForPkg,
        draft.canonicalLyrics?.text,
        draft.primaryLanguage,
        (draft as any).multilingualCache
      );
      const phrases = buildPerformedPhrases(pkg, orientation);
      phraseCount = phrases.length;
      progressiveSteps = phrases.flatMap((p) => buildProgressiveStepsForPhrase(p, captionMode));

      // Compute content fingerprint over all 4 tracks + timings + style overrides so stale layout/validation JSON
      // can NEVER serve outdated or poisoned text to the Cockpit Browser Preview!
      const contentFingerprint = crypto
        .createHash('sha256')
        .update(
          JSON.stringify({
            v: SIGNATURE_CAPTION_STYLE.version,
            orientation,
            captionMode,
            firstVocalOnsetSeconds: pkg.vocalOnsetConfig?.firstVocalOnsetSeconds ?? null,
            styleOverrides: (draft.video as any)?.captionStyleOverrides || null,
            phrases: phrases.map((p) => ({
              st: p.startSeconds,
              en: p.holdEndSeconds,
              ver: p.hasVerifiedWordTimings,
              ur: p.urduWords.join(' '),
              rom: p.romanWords.join(' '),
              hi: p.hindiWords.join(' '),
              eng: p.englishClause,
            })),
          })
        )
        .digest('hex')
        .slice(0, 24);

      if (
        !layoutBundle ||
        layoutBundle.phrases?.length !== phrases.length ||
        layoutBundle.version !== SIGNATURE_CAPTION_STYLE.version ||
        (layoutBundle as any).contentFingerprint !== contentFingerprint
      ) {
        const compiled = compileProgressiveQuadAss(pkg, {
          orientation,
          mode: captionMode,
          enablePixelPreflight: true,
          styleOverrides: (draft.video as any)?.captionStyleOverrides,
        });
        layoutBundle = {
          ...compiled.layoutBundle,
          ...( { contentFingerprint } as any ),
        };
        validation = {
          mode: captionMode,
          [orientation]: compiled.report,
          ...(typeof validation === 'object' && validation !== null ? (validation as any) : {}),
          [orientation === 'portrait' ? 'portrait' : 'landscape']: compiled.report,
          passed: compiled.report.passed,
          contentFingerprint,
          updatedAt: new Date().toISOString(),
        };
        try {
          fs.mkdirSync(subDir, { recursive: true });
          fs.writeFileSync(layoutPath, JSON.stringify(layoutBundle, null, 2), 'utf8');
        } catch {}
      }
    }

    const fmtKey = orientation === 'portrait' ? 'lyric_master_portrait' : 'lyric_master_landscape';
    const renderedFmt = (draft.video?.formats as any)?.[fmtKey];
    const syncValidation = validateDraftVocalSynchronization(draft);
    const hasVerifiedWords = Boolean(
      draft.downstreamStatus?.timestampsValid && syncValidation.wordSyncComplete && syncValidation.shaMatchesAudio
    );
    const exportStatus = {
      partBVerified: Boolean(draft.video?.partB?.filePath && fs.existsSync(draft.video.partB.filePath)),
      timestampsValid: hasVerifiedWords,
      exportedVideoExists: Boolean(renderedFmt?.outputPath && fs.existsSync(renderedFmt.outputPath)),
      exportedVideoFresh: Boolean(
        hasVerifiedWords &&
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
      vocalOnsetConfig: draft.vocalOnsetConfig || draft.masterTimeline?.vocalOnsetConfig || null,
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

    const syncCheck = validateDraftVocalSynchronization(draft);
    if (!syncCheck.wordSyncComplete || !syncCheck.shaMatchesAudio) {
      return NextResponse.json(
        {
          error: `Caption timing incomplete or unverified: ${syncCheck.reason || 'every vocal line requires verified word timestamps. Run Auto-Sync Audio + Lyrics.'}`,
          code: 'CAPTION_ALIGNMENT_MISSING',
        },
        { status: 422 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const captionMode = resolveCaptionMode(body?.captionMode, (draft.video as any)?.captionMode);
    const incomingStyleOverrides = (body?.styleOverrides as CaptionStyleOverrides | undefined) || undefined;
    const mergedStyleOverrides: CaptionStyleOverrides | undefined = incomingStyleOverrides
      ? {
          ...((draft.video as any)?.captionStyleOverrides || {}),
          ...incomingStyleOverrides,
          landscape: incomingStyleOverrides.landscape
            ? { ...((draft.video as any)?.captionStyleOverrides?.landscape || {}), ...incomingStyleOverrides.landscape }
            : (draft.video as any)?.captionStyleOverrides?.landscape,
          portrait: incomingStyleOverrides.portrait
            ? { ...((draft.video as any)?.captionStyleOverrides?.portrait || {}), ...incomingStyleOverrides.portrait }
            : (draft.video as any)?.captionStyleOverrides?.portrait,
        }
      : (draft.video as any)?.captionStyleOverrides;

    const subDir = path.join(getDraftDir(draftId), 'subtitles');
    await hydrateDraftMultilingualLines(draft);
    const pkg = generateMultilingualPackage(
      draft.masterTimeline!,
      draft.canonicalLyrics.text,
      draft.primaryLanguage,
      (draft as any).multilingualCache
    );

    const exported = exportAllSubtitles(pkg, subDir, { captionMode, styleOverrides: mergedStyleOverrides });
    const hydratedCache = (draft as any).multilingualCache;

    await pipelineDraftStorage.updateDraftAtomically(draftId, (latest) => {
      const prevFingerprints = (latest as any).artifactFingerprints || null;
      (latest as any).multilingualCache = hydratedCache || {};
      if (Array.isArray(latest.masterTimeline?.lines) && latest.masterTimeline.lines.length === pkg.lines.length) {
        pkg.lines.forEach((pl: any, i: number) => {
          const cue: any = latest.masterTimeline!.lines[i];
          if (!cue) return;
          if (pl.urduNastaliq) cue.urduNastaliq = pl.urduNastaliq;
          if (pl.englishTranslation) cue.englishTranslation = pl.englishTranslation;
          if (pl.romanUrdu) cue.romanUrdu = pl.romanUrdu;
          if (pl.devanagariUrdu) cue.devanagariUrdu = pl.devanagariUrdu;
        });
      }
      if (!latest.video) (latest as any).video = { status: 'PENDING', formats: {} };
      (latest.video as any).captionMode = captionMode;
      if (mergedStyleOverrides) {
        (latest.video as any).captionStyleOverrides = mergedStyleOverrides;
      }
      if (prevFingerprints) {
        applySelectiveInvalidationToDraft(latest, prevFingerprints);
      } else if (latest.video?.formats) {
        for (const [k, fmt] of Object.entries(latest.video.formats)) {
          if (k.startsWith('lyric_master') && fmt && typeof fmt === 'object') {
            (fmt as any).subtitlesStale = true;
          }
        }
      }
      latest.downstreamStatus.subtitlesValid = Boolean(exported.__validation?.passed);
      const lStale = Boolean(latest.video?.formats?.lyric_master_landscape?.subtitlesStale);
      const pStale = Boolean(latest.video?.formats?.lyric_master_portrait?.subtitlesStale);
      latest.downstreamStatus.videoValid = !lStale && !pStale && Boolean(latest.downstreamStatus.videoValid);
    });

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
