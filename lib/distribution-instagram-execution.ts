import type {CampaignManifest,CampaignReceipt} from './distribution-campaign';
import type {QueueSpec} from './distribution-schedule';
export type ReelIntent={campaignId:string;jobId:string;accountId:string;username:string;videoId:string;source:string;planVersion:string;productionFingerprint:string;start:number;end:number;clipSha256:string;coverSha256:string;videoUrl:string;coverUrl:string;caption:string;destination:string;profileRoute:string;createdAt:number};
export type ReelEvidence={id:string;containerId:string;accountId:string;username:string;caption:string;permalink:string;publishedAt:number;destinationKind:'profile_route';profileRoute:string;originalDestination:string};
export const instagramId=(v:unknown):v is string=>typeof v==='string'&&/^\d{1,30}$/.test(v);
const hex=(v:string)=>/^[a-f0-9]{64}$/.test(v||'');
function asset(url:string,sha:string,ext:string){try{const u=new URL(url);return u.origin==='https://sufipulse.com'&&!u.username&&!u.password&&!u.hash&&u.pathname==='/distribution-media/'+sha+'.'+ext&&!u.search;}catch{return false;}}
export function validReelIntent(i:ReelIntent,s:QueueSpec,m:CampaignManifest,now:number){
 return s.platform==='instagram_reels'&&s.accountKey==='sufipulse-instagram'&&!!s.range&&i.start===s.range.start&&i.end===s.range.end&&i.videoId===m.videoId&&i.source===m.source&&i.planVersion===m.planVersion&&i.productionFingerprint===m.productionFingerprint&&instagramId(i.accountId)&&i.username==='sufipulseusa'&&hex(i.clipSha256)&&hex(i.coverSha256)&&asset(i.videoUrl,i.clipSha256,'mp4')&&asset(i.coverUrl,i.coverSha256,'jpg')&&i.destination==='https://www.youtube.com/watch?v='+m.videoId&&i.profileRoute==='https://sufipulse.com/listen'&&typeof i.caption==='string'&&i.caption.length<=2200&&i.caption.trim().length>0&&i.caption.includes('link in our profile')&&Number.isSafeInteger(i.createdAt)&&i.createdAt>=s.dueAt&&i.createdAt<s.expiresAt&&i.createdAt<=now&&now-i.createdAt<=30000;
}
export function verifyReelEvidence(i:ReelIntent,containerId:string,id:string,container:any,p:any,now:number):ReelEvidence|null{
 if(!instagramId(id)||!instagramId(containerId)||container?.id!==containerId||container.status_code!=='PUBLISHED'||p?.id!==id||p.owner?.id!==i.accountId||p.username!==i.username||p.media_type!=='VIDEO'||p.media_product_type!=='REELS'||p.caption!==i.caption)return null;
 const ts=Date.parse(p.timestamp||'');if(!Number.isFinite(ts)||ts<i.createdAt-60000||ts>now)return null;
 let u:URL;try{u=new URL(p.permalink);}catch{return null;}
 if(!['https://www.instagram.com','https://instagram.com'].includes(u.origin)||u.username||u.password||u.search||u.hash||!/^\/reel\/[A-Za-z0-9_-]+\/?$/.test(u.pathname))return null;
 return {id,containerId,accountId:i.accountId,username:i.username,caption:i.caption,permalink:u.toString(),publishedAt:ts,destinationKind:'profile_route',profileRoute:i.profileRoute,originalDestination:i.destination};
}
export function buildReelReceipt(i:ReelIntent,m:CampaignManifest,e:ReelEvidence,sha:string,now:number):CampaignReceipt{
 return {jobId:i.jobId,platform:'instagram_reels',accountKey:'sufipulse-instagram',accountId:i.accountId,remoteId:e.id,videoId:m.videoId,productionFingerprint:m.productionFingerprint,source:m.source,planVersion:m.planVersion,destination:i.destination,assetSha256:i.clipSha256,evidenceSha256:sha,verifiedAt:now};
}