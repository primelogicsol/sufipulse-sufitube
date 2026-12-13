import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import type {QueueSpec} from '@/lib/distribution-schedule';
import {buildCampaignManifest,assessCampaign,validCampaignReceipt,type CampaignManifest,type CampaignReceipt} from '@/lib/distribution-campaign';
import {validFacebookIntent,validFacebookPostId,buildFacebookReceipt,verifyFacebookEvidence,type FacebookIntent,type FacebookEvidence} from '@/lib/distribution-facebook-execution';
import {validReelIntent,instagramId,buildReelReceipt,verifyReelEvidence,type ReelIntent,type ReelEvidence} from '@/lib/distribution-instagram-execution';
type State='blocked'|'scheduled'|'leased'|'sending'|'reconcile'|'succeeded'|'failed'|'expired';
type Row={id:string;spec:string;state:State;due_at:number;expires_at:number;next_at:number;attempts:number;lease:string|null;lease_until:number|null;code:string;last_send_at:number|null;remote_id:string|null;account_key:string;platform:string};
const hash=(x:unknown)=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
const codeOK=(s:string)=>/^[A-Z0-9_]{1,100}$/.test(s);
export class DistributionQueue {
 private db:DatabaseSync;
 constructor(file:string){
  fs.mkdirSync(path.dirname(file),{recursive:true});
  this.db=new DatabaseSync(file);
  this.db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');
  this.db.exec("CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, spec TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('blocked','scheduled','leased','sending','reconcile','succeeded','failed','expired')), due_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, next_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, lease TEXT, lease_until INTEGER, code TEXT NOT NULL, last_send_at INTEGER, remote_id TEXT, account_key TEXT NOT NULL, platform TEXT NOT NULL);");
  this.db.exec('CREATE INDEX IF NOT EXISTS queue_due ON jobs(state,next_at); CREATE INDEX IF NOT EXISTS queue_account ON jobs(account_key,state,last_send_at); CREATE UNIQUE INDEX IF NOT EXISTS queue_remote ON jobs(platform,account_key,remote_id) WHERE remote_id IS NOT NULL; CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY, job_id TEXT NOT NULL, at INTEGER NOT NULL, state TEXT NOT NULL, code TEXT NOT NULL); CREATE TABLE IF NOT EXISTS campaigns (id TEXT PRIMARY KEY, release_id TEXT NOT NULL UNIQUE, video_id TEXT NOT NULL UNIQUE, manifest TEXT NOT NULL, manifest_sha TEXT NOT NULL, sealed_at INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS campaign_receipts (job_id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, receipt TEXT NOT NULL, recorded_at INTEGER NOT NULL, platform TEXT NOT NULL, account_id TEXT NOT NULL, remote_id TEXT NOT NULL, UNIQUE(platform,account_id,remote_id)); CREATE TABLE IF NOT EXISTS facebook_dispatch (job_id TEXT PRIMARY KEY,campaign_id TEXT NOT NULL,page_id TEXT NOT NULL,account_key TEXT NOT NULL,intent TEXT NOT NULL,state TEXT NOT NULL,candidate_id TEXT UNIQUE,evidence TEXT,sent_at INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS instagram_dispatch (job_id TEXT PRIMARY KEY,campaign_id TEXT NOT NULL,account_id TEXT NOT NULL,intent TEXT NOT NULL,state TEXT NOT NULL,container_id TEXT UNIQUE,media_id TEXT UNIQUE,evidence TEXT,started_at INTEGER NOT NULL,publish_at INTEGER);');
 }
  /** Durable link-post request intent; production callers must certify account permissions first. */
  beginFacebookDispatch(i:FacebookIntent,now:number){
   return this.tx(()=>{
    const m=this.loadCampaign(i.campaignId),r=this.row(i.jobId),spec=m.specs.find(s=>hash([s.videoId,s.platform,s.accountKey,s.slot])===i.jobId);
    if(!r||!spec||r.spec!==JSON.stringify(spec)||!['blocked','scheduled'].includes(r.state)||r.code==='PLAN_CHANGED_REVIEW_REQUIRED'||r.next_at>now||r.expires_at<=now||!validFacebookIntent(i,spec,m,now))throw Error('FACEBOOK_DISPATCH_BLOCKED');
    if(this.db.prepare('SELECT job_id FROM facebook_dispatch WHERE job_id=?').get(i.jobId))throw Error('FACEBOOK_INTENT_EXISTS');
    const other=this.db.prepare("SELECT job_id FROM facebook_dispatch WHERE page_id=? AND job_id<>? AND (state IN ('intent','candidate','reconcile') OR sent_at>?) LIMIT 1").get(i.pageId,i.jobId,now-3600000);
    if(other)throw Error('FACEBOOK_ACCOUNT_PACING_OR_RECONCILIATION');
    const binding=this.db.prepare('SELECT page_id,account_key FROM facebook_dispatch WHERE account_key=? OR page_id=?').all(i.accountKey,i.pageId);
    if(binding.some(b=>b.page_id!==i.pageId||b.account_key!==i.accountKey))throw Error('FACEBOOK_ACCOUNT_BINDING_CONFLICT');
    this.db.prepare("INSERT INTO facebook_dispatch(job_id,campaign_id,page_id,account_key,intent,state,sent_at) VALUES(?,?,?,?,?,'intent',?)").run(i.jobId,i.campaignId,i.pageId,i.accountKey,JSON.stringify(i),now);
    this.db.prepare("UPDATE jobs SET state='sending',code='FACEBOOK_REQUEST_INTENT_RECORDED',last_send_at=?,lease_until=?,attempts=attempts+1 WHERE id=?").run(now,now+120000,i.jobId);
    this.event(i.jobId,now,'sending','FACEBOOK_REQUEST_INTENT_RECORDED');
   });
  }
  facebookDispatch(jobId:string){
   const r=this.db.prepare('SELECT * FROM facebook_dispatch WHERE job_id=?').get(jobId);
   if(!r)return null;
   return {intent:JSON.parse(String(r.intent)) as FacebookIntent,state:String(r.state),candidate:r.candidate_id?String(r.candidate_id):null};
  }
  recordFacebookCandidate(jobId:string,id:string,now:number){
   return this.tx(()=>{
    const r=this.facebookDispatch(jobId),j=this.row(jobId);
    if(!r||!j||!['sending','reconcile'].includes(j.state)||!['intent','candidate','reconcile'].includes(r.state)||!validFacebookPostId(id,r.intent.pageId)||r.candidate&&r.candidate!==id)throw Error('FACEBOOK_CANDIDATE_INVALID');
    this.db.prepare("UPDATE facebook_dispatch SET candidate_id=?,state='candidate' WHERE job_id=?").run(id,jobId);
    this.db.prepare("UPDATE jobs SET state='reconcile',code='FACEBOOK_READBACK_REQUIRED',lease=NULL,lease_until=NULL WHERE id=?").run(jobId);
    this.event(jobId,now,'reconcile','FACEBOOK_READBACK_REQUIRED');
   });
  }
  holdFacebookDispatch(jobId:string,now:number){
   return this.tx(()=>{
    const r=this.facebookDispatch(jobId),j=this.row(jobId);
    if(!r||!j||!['sending','reconcile'].includes(j.state))return;
    this.db.prepare("UPDATE facebook_dispatch SET state='reconcile' WHERE job_id=?").run(jobId);
    this.db.prepare("UPDATE jobs SET state='reconcile',code='FACEBOOK_REMOTE_OUTCOME_UNKNOWN',lease=NULL,lease_until=NULL WHERE id=?").run(jobId);
    this.event(jobId,now,'reconcile','FACEBOOK_REMOTE_OUTCOME_UNKNOWN');
   });
  }
  /** Atomically commit sanitized provider evidence, job success and campaign receipt. */
  completeFacebookDispatch(jobId:string,e:FacebookEvidence,now:number){
   return this.tx(()=>{
    const r=this.facebookDispatch(jobId),j=this.row(jobId);
    if(!r||!j||j.state!=='reconcile'||!r.candidate||r.candidate!==e.id||!['candidate','reconcile'].includes(r.state))throw Error('FACEBOOK_READBACK_REQUIRED');
    const m=this.loadCampaign(r.intent.campaignId),s=m.specs.find(s=>hash([s.videoId,s.platform,s.accountKey,s.slot])===jobId);
    const check=verifyFacebookEvidence(r.intent,e.id,{id:e.id,from:{id:e.pageId},message:e.message,is_published:e.published,is_hidden:false,created_time:new Date(e.createdAt).toISOString(),permalink_url:e.permalink,attachments:{data:[{unshimmed_url:e.destination}]}},now);
    if(!check||!s||j.spec!==JSON.stringify(s))throw Error('FACEBOOK_EVIDENCE_INVALID');
    const receipt=buildFacebookReceipt(r.intent,m,check,hash(check),now);
    if(!validCampaignReceipt(receipt,s,m,jobId,now))throw Error('FACEBOOK_RECEIPT_INVALID');
    this.db.prepare('INSERT INTO campaign_receipts(job_id,campaign_id,receipt,recorded_at,platform,account_id,remote_id) VALUES(?,?,?,?,?,?,?)').run(jobId,r.intent.campaignId,JSON.stringify(receipt),now,receipt.platform,receipt.accountId,receipt.remoteId);
    this.db.prepare("UPDATE facebook_dispatch SET state='verified',evidence=? WHERE job_id=?").run(JSON.stringify(check),jobId);
    this.db.prepare("UPDATE jobs SET state='succeeded',code='REMOTE_RECEIPT_VERIFIED',remote_id=?,lease=NULL,lease_until=NULL WHERE id=?").run(e.id,jobId);
    this.event(jobId,now,'succeeded','REMOTE_RECEIPT_VERIFIED');
    return receipt;
   });
  }
  beginReelDispatch(i:ReelIntent,now:number){
   return this.tx(()=>{
    const m=this.loadCampaign(i.campaignId),r=this.row(i.jobId),spec=m.specs.find(s=>hash([s.videoId,s.platform,s.accountKey,s.slot])===i.jobId);
    if(!r||!spec||r.spec!==JSON.stringify(spec)||!['blocked','scheduled'].includes(r.state)||r.code==='PLAN_CHANGED_REVIEW_REQUIRED'||r.next_at>now||r.expires_at<=now||!validReelIntent(i,spec,m,now))throw Error('INSTAGRAM_DISPATCH_BLOCKED');
    if(this.reelDispatch(i.jobId))throw Error('INSTAGRAM_INTENT_EXISTS');
    if(this.db.prepare("SELECT job_id FROM instagram_dispatch WHERE state<>'verified' OR publish_at>? LIMIT 1").get(now-3600000))throw Error('INSTAGRAM_ACCOUNT_PACING_OR_RECONCILIATION');
    if(this.db.prepare('SELECT job_id FROM instagram_dispatch WHERE account_id<>? LIMIT 1').get(i.accountId))throw Error('INSTAGRAM_ACCOUNT_BINDING_CONFLICT');
    this.db.prepare("INSERT INTO instagram_dispatch(job_id,campaign_id,account_id,intent,state,started_at) VALUES(?,?,?,?,'creating',?)").run(i.jobId,i.campaignId,i.accountId,JSON.stringify(i),now);
    this.db.prepare("UPDATE jobs SET state='reconcile',code='INSTAGRAM_CONTAINER_CREATE_INTENT',attempts=attempts+1,lease=NULL,lease_until=NULL WHERE id=?").run(i.jobId);
    this.event(i.jobId,now,'reconcile','INSTAGRAM_CONTAINER_CREATE_INTENT');
   });
  }
  reelDispatch(jobId:string){
   const r=this.db.prepare('SELECT * FROM instagram_dispatch WHERE job_id=?').get(jobId);
   return r?{intent:JSON.parse(String(r.intent)) as ReelIntent,state:String(r.state),containerId:r.container_id?String(r.container_id):null,mediaId:r.media_id?String(r.media_id):null,publishAt:r.publish_at===null?null:Number(r.publish_at)}:null;
  }
  recordReelContainer(jobId:string,id:string,now:number){
   return this.tx(()=>{
    const r=this.reelDispatch(jobId),j=this.row(jobId);
    if(!r||r.state!=='creating'||j?.state!=='reconcile'||!instagramId(id))throw Error('INSTAGRAM_CONTAINER_INVALID');
    this.db.prepare("UPDATE instagram_dispatch SET container_id=?,state='container' WHERE job_id=?").run(id,jobId);
    this.event(jobId,now,'reconcile','INSTAGRAM_CONTAINER_RECORDED');
   });
  }
  beginReelPublish(jobId:string,containerId:string,now:number){
   return this.tx(()=>{
    const r=this.reelDispatch(jobId),j=this.row(jobId);
    if(!r||r.state!=='container'||r.containerId!==containerId||j?.state!=='reconcile'||now>=j.expires_at||now<j.due_at)throw Error('INSTAGRAM_PUBLISH_BLOCKED');
    this.db.prepare("UPDATE instagram_dispatch SET state='publishing',publish_at=? WHERE job_id=?").run(now,jobId);
    this.db.prepare("UPDATE jobs SET code='INSTAGRAM_PUBLISH_INTENT',last_send_at=? WHERE id=?").run(now,jobId);
    this.event(jobId,now,'reconcile','INSTAGRAM_PUBLISH_INTENT');
   });
  }
  recordReelCandidate(jobId:string,id:string,now:number){
   return this.tx(()=>{
    const r=this.reelDispatch(jobId),j=this.row(jobId);
    if(!r||r.state!=='publishing'||j?.state!=='reconcile'||!instagramId(id))throw Error('INSTAGRAM_MEDIA_INVALID');
    this.db.prepare("UPDATE instagram_dispatch SET state='candidate',media_id=? WHERE job_id=?").run(id,jobId);
    this.event(jobId,now,'reconcile','INSTAGRAM_READBACK_REQUIRED');
   });
  }
  completeReelDispatch(jobId:string,e:ReelEvidence,now:number){
   return this.tx(()=>{
    const r=this.reelDispatch(jobId),j=this.row(jobId);
    if(!r||r.state!=='candidate'||j?.state!=='reconcile'||r.mediaId!==e.id||r.containerId!==e.containerId||r.publishAt===null||e.publishedAt<r.publishAt-60000)throw Error('INSTAGRAM_READBACK_REQUIRED');
    const m=this.loadCampaign(r.intent.campaignId),s=m.specs.find(s=>hash([s.videoId,s.platform,s.accountKey,s.slot])===jobId);
    const check=verifyReelEvidence(r.intent,e.containerId,e.id,{id:e.containerId,status_code:'PUBLISHED'},{id:e.id,owner:{id:e.accountId},username:e.username,media_type:'VIDEO',media_product_type:'REELS',caption:e.caption,permalink:e.permalink,timestamp:new Date(e.publishedAt).toISOString()},now);
    if(!check||JSON.stringify(check)!==JSON.stringify(e)||!s||j.spec!==JSON.stringify(s))throw Error('INSTAGRAM_EVIDENCE_INVALID');
    const receipt=buildReelReceipt(r.intent,m,check,hash(check),now);
    if(!validCampaignReceipt(receipt,s,m,jobId,now))throw Error('INSTAGRAM_RECEIPT_INVALID');
    this.db.prepare('INSERT INTO campaign_receipts(job_id,campaign_id,receipt,recorded_at,platform,account_id,remote_id) VALUES(?,?,?,?,?,?,?)').run(jobId,r.intent.campaignId,JSON.stringify(receipt),now,receipt.platform,receipt.accountId,receipt.remoteId);
    this.db.prepare("UPDATE instagram_dispatch SET state='verified',evidence=? WHERE job_id=?").run(JSON.stringify(check),jobId);
    this.db.prepare("UPDATE jobs SET state='succeeded',code='REMOTE_RECEIPT_VERIFIED',remote_id=? WHERE id=?").run(e.id,jobId);
    this.event(jobId,now,'succeeded','REMOTE_RECEIPT_VERIFIED');return receipt;
   });
  }
  close(){this.db.close();}
 private tx<T>(f:()=>T):T{this.db.exec('BEGIN IMMEDIATE');try{const r=f();this.db.exec('COMMIT');return r;}catch(e){this.db.exec('ROLLBACK');throw e;}}
 private row(id:string):Row|undefined{return this.db.prepare('SELECT * FROM jobs WHERE id=?').get(id) as Row|undefined;}
 private event(id:string,now:number,state:State,code:string){if(!codeOK(code))throw Error('INVALID_QUEUE_CODE');this.db.prepare('INSERT INTO events(job_id,at,state,code) VALUES(?,?,?,?)').run(id,now,state,code);}
 enqueue(s:QueueSpec,now:number){return this.tx(()=>this.enqueueInTransaction(s,now));}
 private enqueueInTransaction(s:QueueSpec,now:number){
  if(!/^[A-Za-z0-9_-]{11}$/.test(s.videoId)||!/^[a-f0-9]{64}$/.test(s.source)||!s.releaseId||!s.platform||!s.accountKey||!s.slot||!Number.isSafeInteger(s.dueAt)||!Number.isSafeInteger(s.expiresAt)||s.expiresAt<=s.dueAt||!codeOK(s.blockCode))throw Error('INVALID_QUEUE_SPEC');
  const id=hash([s.videoId,s.platform,s.accountKey,s.slot]);
   const prior=this.row(id);
   if(prior){
    if(prior.spec!==JSON.stringify(s)){
     if(['blocked','scheduled'].includes(prior.state)){this.db.prepare("UPDATE jobs SET state='blocked',code='PLAN_CHANGED_REVIEW_REQUIRED' WHERE id=?").run(id);if(prior.code!=='PLAN_CHANGED_REVIEW_REQUIRED')this.event(id,now,'blocked','PLAN_CHANGED_REVIEW_REQUIRED');}
     return {id,result:'conflict' as const};
    }
    return {id,result:'existing' as const};
   }
   const state:State=s.expiresAt<=now?'expired':'blocked',code=state==='expired'?'SCHEDULE_WINDOW_EXPIRED':s.blockCode;
   this.db.prepare('INSERT INTO jobs(id,spec,state,due_at,expires_at,next_at,code,account_key,platform) VALUES(?,?,?,?,?,?,?,?,?)').run(id,JSON.stringify(s),state,s.dueAt,s.expiresAt,s.dueAt,code,s.accountKey,s.platform);
   this.event(id,now,state,code);return {id,result:'created' as const};
 }
 /** A campaign is an immutable baseline schedule, NOT final destination closure.
  * Persist every required slot, including expired slots, in the same transaction. */
 sealCampaign(manifest:CampaignManifest,now:number){
  const checked=buildCampaignManifest(manifest);
  if(JSON.stringify(checked)!==JSON.stringify(manifest)||!Number.isSafeInteger(now)||now<manifest.publishedAt)throw Error('CAMPAIGN_MANIFEST_INVALID');
  const id=hash([manifest.releaseId,manifest.videoId]),json=JSON.stringify(manifest),digest=hash(manifest);
  return this.tx(()=>{
   const prior=this.db.prepare('SELECT * FROM campaigns WHERE release_id=? OR video_id=?').all(manifest.releaseId,manifest.videoId);
   if(prior.length&&(prior.length!==1||prior[0].id!==id||prior[0].manifest!==json||prior[0].manifest_sha!==digest))throw Error('CAMPAIGN_SEALED_PLAN_CONFLICT');
   const existing=this.db.prepare("SELECT * FROM jobs WHERE json_extract(spec,'$.videoId')=? OR json_extract(spec,'$.releaseId')=?").all(manifest.videoId,manifest.releaseId) as Row[];
   if(!prior.length&&existing.length)throw Error('LEGACY_CAMPAIGN_JOBS_REQUIRE_REVIEW');
   if(prior.length&&(existing.length!==manifest.specs.length||manifest.specs.some(s=>!existing.some(j=>j.id===hash([s.videoId,s.platform,s.accountKey,s.slot])&&j.spec===JSON.stringify(s)))))throw Error('SEALED_CAMPAIGN_JOB_INVENTORY_MISMATCH');
   if(!prior.length)this.db.prepare('INSERT INTO campaigns(id,release_id,video_id,manifest,manifest_sha,sealed_at) VALUES(?,?,?,?,?,?)').run(id,manifest.releaseId,manifest.videoId,json,digest,now);
   const jobs=manifest.specs.map(s=>this.enqueueInTransaction(s,now));
   if(jobs.some(j=>j.result==='conflict'))throw Error('CAMPAIGN_JOB_CONFLICT');
   return {id,result:prior.length?'existing':'created',jobs};
  });
 }
 private loadCampaign(id:string){
  const row=this.db.prepare('SELECT * FROM campaigns WHERE id=?').get(id);
  if(!row)throw Error('CAMPAIGN_NOT_FOUND');
  const m=JSON.parse(String(row.manifest)) as CampaignManifest;
  if(hash(m)!==row.manifest_sha||hash([m.releaseId,m.videoId])!==id||JSON.stringify(buildCampaignManifest(m))!==JSON.stringify(m))throw Error('CAMPAIGN_MANIFEST_CORRUPT');
  return m;
 }
 /** Internal future provider verifier only. Not callable via HTTP. A legacy
  * succeeded flag does not establish a campaign receipt or cleanup eligibility. */
 recordCampaignReceipt(campaignId:string,receipt:CampaignReceipt,now:number){
  return this.tx(()=>{
   const m=this.loadCampaign(campaignId),row=this.row(receipt.jobId);
   const s=m.specs.find(s=>hash([s.videoId,s.platform,s.accountKey,s.slot])===receipt.jobId);
   if(!row||!s||row.spec!==JSON.stringify(s)||row.state!=='succeeded'||row.remote_id!==receipt.remoteId||!validCampaignReceipt(receipt,s,m,row.id,now)||now-receipt.verifiedAt>300000)throw Error('CAMPAIGN_RECEIPT_INVALID');
   const prior=this.db.prepare('SELECT receipt,campaign_id FROM campaign_receipts WHERE job_id=?').get(row.id);
   if(prior){if(prior.campaign_id!==campaignId||prior.receipt!==JSON.stringify(receipt))throw Error('CAMPAIGN_RECEIPT_CONFLICT');return 'existing';}
   const known=this.db.prepare('SELECT receipt FROM campaign_receipts WHERE campaign_id=?').all(campaignId).map(r=>JSON.parse(String(r.receipt)) as CampaignReceipt);
   if(known.some(r=>r.platform===receipt.platform&&(r.accountKey===receipt.accountKey?r.accountId!==receipt.accountId:r.accountId===receipt.accountId)))throw Error('CAMPAIGN_ACCOUNT_BINDING_CONFLICT');
   this.db.prepare('INSERT INTO campaign_receipts(job_id,campaign_id,receipt,recorded_at,platform,account_id,remote_id) VALUES(?,?,?,?,?,?,?)').run(row.id,campaignId,JSON.stringify(receipt),now,receipt.platform,receipt.accountId,receipt.remoteId);
   return 'recorded';
  });
 }
 campaignStatus(id:string,now:number){
  return readCampaignStatus(this.db,id,now);
 }
 // Internal future worker operation only. Caller must establish fresh trusted
 // account, source, publication and transport evidence before authorization.
 authorize(id:string,now:number){
  return this.tx(()=>{const r=this.row(id);if(!r||r.state!=='blocked'||r.code==='PLAN_CHANGED_REVIEW_REQUIRED'||r.expires_at<=now)return false;
   this.db.prepare("UPDATE jobs SET state='scheduled',code='READY_FOR_PREPARATION' WHERE id=?").run(id);this.event(id,now,'scheduled','READY_FOR_PREPARATION');return true;});
 }
 recover(now:number){
  return this.tx(()=>{
   const rows=this.db.prepare("SELECT * FROM jobs WHERE (state IN ('leased','sending') AND lease_until<=?) OR (state IN ('blocked','scheduled') AND expires_at<=?)").all(now,now) as Row[];
   for(const r of rows){
    const state:State=r.state==='sending'?'reconcile':r.expires_at<=now?'expired':r.attempts>=5?'failed':'scheduled';
    const code=state==='reconcile'?'REMOTE_OUTCOME_UNKNOWN':state==='expired'?'SCHEDULE_WINDOW_EXPIRED':state==='failed'?'PREPARATION_ATTEMPTS_EXHAUSTED':'PREPARATION_LEASE_RECOVERED';
    this.db.prepare('UPDATE jobs SET state=?,code=?,lease=NULL,lease_until=NULL,next_at=? WHERE id=?').run(state,code,now,r.id);this.event(r.id,now,state,code);
   }
   return rows.length;
  });
 }
 claim(now:number,leaseMs=300000){
  if(!Number.isSafeInteger(leaseMs)||leaseMs<1000||leaseMs>900000)throw Error('INVALID_LEASE');
  return this.tx(()=>{
   const r=this.db.prepare("SELECT * FROM jobs WHERE state='scheduled' AND next_at<=? AND expires_at>? AND attempts<5 ORDER BY due_at,id LIMIT 1").get(now,now) as Row|undefined;
   if(!r)return null;
   const lease=crypto.randomUUID();
   this.db.prepare("UPDATE jobs SET state='leased',lease=?,lease_until=?,attempts=attempts+1,code='PREPARING' WHERE id=?").run(lease,now+leaseMs,r.id);this.event(r.id,now,'leased','PREPARING');
   return {id:r.id,lease,spec:JSON.parse(r.spec) as QueueSpec};
  });
 }
 retryPreparation(id:string,lease:string,now:number,code:string){
  return this.tx(()=>{const r=this.row(id);if(!r||r.state!=='leased'||r.lease!==lease||(r.lease_until??0)<=now)throw Error('STALE_QUEUE_LEASE');
   const delay=Math.min(3600000,30000*2**(r.attempts-1)),next=now+delay;
   const state:State=r.attempts>=5?'failed':next>=r.expires_at?'expired':'scheduled';
   this.db.prepare('UPDATE jobs SET state=?,code=?,lease=NULL,lease_until=NULL,next_at=? WHERE id=?').run(state,code,next,id);this.event(id,now,state,code);return state;});
 }
 beginSend(id:string,lease:string,now:number){
  return this.tx(()=>{
   const r=this.row(id);if(!r||r.state!=='leased'||r.lease!==lease||(r.lease_until??0)<=now||r.expires_at<=now)throw Error('STALE_QUEUE_LEASE');
   const other=this.db.prepare("SELECT id FROM jobs WHERE id<>? AND account_key=? AND (state IN ('sending','reconcile') OR last_send_at>?) LIMIT 1").get(id,r.account_key,now-3600000);
   if(other)throw Error('ACCOUNT_PACING_OR_RECONCILIATION_REQUIRED');
   this.db.prepare("UPDATE jobs SET state='sending',code='REMOTE_REQUEST_INTENT_RECORDED',last_send_at=? WHERE id=?").run(now,id);this.event(id,now,'sending','REMOTE_REQUEST_INTENT_RECORDED');
  });
 }
 finishSend(id:string,lease:string,now:number,receipt:{remoteId:string;verified:boolean}){
  return this.tx(()=>{
   const r=this.row(id);if(!r||r.state!=='sending'||r.lease!==lease||(r.lease_until??0)<=now)throw Error('STALE_QUEUE_LEASE');
   const remote=receipt.verified&&/^[A-Za-z0-9_-]{1,150}$/.test(receipt.remoteId)?receipt.remoteId:null;
   const state:State=remote?'succeeded':'reconcile',code=remote?'REMOTE_RECEIPT_VERIFIED':'REMOTE_OUTCOME_UNKNOWN';
   this.db.prepare('UPDATE jobs SET state=?,code=?,remote_id=?,lease=NULL,lease_until=NULL WHERE id=?').run(state,code,remote,id);this.event(id,now,state,code);return state;
  });
 }
 reconcileSuccess(id:string,now:number,remoteId:string){
  return this.tx(()=>{if(this.facebookDispatch(id))throw Error('FACEBOOK_READBACK_REQUIRED');if(this.reelDispatch(id))throw Error('INSTAGRAM_READBACK_REQUIRED');const r=this.row(id);if(!r||r.state!=='reconcile'||!/^[A-Za-z0-9_-]{1,150}$/.test(remoteId))throw Error('INVALID_RECONCILIATION');
   this.db.prepare("UPDATE jobs SET state='succeeded',code='REMOTE_RECEIPT_RECONCILED',remote_id=? WHERE id=?").run(remoteId,id);this.event(id,now,'succeeded','REMOTE_RECEIPT_RECONCILED');});
 }
 snapshot(limit=100){return {counts:this.db.prepare('SELECT state,count(*) AS count FROM jobs GROUP BY state').all(),jobs:this.db.prepare('SELECT id,state,code,due_at,expires_at,next_at,attempts,account_key,platform,remote_id FROM jobs ORDER BY due_at DESC,id LIMIT ?').all(Math.max(1,Math.min(200,limit))),events:this.db.prepare('SELECT * FROM events ORDER BY seq DESC LIMIT 50').all()};}
}
export function readCampaignStatus(db:DatabaseSync,id:string,now:number){
 const row=db.prepare('SELECT * FROM campaigns WHERE id=?').get(id);
 if(!row)throw Error('CAMPAIGN_NOT_FOUND');
 const m=JSON.parse(String(row.manifest)) as CampaignManifest;
 if(hash(m)!==row.manifest_sha||hash([m.releaseId,m.videoId])!==id||JSON.stringify(buildCampaignManifest(m))!==JSON.stringify(m))throw Error('CAMPAIGN_MANIFEST_CORRUPT');
 const all=db.prepare("SELECT * FROM jobs WHERE json_extract(spec,'$.videoId')=? OR json_extract(spec,'$.releaseId')=?").all(m.videoId,m.releaseId) as Row[];
 const jobs=all.map(j=>{
  const saved=db.prepare('SELECT receipt FROM campaign_receipts WHERE job_id=? AND campaign_id=?').get(j.id,id);
  return {id:j.id,spec:JSON.parse(j.spec) as QueueSpec,state:j.state,remoteId:j.remote_id,receipt:saved?JSON.parse(String(saved.receipt)) as CampaignReceipt:null};
 });
 return {id,releaseId:m.releaseId,videoId:m.videoId,draftId:m.draftId,sealedAt:Number(row.sealed_at),unresolvedScope:m.unresolvedScope,notOnboarded:m.notOnboarded,...assessCampaign(m,jobs,now)};
}
export function readCampaignSummaries(db:DatabaseSync,now:number){
 if(!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='campaigns'").get())return {total:0,rows:[]};
 const total=Number(db.prepare('SELECT count(*) AS n FROM campaigns').get()?.n||0);
 const rows=db.prepare('SELECT id FROM campaigns ORDER BY sealed_at DESC,id LIMIT 50').all().map(r=>readCampaignStatus(db,String(r.id),now));
 return {total,rows};
}