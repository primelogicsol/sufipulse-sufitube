import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';
import {createReleasePackage} from '../server/services/website-release-package';
import {signWebsiteSync,authenticateWebsiteSync,readWebsiteSyncBody,MAX_SYNC_BYTES} from '../server/services/website-sync-auth';
import {expectedWebsiteSrt,verifyWebsiteSyncRemote,stageWebsitePackage} from '../server/services/website-sync-stage';
import {CAPTION_TRACKS} from '../server/services/youtube-delivery-recovery';
import {sendWebsiteStage,WEBSITE_SYNC_ENDPOINT} from '../server/services/website-sync-sender';
const channel='UCraDr3i5A3k0j7typ6tOOsQ';
async function main(){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'website-stage-'));
 try{
 const key='isolated-test-key-only-0123456789abcdef',body=Buffer.from('fixture'),now=Date.now(),stamp=String(now),sig=signWebsiteSync(body,stamp,key);
 assert.equal(authenticateWebsiteSync(body,stamp,sig,key,now),true);
 assert.equal(authenticateWebsiteSync(Buffer.from('tampered'),stamp,sig,key,now),false);
 assert.equal(authenticateWebsiteSync(body,stamp,sig,key,now+300001),false);
 assert.equal(authenticateWebsiteSync(body,stamp,sig,'short',now),false);
 assert.equal(authenticateWebsiteSync(body,stamp,'a',key,now),false);
 assert.equal((await readWebsiteSyncBody(new Request('https://example.test',{method:'POST',body:'fixture'}))).toString(),'fixture');
 await assert.rejects(()=>readWebsiteSyncBody(new Request('https://example.test',{method:'POST',body:'a',headers:{'Content-Length':String(MAX_SYNC_BYTES+1)}})),/PACKAGE_TOO_LARGE/);
 const image=await sharp({create:{width:300,height:200,channels:3,background:'white'}}).jpeg().toBuffer(),sha=crypto.createHash('sha256').update(image).digest('hex'),slug='fixture',cover='/api/public/release-artwork/'+slug+'/'+sha+'.jpg';
 const r={id:'studio_draft_123_abcd',slug,title:'Fixture',status:'published',visibility:'public',publishedAt:'2026-12-12T06:00:00Z',youtubeId:'AbCdEf12345',youtubeUrl:'https://www.youtube.com/watch?v=AbCdEf12345',youtubeChannelId:channel,studioProduction:{draftId:'draft_123_abcd',approvedAt:'2026-12-12T06:00:00Z'},thumbnailUrl:cover,canonicalThumbnail:cover,canonicalLyrics:{status:'APPROVED'},durationSeconds:10,subtitleCues:[{id:'c',startTime:'00:00:01.000',endTime:'00:00:02.000'}],subtitleLanguageStatuses:Object.fromEntries(['ur','en','en-rom','hi'].map(k=>[k,'published'])),subtitleTranslations:Object.fromEntries(['ur','en','en-rom','hi'].map(k=>[k,{c:'line'}]))};
 const p=createReleasePackage(r,image);
 let calls=0;
 const originalFlag=process.env.SUFIPULSE_WEBSITE_SYNC_SEND_ENABLED;
 try{
  delete process.env.SUFIPULSE_WEBSITE_SYNC_SEND_ENABLED;
  assert.equal((await sendWebsiteStage(p,{transport:async()=>{calls++;throw Error('unexpected network');}})).state,'dry_run');
  assert.equal(calls,0);
  await assert.rejects(()=>sendWebsiteStage(p,{apply:true,key}),/SYNC_SEND_DISABLED/);
  process.env.SUFIPULSE_WEBSITE_SYNC_SEND_ENABLED='true';
  const transport=async (url:any,init:any)=>{calls++;assert.equal(url,WEBSITE_SYNC_ENDPOINT);assert.equal(init.redirect,'error');assert.ok(authenticateWebsiteSync(Buffer.from(init.body),init.headers['X-SufiPulse-Timestamp'],init.headers['X-SufiPulse-Signature'],key));return Response.json({ok:true,state:'staged_not_published',digest:p.digest,releaseId:r.id,videoId:r.youtubeId,captionCount:4,publicationExecuted:false});};
  assert.equal((await sendWebsiteStage(p,{apply:true,key,transport})).state,'staged_not_published');
  await assert.rejects(()=>sendWebsiteStage(p,{apply:true,key,transport:async()=>Response.json({ok:true,state:'staged_not_published',digest:'wrong',releaseId:r.id,videoId:r.youtubeId,captionCount:4,publicationExecuted:false})}),/SYNC_RECEIPT_MISMATCH/);
 }finally{if(originalFlag===undefined)delete process.env.SUFIPULSE_WEBSITE_SYNC_SEND_ENABLED;else process.env.SUFIPULSE_WEBSITE_SYNC_SEND_ENABLED=originalFlag;}

 const video={id:r.youtubeId,snippet:{channelId:channel,liveBroadcastContent:'none'},status:{privacyStatus:'public',uploadStatus:'processed',embeddable:true}};
 const tracks=Object.entries(CAPTION_TRACKS).map(([code,t])=>({id:code,snippet:{...t,videoId:r.youtubeId,isDraft:false,status:'serving'}}));
 const getter=(wrong=false,privateVideo=false)=>async (u:string)=>u.startsWith('videos?')?Response.json({items:[privateVideo?{...video,status:{...video.status,privacyStatus:'private'}}:video]}):u.startsWith('captions?')?Response.json({items:tracks}):new Response(wrong?'1\n00:00:00,000 --> 00:00:01,000\nline\n':expectedWebsiteSrt(r,'ur'));
 const proof=()=>verifyWebsiteSyncRemote(r,getter(),channel);
 assert.equal((await proof()).captionCount,4);
 await assert.rejects(()=>verifyWebsiteSyncRemote(r,getter(true),channel),/CAPTION_CONTENT_REVIEW_REQUIRED/);
 await assert.rejects(()=>verifyWebsiteSyncRemote(r,getter(false,true),channel),/YOUTUBE_PUBLIC_PROOF_REQUIRED/);
 const existing=[{id:'old',slug:'old',youtubeId:'other',views:99}];
 const catalog=path.join(root,'cms-releases.json');fs.writeFileSync(catalog,JSON.stringify(existing));const original=fs.readFileSync(catalog);
 const result=await stageWebsitePackage(root,p,existing,proof);assert.equal(result.state,'staged_not_published');
 assert.equal((await stageWebsitePackage(root,p,existing,proof)).state,'already_staged');
 assert.equal(fs.readdirSync(path.join(root,'website-sync-inbox')).length,1);
 assert.deepEqual(fs.readFileSync(catalog),original);
 await assert.rejects(()=>stageWebsitePackage(root,p,[{...existing[0],slug}],proof),/CATALOG_CONFLICT_REVIEW_REQUIRED/);
 await assert.rejects(()=>stageWebsitePackage(root,p,existing,async()=>({videoId:r.youtubeId,captionCount:3,verifiedAt:new Date().toISOString()})),/REMOTE_PROOF_REQUIRED/);
 await assert.rejects(()=>stageWebsitePackage(root,p,existing,async()=>({videoId:r.youtubeId,captionCount:4,verifiedAt:'2020-01-01'})),/REMOTE_PROOF_REQUIRED/);
 const invalid=Buffer.from('not an image'),hash=crypto.createHash('sha256').update(invalid).digest('hex'),badCover='/api/public/release-artwork/'+slug+'/'+hash+'.jpg';
 await assert.rejects(()=>stageWebsitePackage(root,createReleasePackage({...r,thumbnailUrl:badCover,canonicalThumbnail:badCover},invalid),existing,proof));
 assert.equal(fs.readdirSync(path.join(root,'website-sync-inbox')).length,1);
 console.log('PASS authenticated envelope, bounded body, four-caption readback, private-video rejection, real JPEG validation, durable staging, idempotent replay, conflict and stale-proof rejection; catalog unchanged');
 }finally{fs.rmSync(root,{recursive:true,force:true});}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
