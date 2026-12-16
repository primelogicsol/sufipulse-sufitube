import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/server/middleware/authenticate';
import { pipelineDraftStorage } from '@/server/storage/pipeline-draft-storage';
import { renderAndReconcileAuthoritativeMasterWav } from '@/server/services/authoritative-master-service';
import { runProductionChain, isProductionRunning } from '@/server/services/production-runner';
import { tryBeginMasterHandoff, endMasterHandoff } from '@/server/services/studio-intake-continuity';
import {
  getAssemblyApprovalBlockReason,
  isAssemblyApprovalRequired,
  isAssemblyEdlApprovedForMasterRender,
} from '@/lib/studio-multipart-assembly';

export const dynamic = 'force-dynamic';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ draftId: string }> }
) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  const { draftId } = await params;
  if (!tryBeginMasterHandoff(draftId)) {
    return NextResponse.json(
      { error: 'Master preparation already running. Refresh the draft to resume.', code: 'MASTER_HANDOFF_BUSY' },
      { status: 409 }
    );
  }
  try {
    const body = await request.json().catch(() => null);
    const draft = pipelineDraftStorage.getDraft(draftId);
    if (!draft) return NextResponse.json({ error: 'Draft not found' }, { status: 404 });

    const selected = body?.selectVariantId ? draft.variants[body.selectVariantId] : undefined;
    if (body?.selectVariantId && (!selected || selected.sourceType === 'suno_url')) {
      return NextResponse.json({ error: 'Choose an imported recording for the master.' }, { status: 422 });
    }

    const referencedIds = draft.assembly.segments.filter((s) => s.enabled).map((s) => s.sourceVariantId);
    if (
      body?.expectedVariantId &&
      (draft.masterAudio ||
        draft.activeVariantId !== body.expectedVariantId ||
        referencedIds.length !== 1 ||
        referencedIds[0] !== body.expectedVariantId)
    ) {
      return NextResponse.json(
        { error: 'The selected assembly changed. Review it before rendering.' },
        { status: 409 }
      );
    }

    const sourceIds = referencedIds.length
      ? referencedIds
      : [draft.activeVariantId || Object.keys(draft.variants)[0]];
    if (sourceIds.some((id) => draft.variants[id]?.sourceType === 'suno_url')) {
      return NextResponse.json(
        {
          error:
            'The selected Suno URL was imported as a synthetic reference tone, not original music. Upload the genuine Suno audio file and select it as the assembly source before re-rendering.',
          code: 'UNVERIFIED_SUNO_REFERENCE_AUDIO',
        },
        { status: 422 }
      );
    }

    if (isAssemblyApprovalRequired(draft) && !isAssemblyEdlApprovedForMasterRender(draft) && body?.approveAssembly !== true) {
      return NextResponse.json(
        {
          error:
            'Approve the Assembly after reviewing musical continuity and the assembly preview before rendering the Authoritative Master WAV.',
          code: 'ASSEMBLY_APPROVAL_REQUIRED',
        },
        { status: 422 }
      );
    }

    const actor = (auth as any)?.email || (auth as any)?.id || 'admin';
    const result = await renderAndReconcileAuthoritativeMasterWav(draftId, {
      selectVariantId: body?.selectVariantId,
      approveAssembly: body?.approveAssembly === true || !isAssemblyApprovalRequired(draft),
      approvedBy: actor,
      approvalNotes: body?.notes ? String(body.notes) : undefined,
    });

    const updatedDraft = result.draft;
    const approvalRequired = isAssemblyApprovalRequired(updatedDraft);
    const hasCutEdits = (updatedDraft.assembly?.removedRegions?.length || 0) > 0;
    const allowAutoProduce =
      !hasCutEdits &&
      body?.autoProduce !== false &&
      !approvalRequired &&
      !getAssemblyApprovalBlockReason(updatedDraft);
    const hasWordTiming = Boolean(updatedDraft.masterTimeline?.lines?.some((l: any) => l.words?.length));
    let autoAlignStarted = false;
    if (
      allowAutoProduce &&
      !hasWordTiming &&
      updatedDraft.canonicalLyrics?.text?.trim() &&
      !isProductionRunning(draftId)
    ) {
      autoAlignStarted = true;
      runProductionChain(draftId).catch((e: any) => {
        console.warn(`[render-master] production chain for ${draftId} stopped: ${e?.message || e}`);
      });
    }

    return NextResponse.json({
      success: true,
      masterAudio: result.masterAudio,
      timeline: result.timeline,
      engineUsed: result.engineUsed,
      lyricReconciliation: result.lyricReconciliation,
      hasUnalignedExtensionSegments: result.hasUnalignedExtensionSegments,
      warnings: [],
      autoAlignStarted,
      assemblyApprovalRequired: approvalRequired,
      assemblyApproved: result.assemblyApproved,
      draft: updatedDraft,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  } finally {
    endMasterHandoff(draftId);
  }
}
