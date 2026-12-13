import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {DistributionQueue} from '../server/services/distribution-queue-store';
import {buildCampaignManifest} from '../lib/distribution-campaign';
import {buildDistributionSchedule,DAY} from '../lib/distribution-schedule';
import {createInstagramTransport} from '../server/services/distribution-instagram-transport';
import {startInstagramReel,advanceInstagramReel} from '../server/services/distribution-instagram-executor';
import {verifyReelEvidence,validReelIntent,type ReelIntent} from '../lib/distribution-instagram-execution';
import type {Gate} from '../lib/distribution-publication-gate';
const published=Date.parse('2026-12-12T06:00:00Z'),now=published+DAY,videoId='AbCdEf12345',accountId='123456',containerId='98765',mediaId='56789';
const proof:Gate={ready:true,videoId,youtubeUrl:'https://www.youtube.com/watch?v='+videoId,releaseUrl:'https://sufipulse.com/release-detail/fixture',youtubePublishedAt:new Date(published).toISOString(),websitePublished:true};
const specs=buildDistributionSchedule({proof,releaseId:'fixture',source:'a'.repeat(64),planVersion:'v1',overrides:[],recommended:[{target:15,start:0,end:14},{target:30,start:20,end:49},{target:45,start:60,end:104},{target:60,start:110,end:169}],now});
const m=buildCampaignManifest({draftId:'draft_123_abcd',releaseId:'fixture',videoId,publishedAt:published,productionFingerprint:'b'.repeat(64),specs});
const root=fs.mkdtempSync(path.join(os.tmpdir(),'sufi-reel-execution-'));
let q:DistributionQueue|undefined,n=0,createCalls=0,publishCalls=0,status='IN_PROGRESS',wrongAccount=false,failCreate=false,failPublish=false,failRead=false;
const flag=process.env.SUFIPULSE_INSTAGRAM_DISPATCH_ENABLED;
async function main(){
 function test(name:string,f:()=>void){f();n++;console.log('PASS '+name)}
 async function atest(name:string,f:()=>Promise<void>){await f();n++;console.log('PASS '+name)}
 const file=path.join(root,'queue.sqlite');q=new DistributionQueue(file);
 const c=q.sealCampaign(m,now),idx=m.specs.findIndex(s=>s.platform==='instagram_reels'),s=m.specs[idx],jobId=c.jobs[idx].id;
 const clipSha256='c'.repeat(64),coverSha256='d'.repeat(64);
 const i:ReelIntent={campaignId:c.id,jobId,accountId,username:'sufipulseusa',videoId,source:m.source,planVersion:m.planVersion,productionFingerprint:m.productionFingerprint,start:s.range!.start,end:s.range!.end,clipSha256,coverSha256,videoUrl:'https://sufipulse.com/distribution-media/'+clipSha256+'.mp4',coverUrl:'https://sufipulse.com/distribution-media/'+coverSha256+'.jpg',caption:'Fixture song | SufiPulse USA\nFind this song through the link in our profile.',destination:proof.youtubeUrl,profileRoute:'https://sufipulse.com/listen',createdAt:now};
 const raw={id:mediaId,owner:{id:accountId},username:i.username,caption:i.caption,media_type:'VIDEO',media_product_type:'REELS',permalink:'https://www.instagram.com/reel/AbCd123/',timestamp:new Date(now).toISOString()};
 const mock:typeof fetch=async(url,init)=>{
  const u=new URL(String(url));assert.equal(u.hostname,'graph.facebook.com');assert.equal(init?.redirect,'error');assert.equal((init?.headers as any).Authorization,'Bearer fixture-token');assert.ok(!u.toString().includes('fixture-token'));
  if(init?.method==='POST'){
   const b=init.body as URLSearchParams;
   if(u.pathname.endsWith('/media')){createCalls++;assert.equal(b.get('media_type'),'REELS');assert.equal(b.get('video_url'),i.videoUrl);assert.equal(b.get('cover_url'),i.coverUrl);if(failCreate)throw Error('timeout');return Response.json({id:containerId});}
   assert.ok(u.pathname.endsWith('/media_publish'));publishCalls++;assert.equal(b.get('creation_id'),containerId);if(failPublish)throw Error('timeout');status='PUBLISHED';return Response.json({id:mediaId});
  }
  if(u.pathname.endsWith('/'+accountId))return Response.json({id:accountId,username:wrongAccount?'wrong':i.username});
  if(u.pathname.endsWith('/'+containerId))return Response.json({id:containerId,status_code:status});
  if(failRead)return Response.json({error:{}},{status:503});
  return Response.json(raw);
 };
 const t=createInstagramTransport({accountId,token:'fixture-token',version:'v27.0'},mock);
 const input=()=>({queue:q!,transport:t,certify:async()=>true,clock:()=>now});
 const start=(intent=i)=>startInstagramReel({...input(),intent});
 const advance=()=>advanceInstagramReel({...input(),jobId});
 test('intent matches exact planned clip and cover',()=>assert.ok(validReelIntent(i,s,m,now)));
 test('changed clip range rejected',()=>assert.equal(validReelIntent({...i,start:i.start+1},s,m,now),false));
 test('wrong source fingerprint rejected',()=>assert.equal(validReelIntent({...i,productionFingerprint:'e'.repeat(64)},s,m,now),false));
 test('unbound asset URL rejected',()=>assert.equal(validReelIntent({...i,videoUrl:'https://example.com/video.mp4'},s,m,now),false));
 test('wrong cover hash rejected',()=>assert.equal(validReelIntent({...i,coverSha256:'e'.repeat(64)},s,m,now),false));
 test('wrong profile route rejected',()=>assert.equal(validReelIntent({...i,profileRoute:proof.youtubeUrl},s,m,now),false));
 test('exact published media verified as indirect route',()=>assert.equal(verifyReelEvidence(i,containerId,mediaId,{id:containerId,status_code:'PUBLISHED'},raw,now)?.destinationKind,'profile_route'));
 test('unpublished container rejected',()=>assert.equal(verifyReelEvidence(i,containerId,mediaId,{id:containerId,status_code:'FINISHED'},raw,now),null));
 test('wrong media owner rejected',()=>assert.equal(verifyReelEvidence(i,containerId,mediaId,{id:containerId,status_code:'PUBLISHED'},{...raw,owner:{id:'1'}},now),null));
 test('wrong product type rejected',()=>assert.equal(verifyReelEvidence(i,containerId,mediaId,{id:containerId,status_code:'PUBLISHED'},{...raw,media_product_type:'FEED'},now),null));
 delete process.env.SUFIPULSE_INSTAGRAM_DISPATCH_ENABLED;
 await atest('disabled prevents writes',async()=>{await assert.rejects(start(),/DISABLED/);assert.equal(createCalls,0)});
 process.env.SUFIPULSE_INSTAGRAM_DISPATCH_ENABLED='true';wrongAccount=true;
 await atest('wrong account blocks container creation',async()=>{await assert.rejects(start(),/CERTIFICATION/);assert.equal(createCalls,0)});wrongAccount=false;
 await atest('missing trusted certificate blocks staging',async()=>{await assert.rejects(startInstagramReel({...input(),intent:i,certify:async()=>false}),/CERTIFICATION/);assert.equal(createCalls,0)});
 await atest('container creation persists ID, no publication',async()=>{assert.equal((await start()).state,'container_pending');assert.equal(q!.reelDispatch(jobId)?.containerId,containerId);assert.equal(publishCalls,0)});
 await atest('repeat create blocked',async()=>{await assert.rejects(start(),/INTENT_EXISTS/);assert.equal(createCalls,1)});
 await atest('processing state does not publish',async()=>{assert.equal((await advance()).state,'container_pending');assert.equal(publishCalls,0)});
 q.close();q=undefined;q=new DistributionQueue(file);status='FINISHED';
 await atest('restart resumes known container and records candidate',async()=>{assert.equal((await advance()).state,'readback_pending');assert.equal(q!.reelDispatch(jobId)?.mediaId,mediaId);assert.equal(publishCalls,1)});
 failRead=true;
 await atest('readback outage does not resend publish',async()=>{assert.equal((await advance()).state,'reconcile');assert.equal(publishCalls,1);assert.equal(q!.campaignStatus(c.id,now).verified,0)});
 failRead=false;
 await atest('readback atomically records receipt and success',async()=>{assert.equal((await advance()).state,'succeeded');assert.equal(q!.campaignStatus(c.id,now).verified,1);assert.equal(publishCalls,1)});
 await atest('completed job not republished',async()=>{assert.equal((await advance()).state,'already_verified');assert.equal(publishCalls,1)});
 test('cleanup still prohibited',()=>assert.equal(q!.campaignStatus(c.id,now).cleanupEligible,false));
 q.close();q=undefined;q=new DistributionQueue(path.join(root,'ambiguous.sqlite'));q.sealCampaign(m,now);status='FINISHED';failPublish=true;
 await atest('publish timeout retained as unknown outcome',async()=>{await start();assert.equal((await advance()).state,'reconcile');assert.equal(q!.reelDispatch(jobId)?.state,'publishing');assert.equal(publishCalls,2)});
 await atest('unknown publish outcome never retried',async()=>{assert.equal((await advance()).state,'manual_review_required');assert.equal(publishCalls,2)});
 test('legacy reconciliation cannot bypass Instagram readback',()=>assert.throws(()=>q!.reconcileSuccess(jobId,now,mediaId),/INSTAGRAM_READBACK_REQUIRED/));
 q.close();q=undefined;q=new DistributionQueue(path.join(root,'create-timeout.sqlite'));q.sealCampaign(m,now);failCreate=true;
 await atest('unknown container outcome held',async()=>{assert.equal((await start()).state,'manual_review_required');assert.equal(q!.reelDispatch(jobId)?.state,'creating');assert.equal(q!.reelDispatch(jobId)?.containerId,null)});
 await atest('unknown container never recreated',async()=>{await assert.rejects(start(),/INTENT_EXISTS/);assert.equal((await advance()).state,'manual_review_required');assert.equal(createCalls,3)});
 test('no credentials in persisted intent',()=>assert.ok(!JSON.stringify(q!.reelDispatch(jobId)).includes('fixture-token')));
 console.log('PASSED '+n+' Instagram execution checks');
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{q?.close();if(flag===undefined)delete process.env.SUFIPULSE_INSTAGRAM_DISPATCH_ENABLED;else process.env.SUFIPULSE_INSTAGRAM_DISPATCH_ENABLED=flag;fs.rmSync(root,{recursive:true,force:true});});
