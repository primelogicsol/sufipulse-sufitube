import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {buildDistributionSchedule,DAY} from '../lib/distribution-schedule';
import {buildCampaignManifest,assessCampaign,slotKey,type CampaignReceipt,type CampaignJob} from '../lib/distribution-campaign';
import type {Gate} from '../lib/distribution-publication-gate';
import {DistributionQueue,readCampaignSummaries} from '../server/services/distribution-queue-store';
const now=Date.parse('2026-12-12T06:00:00Z'),videoId='AbCdEf12345',draftId='draft_123_abcd',releaseId='r1';
const proof:Gate={ready:true,videoId,youtubeUrl:'https://www.youtube.com/watch?v='+videoId,releaseUrl:'https://sufipulse.com/release-detail/fixture',youtubePublishedAt:new Date(now).toISOString(),websitePublished:true};
const input={proof,releaseId,source:'a'.repeat(64),planVersion:'v1',overrides:[],recommended:[{target:15,start:0,end:14},{target:30,start:20,end:49},{target:45,start:60,end:104},{target:60,start:110,end:169}],now};
const specs=buildDistributionSchedule(input),manifest=buildCampaignManifest({draftId,releaseId,videoId,publishedAt:now,productionFingerprint:'b'.repeat(64),specs});
let n=0;function test(name:string,f:()=>void){f();n++;console.log('PASS '+name)}
const makeReceipt=(s:typeof specs[number],id:string,i:number,at:number):CampaignReceipt=>({jobId:id,platform:s.platform,accountKey:s.accountKey,accountId:'acct_'+s.accountKey,remoteId:'remote_'+i,videoId,productionFingerprint:manifest.productionFingerprint,source:s.source,planVersion:s.planVersion,destination:proof.youtubeUrl,assetSha256:s.range?'c'.repeat(64):null,evidenceSha256:'d'.repeat(64),verifiedAt:at});
test('baseline seven exact slots and unresolved existing destinations',()=>{assert.equal(manifest.specs.length,7);assert.equal(manifest.unresolvedScope.length,5);assert.equal(manifest.notOnboarded.length,6);});
test('expired slots remain in manifest without authorizing catch-up',()=>assert.deepEqual(buildDistributionSchedule({...input,now:now+11*DAY,includeExpired:true}),specs));
test('missing slot blocks seal',()=>assert.throws(()=>buildCampaignManifest({...manifest,specs:specs.slice(0,6)}),/INCOMPLETE/));
test('missing clip range blocks seal',()=>assert.throws(()=>buildCampaignManifest({...manifest,specs:specs.map((s,i)=>i===0?{...s,range:null}:s)}),/MEDIA_INVALID/));
test('duplicate slot blocks seal',()=>assert.throws(()=>buildCampaignManifest({...manifest,specs:[...specs.slice(0,6),specs[0]]}),/INCOMPLETE/));
test('wrong release blocks seal',()=>assert.throws(()=>buildCampaignManifest({...manifest,specs:specs.map((s,i)=>i===0?{...s,releaseId:'wrong'}:s)}),/MISMATCH/));
test('wrong schedule time blocks seal',()=>assert.throws(()=>buildCampaignManifest({...manifest,specs:specs.map((s,i)=>i===0?{...s,dueAt:s.dueAt+1}:s)}),/MISMATCH/));
test('mixed plan versions block seal',()=>assert.throws(()=>buildCampaignManifest({...manifest,specs:specs.map((s,i)=>i===0?{...s,planVersion:'wrong'}:s)}),/MISMATCH/));
test('empty job inventory is not completion',()=>assert.equal(assessCampaign(manifest,[],now).baselineComplete,false));
const rows:CampaignJob[]=specs.map((s,i)=>({id:'job'+i,spec:s,state:'succeeded',remoteId:'remote_'+i,receipt:makeReceipt(s,'job'+i,i,s.dueAt)}));
const later=now+9*DAY;
test('succeeded flag alone is insufficient',()=>assert.equal(assessCampaign(manifest,rows.map(r=>({...r,receipt:null})),later).verified,0));
test('expired slot blocks completion',()=>assert.equal(assessCampaign(manifest,rows.map((r,i)=>i===0?{...r,state:'expired'}:r),later).baselineComplete,false));
test('failed slot blocks completion',()=>assert.equal(assessCampaign(manifest,rows.map((r,i)=>i===0?{...r,state:'failed'}:r),later).baselineComplete,false));
test('wrong source receipt blocks completion',()=>assert.equal(assessCampaign(manifest,rows.map((r,i)=>i===0?{...r,receipt:{...r.receipt!,source:'f'.repeat(64)}}:r),later).baselineComplete,false));
test('wrong original destination blocks completion',()=>assert.equal(assessCampaign(manifest,rows.map((r,i)=>i===0?{...r,receipt:{...r.receipt!,destination:'https://example.com'}}:r),later).baselineComplete,false));
test('unexpected additional job blocks completion',()=>assert.equal(assessCampaign(manifest,[...rows,{...rows[0],id:'extra',spec:{...specs[0],slot:'extra'}}],later).baselineComplete,false));
test('all seven verified is baseline only, never cleanup permission',()=>{const a=assessCampaign(manifest,rows,later);assert.equal(a.baselineComplete,true);assert.equal(a.cleanupEligible,false);assert.equal(a.verified,7);});
const root=fs.mkdtempSync(path.join(os.tmpdir(),'sufi-campaign-')),file=path.join(root,'queue.sqlite');
let q:DistributionQueue|undefined;
try{
 q=new DistributionQueue(file);
 const c=q.sealCampaign(manifest,now),id=c.id;
 test('manifest and all jobs created atomically',()=>{assert.equal(c.jobs.length,7);assert.equal(q!.snapshot().jobs.length,7);assert.equal(q!.campaignStatus(id,now).verified,0)});
 test('identical seal idempotent',()=>assert.equal(q!.sealCampaign(manifest,now).result,'existing'));
 test('changed sealed plan rejected',()=>assert.throws(()=>q!.sealCampaign(buildCampaignManifest({...manifest,specs:specs.map(s=>({...s,planVersion:'v2'}))}),now),/SEALED_PLAN_CONFLICT/));
 test('unpublished job cannot record receipt',()=>assert.throws(()=>q!.recordCampaignReceipt(id,makeReceipt(specs[0],c.jobs[0].id,0,now),now),/RECEIPT_INVALID/));
 const job=c.jobs[0];q.authorize(job.id,now);const lease=q.claim(now)!;q.beginSend(lease.id,lease.lease,now);q.finishSend(lease.id,lease.lease,now+1,{verified:true,remoteId:'remote_0'});
 test('legacy queue success remains unverified at campaign layer',()=>assert.equal(q!.campaignStatus(id,now+1).verified,0));
 const receipt=makeReceipt(specs[0],job.id,0,now+1);
 test('wrong remote ID cannot be attached',()=>assert.throws(()=>q!.recordCampaignReceipt(id,{...receipt,remoteId:'wrong'},now+1),/RECEIPT_INVALID/));
 test('stale provider observation cannot be attached',()=>assert.throws(()=>q!.recordCampaignReceipt(id,receipt,now+400000),/RECEIPT_INVALID/));
 test('exact provider receipt persisted',()=>assert.equal(q!.recordCampaignReceipt(id,receipt,now+1),'recorded'));
 test('same receipt idempotent',()=>assert.equal(q!.recordCampaignReceipt(id,receipt,now+1),'existing'));
 test('conflicting immutable receipt rejected',()=>assert.throws(()=>q!.recordCampaignReceipt(id,{...receipt,evidenceSha256:'e'.repeat(64)},now+1),/RECEIPT_CONFLICT/));
 q.close();q=undefined;
 q=new DistributionQueue(file);
 test('campaign receipt survives restart',()=>assert.equal(q!.campaignStatus(id,now+2).verified,1));
 test('expired remaining jobs do not complete campaign',()=>{q!.recover(now+11*DAY);const a=q!.campaignStatus(id,now+11*DAY);assert.equal(a.verified,1);assert.equal(a.baselineComplete,false);assert.equal(a.cleanupEligible,false)});
 const ro=new DatabaseSync(file,{readOnly:true});
 try{test('read-only admin summary exposes persisted manifest',()=>{const a=readCampaignSummaries(ro,now+11*DAY);assert.equal(a.total,1);assert.equal(a.rows[0].required,7);});}finally{ro.close()}
 const late=new DistributionQueue(path.join(root,'late.sqlite'));
 try{test('late discovery records all expired slots, no claims',()=>{const a=late.sealCampaign(manifest,now+11*DAY);assert.equal(late.campaignStatus(a.id,now+11*DAY).slots.filter(s=>s.state==='expired').length,7);assert.equal(late.claim(now+11*DAY),null);});}finally{late.close()}
 const legacy=new DistributionQueue(path.join(root,'legacy.sqlite'));
 try{test('legacy jobs are not silently adopted',()=>{legacy.enqueue(specs[0],now);assert.throws(()=>legacy.sealCampaign(manifest,now),/LEGACY_CAMPAIGN_JOBS/);});}finally{legacy.close()}
 console.log('PASSED '+n+' campaign checks');
}finally{q?.close();fs.rmSync(root,{recursive:true,force:true});}
