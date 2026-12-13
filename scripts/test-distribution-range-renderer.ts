import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {getFfmpegPath} from '../server/services/video-renderer';
import {renderNativeRange,sha256File} from '../server/services/distribution-range-renderer';
import type {NativeSource} from '../lib/distribution-media-source';

async function main(){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'sufipulse-range-fixture-'));
 try{
  for(const portrait of [true,false]){
   const width=portrait?1080:1920,height=portrait?1920:1080;
   const file=path.join(root,portrait?'portrait.mp4':'landscape.mp4');
   const gen=spawnSync(getFfmpegPath(),['-nostdin','-v','error','-f','lavfi','-i','testsrc2=size='+width+'x'+height+':rate=25','-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-t','9','-c:v','libx264','-preset','ultrafast','-pix_fmt','yuv420p','-c:a','aac','-y',file],{timeout:120000,windowsHide:true});
   assert.equal(gen.status,0,String(gen.stderr));
   const source:NativeSource={key:portrait?'lyric_master_portrait':'lyric_master_landscape',sha256:await sha256File(file),width,height,offset:1,songDuration:7,dependencyFingerprint:'fixture'};
   const args={source,sourcePath:file,range:{start:0.5,end:5.5},cacheRoot:path.join(root,'cache'),binding:'isolated-fixture',recheck:async()=>{}};
   const start=Date.now(),r=await renderNativeRange(args);
   assert.equal(r.cached,false);assert.equal(r.receipt.introSeconds,0);assert.equal(r.receipt.videoStart,1.5);assert.equal(r.receipt.width,width);assert.equal(r.receipt.height,height);assert.ok(Math.abs(r.receipt.duration-5)<.12);
   console.log('PASS native '+(portrait?'portrait':'landscape')+' encode + full decode '+(Date.now()-start)+'ms');
   const t=Date.now(),cached=await renderNativeRange(args);
   assert.equal(cached.cached,true);assert.equal(cached.receipt.id,r.receipt.id);assert.equal(cached.receipt.sha256,r.receipt.sha256);console.log('PASS checksum cache '+(Date.now()-t)+'ms');
   await assert.rejects(renderNativeRange({...args,range:{start:4,end:8}}),/OUTSIDE_SONG/);
   console.log('PASS out-of-song range blocked');
   fs.appendFileSync(r.file,'tampered');await assert.rejects(renderNativeRange(args),/CACHE_INTEGRITY/);
   console.log('PASS corrupt cache rejected');
   await assert.rejects(renderNativeRange({...args,source:{...source,sha256:'a'.repeat(64)}}),/SOURCE_CHECKSUM/);
   console.log('PASS invalid source checksum rejected');
   await assert.rejects(renderNativeRange({...args,binding:'blocked',recheck:async()=>{throw new Error('PUBLICATION_BLOCKED')}}),/PUBLICATION_BLOCKED/);
   console.log('PASS publication recheck blocks rendering');
  }
  console.log('PASSED 12 integration checks');
 }finally{fs.rmSync(root,{recursive:true,force:true});}
}
main().catch(e=>{console.error(e);process.exitCode=1;});