import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/server/middleware/authenticate';
import { pipelineDraftStorage, isValidDraftId } from '@/server/storage/pipeline-draft-storage';
import { runProductionChain, isProductionRunning, cancelProductionChain } from '@/server/services/production-runner';
import { scrapePublicSunoSong } from '@/server/integrations/suno-public-scraper';
import { resumeImportedRecording } from '@/server/services/studio-intake-continuity';
import { getAssemblyApprovalBlockReason } from '@/lib/studio-multipart-assembly';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** POST: start (or resume) the full automated chain in the background. Idempotent. */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ draftId: string }> }
) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;
  const { draftId } = await params;
  if (!isValidDraftId(draftId)) return NextResponse.json({ error: 'Invalid draft ID' }, { status: 400 });
  const draft = pipelineDraftStorage.getDraft(draftId);
  if (!draft) return NextResponse.json({ error: 'Draft not found' }, { status: 404 });

  // Mandatory Multi-Part Master Assembly Gate
  const assemblyBlock = getAssemblyApprovalBlockReason(draft);
  if (assemblyBlock) {
    return NextResponse.json(
      {
        error: assemblyBlock,
        code: 'ASSEMBLY_APPROVAL_REQUIRED',
      },
      { status: 422 }
    );
  }

  if (!draft.masterAudio?.filePath) {
    const handoff=await resumeImportedRecording(draftId);
    if(handoff.state==='started'||handoff.state==='already_running')return NextResponse.json({started:true,handoff},{status:202});
    return NextResponse.json({error:handoff.state==='lyrics_required'?'Master saved. Add canonical lyrics, then click Produce All 4 Masters.':'Select a genuine imported recording or retry the master handoff.',handoff},{status:422});
  }
  if (isProductionRunning(draftId)) {
    return NextResponse.json({ started: false, alreadyRunning: true, productionStatus: (draft as any).productionStatus }, { status: 202 });
  }

  // Pre-flight lyrics recovery: if canonical lyrics are empty and this draft came from Suno,
  // automatically try one fresh public scrape before failing fast.
  if (!draft.canonicalLyrics?.text?.trim()) {
    const activeVariant = draft.activeVariantId ? draft.variants?.[draft.activeVariantId] : undefined;
    const sunoAssetId =
      activeVariant?.sourceAssetId ||
      Object.values(draft.variants || {}).find(v => v?.sourceAssetId)?.sourceAssetId;

    if (sunoAssetId) {
      try {
        const scraped = await scrapePublicSunoSong(sunoAssetId);
        if (scraped?.lyrics?.trim()) {
          draft.canonicalLyrics = {
            ...(draft.canonicalLyrics || { language: draft.primaryLanguage || 'ur', status: 'DRAFT' }),
            text: scraped.lyrics.trim(),
          };
          pipelineDraftStorage.saveDraft(draft);
        }
      } catch (err: any) {
        console.warn(`[produce] Pre-flight Suno lyrics recovery notice for ${draftId}: ${err?.message || err}`);
      }
    }

    if (!draft.canonicalLyrics?.text?.trim()) {
      return NextResponse.json(
        { error: 'Canonical lyrics are required before auto-sync. Paste and save the song lyrics first, then retry.' },
        { status: 422 }
      );
    }
  }

  runProductionChain(draftId).catch((e: any) => {
    console.warn(`[produce] ${draftId} stopped: ${e?.message || e}`);
  });
  return NextResponse.json({ started: true }, { status: 202 });
}

/** DELETE: cleanly stop any running FFmpeg render and unlock the draft. */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ draftId: string }> }
) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;
  const { draftId } = await params;
  if (!isValidDraftId(draftId)) return NextResponse.json({ error: 'Invalid draft ID' }, { status: 400 });
  const draft = cancelProductionChain(draftId);
  if(draft?.productionStatus?.state!=='cancelled')return NextResponse.json({stopped:false,error:'No locally owned production worker could be stopped. Check recovery status.'},{status:409});
  return NextResponse.json({ stopped: true, productionStatus: (draft as any)?.productionStatus });
}
