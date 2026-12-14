import {NextRequest,NextResponse} from 'next/server';
import {requireAdmin} from '@/server/middleware/authenticate';
import {loadVerifiedRehearsal} from '@/server/services/sufiwave-studio-pilot';
import {verifiedExternalBytes,externalAudioResponse} from '@/server/services/sufiwave-external-media';
export const dynamic='force-dynamic';export const runtime='nodejs';
export async function GET(req:NextRequest){
 const admin=await requireAdmin(req);if(admin instanceof NextResponse)return admin;
 if(req.headers.get('sec-fetch-site')==='cross-site')return new Response(null,{status:403});
 try{const id=req.nextUrl.searchParams.get('draft')||'';const source=await loadVerifiedRehearsal(id);
 const bytes=await verifiedExternalBytes(source.proof,req.signal);
 const latest=await requireAdmin(req);if(latest instanceof NextResponse)return latest;
 if(latest.id!==admin.id)return new Response(null,{status:403});
 const current=await loadVerifiedRehearsal(id);if(current.proof.sourceHash!==source.proof.sourceHash||current.proof.timelineHash!==source.proof.timelineHash)return new Response(null,{status:409});
 return externalAudioResponse(bytes,req.headers.get('range'));
 }catch{return new Response(null,{status:503,headers:{'Cache-Control':'no-store'}});}
}
