import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/server/middleware/authenticate';
import {
  pipelineDraftStorage,
} from '@/server/storage/pipeline-draft-storage';
import {
  extractSourceAssetId,
} from '@/server/integrations/private-audio-alignment';
import { scrapePublicSunoSong } from '@/server/integrations/suno-public-scraper';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const drafts = pipelineDraftStorage.listDrafts();
    return NextResponse.json({ drafts });
  } catch (err: any) {
    return NextResponse.json({ error: err.message, code: 'DRAFT_STORAGE_UNAVAILABLE' }, { status: 500 });
  }
}


export async function POST(request: NextRequest) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const body = await request.json();
    let title = String(body.title || '').trim();
    const sunoUrl = String(body.sunoUrl || '').trim();

    // If title was omitted but sunoUrl provided, or vice-versa
    if (!title && !sunoUrl) {
      return NextResponse.json(
        { error: 'Canonical Title or Suno Song URL is required', code: 'TITLE_REQUIRED' },
        { status: 400 }
      );
    }

    const detectedAssetId = extractSourceAssetId(sunoUrl || (/^https?:\/\/suno\.com\//i.test(title) || /^[0-9a-f-]{36}$/i.test(title) ? title : ''));
    if(sunoUrl&&!detectedAssetId)return NextResponse.json({error:'Valid Suno song URL or asset ID required',code:'INVALID_SUNO_ID'},{status:400});

    const validModes = ['single', 'multi_part', 'composite', 'medley'] as const;
    const chosenMode = validModes.includes(body.compositionMode) ? body.compositionMode : 'single';
    const draft = pipelineDraftStorage.createDraft({
      title: title || (detectedAssetId ? `Suno Release (${detectedAssetId.slice(0, 8)})` : 'New Release'),
      slug: body.slug,
      lyricsText: body.lyricsText,
      primaryLanguage: body.primaryLanguage || 'ur',
      initialSourceAssetId: detectedAssetId || undefined,
      compositionMode: chosenMode,
      expectedPartCount: body.expectedPartCount ? Number(body.expectedPartCount) : undefined,
    });

    // Metadata only. Real audio requires the authorized import endpoint.
    if(detectedAssetId){
      try{
        const scraped=await scrapePublicSunoSong(detectedAssetId);
        if(scraped)pipelineDraftStorage.mutateDraftSync(draft.draftId,latest=>{
          if(scraped.title&&latest.title.startsWith('Suno Release'))latest.title=scraped.title;
          if(scraped.lyrics&&!latest.canonicalLyrics.text.trim())latest.canonicalLyrics.text=scraped.lyrics;
        });
      }catch{}
    }

    const freshDraft = pipelineDraftStorage.getDraft(draft.draftId) || draft;
    return NextResponse.json({ success: true, draft: freshDraft });
  } catch (err: any) {
    return NextResponse.json({ error: err.message, code: 'DRAFT_STORAGE_UNAVAILABLE' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  try {
    if (request.headers.get('x-confirm-draft-deletion') !== 'CLEAR ALL DRAFTS') return NextResponse.json({ error: 'Explicit bulk deletion confirmation required.', code: 'CONFIRMATION_REQUIRED' }, { status: 409 });
    const clearedCount = pipelineDraftStorage.clearAllDrafts();
    return NextResponse.json({ success: true, clearedCount });
  } catch (err: any) {
    return NextResponse.json({ error: err.message, code: 'DRAFT_STORAGE_UNAVAILABLE' }, { status: 500 });
  }
}
