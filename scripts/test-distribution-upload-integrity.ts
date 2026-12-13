import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {createUploadIntegrity,validUploadIntegrity,readVerifiedUploadBlock,verifiedRemoteOffset,validUploadUrl,requireCompletedUploadBinding,UPLOAD_BLOCK_BYTES} from '../server/services/distribution-upload-integrity';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'sufi-upload-proof-')),file=path.join(root,'master.mp4'),fp='a'.repeat(64),videoId='AbCdEf12345';
const data=Buffer.concat([Buffer.alloc(UPLOAD_BLOCK_BYTES,11),Buffer.alloc(UPLOAD_BLOCK_BYTES,22),Buffer.alloc(713,33)]);
const sha=crypto.createHash('sha256').update(data).digest('hex');
let count=0;
function test(name:string,f:()=>void){f();count++;console.log('PASS '+name);}
try{
 fs.writeFileSync(file,data);
 const s=createUploadIntegrity(file,sha,fp);
 test('exact full master hash and 3 block hashes',()=>{assert.equal(s.masterSha256,sha);assert.equal(s.blockSha256.length,3);assert.equal(s.size,data.length);assert.ok(validUploadIntegrity(s));});
 test('capture rejects wrong master checksum',()=>assert.throws(()=>createUploadIntegrity(file,'b'.repeat(64),fp),/SOURCE_CHANGED/));
 test('capture rejects missing fingerprint',()=>assert.throws(()=>createUploadIntegrity(file,sha,''),/PROOF_REQUIRED/));
 test('legacy sessions not certified',()=>assert.equal(validUploadIntegrity({size:data.length}),false));
 test('truncated manifest rejected',()=>assert.equal(validUploadIntegrity({...s,blockSha256:s.blockSha256.slice(0,2)}),false));
 test('first chunk byte identity',()=>assert.deepEqual(readVerifiedUploadBlock(file,s,0),data.subarray(0,UPLOAD_BLOCK_BYTES)));
 test('resume from partial committed block',()=>assert.deepEqual(readVerifiedUploadBlock(file,s,UPLOAD_BLOCK_BYTES+262144),data.subarray(UPLOAD_BLOCK_BYTES+262144,UPLOAD_BLOCK_BYTES*2)));
 test('last short block exact bytes',()=>assert.deepEqual(readVerifiedUploadBlock(file,s,UPLOAD_BLOCK_BYTES*2),data.subarray(UPLOAD_BLOCK_BYTES*2)));
 test('invalid offset rejected',()=>assert.throws(()=>readVerifiedUploadBlock(file,s,data.length),/OFFSET_INVALID/));
 const fd=fs.openSync(file,'r+');try{fs.writeSync(fd,Buffer.from([99]),0,1,UPLOAD_BLOCK_BYTES+100);}finally{fs.closeSync(fd);}
 test('same length changed bytes rejected',()=>assert.throws(()=>readVerifiedUploadBlock(file,s,UPLOAD_BLOCK_BYTES+262144),/SOURCE_CHANGED/));
 fs.writeFileSync(file,data);
 test('initial empty remote offset',()=>assert.equal(verifiedRemoteOffset(null,s.size,0,0,true),0));
 test('remote committed range valid',()=>assert.equal(verifiedRemoteOffset('bytes=0-262143',s.size,0,UPLOAD_BLOCK_BYTES),262144));
 test('remote range regression rejected',()=>assert.throws(()=>verifiedRemoteOffset('bytes=0-100',s.size,200,400),/RANGE_INVALID/));
 test('unsent byte range rejected',()=>assert.throws(()=>verifiedRemoteOffset('bytes=0-499',s.size,0,400),/RANGE_INVALID/));
 test('malformed remote range rejected',()=>assert.throws(()=>verifiedRemoteOffset('bytes=1-999',s.size,0,1000),/RANGE_INVALID/));
 test('missing response range never presumed sent',()=>assert.throws(()=>verifiedRemoteOffset(null,s.size,0,UPLOAD_BLOCK_BYTES),/RANGE_INVALID/));
 test('308 cannot establish final completion',()=>assert.throws(()=>verifiedRemoteOffset('bytes=0-'+(s.size-1),s.size,0,s.size),/RANGE_INVALID/));
 test('only canonical upload session destination accepted',()=>{assert.ok(validUploadUrl('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&upload_id=fixture'));assert.equal(validUploadUrl('https://www.googleapis.com.evil.test/upload/youtube/v3/videos?upload_id=x'),false);assert.equal(validUploadUrl('https://www.googleapis.com/other?upload_id=x'),false);assert.equal(validUploadUrl('https://www.googleapis.com/upload/youtube/v3/videos'),false);});
 const completed={...s,state:'completed',videoId,offset:s.size,attemptedThrough:s.size};
 test('completed receipt exact original binding accepted',()=>requireCompletedUploadBinding(completed,videoId,fp,sha));
 test('wrong video receipt rejected',()=>assert.throws(()=>requireCompletedUploadBinding(completed,'Other123456',fp,sha),/RECEIPT_REQUIRED/));
 test('changed artwork or dependency fingerprint rejected',()=>assert.throws(()=>requireCompletedUploadBinding(completed,videoId,'c'.repeat(64),sha),/RECEIPT_REQUIRED/));
 test('different master checksum rejected',()=>assert.throws(()=>requireCompletedUploadBinding(completed,videoId,fp,'d'.repeat(64)),/RECEIPT_REQUIRED/));
 test('uncompleted receipt rejected',()=>assert.throws(()=>requireCompletedUploadBinding({...completed,state:'uploading'},videoId,fp,sha),/RECEIPT_REQUIRED/));
 test('incomplete attempted byte coverage rejected',()=>assert.throws(()=>requireCompletedUploadBinding({...completed,attemptedThrough:s.size-1},videoId,fp,sha),/RECEIPT_REQUIRED/));
 test('legacy completed receipt not backfilled',()=>assert.throws(()=>requireCompletedUploadBinding({state:'completed',videoId,offset:s.size,size:s.size},videoId,fp,sha),/RECEIPT_REQUIRED/));
 const link=path.join(root,'alias.mp4');fs.linkSync(file,link);
 test('hard-linked source rejected',()=>assert.throws(()=>readVerifiedUploadBlock(file,s,0),/SOURCE_CHANGED/));
 console.log('PASSED '+count+' upload integrity checks');
}finally{fs.rmSync(root,{recursive:true,force:true});}
