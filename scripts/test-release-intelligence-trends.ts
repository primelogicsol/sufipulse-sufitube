import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {consumptionTrends,DAY,snapshotFreshness,type HistorySnapshot} from '../lib/release-intelligence-trends';
import {archiveDailySnapshot,readHistory,validateYouTubeSnapshot} from '../server/services/release-intelligence-history';
import {parseReferralReport} from '../lib/release-intelligence-referrals';
import type {Observation,RegistryRelease} from '../lib/unified-release-intelligence';
const now=Date.parse('2026-12-12T07:38:39.739Z'),id='AbCdEf12345',id2='ZyXwVu67890';
const registry:RegistryRelease[]=[{id:'r1',youtubeId:id,slug:'first',title:'First'},{id:'r2',youtubeId:id2,slug:'second',title:'Second'}];
function snapshot(t:number,values:[number,number|null]):HistorySnapshot{
 const observedAt=new Date(t).toISOString();
 const observations=values.flatMap((value,i)=>value===null?[]:[{releaseId:registry[i].id,platform:'youtube',remoteId:registry[i].youtubeId,kind:'registered_video',metric:'video_views',value,observedAt,verified:true,source:'youtube_data_api_v3_videos_statistics'} as Observation]);
 return {version:1,observedAt,observations};
}
const latest=snapshot(now,[110,200]),daily=snapshot(now-DAY,[100,170]),weekly=snapshot(now-7*DAY,[80,100]),monthly=snapshot(now-30*DAY,[20,30]);
const t=(h:HistorySnapshot[],s=latest,time=now)=>consumptionTrends(registry,s,h,time);
let count=0;function test(name:string,fn:()=>void){fn();count++;console.log('PASS '+name)}
test('one baseline cannot invent growth',()=>assert.ok(t([]).windows.every(w=>w.netChange===null)));
test('verified daily net change',()=>assert.equal(t([daily]).windows[0].netChange,40));
test('verified seven day net change',()=>assert.equal(t([weekly]).windows[1].netChange,130));
test('verified thirty day net change',()=>assert.equal(t([monthly]).windows[2].netChange,260));
test('real start and end timestamps retained',()=>assert.equal(t([daily]).windows[0].baselineAt,daily.observedAt));
test('same day repeats not counted as daily growth',()=>assert.equal(t([snapshot(now-10000,[10,10])]).windows[0].netChange,null));
test('out-of-window baselines rejected',()=>assert.equal(t([snapshot(now-DAY-4*3600000,[10,10])]).windows[0].netChange,null));
test('new assets not mistaken for growth',()=>{const w=t([snapshot(now-DAY,[100,null])]).windows[0];assert.equal(w.netChange,10);assert.equal(w.matchedReleases,1);assert.equal(w.excludedReleases,1);});
test('changed metric source excluded',()=>{const x=structuredClone(daily);x.observations[0].source='different';assert.equal(t([x]).windows[0].matchedReleases,1);});
test('negative provider correction preserved, not ranked',()=>{const w=t([snapshot(now-DAY,[120,210])]).windows[0];assert.equal(w.netChange,-20);assert.equal(w.rankings.length,0);});
test('ranking by positive growth rather than lifetime',()=>assert.equal(t([daily]).windows[0].rankings[0].youtubeId,id2));
test('stale snapshot blocks trend',()=>assert.equal(t([daily],latest,now+DAY+1).windows[0].status,'snapshot_stale'));
test('expired snapshot distinguished',()=>assert.equal(snapshotFreshness(latest,now+8*DAY),'expired'));
test('future snapshot rejected by freshness',()=>assert.equal(snapshotFreshness(latest,now-1),'unavailable'));
const root=fs.mkdtempSync(path.join(os.tmpdir(),'urie-history-'));
try{
 const file=path.join(root,'verified-youtube.json');
 test('archive first genuine daily snapshot',()=>assert.equal(archiveDailySnapshot(file,daily),true));
 test('same day archive immutable',()=>{assert.equal(archiveDailySnapshot(file,snapshot(now-DAY+1000,[999,999])),false);assert.equal(readHistory(file,now)[0].observations[0].value,100)});
 test('different days preserved',()=>{archiveDailySnapshot(file,latest);assert.equal(readHistory(file,now).length,2)});
 test('invalid provenance rejected',()=>{const s=structuredClone(latest);s.observations[0].source='fixture';assert.throws(()=>validateYouTubeSnapshot(s),/SNAPSHOT_INVALID/)});
 test('future archive rejected when read',()=>{archiveDailySnapshot(file,snapshot(now+DAY,[1,1]));assert.throws(()=>readHistory(file,now),/DATE_MISMATCH/)});
}finally{fs.rmSync(root,{recursive:true,force:true});}
const headers=['insightTrafficSourceType','views','estimatedMinutesWatched'].map(name=>({name}));
test('related video link distinct from Shorts feed and external',()=>assert.deepEqual(parseReferralReport({columnHeaders:headers,rows:[['SHORTS_CONTENT_LINKS',12,4],['SHORTS',100,10],['EXT_URL',8,2]]}),{shortsRelatedVideo:{views:12,watchMinutes:4},external:{views:8,watchMinutes:2},shortsFeed:{views:100,watchMinutes:10},reportedSourceCount:3}));
test('missing referral data not represented as zero',()=>assert.equal(parseReferralReport({columnHeaders:headers,rows:[['EXT_URL',0,0]]}).shortsRelatedVideo,null));
test('duplicate traffic types rejected',()=>assert.throws(()=>parseReferralReport({columnHeaders:headers,rows:[['EXT_URL',2,1],['EXT_URL',3,1]]}),/INVALID/));
test('wrong metric column order rejected',()=>assert.throws(()=>parseReferralReport({columnHeaders:[...headers].reverse(),rows:[]}),/UNAVAILABLE/));
test('malformed metrics rejected',()=>assert.throws(()=>parseReferralReport({columnHeaders:headers,rows:[['EXT_URL',-1,0]]}),/INVALID/));
console.log('PASSED '+count+' trends and referrals checks');