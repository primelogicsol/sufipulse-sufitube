import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {assertPlainDirectory} from './distribution-storage-inventory';
import {archiveMasterFiles} from './distribution-retention-archive';
import {MASTER_FORMAT_KEYS,type MasterFormatKey} from '@/lib/hybrid-studio-integrity';
type Master={key:MasterFormatKey;name:string;sha256:string;size:number};
type Binding={draftId:string;releaseId:string;videoId:string;masters:Master[]};
type Manifest=Binding&{version:1;archiveId:string;createdAt:string};
const hash=(s:string)=>crypto.createHash('sha256').update(s).digest('hex');
function validate(b:Binding){
 if(!/^draft_\d+_[a-f0-9]+$/i.test(b.draftId)||!b.releaseId||!/^[A-Za-z0-9_-]{11}$/.test(b.videoId)||b.masters.length!==4)throw Error('ARCHIVE_BINDING_INVALID');
 const keys=new Set(b.masters.map(m=>m.key)),names=new Set(b.masters.map(m=>m.name));
 if(keys.size!==4||names.size!==4||MASTER_FORMAT_KEYS.some(k=>!keys.has(k)))throw Error('ARCHIVE_MASTER_SET_INCOMPLETE');
 for(const m of b.masters)if(!new RegExp('^video_'+m.key+'_rev\\d+\\.mp4$').test(m.name)||!/^[a-f0-9]{64}$/.test(m.sha256)||!Number.isSafeInteger(m.size)||m.size<=0)throw Error('ARCHIVE_ASSET_INVALID');
 return {...b,masters:[...b.masters].sort((a,b)=>a.key.localeCompare(b.key))};
}
function bindingId(b:Binding){const v=validate(b);return hash(JSON.stringify([v.draftId,v.releaseId,v.videoId,v.masters.map(m=>[m.key,m.name,m.sha256,m.size])]));}
function fileState(file:string,m:Master){
 try{
  const st=fs.lstatSync(file);
  if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||fs.realpathSync(file)!==path.resolve(file)||st.size!==m.size)return 'invalid' as const;
  const fd=fs.openSync(file,'r'),h=crypto.createHash('sha256'),buf=Buffer.alloc(1024*1024);
  try{let n:number;while((n=fs.readSync(fd,buf,0,buf.length,null))>0)h.update(buf.subarray(0,n));}finally{fs.closeSync(fd);}
  const after=fs.lstatSync(file);
  return st.ino===after.ino&&st.size===after.size&&st.mtimeMs===after.mtimeMs&&h.digest('hex')===m.sha256?'verified' as const:'invalid' as const;
 }catch(e:any){return e?.code==='ENOENT'?'missing' as const:'invalid' as const;}
}
function locations(drafts:string,archiveRoot:string,b:Binding){
 const id=bindingId(b),draft=path.join(drafts,b.draftId),source=path.join(draft,'video'),archive=path.join(archiveRoot,b.draftId,id);
 for(const p of [drafts,draft,source,archiveRoot])assertPlainDirectory(p);
 const rel=path.relative(path.resolve(drafts),path.resolve(archiveRoot)),reverse=path.relative(path.resolve(archiveRoot),path.resolve(drafts));
 if(!rel||!reverse||(!rel.startsWith('..')&&!path.isAbsolute(rel))||(!reverse.startsWith('..')&&!path.isAbsolute(reverse)))throw Error('ARCHIVE_ROOT_NOT_SEPARATE');
 return {id,draft,source,archive,record:path.join(draft,'distribution-archive-manifest.json'),lock:path.join(draft,'.distribution-archive.lock')};
}
function withLock<T>(p:string,f:()=>T){
 let fd:number;try{fd=fs.openSync(p,'wx',0o600);}catch{throw Error('ARCHIVE_MAINTENANCE_LOCKED');}
 try{return f();}finally{fs.closeSync(fd);fs.unlinkSync(p);}
}
function readManifest(record:string,b:Binding):Manifest|null{
 let st;try{st=fs.lstatSync(record);}catch(e:any){if(e?.code==='ENOENT')return null;throw e;}
 if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||st.size>16384)throw Error('ARCHIVE_MANIFEST_INVALID');
 const m=JSON.parse(fs.readFileSync(record,'utf8'));
 if(m.version!==1||m.archiveId!==bindingId(b)||bindingId(m)!==m.archiveId||!Number.isFinite(Date.parse(m.createdAt)))throw Error('ARCHIVE_MANIFEST_BINDING_MISMATCH');
 return m;
}
/** Offline-only copy operation; never deletes masters or modifies draft.json. */
export function createArchiveState(drafts:string,archiveRoot:string,b:Binding){
 if(process.env.SUFIPULSE_ARCHIVE_MAINTENANCE_ENABLED!=='true')throw Error('ARCHIVE_MAINTENANCE_DISABLED');
 const v=validate(b),p=locations(drafts,archiveRoot,v);
 return withLock(p.lock,()=>{
  const existing=readManifest(p.record,v);
  const parent=path.dirname(p.archive);
  if(!fs.existsSync(parent))fs.mkdirSync(parent);assertPlainDirectory(parent);
  if(!fs.existsSync(p.archive))fs.mkdirSync(p.archive);assertPlainDirectory(p.archive);
  archiveMasterFiles(p.source,p.archive,v.masters);
  if(existing)return existing;
  const manifest:Manifest={...v,version:1,archiveId:p.id,createdAt:new Date().toISOString()};
  // Publish a fully written manifest without overwriting a previous revision.
  const temp=p.record+'.'+crypto.randomUUID()+'.tmp';
  try{fs.writeFileSync(temp,JSON.stringify(manifest),{flag:'wx',mode:0o600});fs.linkSync(temp,p.record);}finally{fs.rmSync(temp,{force:true});}
  return manifest;
 });
}
export function inspectArchiveState(drafts:string,archiveRoot:string,b:Binding){
 const v=validate(b),p=locations(drafts,archiveRoot,v),manifest=readManifest(p.record,v);
 if(!manifest)return {state:'not_archived',independentVolume:false,files:[]};
 assertPlainDirectory(path.dirname(p.archive));assertPlainDirectory(p.archive);
 const independentVolume=fs.statSync(p.source).dev!==fs.statSync(p.archive).dev;
 const files=v.masters.map(m=>({key:m.key,size:m.size,local:fileState(path.join(p.source,m.name),m),archive:fileState(path.join(p.archive,m.name),m)}));
 const state=files.some(f=>f.archive!=='verified'||f.local==='invalid')?'recovery_required':files.every(f=>f.local==='missing')?'archived':files.every(f=>f.local==='verified')?'local_and_archived':'partial_eviction_recovery_required';
 return {state,independentVolume,files};
}
/** Restore all missing exact-bound files; no overwriting; caller must isolate production writers. */
export function restoreArchiveState(drafts:string,archiveRoot:string,b:Binding){
 if(process.env.SUFIPULSE_ARCHIVE_MAINTENANCE_ENABLED!=='true')throw Error('ARCHIVE_MAINTENANCE_DISABLED');
 const v=validate(b),p=locations(drafts,archiveRoot,v);
 return withLock(p.lock,()=>{
  if(!readManifest(p.record,v))throw Error('ARCHIVE_MANIFEST_REQUIRED');
  const before=inspectArchiveState(drafts,archiveRoot,v);
  if(before.files.length!==4||before.files.some(f=>f.archive!=='verified'||f.local==='invalid'))throw Error('ARCHIVE_RECOVERY_BLOCKED');
  let restored=0;
  for(const m of v.masters){
   const dest=path.join(p.source,m.name);
   if(fileState(dest,m)==='verified')continue;
   if(fileState(dest,m)!=='missing')throw Error('RESTORE_DESTINATION_CONFLICT');
   const tmp=dest+'.'+crypto.randomUUID()+'.restore';
   try{
    fs.copyFileSync(path.join(p.archive,m.name),tmp,fs.constants.COPYFILE_EXCL);
    if(fileState(tmp,m)!=='verified')throw Error('RESTORE_CHECKSUM_MISMATCH');
    fs.linkSync(tmp,dest); // atomic no-overwrite publication on the destination volume
   }finally{fs.rmSync(tmp,{force:true});}
   if(fileState(dest,m)!=='verified')throw Error('RESTORE_CHECKSUM_MISMATCH');
   restored++;
  }
  return {restored,state:inspectArchiveState(drafts,archiveRoot,v).state};
 });
}