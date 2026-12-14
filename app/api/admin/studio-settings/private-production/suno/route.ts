import {NextRequest,NextResponse} from 'next/server';
import {requireAdmin} from '@/server/middleware/authenticate';
import {applyRateLimit,rateLimiters} from '@/server/middleware/rate-limit';
import {beginSunoAuthorization,completeSunoAuthorization,disconnectSunoSource,probeRenewableAudio,renewableSourceStatus} from '@/server/services/sufi-suno-renewable-source';
export const dynamic='force-dynamic';export const runtime='nodejs';
const json=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
export async function GET(req:NextRequest){const admin=await requireAdmin(req);if(admin instanceof NextResponse)return admin;return json(renewableSourceStatus());}
export async function POST(req:NextRequest){
 const admin=await requireAdmin(req);if(admin instanceof NextResponse)return admin;
 if(req.headers.get('sec-fetch-site')==='cross-site'||req.headers.get('origin')&&req.headers.get('origin')!==req.nextUrl.origin)return json({error:'Forbidden'},403);
 const limited=await applyRateLimit(req,rateLimiters.strict);if(limited)return limited;
 try{
  const body=await req.json();
  if(body.action==='complete'){
   const clear=(response:NextResponse)=>{response.cookies.set('suno_oauth_callback','',{httpOnly:true,sameSite:'lax',secure:req.nextUrl.protocol==='https:',path:'/api/admin/studio-settings/private-production/suno',maxAge:0});return response;};
   try{
    const raw=req.cookies.get('suno_oauth_callback')?.value;if(!raw)throw Error('CALLBACK_MISSING');
    const data=JSON.parse(raw);if(typeof data.state!=='string'||typeof data.code!=='string')throw Error('INVALID_CALLBACK');
    await completeSunoAuthorization(admin.id,data.state,data.code);return clear(json({success:true}));
   }catch{return clear(json({error:'Authorization expired or could not be completed. Connect Suno again.'},409));}
  }
  if(body.action==='connect')return json({authorizationUrl:await beginSunoAuthorization(admin.id)});
  if(body.action==='disconnect'){await disconnectSunoSource();return json({success:true});}
  if(body.action==='probe'){const value=String(body.song||'').trim();const id=/^[0-9a-f-]{36}$/i.test(value)?value:/^https:\/\/(?:www\.)?suno\.com\/song\/([0-9a-f-]{36})(?:[?#].*)?$/i.exec(value)?.[1];if(!id)return json({error:'Enter a Suno song link or asset ID'},400);return json(await probeRenewableAudio(id));}
  return json({error:'Unsupported action'},400);
 }catch(e){const code=e instanceof Error?e.message:'';return json({error:['SUNO_CONNECTION_REQUIRED','DOWNLOAD_CREDIT_APPROVAL_REQUIRED','CONNECTION_BUSY','CALLBACK_CONFIGURATION_REQUIRED'].includes(code)?code:'Official source connection or probe unavailable'},503);}
}
