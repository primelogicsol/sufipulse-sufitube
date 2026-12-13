import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {inspectNativeMediaSources} from './distribution-media-source';
import {getDraftDir,pipelineDraftStorage} from '@/server/storage/pipeline-draft-storage';
import {assertPlainDirectory} from './distribution-storage-inventory';
export const UPLOAD_BLOCK_BYTES=8*1024*1024;
const sha=(b:Buffer)=>crypto.createHash('sha256').update(b).digest('hex');
const validHash=(s:unknown)=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
export type UploadIntegrity={integrityVersion:1;masterSha256:string;distributionSourceFingerprint:string;size:number;blockSha256:string[]};
export function createUploadIntegrity(file:string,expectedSha:string,sourceFingerprint:string):UploadIntegrity{
 if(!validHash(expectedSha)||!validHash(sourceFingerprint))throw Error('UPLOAD_SOURCE_PROOF_REQUIRED');
 assertPlainDirectory(path.dirname(file));
 const before=fs.lstatSync(file);
 if(!before.isFile()||before.isSymbolicLink()||before.nlink!==1||before.size<=0||fs.realpathSync(file)!==path.resolve(file))throw Error('UPLOAD_SOURCE_UNSAFE');
 const h=crypto.createHash('sha256'),blockSha256:string[]=[],fd=fs.openSync(file,'r');
 try{
  for(let offset=0;offset<before.size;offset+=UPLOAD_BLOCK_BYTES){
   const length=Math.min(UPLOAD_BLOCK_BYTES,before.size-offset),buf=Buffer.alloc(length);
   if(fs.readSync(fd,buf,0,length,offset)!==length)throw Error('UPLOAD_SOURCE_READ_INCOMPLETE');
   h.update(buf);blockSha256.push(sha(buf));
  }
  const after=fs.fstatSync(fd);
  if(after.size!==before.size||after.ino!==before.ino||after.mtimeMs!==before.mtimeMs||h.digest('hex')!==expectedSha)throw Error('UPLOAD_SOURCE_CHANGED');
 }finally{fs.closeSync(fd);}
 return {integrityVersion:1,masterSha256:expectedSha,distributionSourceFingerprint:sourceFingerprint,size:before.size,blockSha256};
}
export function validUploadIntegrity(s:any):s is UploadIntegrity{
 return s?.integrityVersion===1&&validHash(s.masterSha256)&&validHash(s.distributionSourceFingerprint)&&Number.isSafeInteger(s.size)&&s.size>0&&Array.isArray(s.blockSha256)&&s.blockSha256.length===Math.ceil(s.size/UPLOAD_BLOCK_BYTES)&&s.blockSha256.every(validHash);
}
export function readVerifiedUploadBlock(file:string,s:UploadIntegrity,offset:number){
 if(!validUploadIntegrity(s)||!Number.isSafeInteger(offset)||offset<0||offset>=s.size)throw Error('UPLOAD_SOURCE_OR_OFFSET_INVALID');
 assertPlainDirectory(path.dirname(file));
 const st=fs.lstatSync(file);
 if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||st.size!==s.size||fs.realpathSync(file)!==path.resolve(file))throw Error('UPLOAD_SOURCE_CHANGED');
 const index=Math.floor(offset/UPLOAD_BLOCK_BYTES),start=index*UPLOAD_BLOCK_BYTES,length=Math.min(UPLOAD_BLOCK_BYTES,s.size-start),buf=Buffer.alloc(length),fd=fs.openSync(file,'r');
 try{
  const actual=fs.fstatSync(fd);
  if(actual.ino!==st.ino||actual.size!==st.size||fs.readSync(fd,buf,0,length,start)!==length||sha(buf)!==s.blockSha256[index])throw Error('UPLOAD_SOURCE_CHANGED');
 }finally{fs.closeSync(fd);}
 return buf.subarray(offset-start);
}
export function verifiedRemoteOffset(range:string|null,size:number,min:number,max:number,allowEmpty=false){
 if(!Number.isSafeInteger(size)||size<=0||!Number.isSafeInteger(min)||!Number.isSafeInteger(max)||min<0||max>size||min>max)throw Error('UPLOAD_OFFSET_INVALID');
 const m=range?.match(/^bytes=0-(\d+)$/);
 if(!m&&!(range===null&&allowEmpty))throw Error('UPLOAD_REMOTE_RANGE_INVALID');
 const offset=m?Number(m[1])+1:0;
 if(!Number.isSafeInteger(offset)||offset<min||offset>max||offset>=size)throw Error('UPLOAD_REMOTE_RANGE_INVALID');
 return offset;
}
export function validUploadUrl(raw:string){
 try{const u=new URL(raw);return u.protocol==='https:'&&u.hostname==='www.googleapis.com'&&!u.port&&!u.username&&!u.password&&u.pathname==='/upload/youtube/v3/videos'&&!u.hash&&!!u.searchParams.get('upload_id');}catch{return false;}
}
export async function captureProductionUploadIntegrity(draftId:string,master:string,expectedSha:string){
 const media=await inspectNativeMediaSources(draftId);
 const selected=media.native.find(n=>n.key==='lyric_master_landscape');
 if(!media.artwork||!media.cinematic||!media.audioMatches||media.native.length!==4||media.native.some(n=>!n.ready)||!selected?.ready||selected.source.sha256!==expectedSha||path.resolve(selected.path||'')!==path.resolve(master))throw Error('DISTRIBUTION_NATIVE_MASTER_PROOF_REQUIRED');
 const root=path.resolve(getDraftDir(draftId));assertPlainDirectory(root);
 const rel=path.relative(root,path.resolve(master));if(!rel||rel.startsWith('..')||path.isAbsolute(rel))throw Error('UPLOAD_SOURCE_UNSAFE');
 return createUploadIntegrity(master,expectedSha,media.sourceFingerprint);
}
export function assertCurrentUploadMaster(draftId:string,s:{path:string;masterSha256?:string;size:number}){
 const d=pipelineDraftStorage.getDraft(draftId),m=d?.video?.formats?.lyric_master_landscape;
 if(!d||!m||m.sha256!==s.masterSha256||path.resolve(m.outputPath||'')!==path.resolve(s.path)||!['approved_for_publishing','published'].includes(d.downstreamStatus?.approvalStatus||''))throw Error('UPLOAD_APPROVED_SOURCE_CHANGED');
 const root=path.resolve(getDraftDir(draftId)),rel=path.relative(root,path.resolve(s.path));
 if(!rel||rel.startsWith('..')||path.isAbsolute(rel))throw Error('UPLOAD_SOURCE_UNSAFE');
}
export function requireCompletedUploadBinding(s:Partial<UploadIntegrity>&{state?:string;videoId?:string;offset?:number;attemptedThrough?:number},videoId:string,fingerprint:string,masterSha:string){
 const session=s;
 if(!validUploadIntegrity(s)||session.state!=='completed'||session.videoId!==videoId||session.offset!==s.size||session.attemptedThrough!==s.size||s.distributionSourceFingerprint!==fingerprint||s.masterSha256!==masterSha)throw Error('UPLOAD_SOURCE_RECEIPT_REQUIRED');
}
