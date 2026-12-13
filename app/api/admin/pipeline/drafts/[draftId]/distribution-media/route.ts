import {NextRequest,NextResponse} from 'next/server';
import {requireAdmin} from '@/server/middleware/authenticate';
import {loadDistributionMediaSources} from '@/server/services/distribution-media-source';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export async function GET(req:NextRequest,{params}:{params:Promise<{draftId:string}>}){
 const auth=await requireAdmin(req);if(auth instanceof NextResponse)return auth;
 const headers={'Cache-Control':'no-store'};
 try{
  const {draftId}=await params;
  const {media}=await loadDistributionMediaSources(draftId);
  return NextResponse.json({artwork:media.artwork,background:media.cinematic,audioMatches:media.audioMatches,captionMode:media.captionMode,gold:media.gold,sourceFingerprint:media.sourceFingerprint,native:media.native.map(({path,...item})=>item)},{headers});
 }catch(e){return NextResponse.json({error:e instanceof Error?e.message:'MEDIA_SOURCE_UNAVAILABLE'},{status:409,headers});}
}