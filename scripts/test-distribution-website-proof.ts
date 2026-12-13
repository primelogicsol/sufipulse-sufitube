import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';
import {coverPath,parseCoverPath,evaluateWebsiteEvidence} from '../lib/distribution-website-proof';
import {prepareApprovedArtwork,storeApprovedArtwork,readPublishedArtwork} from '../server/services/distribution-website-artwork';
import {planWebsitePublication} from '../lib/distribution-website-plan';
import type {Gate} from '../lib/distribution-publication-gate';
let count=0;function test(n:string,f:()=>void){f();count++;console.log('PASS '+n)}
async function main(){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'sufi-web-proof-')),draft=path.join(root,'draft'),base=path.join(root,'art'),file=path.join(draft,'thumbnail.png');
 try{
  fs.mkdirSync(draft);const bytes=await sharp({create:{width:300,height:200,channels:3,background:'#113355'}}).png().toBuffer();fs.writeFileSync(file,bytes);
  const sha=crypto.createHash('sha256').update(bytes).digest('hex'),asset=await prepareApprovedArtwork(file,'new-song',sha,draft),filename=sha+'.png';
  const release={id:'r1',slug:'new-song',title:'New song',description:'Description',youtubeId:'AbCdEf12345',status:'published',visibility:'public',canonicalLyrics:{status:'APPROVED',text:'lyrics'},thumbnailUrl:asset.url,canonicalThumbnail:asset.url,subtitleCues:[{id:'c1',startTime:'00:00:06.000',endTime:'00:00:07.000',active:true}],subtitleTranslations:{ur:{c1:'ur'},'en-rom':{c1:'rom'},hi:{c1:'hi'},en:{c1:'en'}},availableLanguages:['ur','en-rom','hi','en']};
  const runtime={releaseId:release.id,mode:'youtube',youtubeId:release.youtubeId,audioUrl:null,audioDownloadAllowed:false};
  const check=(r:any=release,a:any=release,m:any=runtime,h=sha,page=true)=>evaluateWebsiteEvidence(r,a,m,h,page);
  test('approved artwork path binds exact hash and slug',()=>assert.deepEqual(parseCoverPath(asset.url,release.slug),{sha,ext:'png'}));
  test('cross-release artwork rejected',()=>assert.equal(parseCoverPath(asset.url,'other'),null));
  test('unsafe slug rejected',()=>assert.throws(()=>coverPath('../x',sha,'png')));
  test('anonymous exact release evidence accepted',()=>assert.equal(check().ready,true));
  test('private record rejected',()=>assert.equal(check({...release,visibility:'private'}).ready,false));
  test('different video rejected',()=>assert.equal(check(release,{...release,youtubeId:'Other123456'}).ready,false));
  test('missing translation rejected',()=>assert.equal(check({...release,subtitleTranslations:{ur:{c1:'ur'}}}).ready,false));
  test('wrong timestamp rejected',()=>assert.equal(check(release,{...release,subtitleCues:[{...release.subtitleCues[0],startTime:'00:00:09.000'}]}).ready,false));
  test('changed English translation rejected',()=>assert.equal(check(release,{...release,subtitleTranslations:{...release.subtitleTranslations,en:{c1:'changed'}}}).ready,false));
  test('wrong artwork bytes rejected',()=>assert.equal(check(release,release,runtime,'0'.repeat(64)).ready,false));
  test('local audio fallback rejected',()=>assert.equal(check(release,release,{...runtime,mode:'audio_stream',audioUrl:'/api/audio'}).ready,false));
  test('unavailable page rejected',()=>assert.equal(check(release,release,runtime,sha,false).ready,false));
  test('dynamic analytics values do not invalidate identity',()=>assert.equal(check(release,{...release,viewCount:9999}).ready,true));
  test('map ordering does not invalidate content',()=>assert.equal(check(release,{...release,subtitleTranslations:{en:{c1:'en'},hi:{c1:'hi'},'en-rom':{c1:'rom'},ur:{c1:'ur'}}}).ready,true));
  storeApprovedArtwork(asset,base);
  test('exact bytes retained outside draft',()=>assert.deepEqual(readPublishedArtwork(release,release.slug,filename,base)?.bytes,bytes));
  test('private artwork not served',()=>assert.equal(readPublishedArtwork({...release,status:'approved'},release.slug,filename,base),null));
  test('unbound filename not served',()=>assert.equal(readPublishedArtwork(release,release.slug,'0'.repeat(64)+'.png',base),null));
  test('store retry idempotent',()=>storeApprovedArtwork(asset,base));
  fs.writeFileSync(path.join(base,filename),'invalid');
  test('corrupt stored artwork fails closed',()=>assert.equal(readPublishedArtwork(release,release.slug,filename,base),null));
  test('conflicting stored bytes not overwritten',()=>assert.throws(()=>storeApprovedArtwork(asset,base),/STORAGE_CONFLICT/));
  await assert.rejects(()=>prepareApprovedArtwork(file,'new-song','0'.repeat(64),draft),/MISMATCH/);count++;console.log('PASS incorrect approved checksum rejected');
  const fake=path.join(draft,'fake.jpg');fs.writeFileSync(fake,Buffer.from('not a real image'));
  await assert.rejects(()=>prepareApprovedArtwork(fake,'new-song',crypto.createHash('sha256').update('not a real image').digest('hex'),draft));count++;console.log('PASS mislabeled image rejected');
  const proof:Gate={ready:true,videoId:release.youtubeId,youtubeUrl:'https://www.youtube.com/watch?v='+release.youtubeId,releaseUrl:'https://sufipulse.com/release-detail/new-song',youtubePublishedAt:'2026-12-12T06:00:00Z',websitePublished:false};
  const input={valid:true,sessionBound:true,offset:5,duration:20,artworkUrl:asset.url,approvedArtworkSha256:sha,channelId:'official',lines:[{startSeconds:1,endSeconds:2,urduNastaliq:'ur',romanUrdu:'rom',devanagariUrdu:'hi',englishTranslation:'en'}]};
  const r:any={...release,status:'approved',visibility:'private',subtitleCues:undefined,subtitleTranslations:undefined,thumbnailUrl:'/api/admin/thumbnail',canonicalThumbnail:'/api/admin/thumbnail'};
  const plan=(r:any,i=input)=>planWebsitePublication(r,proof,i,[r],'2026-12-12T07:00:00Z');
  test('new exact artwork becomes canonical and public',()=>{const p=plan(r);assert.equal(p.state,'ready');if(p.state==='ready'){assert.equal(p.release.thumbnailUrl,asset.url);assert.equal(p.release.canonicalThumbnail,asset.url);}});
  test('unrelated public artwork protected for review',()=>assert.deepEqual(plan({...r,thumbnailUrl:'https://example.com/other.jpg'}),{state:'blocked',code:'EXISTING_ARTWORK_REVIEW_REQUIRED'}));
  test('wrong exact binding blocked',()=>assert.deepEqual(plan(r,{...input,approvedArtworkSha256:'0'.repeat(64)}),{state:'blocked',code:'APPROVED_ARTWORK_MISMATCH'}));
  test('editorial hidden lyrics preserved by blocking publication',()=>assert.deepEqual(plan({...r,enableLyrics:false}),{state:'blocked',code:'PUBLIC_LYRICS_DISABLED'}));
  console.log('PASSED '+count+' website proof checks');
 }finally{fs.rmSync(root,{recursive:true,force:true});}
}
main().catch(e=>{console.error(e);process.exitCode=1});
