import {NextRequest,NextResponse} from 'next/server';
import {requireAdmin} from '@/server/middleware/authenticate';
import {applyRateLimit,rateLimiters} from '@/server/middleware/rate-limit';
import {broadcastControl} from '@/server/storage/sufi-fm-broadcast-control';
import {sufiFMProgrammes} from '@/server/storage/sufi-fm-programmes';
import {activeProgramme,checkArm,ffmpegAvailable} from '@/server/services/sufi-fm-playout';
import {slotAt} from '@/lib/sufi-fm-playout';
import {isPrivateAudioStreamConfigured} from '@/server/integrations/private-audio-connection-resolver';
export const dynamic='force-dynamic';
export const runtime='nodejs';
const reply=(d:unknown,status=200)=>NextResponse.json(d,{status,headers:{'Cache-Control':'no-store'}});
export async function GET(req:NextRequest){
 const auth=await requireAdmin(req);if(auth instanceof NextResponse)return auth;
 try{const control=broadcastControl.read(),p=activeProgramme(control),slot=p?slotAt(p,Date.now()):null;
 return reply({control,publicBroadcastEnabled:false,ffmpeg:await ffmpegAvailable(),sourceConfigured:isPrivateAudioStreamConfigured(),currentSlot:slot?{title:slot.title,startAt:slot.startAt,endAt:slot.endAt}:null,programmes:sufiFMProgrammes.list().filter(p=>p.status==='draft'&&Date.parse(p.request.startAt)+p.request.minutes*60000>Date.now()).map(p=>({id:p.id,title:p.request.title,startAt:p.request.startAt,territory:p.request.territory,gapMs:p.gapMs,slots:p.slots.length}))});}catch{return reply({error:'Unable to read broadcast control'},500);}
}
export async function POST(req:NextRequest){
 const auth=await requireAdmin(req);if(auth instanceof NextResponse)return auth;
 const limit=await applyRateLimit(req,rateLimiters.strict);if(limit)return limit;
 const origin=req.headers.get('origin');if(origin&&origin!==new URL(req.url).origin)return reply({error:'Invalid origin'},403);
 try{const b=await req.json();if(!Number.isSafeInteger(b.revision)||b.revision<0)return reply({error:'Control revision required'},400);
 if(b.action==='stop')return reply({control:broadcastControl.change(b.revision,'stopped',null,auth.id),publicBroadcastEnabled:false});
 if(b.action!=='arm'||b.confirmPrivate!==true||typeof b.programmeId!=='string')return reply({error:'Only confirmed private rehearsal is supported'},400);
 const p=sufiFMProgrammes.list().find(p=>p.id===b.programmeId);if(!p)return reply({error:'Programme not found'},404);
 if(p.request.territory!=='WORLDWIDE')return reply({error:'Private stream requires worldwide rights; territorial enforcement is not implemented'},400);
 await checkArm(p);return reply({control:broadcastControl.change(b.revision,'private_armed',p.id,auth.id),publicBroadcastEnabled:false});
 }catch(e){return reply({error:e instanceof Error&&/Programme|programme|FFmpeg|audio connection|rights|timeline|gap duration|Control revision|Audio source/i.test(e.message)?e.message:'Broadcast control request failed'},409);}
}
