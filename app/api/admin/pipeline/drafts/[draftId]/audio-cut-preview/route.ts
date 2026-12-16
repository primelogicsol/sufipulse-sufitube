import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/server/middleware/authenticate';
import {
  pipelineDraftStorage,
  isValidDraftId,
} from '@/server/storage/pipeline-draft-storage';
import {
  analyzeProposedCutTransition,
  renderCutPreviewWav,
} from '@/server/services/cut-transition-intelligence';
import type { AssemblyTransitionType, AudioAssemblyEDL } from '@/server/types/pipeline-draft';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ draftId: string }> }
) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { draftId } = await params;
    if (!isValidDraftId(draftId)) {
      return NextResponse.json({ error: 'Invalid draft ID' }, { status: 400 });
    }
    const draft = pipelineDraftStorage.getDraft(draftId);
    if (!draft) {
      return NextResponse.json({ error: 'Draft not found' }, { status: 404 });
    }

    const body = await request.json();
    const action = String(body.action || 'analyze_cut');
    const scope = body.scope === 'source' ? 'source' : 'master';
    const targetVariantId = body.targetVariantId ? String(body.targetVariantId) : undefined;
    const edl = (body.edl as AudioAssemblyEDL) || draft.assembly;

    if (action === 'analyze_cut') {
      const cutInSeconds = Number(body.cutInSeconds);
      const cutOutSeconds = Number(body.cutOutSeconds);
      if (!Number.isFinite(cutInSeconds) || !Number.isFinite(cutOutSeconds)) {
        return NextResponse.json({ error: 'Valid cutInSeconds and cutOutSeconds are required' }, { status: 400 });
      }
      const report = analyzeProposedCutTransition({
        draft,
        edl,
        scope,
        targetVariantId,
        cutInSeconds,
        cutOutSeconds,
      });
      return NextResponse.json({ success: true, report });
    }

    if (action === 'render_transition_audition' || action === 'render_edited_preview') {
      const mode = action === 'render_transition_audition' ? 'transition_window' : 'full_edited';
      const proposedCut =
        body.proposedCut &&
        Number.isFinite(Number(body.proposedCut.inSeconds)) &&
        Number.isFinite(Number(body.proposedCut.outSeconds))
          ? {
              inSeconds: Number(body.proposedCut.inSeconds),
              outSeconds: Number(body.proposedCut.outSeconds),
              transitionType: (body.proposedCut.transitionType || 'micro_fade') as AssemblyTransitionType,
              transitionDurationSeconds:
                body.proposedCut.transitionDurationSeconds !== undefined
                  ? Number(body.proposedCut.transitionDurationSeconds)
                  : undefined,
            }
          : undefined;

      const preview = await renderCutPreviewWav({
        draftId,
        draft,
        edl,
        mode,
        scope,
        targetVariantId,
        proposedCut,
        seamAtEditedSeconds:
          body.seamAtEditedSeconds !== undefined ? Number(body.seamAtEditedSeconds) : undefined,
        preRollSeconds: body.preRollSeconds !== undefined ? Number(body.preRollSeconds) : 3.0,
        postRollSeconds: body.postRollSeconds !== undefined ? Number(body.postRollSeconds) : 3.0,
      });

      return NextResponse.json({
        success: true,
        ...preview,
      });
    }

    return NextResponse.json({ error: `Unknown cut-preview action: ${action}` }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || 'Audio cut transition preview failed' },
      { status: 500 }
    );
  }
}
