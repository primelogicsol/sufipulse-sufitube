import type {QueueSpec} from './distribution-schedule';
import {DAY} from './distribution-schedule';
import {DISTRIBUTION_EFFECTIVE_AT} from './distribution-publication-gate';
export const CAMPAIGN_POLICY='suaae-baseline-seven-v1';
export const REQUIRED_SLOTS=[
 ['youtube_shorts','sufipulse-youtube','short-1',0],
 ['youtube_shorts','sufipulse-youtube','short-2',2],
 ['youtube_shorts','sufipulse-youtube','short-3',5],
 ['youtube_shorts','sufipulse-youtube','short-4',8],
 ['facebook_link','sufipulse-facebook','release-card',0],
 ['facebook_link','zarf-e-noori-facebook','release-card',2],
 ['instagram_reels','sufipulse-instagram','release-reel',1],
] as const;
// These existing destinations were requested but are not yet certified.
// Do not silently waive them or make seven slots sufficient for media deletion.
export const UNRESOLVED_SCOPE=['facebook_video_archive_group','whatsapp_group','sufi_science_center','dr_kumar_foundation','interfaith_peace_bridge'] as const;
export const NOT_ONBOARDED=['telegram','pinterest','tiktok','x','threads','linkedin'] as const;
const hex=(v:string)=>/^[a-f0-9]{64}$/.test(v||'');
export const slotKey=(s:Pick<QueueSpec,'platform'|'accountKey'|'slot'>)=>[s.platform,s.accountKey,s.slot].join(':');
export type CampaignManifest={policy:typeof CAMPAIGN_POLICY;releaseId:string;draftId:string;videoId:string;publishedAt:number;productionFingerprint:string;source:string;planVersion:string;specs:QueueSpec[];unresolvedScope:readonly string[];notOnboarded:readonly string[]};
export function buildCampaignManifest(input:{draftId:string;releaseId:string;videoId:string;publishedAt:number;productionFingerprint:string;specs:QueueSpec[]}):CampaignManifest{
 const {draftId,releaseId,videoId,publishedAt,productionFingerprint,specs}=input;
 if(!/^draft_\d+_[a-f0-9]+$/i.test(draftId)||!releaseId||!/^[A-Za-z0-9_-]{11}$/.test(videoId)||!Number.isSafeInteger(publishedAt)||publishedAt<Date.parse(DISTRIBUTION_EFFECTIVE_AT)||!hex(productionFingerprint))throw Error('CAMPAIGN_IDENTITY_INVALID');
 const bySlot=new Map(specs.map(s=>[slotKey(s),s]));
 if(specs.length!==REQUIRED_SLOTS.length||bySlot.size!==REQUIRED_SLOTS.length)throw Error('CAMPAIGN_REQUIRED_SLOTS_INCOMPLETE');
 const ordered=REQUIRED_SLOTS.map(([platform,accountKey,slot,day])=>{
  const s=bySlot.get(slotKey({platform,accountKey,slot}));
  if(!s||s.videoId!==videoId||s.releaseId!==releaseId||!hex(s.source)||typeof s.planVersion!=='string'||s.dueAt!==publishedAt+day*DAY||s.expiresAt!==s.dueAt+2*DAY||!s.blockCode)throw Error('CAMPAIGN_SLOT_MISMATCH');
  if(platform==='facebook_link'?s.range!==null:!s.range||!Number.isFinite(s.range.start)||!Number.isFinite(s.range.end)||s.range.start<0||s.range.end-s.range.start<5||s.range.end-s.range.start>60.001)throw Error('CAMPAIGN_SLOT_MEDIA_INVALID');
  return {...s,range:s.range?{start:s.range.start,end:s.range.end}:null};
 });
 if(ordered.some(s=>s.source!==ordered[0].source||s.planVersion!==ordered[0].planVersion))throw Error('CAMPAIGN_PLAN_MISMATCH');
 const ranges=ordered.filter(s=>s.platform==='youtube_shorts').map(s=>JSON.stringify(s.range));
 if(new Set(ranges).size!==4)throw Error('CAMPAIGN_DUPLICATE_SHORT_RANGE');
 return {policy:CAMPAIGN_POLICY,draftId,releaseId,videoId,publishedAt,productionFingerprint,source:ordered[0].source,planVersion:ordered[0].planVersion,specs:ordered,unresolvedScope:[...UNRESOLVED_SCOPE],notOnboarded:[...NOT_ONBOARDED]};
}
export type CampaignReceipt={jobId:string;platform:string;accountKey:string;accountId:string;remoteId:string;videoId:string;productionFingerprint:string;source:string;planVersion:string;destination:string;assetSha256:string|null;evidenceSha256:string;verifiedAt:number};
export function validCampaignReceipt(r:CampaignReceipt,s:QueueSpec,m:CampaignManifest,jobId:string,now:number){
 return r.jobId===jobId&&r.platform===s.platform&&r.accountKey===s.accountKey&&/^[A-Za-z0-9_-]{1,150}$/.test(r.accountId||'')&&/^[A-Za-z0-9_-]{1,150}$/.test(r.remoteId||'')&&r.videoId===m.videoId&&r.productionFingerprint===m.productionFingerprint&&r.source===m.source&&r.planVersion===m.planVersion&&r.destination==='https://www.youtube.com/watch?v='+m.videoId&&(s.range?hex(r.assetSha256||''):r.assetSha256===null)&&hex(r.evidenceSha256)&&Number.isSafeInteger(r.verifiedAt)&&r.verifiedAt>=s.dueAt&&r.verifiedAt<=now;
}
export type CampaignJob={id:string;spec:QueueSpec;state:string;remoteId:string|null;receipt:CampaignReceipt|null};
export function assessCampaign(m:CampaignManifest,jobs:CampaignJob[],now:number){
 const blockers:string[]=[],expected=m.specs.map(slotKey);
 const bySlot=new Map(jobs.map(j=>[slotKey(j.spec),j]));
 let verified=0;
 const remote=new Set<string>();
 const slots=m.specs.map(s=>{
  const key=slotKey(s),j=bySlot.get(key);let code='PUBLICATION_RECEIPT_REQUIRED';
  if(!j)code='REQUIRED_JOB_MISSING';
  else if(JSON.stringify(j.spec)!==JSON.stringify(s))code='CAMPAIGN_JOB_PLAN_MISMATCH';
  else if(j.state!=='succeeded')code='JOB_'+j.state.toUpperCase();
  else if(j.receipt&&validCampaignReceipt(j.receipt,s,m,j.id,now)&&j.remoteId===j.receipt.remoteId){
   const identity=JSON.stringify([j.receipt.platform,j.receipt.accountId,j.receipt.remoteId]);
   if(remote.has(identity))code='DUPLICATE_REMOTE_RECEIPT';else{remote.add(identity);verified++;code='RECEIPT_VERIFIED';}
  }
  if(code!=='RECEIPT_VERIFIED')blockers.push(code);
  return {key,jobId:j?.id||null,state:j?.state||'missing',code};
 });
 if(jobs.length!==expected.length||bySlot.size!==jobs.length||jobs.some(j=>!expected.includes(slotKey(j.spec))))blockers.push('CAMPAIGN_UNEXPECTED_JOB');
 const baselineComplete=verified===expected.length&&blockers.length===0;
 // No final scope-closure mechanism is certified in this phase.
 if(m.unresolvedScope.length)blockers.push('ADDITIONAL_DESTINATION_SCOPE_UNRESOLVED');
 blockers.push('LIVE_RECEIPT_REVERIFICATION_AND_SCOPE_CERTIFICATION_REQUIRED');
 return {state:baselineComplete?'baseline_complete_scope_pending':'open',baselineComplete,required:expected.length,verified,unresolved:expected.length-verified,cleanupEligible:false,blockers:[...new Set(blockers)],slots};
}