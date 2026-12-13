import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import {cmsServerStorage} from '@/lib/cms-storage-server';
import {getDraftDir,isValidDraftId} from '@/server/storage/pipeline-draft-storage';
import {DISTRIBUTION_EFFECTIVE_AT} from '@/lib/distribution-publication-gate';
import {buildDistributionSchedule} from '@/lib/distribution-schedule';
import {verifyDistributionPublication} from './distribution-publication-verifier';
import {loadClipPlan} from './distribution-clip-plan';
import {DistributionQueue,readCampaignSummaries} from './distribution-queue-store';
import {buildCampaignManifest} from '@/lib/distribution-campaign';
import {inspectNativeMediaSources} from './distribution-media-source';
import {requireCompletedUploadBinding} from './distribution-upload-integrity';
const queueFile=()=>path.join(path.dirname(path.dirname(getDraftDir('draft_0_0'))),'distribution-queue','queue.sqlite');
let busy=false;
/** Discover future campaign slots; all jobs remain blocked until real transports are certified. */
export async function reconcileDistributionQueue(apply=false){
 if(busy)return {ok:false,code:'QUEUE_DISCOVERY_BUSY'};
 if(apply&&process.env.SUFIPULSE_DISTRIBUTION_QUEUE_ENABLED!=='true')return {ok:false,code:'QUEUE_WRITES_DISABLED'};
 busy=true;
 let queue:DistributionQueue|undefined;
 try{
  if(apply)queue=new DistributionQueue(queueFile());
  const now=Date.now(),recovered=queue?.recover(now)||0;
  const candidates=cmsServerStorage.getAllReleases().filter(r=>r.status==='published'&&r.visibility==='public'&&!!r.youtubeId&&isValidDraftId(r.studioProduction?.draftId||'')&&Date.parse(r.publishedAt||'')>=Date.parse(DISTRIBUTION_EFFECTIVE_AT)&&Date.parse(r.publishedAt||'')>=now-10*86400000);
  const rows=[];
  for(const r of candidates.slice(0,20)){
   try{
    const proof=await verifyDistributionPublication(r.id);
    if(!proof.ready||!proof.websitePublished){rows.push({id:r.id,code:proof.ready?'WEBSITE_PUBLICATION_REQUIRED':proof.code});continue;}
    const plan=await loadClipPlan(r.studioProduction!.draftId);
    if(plan.stale||plan.videoId!==proof.videoId){rows.push({id:r.id,code:'CLIP_PLAN_CHANGED_RETRY'});continue;}
    const draftId=r.studioProduction!.draftId;
    const media=await inspectNativeMediaSources(draftId);
    const master=media.native.find(n=>n.key==='lyric_master_landscape');
    if(!master?.ready||media.native.length!==4||media.native.some(n=>!n.ready)||!media.audioMatches||!media.artwork||!media.cinematic)throw Error('PRODUCTION_SOURCE_INTEGRITY_FAILED');
    const session=JSON.parse(fs.readFileSync(path.join(getDraftDir(draftId),'youtube-upload-session.json'),'utf8'));
    if(session.releaseId!==r.id)throw Error('UPLOAD_SOURCE_RECEIPT_REQUIRED');
    requireCompletedUploadBinding(session,proof.videoId,media.sourceFingerprint,master.source.sha256);
    const specs=buildDistributionSchedule({proof,releaseId:r.id,source:plan.source,planVersion:plan.version,overrides:plan.overrides,recommended:plan.recommended,now,includeExpired:true});
    const manifest=buildCampaignManifest({draftId,releaseId:r.id,videoId:proof.videoId,publishedAt:Date.parse(proof.youtubePublishedAt),productionFingerprint:media.sourceFingerprint,specs});
    const sealed=queue?queue.sealCampaign(manifest,now):null;
    rows.push({id:r.id,campaign:sealed?sealed.result:'manifest_ready_dry_run',unresolvedScope:manifest.unresolvedScope,slots:specs.map((s,i)=>({platform:s.platform,accountKey:s.accountKey,slot:s.slot,dueAt:s.dueAt,code:s.expiresAt<=now?'SCHEDULE_WINDOW_EXPIRED':s.blockCode,...(sealed?sealed.jobs[i]:{})}))});
   }catch(e){const message=e instanceof Error?e.message:'QUEUE_DISCOVERY_FAILED';rows.push({id:r.id,code:/^[A-Z0-9_]+$/.test(message)?message:'QUEUE_DISCOVERY_FAILED'});}
  }
  return {ok:true,dryRun:!apply,candidates:candidates.length,scanned:Math.min(candidates.length,20),scanLimitReached:candidates.length>20,recovered,rows};
 }finally{queue?.close();busy=false;}
}
export function distributionQueueSnapshot(){
 const file=queueFile();
 if(!fs.existsSync(file))return {initialized:false,counts:[],jobs:[],events:[],campaigns:{total:0,rows:[]}};
 // Read-only access: do not create or migrate the queue from a status request.
 const {DatabaseSync}=require('node:sqlite') as typeof import('node:sqlite');
 const db=new DatabaseSync(file,{readOnly:true});
 try{return {initialized:true,campaigns:readCampaignSummaries(db,Date.now()),counts:db.prepare('SELECT state,count(*) AS count FROM jobs GROUP BY state').all(),jobs:db.prepare('SELECT id,state,code,due_at,expires_at,next_at,attempts,account_key,platform,remote_id FROM jobs ORDER BY due_at DESC,id LIMIT 100').all(),events:db.prepare('SELECT * FROM events ORDER BY seq DESC LIMIT 50').all()};}finally{db.close();}
}