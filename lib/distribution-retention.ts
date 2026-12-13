import type {Gate} from './distribution-publication-gate';
export const DEFAULT_RETENTION_DAYS=30;
export type CampaignClosure={videoId:string;releaseId:string;sealed:boolean;completedAt:number;requiredSlots:string[];receipts:{slot:string;verified:boolean;remoteId:string}[];unresolvedJobs:number};
export function evaluateRetention(input:{publication:Gate;releaseId:string;websiteVerified:boolean;closure:CampaignClosure|null;archiveVerified:boolean;maintenanceExclusive:boolean;now:number;retentionDays?:number}){
 const deny=(code:string)=>({ready:false as const,code});
 const {publication,closure,now,releaseId}=input,days=input.retentionDays??DEFAULT_RETENTION_DAYS;
 if(!Number.isSafeInteger(days)||days<1||days>365||!Number.isSafeInteger(now))return deny('INVALID_RETENTION_POLICY');
 if(!publication.ready||!publication.websitePublished)return deny('PUBLICATION_REQUIRED');
 if(!input.websiteVerified)return deny('LIVE_WEBSITE_PROOF_REQUIRED');
 if(!closure||!closure.sealed||closure.videoId!==publication.videoId||closure.releaseId!==releaseId||closure.unresolvedJobs!==0)return deny('CAMPAIGN_CLOSURE_REQUIRED');
 const slots=new Set(closure.requiredSlots);
 if(!slots.size||slots.size!==closure.requiredSlots.length||closure.receipts.length!==slots.size||new Set(closure.receipts.map(r=>r.slot)).size!==slots.size||closure.receipts.some(r=>!slots.has(r.slot)||!r.verified||!r.remoteId)||new Set(closure.receipts.map(r=>r.remoteId)).size!==slots.size)return deny('DISTRIBUTION_RECEIPTS_REQUIRED');
 if(!Number.isSafeInteger(closure.completedAt)||closure.completedAt<Date.parse(publication.youtubePublishedAt)||closure.completedAt>now)return deny('COMPLETION_DATE_INVALID');
 const eligibleAt=closure.completedAt+days*86400000;
 if(now<eligibleAt)return {...deny('RECOVERY_RETENTION_ACTIVE'),eligibleAt};
 if(!input.archiveVerified)return deny('VERIFIED_ARCHIVE_REQUIRED');
 if(!input.maintenanceExclusive)return deny('EXCLUSIVE_MAINTENANCE_REQUIRED');
 return {ready:true as const,eligibleAt};
}