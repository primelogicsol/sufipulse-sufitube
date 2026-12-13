import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {getDraftDir} from '@/server/storage/pipeline-draft-storage';
import {cmsServerStorage} from '@/lib/cms-storage-server';
import {DISTRIBUTION_EFFECTIVE_AT} from '@/lib/distribution-publication-gate';
import {coordinateJobs,type JobInput} from '@/lib/distribution-coordinator';
import {readCampaignStatus} from './distribution-queue-store';
import {reconcileWebsiteReleases} from './distribution-website-publisher';
import {reconcileDistributionQueue} from './distribution-queue-worker';
import {facebookConfig} from './distribution-facebook-transport';
import {instagramConfig} from './distribution-instagram-transport';
import {readReleaseIntelligence} from './unified-release-intelligence';
import {zeroMediaInventory} from './distribution-zero-media-inventory';
import {publicInstitutionalFeed} from './distribution-institutional';
import {institutionKeys} from '@/lib/distribution-institutional';
const queueFile=()=>path.join(path.dirname(path.dirname(getDraftDir('draft_0_0'))),'distribution-queue','queue.sqlite');
const flags=['SUFIPULSE_AUTO_WEBSITE_PUBLISH','SUFIPULSE_DISTRIBUTION_QUEUE_ENABLED','SUFIPULSE_FACEBOOK_DISPATCH_ENABLED','SUFIPULSE_INSTAGRAM_DISPATCH_ENABLED','SUFIPULSE_INSTITUTIONAL_DISTRIBUTION_ENABLED','SUFIPULSE_RELEASE_INTELLIGENCE_WRITE_ENABLED','SUFIPULSE_ZERO_MEDIA_CLEANUP_ENABLED'] as const;
export function readCoordinatorQueue(file=queueFile(),now=Date.now()){
 if(!fs.existsSync(file))return {initialized:false,campaigns:0,...coordinateJobs([],now)};
 const db=new DatabaseSync(file,{readOnly:true});
 try{
  db.exec('BEGIN');
  const table=(name:string)=>!!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(name);
  const count=Number(db.prepare('SELECT count(*) AS n FROM jobs').get()?.n||0);
  if(count>10000)throw Error('COORDINATOR_INVENTORY_LIMIT');
  const campaigns=table('campaigns')?db.prepare('SELECT id FROM campaigns').all():[];
  const slots=new Map<string,{key:string;code:string}>();
  for(const c of campaigns){
   const v=readCampaignStatus(db,String(c.id),now);
   for(const s of v.slots)if(s.jobId){if(slots.has(s.jobId))throw Error('COORDINATOR_CAMPAIGN_CONFLICT');slots.set(s.jobId,{key:s.key,code:s.code});}
  }
  const fb=table('facebook_dispatch'),ig=table('instagram_dispatch');
  const jobs:JobInput[]=db.prepare('SELECT id,platform,account_key,state,code,due_at,expires_at,next_at FROM jobs').all().map(j=>{
   const id=String(j.id),f=fb?db.prepare('SELECT state,candidate_id FROM facebook_dispatch WHERE job_id=?').get(id):undefined,g=ig?db.prepare('SELECT state,container_id,media_id FROM instagram_dispatch WHERE job_id=?').get(id):undefined;
   const slot=slots.get(id);
   return {id,platform:String(j.platform),accountKey:String(j.account_key),state:String(j.state),code:String(j.code),dueAt:Number(j.due_at),expiresAt:Number(j.expires_at),nextAt:Number(j.next_at),sealed:!!slot&&slot.code!=='CAMPAIGN_JOB_PLAN_MISMATCH'&&!(f&&g),receiptVerified:slot?.code==='RECEIPT_VERIFIED',...(f?{dispatch:{state:String(f.state),candidate:!!f.candidate_id,container:false}}:g?{dispatch:{state:String(g.state),candidate:!!g.media_id,container:!!g.container_id}}:{})};
  });
  const result={initialized:true,campaigns:campaigns.length,...coordinateJobs(jobs,now)};
  db.exec('COMMIT');return result;
 }finally{db.close();}
}
/** Read-only central status, no provider request, mutation or secret output. */
export async function coordinatorStatus(){
 const now=Date.now(),all=cmsServerStorage.getAllReleases();
 const queue=readCoordinatorQueue(queueFile(),now),analytics=await readReleaseIntelligence(),storage=zeroMediaInventory();
 const config={facebookUSA:!!facebookConfig('sufipulse-facebook'),facebookZarf:!!facebookConfig('zarf-e-noori-facebook'),instagram:!!instagramConfig()};
 return {mode:'read_only' as const,observedAt:new Date(now).toISOString(),executionAllowed:false,automaticCleanupEnabled:false,flags:Object.fromEntries(flags.map(k=>[k,process.env[k]==='true'])),config,
 registry:{total:all.length,privateUploadCandidates:all.filter(r=>r.status==='approved'&&r.visibility==='private'&&!!r.studioProduction?.draftId&&!!r.youtubeId).length,newPublicStudioReleases:all.filter(r=>r.status==='published'&&r.visibility==='public'&&!!r.studioProduction?.draftId&&!!r.youtubeId&&Date.parse(r.publishedAt||'')>=Date.parse(DISTRIBUTION_EFFECTIVE_AT)).length},
 queue,analytics:{total:analytics.total,observedAt:analytics.observedAt,observedReleaseCount:analytics.observedReleaseCount,releaseCount:analytics.releaseCount,platformStatus:analytics.platformStatus},
 institutions:institutionKeys.map(key=>({key,centralCards:publicInstitutionalFeed(key).length,receiverCertified:false})),
 storage:{drafts:storage.rows.length,mediaBytes:storage.rows.reduce((n,r)=>n+r.mediaBytes,0),eligibleBytes:storage.eligibleBytes,retentionDays:storage.retentionDays},
 blockers:['TRUSTED_PROVIDER_CERTIFICATION_REQUIRED','SHORTS_RELATED_VIDEO_VERIFICATION_REQUIRED','INSTAGRAM_STAGING_AND_PROFILE_ROUTE_REQUIRED','INSTITUTIONAL_RECEIVER_CERTIFICATION_REQUIRED','ADDITIONAL_DESTINATION_SCOPE_UNRESOLVED','CLEANUP_EXECUTION_CERTIFICATION_REQUIRED']};
}
/** Ordered live read-only proof pass. No provider POST, queue/CMS write, or deletion.
 * Existing adapters remain isolated until real certificate collectors exist. */
let active=false;
export async function coordinatorDryRun(){
 if(active)throw Error('COORDINATOR_BUSY');
 active=true;
 try{
  const website=await reconcileWebsiteReleases(false);
  const queue=await reconcileDistributionQueue(false);
  return {dryRun:true,website,discovery:queue,status:await coordinatorStatus(),publicationExecuted:false,cleanupExecuted:false};
 }finally{active=false;}
}