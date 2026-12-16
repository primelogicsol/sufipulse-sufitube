import { NextRequest, NextResponse } from 'next/server';
import path from 'node:path';
import { requireAdmin } from '@/server/middleware/authenticate';
import { pipelineDraftStorage, getDraftDir } from '@/server/storage/pipeline-draft-storage';
import { generateMultilingualPackage } from '@/server/services/multilingual-pipeline';
import {
  buildCanonicalLyricTruthRegistry,
  hydrateDraftMultilingualLines,
  recordManualMultilingualEdits,
} from '@/server/services/auto-translation-service';
import { exportAllSubtitles } from '@/server/services/subtitle-generator';
import {
  evaluateMultilingualEditorialApproval,
  validateDraftVocalSynchronization,
} from '@/lib/hybrid-studio-integrity';
import {
  computeMultilingualLinesFingerprint,
  validateFourTrackSemanticAndPhoneticFidelity,
} from '@/lib/language-script-intelligence';
import { scanMultilingualCaptionDefects } from '@/lib/multilingual-defect-scanner';
import { renderRepresentativeProofFramesForDraft } from '@/server/services/proof-frame-renderer';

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

    const registry = draft.canonicalLyricsRegistry || buildCanonicalLyricTruthRegistry(draft);
    const editorialApproval = evaluateMultilingualEditorialApproval(draft);
    const defectScan = scanMultilingualCaptionDefects({
      lines: draft.masterTimeline?.lines,
      vocalOnsetConfig: draft.vocalOnsetConfig || draft.masterTimeline?.vocalOnsetConfig,
      isInstrumentalComposition: Boolean((draft as any).isInstrumentalComposition),
    });
    return NextResponse.json({
      success: true,
      package: pkg,
      canonicalLyricsRegistry: registry,
      editorialApproval,
      defectScan,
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
      const hydratedRegistry = draft.canonicalLyricsRegistry || buildCanonicalLyricTruthRegistry(draft);
      await pipelineDraftStorage.updateDraftAtomically(draftId, (latest) => {
        if (latest.masterTimeline) {
          latest.masterTimeline.lines = hydratedLines;
        }
        // Replace with sanitized hydrated cache so evicted poisoned entries are never resurrected
        (latest as any).multilingualCache = hydratedCache || {};
        latest.canonicalLyricsRegistry = hydratedRegistry;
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
        canonicalLyricsRegistry: hydratedRegistry,
        editorialApproval: evaluateMultilingualEditorialApproval(pipelineDraftStorage.getDraft(draftId)),
        hydration,
        timingVerified: hasVerifiedWords,
        subtitlesRecompiled: hasVerifiedWords,
        warning: hasVerifiedWords
          ? undefined
          : 'All 4 language scripts are ready. Run Auto-Sync Audio + Lyrics to synchronize word-level vocal timing.',
      });
    }

    if (action === 'import_authoritative_package') {
      const incomingLines: any[] = Array.isArray(body.lines) ? body.lines : [];
      if (incomingLines.length === 0) {
        return NextResponse.json({ error: 'Provide authoritative 4-language lines array.' }, { status: 400 });
      }
      const vocalLines = draft.masterTimeline.lines.filter((l) => !l.isProductionDirection);
      const byNormalizedText = new Map<string, any>();
      for (const item of incomingLines) {
        const key = String(item.text || item.romanUrdu || '')
          .trim()
          .toLowerCase()
          .replace(/[.।॥,!?;:؟،…]+$/g, '');
        if (key && !byNormalizedText.has(key)) byNormalizedText.set(key, item);
      }

      const lineDefects: string[] = [];
      vocalLines.forEach((cue, idx) => {
        const direct = incomingLines.length === vocalLines.length ? incomingLines[idx] : null;
        const cueKey = String(cue.text || '')
          .trim()
          .toLowerCase()
          .replace(/[.।॥,!?;:؟،…]+$/g, '');
        const match = direct || byNormalizedText.get(cueKey);
        if (!match) return;
        cue.urduNastaliq = String(match.urduNastaliq || '').trim();
        cue.romanUrdu = String(match.romanUrdu || '').trim();
        cue.devanagariUrdu = String(match.devanagariUrdu || '').trim();
        cue.englishTranslation = String(match.englishTranslation || '').trim();

        const fidelity = validateFourTrackSemanticAndPhoneticFidelity({
          sourceText: cue.text,
          urduNastaliq: cue.urduNastaliq,
          romanUrdu: cue.romanUrdu,
          devanagariUrdu: cue.devanagariUrdu,
          englishTranslation: cue.englishTranslation,
        });
        if (!fidelity.valid && lineDefects.length < 15) {
          lineDefects.push(`Line #${idx + 1} ("${cue.text}"): ${fidelity.defects.join('; ')}`);
        }
      });

      if (lineDefects.length > 0) {
        return NextResponse.json(
          {
            error: `Authoritative 4-language package failed validation: ${lineDefects.slice(0, 3).join(' | ')}`,
            defects: lineDefects,
          },
          { status: 422 }
        );
      }

      recordManualMultilingualEdits(draft, draft.masterTimeline.lines);
      const pkg = generateMultilingualPackage(
        structuredClone(draft.masterTimeline),
        draft.canonicalLyrics.text,
        draft.primaryLanguage,
        (draft as any).multilingualCache
      );
      const subDir = path.join(getDraftDir(draftId), 'subtitles');
      exportAllSubtitles(pkg, subDir, {
        captionMode: (draft.video as any)?.captionMode,
        styleOverrides: (draft.video as any)?.captionStyleOverrides,
      });

      const updatedLines = draft.masterTimeline.lines;
      const updatedCache = (draft as any).multilingualCache;
      const updatedRegistry = buildCanonicalLyricTruthRegistry(draft);
      await pipelineDraftStorage.updateDraftAtomically(draftId, (latest) => {
        if (latest.masterTimeline) latest.masterTimeline.lines = updatedLines;
        (latest as any).multilingualCache = updatedCache || {};
        latest.canonicalLyricsRegistry = updatedRegistry;
      });

      return NextResponse.json({
        success: true,
        importedLineCount: vocalLines.length,
        editorialApproval: evaluateMultilingualEditorialApproval(pipelineDraftStorage.getDraft(draftId)),
      });
    }

    if (action === 'render_proof_frames') {
      const phraseIndices = Array.isArray(body.phraseIndices)
        ? body.phraseIndices.map((n: any) => Number(n)).filter((n: number) => Number.isInteger(n) && n >= 0)
        : undefined;
      const proof = renderRepresentativeProofFramesForDraft(draftId, {
        phraseIndices,
        maxFrames: Number(body.maxFrames) || 6,
        orientation: body.orientation === 'portrait' ? 'portrait' : 'landscape',
      });
      await pipelineDraftStorage.updateDraftAtomically(draftId, (latest) => {
        latest.multilingualApproval = {
          ...(latest.multilingualApproval || { status: 'pending' }),
          representativeFramesRenderedAt: new Date().toISOString(),
          representativeFramePaths: proof.frames.map((f) => f.filePath),
        };
      });
      return NextResponse.json({ success: true, ...proof });
    }

    if (action === 'approve_package') {
      const vocalLines = draft.masterTimeline.lines.filter((l) => !l.isProductionDirection && String(l.text || '').trim());
      if (vocalLines.length === 0) {
        return NextResponse.json({ error: 'No vocal lines to approve.' }, { status: 422 });
      }
      const lineDefects: string[] = [];
      vocalLines.forEach((l, idx) => {
        const fid = validateFourTrackSemanticAndPhoneticFidelity({
          sourceText: l.text,
          urduNastaliq: l.urduNastaliq,
          romanUrdu: l.romanUrdu,
          devanagariUrdu: l.devanagariUrdu,
          englishTranslation: l.englishTranslation,
        });
        if (!fid.valid && lineDefects.length < 15) {
          lineDefects.push(`Line #${idx + 1} ("${l.text}"): ${fid.defects.join('; ')}`);
        }
      });
      if (lineDefects.length > 0) {
        return NextResponse.json(
          {
            error: `Cannot approve 4-language package with validation defects (${lineDefects.length} line(s) failed): ${lineDefects[0]}`,
            defects: lineDefects,
          },
          { status: 422 }
        );
      }

      const fp = computeMultilingualLinesFingerprint(draft.masterTimeline.lines);
      const approvedAt = new Date().toISOString();
      const approvedBy = (auth as any)?.user?.email || 'editorial-admin';
      const updated = (
        await pipelineDraftStorage.updateDraftAtomically(draftId, (latest) => {
          latest.multilingualApproval = {
            ...(latest.multilingualApproval || {}),
            status: 'approved',
            approvedLinesFingerprint: fp,
            approvedLineCount: vocalLines.length,
            approvedAt,
            approvedBy,
            notes: typeof body.notes === 'string' ? body.notes : undefined,
          };
        })
      ).draft;

      return NextResponse.json({
        success: true,
        multilingualApproval: updated.multilingualApproval,
        editorialApproval: evaluateMultilingualEditorialApproval(updated),
      });
    }

    if (action === 'regenerate_selected_lines') {
      const selectedIndices: number[] = Array.isArray(body.selectedLineIndices)
        ? body.selectedLineIndices.map((n: any) => Number(n)).filter((n: number) => Number.isInteger(n) && n >= 0)
        : [];
      if (selectedIndices.length === 0) {
        return NextResponse.json({ error: 'Select one or more lines to regenerate.' }, { status: 400 });
      }
      const selectedSet = new Set<number>(selectedIndices);
      const preservedLines = structuredClone(draft.masterTimeline.lines);

      // Temporarily clear cache & script fields ONLY on the selected indices so unselected manual lines remain 100% untouched!
      for (const idx of selectedSet) {
        const cue = draft.masterTimeline.lines[idx];
        if (!cue) continue;
        const normKey = String(cue.text || '').trim().toLowerCase();
        if ((draft as any).multilingualCache && normKey) {
          delete (draft as any).multilingualCache[normKey];
        }
        cue.urduNastaliq = '';
        cue.romanUrdu = '';
        cue.devanagariUrdu = '';
        cue.englishTranslation = '';
      }

      await hydrateDraftMultilingualLines(draft, { forceRefreshAuto: true });

      // Restore unselected lines verbatim so zero unintended edits ever occur outside selection!
      draft.masterTimeline.lines.forEach((line, idx) => {
        if (!selectedSet.has(idx) && preservedLines[idx]) {
          draft.masterTimeline!.lines[idx] = preservedLines[idx];
        }
      });

      const pkg = generateMultilingualPackage(
        structuredClone(draft.masterTimeline),
        draft.canonicalLyrics.text,
        draft.primaryLanguage,
        (draft as any).multilingualCache
      );
      const syncCheck = validateDraftVocalSynchronization(draft);
      if (syncCheck.wordSyncComplete && syncCheck.shaMatchesAudio) {
        exportAllSubtitles(pkg, path.join(getDraftDir(draftId), 'subtitles'), {
          captionMode: (draft.video as any)?.captionMode,
        });
      }

      const nextLines = draft.masterTimeline.lines;
      const nextCache = (draft as any).multilingualCache;
      const { draft: committed } = await pipelineDraftStorage.updateDraftAtomically(draftId, (latest) => {
        if (latest.masterTimeline) latest.masterTimeline.lines = nextLines;
        (latest as any).multilingualCache = nextCache || {};
        // SC05 + SC09: Regenerating selected language lines NEVER invalidates masterAudio or Clean video masters!
        if (latest.video?.formats) {
          for (const [k, fmt] of Object.entries(latest.video.formats)) {
            if (k.startsWith('lyric_master') && fmt && typeof fmt === 'object') {
              (fmt as any).subtitlesStale = true;
            }
          }
        }
      });

      return NextResponse.json({
        success: true,
        regeneratedIndices: Array.from(selectedSet),
        editorialApproval: evaluateMultilingualEditorialApproval(committed),
        defectScan: scanMultilingualCaptionDefects({
          lines: committed.masterTimeline?.lines,
          vocalOnsetConfig: committed.vocalOnsetConfig || committed.masterTimeline?.vocalOnsetConfig,
          isInstrumentalComposition: Boolean((committed as any).isInstrumentalComposition),
        }),
        draft: committed,
      });
    }

    if (action === 'revoke_approval') {
      const updated = (
        await pipelineDraftStorage.updateDraftAtomically(draftId, (latest) => {
          latest.multilingualApproval = {
            ...(latest.multilingualApproval || {}),
            status: 'pending',
          };
        })
      ).draft;
      return NextResponse.json({
        success: true,
        multilingualApproval: updated.multilingualApproval,
        editorialApproval: evaluateMultilingualEditorialApproval(updated),
      });
    }

    return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
