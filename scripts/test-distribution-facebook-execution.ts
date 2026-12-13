import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {DistributionQueue} from '../server/services/distribution-queue-store';
import {buildCampaignManifest} from '../lib/distribution-campaign';
import {buildDistributionSchedule} from '../lib/distribution-schedule';
import {createFacebookTransport} from '../server/services/distribution-facebook-transport';
import {executeFacebookLink,reconcileFacebookLink} from '../server/services/distribution-facebook-executor';
import {verifyFacebookEvidence,type FacebookIntent} from '../lib/distribution-facebook-execution';
import type {Gate} from '../lib/distribution-publication-gate';
const now=Date.parse('2026-12-12T06:00:00Z'),videoId='AbCdEf12345',pageId='12345',remoteId=pageId+'_67890';
const proof:Gate={ready:true,videoId,youtubeUrl:'https://www.youtube.com/watch?v='+videoId,releaseUrl:'https://sufipulse.com/release-detail/fixture',youtubePublishedAt:new Date(now).toISOString(),websitePublished:true};
const specs=buildDistributionSchedule({proof,releaseId:'fixture',source:'a'.repeat(64),planVersion:'v1',overrides:[],recommended:[{target:15,start:0,end:14},{target:30,start:20,end:49},{target:45,start:60,end:104},{target:60,start:110,end:169}],now});
const m=buildCampaignManifest({draftId:'draft_123_abcd',releaseId:'fixture',videoId,publishedAt:now,productionFingerprint:'b'.repeat(64),specs});
const root=fs.mkdtempSync(path.join(os.tmpdir(),'sufi-fb-execution-'));
let n=0,posts=0,failRead=false,failPost=false,badIdentity=false;
let q:DistributionQueue|undefined;
const flag=process.env.SUFIPULSE_FACEBOOK_DISPATCH_ENABLED;
async function main(){
 function test(name:string,f:()=>void){f();n++;console.log('PASS '+name);}
 async function atest(name:string,f:()=>Promise<void>){await f();n++;console.log('PASS '+name);}
 const file=path.join(root,'queue.sqlite');q=new DistributionQueue(file);
 const c=q.sealCampaign(m,now),index=m.specs.findIndex(s=>s.accountKey==='sufipulse-facebook'),jobId=c.jobs[index].id;
 const i:FacebookIntent={campaignId:c.id,jobId,pageId,accountKey:'sufipulse-facebook',videoId,message:'Fixture song | SufiPulse USA',destination:proof.youtubeUrl,createdAt:now};
 const raw={id:remoteId,from:{id:pageId},is_published:true,is_hidden:false,message:i.message,created_time:new Date(now).toISOString(),permalink_url:'https://www.facebook.com/'+remoteId,attachments:{data:[{unshimmed_url:i.destination}]}};
 const mock:typeof fetch=async(url,init)=>{
  const u=new URL(String(url));assert.equal(u.hostname,'graph.facebook.com');assert.ok(!u.search.includes('fixture-token'));assert.equal(init?.redirect,'error');assert.equal((init?.headers as any).Authorization,'Bearer fixture-token');
  if(init?.method==='POST'){posts++;assert.equal(u.pathname,'/v27.0/'+pageId+'/feed');const b=init.body as URLSearchParams;assert.equal(b.get('link'),i.destination);assert.equal(b.get('published'),'true');assert.equal(JSON.parse(b.get('call_to_action')!).type,'WATCH_MORE');if(failPost)throw Error('timeout');return Response.json({id:remoteId});}
  if(u.pathname.endsWith('/me'))return Response.json({id:badIdentity?'999':pageId});
  if(u.pathname.endsWith('/'+pageId))return Response.json({id:pageId});
  if(failRead)return Response.json({error:{}},{status:503});
  return Response.json(raw);
 };
 const t=createFacebookTransport({pageId,token:'fixture-token',version:'v27.0'},mock);
 const input=()=>({queue:q!,intent:i,transport:t,certify:async()=>true,clock:()=>now});
 test('exact published attachment and owner evidence accepted',()=>assert.ok(verifyFacebookEvidence(i,remoteId,raw,now)));
 test('wrong page rejected',()=>assert.equal(verifyFacebookEvidence(i,remoteId,{...raw,from:{id:'999'}},now),null));
 test('unpublished rejected',()=>assert.equal(verifyFacebookEvidence(i,remoteId,{...raw,is_published:false},now),null));
 test('hidden rejected',()=>assert.equal(verifyFacebookEvidence(i,remoteId,{...raw,is_hidden:true},now),null));
 test('wrong destination rejected',()=>assert.equal(verifyFacebookEvidence(i,remoteId,{...raw,attachments:{data:[{unshimmed_url:'https://example.com'}]}},now),null));
 test('wrong message rejected',()=>assert.equal(verifyFacebookEvidence(i,remoteId,{...raw,message:'other'},now),null));
 test('unsafe permalink rejected',()=>assert.equal(verifyFacebookEvidence(i,remoteId,{...raw,permalink_url:'https://facebook.com.evil.test/'},now),null));
 delete process.env.SUFIPULSE_FACEBOOK_DISPATCH_ENABLED;
 await atest('disabled means no network writes',async()=>{await assert.rejects(()=>executeFacebookLink(input()),/DISABLED/);assert.equal(posts,0);});
 process.env.SUFIPULSE_FACEBOOK_DISPATCH_ENABLED='true';
 badIdentity=true;
 await atest('wrong account blocks before POST',async()=>{await assert.rejects(()=>executeFacebookLink(input()),/CERTIFICATION/);assert.equal(posts,0);});badIdentity=false;
 await atest('uncertified permission or source blocks before POST',async()=>{await assert.rejects(()=>executeFacebookLink({...input(),certify:async()=>false}),/CERTIFICATION/);assert.equal(posts,0);});
 test('future slot cannot send',()=>{const j=m.specs.findIndex(s=>s.accountKey==='zarf-e-noori-facebook');assert.throws(()=>q!.beginFacebookDispatch({...i,jobId:c.jobs[j].id,accountKey:'zarf-e-noori-facebook'},now),/BLOCKED/);});
 failRead=true;
 await atest('POST ID survives readback failure',async()=>{assert.equal((await executeFacebookLink(input())).state,'reconcile');assert.equal(q!.facebookDispatch(jobId)?.candidate,remoteId);assert.equal(posts,1);assert.equal(q!.campaignStatus(c.id,now).verified,0);});
 await atest('ambiguous outcome cannot repost',async()=>{await assert.rejects(()=>executeFacebookLink(input()),/INTENT_EXISTS/);assert.equal(posts,1);});
 q.close();q=undefined;q=new DistributionQueue(file);failRead=false;
 await atest('restart reconciliation GET only, atomic verified receipt',async()=>{assert.equal((await reconcileFacebookLink({queue:q!,jobId,transport:t,clock:()=>now})).state,'succeeded');assert.equal(posts,1);assert.equal(q!.campaignStatus(c.id,now).verified,1);assert.equal(q!.facebookDispatch(jobId)?.state,'verified');});
 test('verified receipt cannot authorize cleanup',()=>assert.equal(q!.campaignStatus(c.id,now).cleanupEligible,false));
 await atest('completed job never reposted',async()=>{await assert.rejects(()=>executeFacebookLink(input()),/INTENT_EXISTS/);assert.equal(posts,1);});
 q.close();q=undefined;q=new DistributionQueue(path.join(root,'timeout.sqlite'));const c2=q.sealCampaign(m,now),i2={...i,campaignId:c2.id,jobId:c2.jobs[index].id};failPost=true;
 await atest('unknown POST outcome held without candidate',async()=>{assert.equal((await executeFacebookLink({...input(),intent:i2})).state,'reconcile');assert.equal(q!.facebookDispatch(i2.jobId)?.candidate,null);assert.equal(posts,2);});
 await atest('no candidate requires manual review, never repeats POST',async()=>{assert.equal((await reconcileFacebookLink({queue:q!,jobId:i2.jobId,transport:t,clock:()=>now})).state,'manual_review_required');assert.equal(posts,2);});
 test('no tokens in dispatch database intent',()=>assert.ok(!JSON.stringify(q!.facebookDispatch(i2.jobId)).includes('fixture-token')));
 console.log('PASSED '+n+' Facebook execution checks');
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{q?.close();if(flag===undefined)delete process.env.SUFIPULSE_FACEBOOK_DISPATCH_ENABLED;else process.env.SUFIPULSE_FACEBOOK_DISPATCH_ENABLED=flag;fs.rmSync(root,{recursive:true,force:true});});
