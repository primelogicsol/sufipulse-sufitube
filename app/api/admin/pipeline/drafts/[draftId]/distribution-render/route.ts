import {NextRequest,NextResponse} from 'next/server';
import {requireAdmin} from '@/server/middleware/authenticate';
import {renderDistributionClip} from '@/server/services/distribution-render-service';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export async function POST(req:NextRequest,{params}:{params:Promise<{draftId:string}>}){
 const auth=await requireAdmin(req);if(auth instanceof NextResponse)return auth;
 const headers={'Cache-Control':'no-store'};
 try{
  const {draftId}=await params,b=await req.json();
  if(typeof b.source!=='string'||typeof b.version!=='string'||typeof b.start!=='number'||typeof b.end!=='number')throw new Error('INVALID_RENDER_REQUEST');
  const result=await renderDistributionClip(draftId,b);
  return NextResponse.json({receipt:result.receipt,cached:result.cached},{headers});
 }catch(e){const message=e instanceof Error?e.message:'RENDER_FAILED';return NextResponse.json({error:/^[A-Z_]+$/.test(message)?message:'RENDER_FAILED'},{status:409,headers});}
}