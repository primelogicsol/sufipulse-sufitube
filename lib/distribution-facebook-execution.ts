import type {CampaignManifest,CampaignReceipt} from './distribution-campaign';
import type {QueueSpec} from './distribution-schedule';
export type FacebookIntent={campaignId:string;jobId:string;pageId:string;accountKey:string;videoId:string;message:string;destination:string;createdAt:number};
export type FacebookEvidence={id:string;pageId:string;message:string;destination:string;published:true;createdAt:number;permalink:string};
export function validFacebookIntent(i:FacebookIntent,s:QueueSpec,m:CampaignManifest,now:number){
 return s.platform==='facebook_link'&&s.range===null&&['sufipulse-facebook','zarf-e-noori-facebook'].includes(s.accountKey)&&i.accountKey===s.accountKey&&i.videoId===m.videoId&&i.destination==='https://www.youtube.com/watch?v='+m.videoId&&/^\d{1,30}$/.test(i.pageId)&&typeof i.message==='string'&&i.message.trim().length>0&&i.message.length<=400&&!/https?:\/\/|www\./i.test(i.message)&&Number.isSafeInteger(i.createdAt)&&i.createdAt>=s.dueAt&&i.createdAt<s.expiresAt&&i.createdAt<=now&&now-i.createdAt<=30000;
}
export function validFacebookPostId(id:string,pageId:string){return /^\d{1,30}$/.test(pageId)&&new RegExp('^'+pageId+'_\\d{1,40}$').test(id||'');}
export function verifyFacebookEvidence(i:FacebookIntent,id:string,p:any,now:number):FacebookEvidence|null{
 if(!validFacebookPostId(id,i.pageId)||p?.id!==id||p.from?.id!==i.pageId||p.is_published!==true||p.is_hidden!==false||p.message!==i.message)return null;
 const created=Date.parse(p.created_time||'');
 if(!Number.isFinite(created)||created<i.createdAt-60000||created>now)return null;
 const a=p.attachments?.data;
 if(!Array.isArray(a)||a.length!==1||a[0]?.unshimmed_url!==i.destination)return null;
 let u:URL;try{u=new URL(p.permalink_url);}catch{return null;}
 if(u.protocol!=='https:'||!['www.facebook.com','facebook.com'].includes(u.hostname)||u.username||u.password||u.port||u.hash)return null;
 return {id,pageId:i.pageId,message:i.message,destination:i.destination,published:true,createdAt:created,permalink:u.toString()};
}
export function buildFacebookReceipt(i:FacebookIntent,m:CampaignManifest,e:FacebookEvidence,sha:string,now:number):CampaignReceipt{
 return {jobId:i.jobId,platform:'facebook_link',accountKey:i.accountKey,accountId:i.pageId,remoteId:e.id,videoId:m.videoId,productionFingerprint:m.productionFingerprint,source:m.source,planVersion:m.planVersion,destination:i.destination,assetSha256:null,evidenceSha256:sha,verifiedAt:now};
}