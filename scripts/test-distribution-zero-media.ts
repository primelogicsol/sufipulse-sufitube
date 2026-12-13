import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {evaluateZeroMediaCleanup,zeroMediaDisposition,type CompletionProof} from '../lib/distribution-zero-media-policy';
import {executeZeroMediaCleanup,planZeroMediaWorkspace,assessZeroMediaWorkspace} from '../server/services/distribution-zero-media';
const now=Date.now(),draftId='draft_123_abcd',videoId='AbCdEf12345';
const proof:CompletionProof={draftId,releaseId:'r1',videoId,publication:{ready:true,videoId,youtubeUrl:'https://www.youtube.com/watch?v='+videoId,releaseUrl:'https://sufipulse.com/release-detail/song',youtubePublishedAt:'2026-12-12T05:01:00Z',websitePublished:true},now,websiteVerified:true,metadataVerified:true,sunoSourceVerified:true,sealedCampaign:true,expectedSlots:['s1','s2'],receipts:[{slot:'s1',platform:'youtube_shorts',accountId:'a1',remoteId:'v1',verifiedAt:now-1000},{slot:'s2',platform:'instagram',accountId:'a2',remoteId:'v2',verifiedAt:now-1000}],unresolvedJobs:0,completedAt:now-500,verifiedAt:now,exclusiveMaintenance:true,externalDependenciesClear:true};
let count=0;
async function main(){
 function test(n:string,f:()=>void){f();count++;console.log('PASS '+n);}
 async function asyncTest(n:string,f:()=>Promise<void>){await f();count++;console.log('PASS '+n);}
 test('no archive or retention required',()=>{const r=evaluateZeroMediaCleanup(proof);assert.equal(r.ready,true);assert.equal(r.ready&&r.retentionDays,0);assert.equal(r.ready&&r.archiveRequired,false);});
 test('unverified publication blocked',()=>assert.equal(evaluateZeroMediaCleanup({...proof,publication:{ready:false,code:'PRIVATE'}}).ready,false));
 test('live website proof required',()=>assert.equal(evaluateZeroMediaCleanup({...proof,websiteVerified:false}).ready,false));
 test('permanent metadata required',()=>assert.equal(evaluateZeroMediaCleanup({...proof,metadataVerified:false}).ready,false));
 test('Suno source required',()=>assert.equal(evaluateZeroMediaCleanup({...proof,sunoSourceVerified:false}).ready,false));
 test('open campaign blocked',()=>assert.equal(evaluateZeroMediaCleanup({...proof,sealedCampaign:false}).ready,false));
 test('empty campaign blocked',()=>assert.equal(evaluateZeroMediaCleanup({...proof,expectedSlots:[],receipts:[]}).ready,false));
 test('pending jobs block',()=>assert.equal(evaluateZeroMediaCleanup({...proof,unresolvedJobs:1}).ready,false));
 test('missing receipt blocks',()=>assert.equal(evaluateZeroMediaCleanup({...proof,receipts:proof.receipts.slice(0,1)}).ready,false));
 test('duplicate receipt blocks',()=>assert.equal(evaluateZeroMediaCleanup({...proof,receipts:[proof.receipts[0],{...proof.receipts[0],slot:'s2'}]}).ready,false));
 test('historical releases excluded',()=>assert.equal(evaluateZeroMediaCleanup({...proof,publication:{...proof.publication,youtubePublishedAt:'2026-12-01T00:00:00Z'} as any}).ready,false));
 test('stale verification blocked',()=>assert.equal(evaluateZeroMediaCleanup({...proof,completedAt:now-400000,verifiedAt:now-350000,receipts:proof.receipts.map(r=>({...r,verifiedAt:now-500000}))}).ready,false));
 test('exclusive maintenance required',()=>assert.equal(evaluateZeroMediaCleanup({...proof,exclusiveMaintenance:false}).ready,false));
 test('external dependencies protected',()=>assert.equal(evaluateZeroMediaCleanup({...proof,externalDependenciesClear:false}).ready,false));
 test('source variants eligible after closure',()=>assert.equal(zeroMediaDisposition('audio/var_123_ab_suno.wav'),'song_media'));
 test('master eligible',()=>assert.equal(zeroMediaDisposition('video/video_lyric_master_landscape_rev1.mp4'),'song_media'));
 test('preview eligible',()=>assert.equal(zeroMediaDisposition('video/part_b_preview_landscape.mp4'),'song_media'));
 test('original art and lyrics preserved',()=>{assert.equal(zeroMediaDisposition('video/thumbnail.jpg'),'preserve');assert.equal(zeroMediaDisposition('subtitles/ur.vtt'),'preserve');});
 test('shared source needs ownership review',()=>assert.equal(zeroMediaDisposition('video/canva_part_c_123.mp4'),'source_ownership_review'));
 test('unknown audio/video blocks',()=>assert.equal(zeroMediaDisposition('video/unknown.mp4'),'unknown_media'));
 test('path traversal blocked',()=>assert.equal(zeroMediaDisposition('../audio/master.wav'),'unsafe'));
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'sufi-zero-media-')),drafts=path.join(root,'drafts'),draft=path.join(drafts,draftId),journal=path.join(root,'journal');
 const previous=process.env.SUFIPULSE_ZERO_MEDIA_CLEANUP_ENABLED;
 try{
  fs.mkdirSync(draft,{recursive:true});fs.mkdirSync(journal);
  const put=(rel:string,body='fixture')=>{const p=path.join(draft,rel);fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,body);};
  const media=['audio/var_123_ab_suno.wav','audio/master_rev1.wav','video/video_lyric_master_landscape_rev1.mp4','video/lyric_master.mp4','video/part_b_preview_landscape.mp4','distribution-assets/clips/'+'a'.repeat(64)+'/clip.mp4'];
  const preserve=['draft.json','video/thumbnail.jpg','subtitles/ur.vtt','subtitles/en.vtt','youtube-upload-session.json','distribution-assets/clips/'+'a'.repeat(64)+'/receipt.json'];
  media.forEach(p=>put(p));preserve.forEach(p=>put(p,'keep'));
  const shared=path.join(root,'shared-template.mp4');fs.writeFileSync(shared,'shared');
  test('inventory distinguishes media and preserved records',()=>{const r=planZeroMediaWorkspace(draft);assert.equal(r.media.length,media.length);assert.equal(r.preserved.length,preserve.length);assert.equal(r.blockers.length,0);});
  test('unknown media blocks full cleanup',()=>{put('video/unknown.mp4');assert.ok(planZeroMediaWorkspace(draft).blockers.includes('UNCLASSIFIED_OR_SHARED_MEDIA'));fs.unlinkSync(path.join(draft,'video/unknown.mp4'));});
  test('source ownership required',()=>{const p='video/canva_part_c_123.mp4';put(p);assert.equal(planZeroMediaWorkspace(draft).review.length,1);assert.equal(planZeroMediaWorkspace(draft,false,[p]).media.length,media.length+1);fs.unlinkSync(path.join(draft,p));});
  test('MP4 mislabeled as thumbnail requires review',()=>{const p=path.join(draft,'video/thumbnail_123.jpg');fs.writeFileSync(p,Buffer.from([0,0,0,32,102,116,121,112,105,115,111,109]));assert.ok(planZeroMediaWorkspace(draft).blockers.includes('MISLABELED_MULTIMEDIA_REVIEW'));fs.unlinkSync(p);});
  test('hard-linked media blocks cleanup',()=>{const p=path.join(draft,'audio/master_rev9.wav');fs.linkSync(shared,p);assert.ok(planZeroMediaWorkspace(draft).blockers.includes('WORKSPACE_FILE_UNSAFE_OR_CHANGED'));fs.unlinkSync(p);});
  test('render lock blocks cleanup',()=>{put('video/render.lock');assert.ok(planZeroMediaWorkspace(draft).blockers.includes('ACTIVE_OR_UNRESOLVED_WORKSPACE_ARTIFACT'));fs.unlinkSync(path.join(draft,'video/render.lock'));});
  test('pending publication has zero eligible bytes',()=>assert.equal(assessZeroMediaWorkspace(draft,{...proof,websiteVerified:false}).eligibleBytes,0));
  const input={draftsRoot:drafts,draftId,journalRoot:journal,reverify:async()=>({...proof,now:Date.now(),verifiedAt:Date.now()-1})};
  delete process.env.SUFIPULSE_ZERO_MEDIA_CLEANUP_ENABLED;
  await asyncTest('disabled by default',async()=>{await assert.rejects(()=>executeZeroMediaCleanup(input),/DISABLED/);});
  process.env.SUFIPULSE_ZERO_MEDIA_CLEANUP_ENABLED='true';
  await asyncTest('fresh failed recheck prevents deletion',async()=>{let n=0;await assert.rejects(()=>executeZeroMediaCleanup({...input,reverify:async()=>({...proof,websiteVerified:++n===1})}),/RECHECK_FAILED/);assert.ok(media.every(p=>fs.existsSync(path.join(draft,p))));});
  await asyncTest('fixture-only zero media deletion',async()=>{const r=await executeZeroMediaCleanup(input);assert.equal(r.removed,media.length);assert.equal(r.state,'media_released');assert.ok(media.every(p=>!fs.existsSync(path.join(draft,p))));});
  test('metadata, thumbnails and receipt files remain exact',()=>{assert.ok(preserve.every(p=>fs.readFileSync(path.join(draft,p),'utf8')==='keep'));assert.equal(fs.readFileSync(shared,'utf8'),'shared');});
  test('durable intent and completion journal preserved',()=>{const names=fs.readdirSync(journal).filter(x=>x.endsWith('.jsonl'));assert.ok(names.some(x=>fs.readFileSync(path.join(journal,x),'utf8').includes('"state":"completed"')));});
  test('no song audio or video remains in fixture',()=>assert.equal(planZeroMediaWorkspace(draft).media.length,0));
  console.log('PASSED '+count+' zero media checks');
 }finally{if(previous===undefined)delete process.env.SUFIPULSE_ZERO_MEDIA_CLEANUP_ENABLED;else process.env.SUFIPULSE_ZERO_MEDIA_CLEANUP_ENABLED=previous;fs.rmSync(root,{recursive:true,force:true});}
}
main().catch(e=>{console.error(e);process.exitCode=1});