import {NextResponse} from 'next/server';
import {authenticateWebsiteSync,validWebsiteSyncHeaders,readWebsiteSyncBody} from '@/server/services/website-sync-auth';
import {stageWebsitePackage,verifyWebsiteSyncRemote} from '@/server/services/website-sync-stage';

import {DATA_DIR} from '@/lib/server-data-dir';


export const runtime='nodejs';
export const dynamic='force-dynamic';
const reply=(body:object,status:number)=>NextResponse.json(body,{status,headers:{'Cache-Control':'no-store'}});
export async function POST(request:Request){
 const key=process.env.SUFIPULSE_WEBSITE_SYNC_SECRET||'',stamp=request.headers.get('x-sufipulse-timestamp')||'',signature=request.headers.get('x-sufipulse-signature')||'';
 if(!validWebsiteSyncHeaders(stamp,signature,key))return reply({ok:false,code:'UNAUTHORIZED'},401);
 try{
  const bytes=await readWebsiteSyncBody(request);
  if(!authenticateWebsiteSync(bytes,stamp,signature,key))return reply({ok:false,code:'UNAUTHORIZED'},401);
  if(process.env.SUFIPULSE_WEBSITE_SYNC_STAGE_ENABLED!=='true'||(process.env.RELEASE_STORAGE_BACKEND||'filesystem')!=='filesystem')return reply({ok:false,code:'SYNC_STAGE_DISABLED'},409);
  const {cmsServerStorage}=await import('@/lib/cms-storage-server');
  const {getYouTubeConnection,CANONICAL_CHANNEL_ID}=await import('@/lib/youtube-connection');
  const pkg=JSON.parse(bytes.toString('utf8'));
  const receipt=await stageWebsitePackage(DATA_DIR,pkg,cmsServerStorage.getAllReleases(),async r=>{
   const conn=await getYouTubeConnection(),token=await conn.getAccessToken();if(!token)throw Error('YOUTUBE_REAUTH_REQUIRED');
   const get=(resource:string)=>fetch('https://www.googleapis.com/youtube/v3/'+resource,{headers:{Authorization:'Bearer '+token},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000)});
   const owner=await get('channels?part=id&mine=true');
   if(!owner.ok||!(await owner.json()).items?.some((i:any)=>i.id===CANONICAL_CHANNEL_ID))throw Error('YOUTUBE_CHANNEL_OWNERSHIP_REQUIRED');
   return verifyWebsiteSyncRemote(r,get,CANONICAL_CHANNEL_ID);
  });
  return reply({ok:true,...receipt,publicationExecuted:false},200);
 }catch(e){const code=e instanceof Error&&/^[A-Z0-9_]+$/.test(e.message)?e.message:'SYNC_STAGE_FAILED';return reply({ok:false,code},code==='PACKAGE_TOO_LARGE'?413:409);}
}
