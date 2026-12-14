import {NextRequest,NextResponse} from 'next/server';
import {requireAdmin} from '@/server/middleware/authenticate';
import {applyRateLimit,rateLimiters} from '@/server/middleware/rate-limit';
import {loadVerifiedRehearsal,REHEARSAL_DRAFTS} from '@/server/services/sufiwave-studio-pilot';
import {verifiedExternalBytes,externalAudioResponse} from '@/server/services/sufiwave-external-media';
export const dynamic='force-dynamic';
export const runtime='nodejs';
const reply=(error:string,status:number)=>NextResponse.json({error},{status,headers:{'Cache-Control':'private, no-store'}});
export async function GET(req:NextRequest){
 const auth=await requireAdmin(req);if(auth instanceof NextResponse)return auth;
 if(req.headers.get('sec-fetch-site')==='cross-site')return reply('Forbidden',403);
 const limited=await applyRateLimit(req,rateLimiters.strict);if(limited)return limited;
 const id=req.nextUrl.searchParams.get('draft')||'';
 if(!REHEARSAL_DRAFTS.some(d=>d===id))return reply('Recording unavailable',404);
 try{
  const source=await loadVerifiedRehearsal(id);
  const mp3=await verifiedExternalBytes(source.proof,req.signal);
  const latest=await requireAdmin(req);if(latest instanceof NextResponse)return latest;
  if(latest.id!==auth.id)return reply('Forbidden',403);
  const current=await loadVerifiedRehearsal(id);if(current.sha256!==source.sha256||current.proof.sourceHash!==source.proof.sourceHash)return reply('Master changed',409);
  const filename=current.preview.slug.replace(/[^a-zA-Z0-9_-]/g,'-')+'.mp3';
  return externalAudioResponse(mp3,null,filename);
 }catch{return reply('Private MP3 export unavailable. Please retry.',503);}
}
