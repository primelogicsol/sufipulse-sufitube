import {NextRequest,NextResponse} from 'next/server';
import {requireAuth,checkIsAdmin} from '@/server/middleware/authenticate';
import {applyRateLimit,rateLimiters} from '@/server/middleware/rate-limit';
import {getPublishedWaveSource} from '@/server/home-wave';
import {verifiedExternalBytes,externalAudioResponse} from '@/server/services/sufiwave-external-media';
import {recordWaveDownload} from '@/server/services/sufiwave-session-collection';
import {crawlerRegistry} from '@/lib/crawler-registry';
export const dynamic='force-dynamic';export const runtime='nodejs';
export async function GET(req:NextRequest){
 const unavailable=()=>new Response(null,{status:404,headers:{'Cache-Control':'no-store'}});
 if(req.headers.get('sec-fetch-site')==='cross-site')return unavailable();
 const user=await requireAuth(req);if(user instanceof NextResponse)return user;
 const limited=await applyRateLimit(req,rateLimiters.strict);if(limited)return limited;
 try{const slug=req.nextUrl.searchParams.get('track')||'',source=await getPublishedWaveSource(slug);
 if(!source?.record.downloadRequested)return unavailable();
 let bytes:Buffer;
 try{bytes=await verifiedExternalBytes(source.proof,req.signal);}catch{return NextResponse.json({error:'Audio temporarily unavailable. Please retry.'},{status:503,headers:{'Cache-Control':'private, no-store'}});}
 const latest=await getPublishedWaveSource(slug);
 const auth=await requireAuth(req);if(auth instanceof NextResponse)return auth;
 if(auth.id!==user.id||!latest?.record.downloadRequested||latest.record.revision!==source.record.revision||latest.proof.sourceHash!==source.proof.sourceHash)return unavailable();
 const response=externalAudioResponse(bytes,null,slug+'.mp3');
 if(checkIsAdmin(auth)||req.headers.get('dnt')==='1'||req.headers.get('sec-gpc')==='1'||crawlerRegistry.isBot(req.headers.get('user-agent')||''))return response;
 let offset=0,recorded=false;
 const stream=new ReadableStream<Uint8Array>({async pull(controller){
 if(req.signal.aborted){controller.close();return;}
 if(offset<bytes.length){const end=Math.min(bytes.length,offset+65536);controller.enqueue(new Uint8Array(bytes.subarray(offset,end)));offset=end;return;}
 if(!recorded){recorded=true;try{await recordWaveDownload(source.release.id);}catch{/* Analytics outage never blocks download */}}
 controller.close();
 }});
 return new Response(stream,{status:200,headers:response.headers});
 }catch{return unavailable();}
}
