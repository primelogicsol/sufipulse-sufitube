import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {PARTIAL_ID,STORAGE_POLICY,type CacheKind} from '@/lib/distribution-storage-policy';
import {isValidDraftId} from '@/server/storage/pipeline-draft-storage';
import {assertPlainDirectory,cacheEntryAssessment,scanTree} from './distribution-storage-inventory';
const allowed:Record<CacheKind,Set<string>>={
 clips:new Set(['clip.mp4','receipt.json']),
 artwork:new Set(['background.png','landscape.png','square.png','portrait.png','feed.png','receipt.json']),
};
export type PartialTarget={draftId:string;kind:CacheKind;name:string};
function contentManifest(dir:string,kind:CacheKind){
 const entries=fs.readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name));
 return entries.map(e=>{
  const p=path.join(dir,e.name),st=fs.lstatSync(p);
  if(!e.isFile()||!st.isFile()||st.isSymbolicLink()||st.nlink!==1||!allowed[kind].has(e.name))throw Error('UNKNOWN_PARTIAL_CONTENT');
  const hash=crypto.createHash('sha256'),fd=fs.openSync(p,'r'),buf=Buffer.alloc(1024*1024);
  try{let n:number;while((n=fs.readSync(fd,buf,0,buf.length,null))>0)hash.update(buf.subarray(0,n));}finally{fs.closeSync(fd);}
  const after=fs.lstatSync(p);
  if(after.size!==st.size||after.mtimeMs!==st.mtimeMs||after.ino!==st.ino)throw Error('RECOVERY_PAYLOAD_CHANGED');
  return {name:e.name,size:st.size,sha256:hash.digest('hex')};
 });
}
function resolveTarget(draftsRoot:string,target:PartialTarget){
 const match=PARTIAL_ID.exec(target.name);
 if(!isValidDraftId(target.draftId)||!['clips','artwork'].includes(target.kind)||!match)throw Error('INVALID_RECOVERY_TARGET');
 const draft=path.join(draftsRoot,target.draftId),assets=path.join(draft,'distribution-assets'),root=path.join(assets,target.kind);
 for(const p of [path.dirname(draftsRoot),draftsRoot,draft,assets,root])assertPlainDirectory(p);
 return {root,source:path.join(root,target.name),lock:path.join(root,match[1]+'.lock')};
}
function lockedMove(draftsRoot:string,target:PartialTarget,now:number){
 const {root,source,lock}=resolveTarget(draftsRoot,target);
 const initial=cacheEntryAssessment(root,target.name,now);
 if(!initial||initial.status!=='quarantine_candidate')throw Error('RECOVERY_NOT_ELIGIBLE');
 let fd:number;try{fd=fs.openSync(lock,'wx',0o600);}catch{throw Error('RENDER_ACTIVE_OR_LOCK_UNRESOLVED');}
 try{
  assertPlainDirectory(source);
  const info=scanTree(source);
  if(info.unsafe||info.errors||now-info.newest<STORAGE_POLICY.partialMinAgeMs)throw Error('RECOVERY_RECHECK_FAILED');
  const contents=contentManifest(source,target.kind);
  // Recovery records and bytes remain permanently protected. No recursive deletion.
  const recoveryRoot=path.join(path.dirname(draftsRoot),'distribution-quarantine');
  if(!fs.existsSync(recoveryRoot))fs.mkdirSync(recoveryRoot);
  assertPlainDirectory(recoveryRoot);
  if(fs.statSync(recoveryRoot).dev!==fs.statSync(source).dev)throw Error('QUARANTINE_VOLUME_MISMATCH');
  const recordId=crypto.randomUUID();
  const recordDir=path.join(recoveryRoot,recordId);
  fs.mkdirSync(recordDir);
  const manifest={version:1,recordId,...target,createdAt:new Date(now).toISOString(),bytes:info.bytes,files:info.files,contents};
  fs.writeFileSync(path.join(recordDir,'manifest.json'),JSON.stringify(manifest),{flag:'wx',mode:0o600});
  // Intent persisted before atomic same-volume rename. If interrupted, inspect both sides.
  fs.renameSync(source,path.join(recordDir,'payload'));
  return {recordId,bytes:info.bytes,files:info.files,contents};
 }finally{fs.closeSync(fd);fs.rmSync(lock,{force:true});}
}
/** Deliberately no HTTP mutation endpoint; certification and explicit maintenance enablement required. */
export function quarantineAbandonedPartial(draftsRoot:string,target:PartialTarget,now=Date.now()){
 if(process.env.SUFIPULSE_DISTRIBUTION_QUARANTINE_ENABLED!=='true')throw Error('QUARANTINE_DISABLED');
 return lockedMove(draftsRoot,target,now);
}
export function restoreQuarantinedPartial(draftsRoot:string,recordId:string){
 if(process.env.SUFIPULSE_DISTRIBUTION_QUARANTINE_ENABLED!=='true')throw Error('QUARANTINE_DISABLED');
 if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(recordId))throw Error('INVALID_RECOVERY_RECORD');
 const recoveryRoot=path.join(path.dirname(draftsRoot),'distribution-quarantine'),record=path.join(recoveryRoot,recordId);
 assertPlainDirectory(recoveryRoot);assertPlainDirectory(record);
 const manifestPath=path.join(record,'manifest.json');
 const st=fs.lstatSync(manifestPath);
 if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||st.size>10000)throw Error('INVALID_RECOVERY_MANIFEST');
 const m=JSON.parse(fs.readFileSync(manifestPath,'utf8'));
 if(m.version!==1||m.recordId!==recordId)throw Error('INVALID_RECOVERY_MANIFEST');
 const {root,source,lock}=resolveTarget(draftsRoot,m),payload=path.join(record,'payload');
 assertPlainDirectory(payload);
 const info=scanTree(payload);
 if(info.unsafe||info.errors||info.bytes!==m.bytes||info.files!==m.files||JSON.stringify(contentManifest(payload,m.kind))!==JSON.stringify(m.contents))throw Error('RECOVERY_PAYLOAD_MISMATCH');
 let fd:number;try{fd=fs.openSync(lock,'wx',0o600);}catch{throw Error('RENDER_ACTIVE_OR_LOCK_UNRESOLVED');}
 try{
  assertPlainDirectory(root);
  if(fs.existsSync(source)||fs.existsSync(path.join(root,PARTIAL_ID.exec(m.name)![1])))throw Error('RECOVERY_DESTINATION_EXISTS');
  fs.renameSync(payload,source);
  fs.writeFileSync(path.join(record,'restored.json'),JSON.stringify({restoredAt:new Date().toISOString()}),{flag:'wx',mode:0o600});
  return {recordId,restored:true};
 }finally{fs.closeSync(fd);fs.rmSync(lock,{force:true});}
}