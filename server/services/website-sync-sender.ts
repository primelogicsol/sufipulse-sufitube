import 'server-only';
import {signWebsiteSync,MAX_SYNC_BYTES} from './website-sync-auth';
import {verifyReleasePackage,type ReleasePackage} from './website-release-package';
export const WEBSITE_SYNC_ENDPOINT='https://sufipulse.com/api/internal/website-sync/stage';
export async function sendWebsiteStage(p:ReleasePackage,options:{apply?:boolean;key?:string;transport?:typeof fetch}={}){
 const {release}=verifyReleasePackage(p);
 const body=Buffer.from(JSON.stringify(p));
 if(body.length>MAX_SYNC_BYTES)throw Error('PACKAGE_TOO_LARGE');
 if(options.apply!==true)return {state:'dry_run' as const,digest:p.digest,releaseId:release.id,bytes:body.length};
 if(process.env.SUFIPULSE_WEBSITE_SYNC_SEND_ENABLED!=='true')throw Error('SYNC_SEND_DISABLED');
 const key=options.key||process.env.SUFIPULSE_WEBSITE_SYNC_SECRET||'';
 if(key.length<32)throw Error('SYNC_SECRET_REQUIRED');
 const stamp=String(Date.now());
 const res=await (options.transport||fetch)(WEBSITE_SYNC_ENDPOINT,{method:'POST',headers:{'Content-Type':'application/json','X-SufiPulse-Timestamp':stamp,'X-SufiPulse-Signature':signWebsiteSync(body,stamp,key)},body:new Uint8Array(body),redirect:'error',cache:'no-store',signal:AbortSignal.timeout(120000)});
 const r=await res.json().catch(()=>null);
 if(!res.ok||!r?.ok)throw Error('SYNC_STAGE_REJECTED');
 if(!['staged_not_published','already_staged'].includes(r.state)||r.digest!==p.digest||r.releaseId!==release.id||r.videoId!==release.youtubeId||r.captionCount!==4||r.publicationExecuted!==false)throw Error('SYNC_RECEIPT_MISMATCH');
 return {state:r.state as 'staged_not_published'|'already_staged',digest:p.digest,releaseId:release.id,videoId:r.videoId,captionCount:r.captionCount};
}
