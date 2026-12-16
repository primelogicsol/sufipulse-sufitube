import { NextRequest, NextResponse } from 'next/server';
import fs from 'node:fs';
import { requireAdmin } from '@/server/middleware/authenticate';
import {
  pipelineDraftStorage,
  isValidDraftId,
  getDraftAudioDir,
} from '@/server/storage/pipeline-draft-storage';
import { decodeRealAudioWaveformPeaks } from '@/server/services/audio-splicer';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(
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

    const { searchParams } = new URL(request.url);
    const target = searchParams.get('target') || 'master';
    const variantId = searchParams.get('variantId') || '';
    const buckets = Number(searchParams.get('buckets') || 320);
    const startParam = searchParams.get('start');
    const endParam = searchParams.get('end');
    const windowRange =
      startParam !== null || endParam !== null
        ? {
            startSeconds: startParam !== null ? Number(startParam) : undefined,
            endSeconds: endParam !== null ? Number(endParam) : undefined,
          }
        : undefined;

    let filePath: string | undefined;
    let sha256: string | undefined;

    if (target === 'variant' && variantId) {
      const v = draft.variants?.[variantId];
      if (!v || v.sourceType === 'suno_url') {
        return NextResponse.json({ error: 'Genuine audio variant not found' }, { status: 404 });
      }
      filePath = v.filePath;
      sha256 = v.sha256;
    } else if (target === 'preview') {
      filePath = draft.assembly?.previewAudio?.filePath || draft.masterAudio?.filePath;
      sha256 = draft.assembly?.previewAudio?.sha256 || draft.masterAudio?.sha256;
    } else {
      filePath = draft.masterAudio?.filePath || draft.assembly?.previewAudio?.filePath;
      sha256 = draft.masterAudio?.sha256 || draft.assembly?.previewAudio?.sha256;
    }

    if (!filePath || !fs.existsSync(filePath)) {
      return NextResponse.json({ error: 'Requested audio file is not rendered yet' }, { status: 404 });
    }

    const waveform = decodeRealAudioWaveformPeaks(
      filePath,
      sha256,
      buckets,
      getDraftAudioDir(draftId),
      windowRange
    );

    return NextResponse.json(waveform, {
      headers: { 'Cache-Control': 'private, max-age=300' },
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Waveform decoding failed' }, { status: 500 });
  }
}
