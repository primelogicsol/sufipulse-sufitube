import {NextRequest,NextResponse} from 'next/server';
import {requireAdmin,getAuthUser,checkIsAdmin} from '@/server/middleware/authenticate';
import {broadcastControl} from '@/server/storage/sufi-fm-broadcast-control';
import {activeProgramme,checkedSlot,acquireSession,releaseSession,privatePlayout,ffmpegAvailable} from '@/server/services/sufi-fm-playout';
import {slotAt} from '@/lib/sufi-fm-playout';
import {isPrivateAudioStreamConfigured} from '@/server/integrations/private-audio-connection-resolver';
export const dynamic='force-dynamic';
export const runtime='nodejs';
const fail=(error:string,status:number)=>NextResponse.json({error},{status,headers:{'Cache-Control':'no-store'}});
export async function GET(req:NextRequest){
 const auth=await requireAdmin(req);if(auth instanceof NextResponse)return auth;
 if(req.headers.get('sec-fetch-site')==='cross-site')return fail('Forbidden',403);
 if(req.headers.has('range'))return fail('Live rehearsal is not seekable',416);
 let lease:string|null=null;
 try{
 const c=broadcastControl.read(),p=activeProgramme(c);
 if(c.mode!=='private_armed'||!p||p.request.territory!=='WORLDWIDE')return fail('Private rehearsal is not armed',409);
 const slot=slotAt(p,Date.now());if(!slot)return fail('No active eligible programme slot',409);
 await checkedSlot(p,slot);if(!isPrivateAudioStreamConfigured()||!await ffmpegAvailable())return fail('Streaming dependency unavailable',503);
 lease=acquireSession();if(!lease)return fail('Another private rehearsal session is active',409);
 return new Response(privatePlayout(c,req.signal,lease,async()=>{const current=await getAuthUser(req);return current?.id===auth.id&&checkIsAdmin(current)}),{headers:{'Content-Type':'audio/mpeg','Cache-Control':'private, no-store, max-age=0','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin','X-Accel-Buffering':'no','X-SufiPulse-Stream-Scope':'private-rehearsal'}});
 }catch{if(lease)releaseSession(lease);return fail('Private stream unavailable',503);}
}
