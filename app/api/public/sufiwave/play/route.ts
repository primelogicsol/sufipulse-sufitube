import {getPublishedWaveSource} from '@/server/home-wave';
import {verifiedExternalBytes,externalAudioResponse} from '@/server/services/sufiwave-external-media';
export const dynamic='force-dynamic';export const runtime='nodejs';
export async function GET(req:Request){
 const unavailable=()=>new Response(null,{status:404,headers:{'Cache-Control':'no-store'}});
 if(req.headers.get('sec-fetch-site')==='cross-site')return unavailable();
 try{const slug=new URL(req.url).searchParams.get('track')||'',source=await getPublishedWaveSource(slug);if(!source)return unavailable();
 const bytes=await verifiedExternalBytes(source.proof,req.signal),latest=await getPublishedWaveSource(slug);
 if(!latest||latest.record.revision!==source.record.revision||latest.proof.sourceHash!==source.proof.sourceHash)return unavailable();
 return externalAudioResponse(bytes,req.headers.get('range'));
 }catch{return unavailable();}
}
