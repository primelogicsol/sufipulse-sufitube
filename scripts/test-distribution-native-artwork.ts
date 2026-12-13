import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import sharp from 'sharp';
import {createNativeArtworkSet} from '../server/services/distribution-native-artwork';
import {validateCoverCopy} from '../lib/distribution-cover-copy';
const hash=(file:string)=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
async function main(){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'sufipulse-native-cover-test-'));
 try{
  const sourcePath=path.join(root,'source.png');
  await sharp({create:{width:936,height:523,channels:3,background:'#bd943d'}}).png().toFile(sourcePath);
  const expectedSha256=hash(sourcePath),backgroundPath=path.join(process.cwd(),'.data','shared-assets','canva_part_a_DAHa7St5CYs.mp4');
  const backgroundSha256=hash(backgroundPath);
  const copy={title:'Fixture Song of the Light',urduHeadline:'نور کی جستجو میں دل کی آواز',englishHook:'What if the light is closer than you think?',englishSubheading:'An original musical exploration of inner perception',artworkSha256:expectedSha256};
  const args={sourcePath,backgroundPath,expectedSha256,backgroundSha256,copy,outputRoot:path.join(root,'out'),binding:'isolated-fixture',recheck:async()=>{}};
  assert.deepEqual(validateCoverCopy(copy,copy.title,expectedSha256),copy);console.log('PASS structured copy');
  assert.throws(()=>validateCoverCopy(copy,'Different song',expectedSha256),/IDENTITY_MISMATCH/);console.log('PASS wrong title rejected');
  assert.throws(()=>validateCoverCopy({...copy,artworkSha256:'a'.repeat(64)},copy.title,expectedSha256),/IDENTITY_MISMATCH/);console.log('PASS stale artwork copy rejected');
  assert.throws(()=>validateCoverCopy({...copy,urduHeadline:'English only'},copy.title,expectedSha256),/IDENTITY_MISMATCH/);console.log('PASS missing Urdu rejected');
  assert.throws(()=>validateCoverCopy({...copy,englishHook:'x'.repeat(181)},copy.title,expectedSha256),/INVALID_COVER_COPY/);console.log('PASS overlength copy rejected');
  const a=await createNativeArtworkSet(args);assert.equal(a.cached,false);
  const dims={landscape:[1920,1080],portrait:[1080,1920],square:[1080,1080],feed:[1080,1350]};
  for(const item of a.receipt.items){const f=path.join(a.dir,item.filename),m=await sharp(f).metadata();assert.deepEqual([m.width,m.height],dims[item.format as keyof typeof dims]);assert.equal(hash(f),item.sha256);console.log('PASS '+item.format+' resolution and checksum');}
  assert.equal(a.receipt.items.filter(x=>x.layout==='native-full-canvas').length,3);console.log('PASS three native layouts');
  assert.equal((await createNativeArtworkSet(args)).cached,true);console.log('PASS verified cache');
  await assert.rejects(createNativeArtworkSet({...args,backgroundSha256:'a'.repeat(64)}),/SOURCE_CHANGED/);console.log('PASS background mismatch');
  await assert.rejects(createNativeArtworkSet({...args,recheck:async()=>{throw Error('PUBLICATION_BLOCKED')}}),/PUBLICATION_BLOCKED/);console.log('PASS publication gate');
  fs.appendFileSync(path.join(a.dir,'portrait.png'),'bad');await assert.rejects(createNativeArtworkSet(args),/CACHE_INVALID/);console.log('PASS corrupted cache rejected');
  console.log('PASSED 14 native artwork checks');
 }finally{fs.rmSync(root,{recursive:true,force:true});}
}
main().catch(e=>{console.error(e);process.exitCode=1});
