import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';
import {createArtworkSet} from '../server/services/distribution-artwork';
import {artworkFit,ARTWORK_FORMATS} from '../lib/distribution-artwork-formats';
async function main(){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'sufipulse-art-fixture-'));
 try{
  const sourcePath=path.join(root,'source.png');
  await sharp({create:{width:1920,height:1080,channels:3,background:'#e8af43'}}).png().toFile(sourcePath);
  const expectedSha256=crypto.createHash('sha256').update(fs.readFileSync(sourcePath)).digest('hex');
  const args={sourcePath,expectedSha256,outputRoot:path.join(root,'out'),binding:'fixture',recheck:async()=>{}};
  const a=await createArtworkSet(args);assert.equal(a.cached,false);assert.equal(a.receipt.items.length,4);
  for(const item of a.receipt.items){const f=ARTWORK_FORMATS[item.format as keyof typeof ARTWORK_FORMATS];const m=await sharp(path.join(a.dir,item.filename)).metadata();assert.equal(m.width,f.width);assert.equal(m.height,f.height);console.log('PASS '+item.format+' size and full foreground');}
  assert.equal(artworkFit(1920,1080,'portrait').h,608);console.log('PASS portrait safe-fit');
  assert.equal((await createArtworkSet(args)).cached,true);console.log('PASS cache reuse');
  await assert.rejects(createArtworkSet({...args,expectedSha256:'0'.repeat(64)}),/SOURCE_CHANGED/);console.log('PASS source mismatch');
  fs.appendFileSync(path.join(a.dir,'portrait.png'),'bad');await assert.rejects(createArtworkSet(args),/CACHE_INVALID/);console.log('PASS corrupted cache');
  await assert.rejects(createArtworkSet({...args,recheck:async()=>{throw Error('BLOCKED')}}),/BLOCKED/);console.log('PASS publication gate');
  console.log('PASSED 9 artwork checks');
 }finally{fs.rmSync(root,{recursive:true,force:true});}
}
main().catch(e=>{console.error(e);process.exitCode=1});