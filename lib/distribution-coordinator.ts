export type JobInput={id:string;platform:string;accountKey:string;state:string;code:string;dueAt:number;expiresAt:number;nextAt:number;sealed:boolean;receiptVerified:boolean;dispatch?:{state:string;candidate:boolean;container:boolean}};
export type Action='wait'|'expired_review'|'manual_review'|'verify_existing'|'advance_container'|'prepare'|'studio_handoff'|'verified'|'blocked';
export function coordinateJob(j:JobInput,now:number):{action:Action;code:string;executionAllowed:false}{
 const out=(action:Action,code:string)=>({action,code,executionAllowed:false as const});
 if(!Number.isSafeInteger(now)||!Number.isSafeInteger(j.dueAt)||!Number.isSafeInteger(j.expiresAt)||!Number.isSafeInteger(j.nextAt)||j.expiresAt<=j.dueAt)return out('manual_review','INVALID_JOB_TIMING');
 if(!j.sealed)return out('manual_review','SEALED_CAMPAIGN_REQUIRED');
 if(j.code==='PLAN_CHANGED_REVIEW_REQUIRED')return out('manual_review',j.code);
 if(j.state==='succeeded')return j.receiptVerified&&(!j.dispatch||j.dispatch.state==='verified')?out('verified','RECORDED_RECEIPT_LIVE_RECHECK_PENDING'):out('manual_review','VERIFIED_RECEIPT_REQUIRED');
 if(j.dispatch){
  const d=j.dispatch;
  if(j.platform==='facebook_link'&&['sending','reconcile'].includes(j.state)&&['candidate','reconcile','intent'].includes(d.state)&&d.candidate)return out('verify_existing','FACEBOOK_READBACK_REQUIRED');
  if(j.platform==='instagram_reels'&&j.state==='reconcile'&&d.state==='candidate'&&d.candidate&&d.container)return out('verify_existing','INSTAGRAM_READBACK_REQUIRED');
  if(j.platform==='instagram_reels'&&j.state==='reconcile'&&d.state==='container'&&d.container&&!d.candidate)return now<j.expiresAt&&now>=j.dueAt?out('advance_container','FRESH_CERTIFICATION_AND_CONTAINER_STATUS_REQUIRED'):out('expired_review','CONTAINER_OUTSIDE_PUBLICATION_WINDOW');
  return out('manual_review','UNKNOWN_OR_INCONSISTENT_DISPATCH_OUTCOME');
 }
 if(['sending','reconcile','leased','failed'].includes(j.state))return out('manual_review','QUEUE_RECOVERY_OR_PROVIDER_REVIEW_REQUIRED');
 if(j.state==='expired'||now>=j.expiresAt)return out('expired_review','SCHEDULE_WINDOW_EXPIRED');
 if(!['blocked','scheduled'].includes(j.state))return out('manual_review','UNKNOWN_JOB_STATE');
 if(now<j.dueAt||now<j.nextAt)return out('wait','NOT_DUE');
 if(j.platform==='youtube_shorts')return out('studio_handoff','RELATED_VIDEO_STUDIO_VERIFICATION_REQUIRED');
 if(j.platform==='facebook_link'||j.platform==='instagram_reels')return out('prepare','TRUSTED_ACCOUNT_SOURCE_AND_ROUTE_CERTIFICATION_REQUIRED');
 return out('blocked','UNSUPPORTED_DESTINATION');
}
const priority:Record<Action,number>={verify_existing:0,manual_review:1,expired_review:2,advance_container:3,prepare:4,studio_handoff:5,blocked:6,wait:7,verified:8};
export function coordinateJobs(jobs:JobInput[],now:number,limit=100){
 const seen=new Set<string>();
 if(jobs.some(j=>{if(!j.id||seen.has(j.id))return true;seen.add(j.id);return false;}))throw Error('DUPLICATE_JOB_IDENTITY');
 const all=jobs.map(j=>({...j,...coordinateJob(j,now)})).sort((a,b)=>priority[a.action]-priority[b.action]||a.dueAt-b.dueAt||a.id.localeCompare(b.id));
 const counts:Partial<Record<Action,number>>={};for(const j of all)counts[j.action]=(counts[j.action]||0)+1;
 return {total:all.length,counts,rows:all.slice(0,Math.max(1,Math.min(200,limit))),truncated:all.length>Math.max(1,Math.min(200,limit)),executionAllowed:false as const,cleanupEligible:false as const};
}