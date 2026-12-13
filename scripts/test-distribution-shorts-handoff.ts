import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {buildShortsHandoff,inspectShortCandidate,isoDurationSeconds} from '../lib/distribution-shorts-handoff';
import {buildCampaignManifest} from '../lib/distribution-campaign';
import {buildDistributionSchedule,DAY} from '../lib/distribution-schedule';
import {DistributionQueue} from '../server/services/distribution-queue-store';
import {readShortsSlot} from '../server/services/distribution-shorts-handoff';
import type {Gate} from '../lib/distribution-publication-gate';
const now=Date.parse('2026-12-12T06:00:00Z'),videoId='AbCdEf12345',candidateId='Short123456',channelId='UCraDr3i5A3k0j7typ6tOOsQ';
const proof:Gate={ready:true,videoId,youtubeUrl:'https://www.youtube.com/watch?v='+videoId,releaseUrl:'https://sufipulse.com/release-detail/fixture',youtubePublishedAt:new Date(now).toISOString(),websitePublished:true};
const specs=buildDistributionSchedule({proof,releaseId:'fixture',source:'a'.repeat(64),planVersion:'v1',overrides:[],recommended:[{target:15,start:0,end:14},{target:30,start:20,end:49},{target:45,start:60,end:104},{target:60,start:110,end:169}],now});
const m=buildCampaignManifest({draftId:'draft_123_abcd',releaseId:'fixture',videoId,publishedAt:now,productionFingerprint:'b'.repeat(64),specs}),s=m.specs[0],id='c'.repeat(64);
let n=0;function test(name:string,f:()=>void){f();n++;console.log('PASS '+name)}
const p=buildShortsHandoff(m,s,id,now),i={originalId:videoId,candidateId,channelId,duration:p.duration,publishedAt:now,now:now+1000};
const v={id:candidateId,snippet:{channelId,publishedAt:new Date(now).toISOString(),liveBroadcastContent:'none'},status:{privacyStatus:'private',uploadStatus:'processed'},contentDetails:{duration:'PT14S'},fileDetails:{videoStreams:[{widthPixels:1080,heightPixels:1920,rotation:'none'}]}};
test('portrait native exact range',()=>{assert.equal(p.renderRequest.format,'lyric_master_portrait');assert.equal(p.duration,14);assert.equal(p.width,1080);assert.equal(p.height,1920)});
test('no automatic upload, link or cleanup authorization',()=>{assert.equal(p.automaticUploadAllowed,false);assert.equal(p.relatedVideoVerified,false);assert.equal(p.cleanupEligible,false)});
test('future slot remains future',()=>assert.equal(buildShortsHandoff(m,m.specs[1],id,now).window,'future'));
test('expired slot remains expired',()=>assert.equal(buildShortsHandoff(m,s,id,now+3*DAY).window,'expired'));
test('non-short slot rejected',()=>assert.throws(()=>buildShortsHandoff(m,m.specs[4],id,now),/INVALID/));
test('changed plan rejected',()=>assert.throws(()=>buildShortsHandoff(m,{...s,source:'d'.repeat(64)},id,now),/INVALID/));
test('duration parser rejects invalid',()=>{assert.equal(isoDurationSeconds('PT1M2.5S'),62.5);assert.ok(Number.isNaN(isoDurationSeconds('P1D')))});
test('candidate metadata accepted, never link or media proof',()=>{const r=inspectShortCandidate(i,v);assert.equal(r.candidateVerified,true);assert.equal(r.relatedVideoVerified,false);assert.equal(r.cleanupEligible,false);if(r.candidateVerified){assert.equal(r.uploadedBytesVerified,false);assert.equal(r.shortsClassificationVerified,false)}});
test('original video cannot be candidate',()=>assert.equal(inspectShortCandidate({...i,candidateId:videoId},v).candidateVerified,false));
test('wrong channel rejected',()=>assert.equal(inspectShortCandidate(i,{...v,snippet:{...v.snippet,channelId:'other'}}).candidateVerified,false));
test('unprocessed rejected',()=>assert.equal(inspectShortCandidate(i,{...v,status:{...v.status,uploadStatus:'uploaded'}}).candidateVerified,false));
test('live rejected',()=>assert.equal(inspectShortCandidate(i,{...v,snippet:{...v.snippet,liveBroadcastContent:'live'}}).candidateVerified,false));
test('duration mismatch rejected',()=>assert.equal(inspectShortCandidate(i,{...v,contentDetails:{duration:'PT40S'}}).candidateVerified,false));
test('missing file metadata rejected',()=>assert.equal(inspectShortCandidate(i,{...v,fileDetails:undefined}).candidateVerified,false));
test('landscape metadata rejected',()=>assert.equal(inspectShortCandidate(i,{...v,fileDetails:{videoStreams:[{widthPixels:1920,heightPixels:1080}]}}).candidateVerified,false));
test('public candidate still no related video proof',()=>{const r=inspectShortCandidate(i,{...v,status:{...v.status,privacyStatus:'public'}});assert.equal(r.candidateVerified,true);assert.equal(r.relatedVideoVerified,false)});
const root=fs.mkdtempSync(path.join(os.tmpdir(),'sufi-short-handoff-')),file=path.join(root,'queue.sqlite');
try{
 test('absent queue does not create storage',()=>{assert.throws(()=>readShortsSlot(file,id,id,now),/NOT_FOUND/);assert.equal(fs.existsSync(file),false)});
 const q=new DistributionQueue(file),c=q.sealCampaign(m,now);q.close();
 test('read-only sealed campaign lookup',()=>{const r=readShortsSlot(file,c.id,c.jobs[0].id,now);assert.equal(r.packet.originalVideoId,videoId);assert.equal(r.state,'blocked')});
 test('unknown job blocked',()=>assert.throws(()=>readShortsSlot(file,c.id,id,now),/INVALID/));
 const db=new DatabaseSync(file);try{db.prepare('UPDATE campaigns SET manifest_sha=? WHERE id=?').run(id,c.id);}finally{db.close()}
 test('tampered manifest rejected',()=>assert.throws(()=>readShortsSlot(file,c.id,c.jobs[0].id,now),/CORRUPT/));
 console.log('PASSED '+n+' Shorts handoff checks');
}finally{fs.rmSync(root,{recursive:true,force:true})}
