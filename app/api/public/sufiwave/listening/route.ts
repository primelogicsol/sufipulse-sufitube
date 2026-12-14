import {NextRequest,NextResponse} from 'next/server';
import {getAuthUser,checkIsAdmin} from '@/server/middleware/authenticate';
import {applyRateLimit,rateLimiters} from '@/server/middleware/rate-limit';
import {crawlerRegistry} from '@/lib/crawler-registry';
import {getPublishedWaveSource} from '@/server/home-wave';
import {startWaveSession,updateWaveSession,verifyWaveSession} from '@/server/services/sufiwave-session-collection';
export const dynamic='force-dynamic';export const runtime='nodejs';
export async function POST(req:NextRequest){
 const reply=(x:unknown,status=200)=>NextResponse.json(x,{status,headers:{'Cache-Control':'no-store'}});
 if(req.headers.get('sec-fetch-site')==='cross-site'||req.headers.get('origin')&&req.headers.get('origin')!==req.nextUrl.origin)return reply({error:'Forbidden'},403);
 if(req.headers.get('sec-gpc')==='1'||req.headers.get('dnt')==='1'||crawlerRegistry.isBot(req.headers.get('user-agent')||''))return reply({recorded:false});
 try{
 if(checkIsAdmin(await getAuthUser(req)))return reply({recorded:false});
 const raw=await req.text();if(raw.length>2048)return reply({error:'Invalid request'},400);const b=JSON.parse(raw);
 if(typeof b.slug!=='string'||b.slug.length>200||!['start','update'].includes(b.action))return reply({error:'Invalid event'},400);
 const source=await getPublishedWaveSource(b.slug);if(!source)return reply({recorded:false},404);
 if(b.action==='start'){const limited=await applyRateLimit(req,rateLimiters.standard);if(limited)return limited;return reply({recorded:true,...await startWaveSession(source.release.id,source.record.revision,source.preview.duration)});}
 const c=verifyWaveSession(b.token);if(!c||c.releaseId!==source.release.id||c.revision!==source.record.revision||typeof b.listened!=='number'||!Number.isFinite(b.listened)||b.listened<0||b.listened>7200||typeof b.ended!=='boolean')return reply({error:'Invalid session'},400);
 return reply({recorded:await updateWaveSession(c,b.listened,b.ended)});
 }catch{return reply({recorded:false},503);}
}
