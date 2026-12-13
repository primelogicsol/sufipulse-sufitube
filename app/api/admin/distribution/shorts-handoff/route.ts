import {NextRequest,NextResponse} from 'next/server';
import {requireAdmin} from '@/server/middleware/authenticate';
import {inspectShortsHandoff} from '@/server/services/distribution-shorts-handoff';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(req:NextRequest){
 const auth=await requireAdmin(req);if(auth instanceof NextResponse)return auth;
 const headers={'Cache-Control':'no-store'};
 try{
  const p=req.nextUrl.searchParams;
  const r=await inspectShortsHandoff(p.get('campaignId')||'',p.get('jobId')||'',p.get('candidateId')||undefined);
  return NextResponse.json(r,{headers});
 }catch(e){const code=e instanceof Error&&/^[A-Z0-9_]+$/.test(e.message)?e.message:'SHORTS_HANDOFF_UNAVAILABLE';return NextResponse.json({error:code},{status:409,headers});}
}