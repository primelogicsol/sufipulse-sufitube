import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {assertPlainDirectory} from './distribution-storage-inventory';
import {evaluateRetention} from '@/lib/distribution-retention';
type Proof=Parameters<typeof evaluateRetention>[0];
type Asset={name:string;sha256:string;size:number};
const permitted=/^video_(lyric_master|clean_cinematic)_(landscape|portrait)_rev\d+\.mp4$/;
function hashFile(p:string){
 const st=fs.lstatSync(p);
 if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||fs.realpathSync(p)!==path.resolve(p))throw Error('UNSAFE_MEDIA_FILE');
 const hash=crypto.createHash('sha256'),fd=fs.openSync(p,'r'),buf=Buffer.alloc(1024*1024);
 try{let n:number;while((n=fs.readSync(fd,buf,0,buf.length,null))>0)hash.update(buf.subarray(0,n));}finally{fs.closeSync(fd);}
 const after=fs.lstatSync(p);if(st.size!==after.size||st.mtimeMs!==after.mtimeMs||st.ino!==after.ino)throw Error('MEDIA_CHANGED');
 return {size:st.size,sha256:hash.digest('hex')};
}
function checkAsset(a:Asset){
 if(!permitted.test(a.name)||!/^[a-f0-9]{64}$/.test(a.sha256)||!Number.isSafeInteger(a.size)||a.size<=0)throw Error('INVALID_ARCHIVE_ASSET');
}
function match(p:string,a:Asset){const f=hashFile(p);if(f.sha256!==a.sha256||f.size!==a.size)throw Error('ARCHIVE_CHECKSUM_MISMATCH');}
function separate(source:string,archive:string){
 assertPlainDirectory(source);assertPlainDirectory(archive);
 const rel=path.relative(source,archive),rev=path.relative(archive,source);
 if(!rel||!rev||(!rel.startsWith('..')&&!path.isAbsolute(rel))||(!rev.startsWith('..')&&!path.isAbsolute(rev)))throw Error('ARCHIVE_NOT_SEPARATE');
}
/** Explicit file list only; no recursive media deletion, no draft or metadata mutation. */
export function archiveMasterFiles(source:string,archive:string,assets:Asset[]){
 separate(source,archive);
 if(!assets.length||new Set(assets.map(a=>a.name)).size!==assets.length)throw Error('INVALID_ARCHIVE_LIST');
 for(const a of assets){checkAsset(a);match(path.join(source,a.name),a);}
 for(const a of assets){
  const dest=path.join(archive,a.name);
  if(!fs.existsSync(dest))fs.copyFileSync(path.join(source,a.name),dest,fs.constants.COPYFILE_EXCL);
  match(dest,a);
 }
 return assets.map(a=>({...a}));
}
/** Internal offline maintenance primitive only. Not exposed by an API or scheduler.
 * Caller must prove writer/reader quiescence and provide fresh trusted closure evidence.
 * Archive must be on another volume in actual use; fixtures test this primitive only.
 */
export function evictArchivedMasters(input:{source:string;archive:string;assets:Asset[];proof:Proof;journalDir:string}){
 if(process.env.SUFIPULSE_PRODUCTION_MEDIA_EVICTION_ENABLED!=='true')throw Error('MEDIA_EVICTION_DISABLED');
 if(!evaluateRetention(input.proof).ready)throw Error('RETENTION_GATE_BLOCKED');
 separate(input.source,input.archive);assertPlainDirectory(input.journalDir);
 if(fs.statSync(input.source).dev===fs.statSync(input.archive).dev)throw Error('INDEPENDENT_ARCHIVE_VOLUME_REQUIRED');
 if(!input.assets.length||new Set(input.assets.map(a=>a.name)).size!==input.assets.length)throw Error('INVALID_ARCHIVE_LIST');
 for(const a of input.assets){checkAsset(a);match(path.join(input.source,a.name),a);match(path.join(input.archive,a.name),a);}
 const id=crypto.randomUUID(),journal=path.join(input.journalDir,id+'.json');
 fs.writeFileSync(journal,JSON.stringify({version:1,id,state:'intent',releaseId:input.proof.releaseId,assets:input.assets,at:new Date().toISOString()}),{flag:'wx',mode:0o600});
 for(const a of input.assets){
  match(path.join(input.archive,a.name),a);match(path.join(input.source,a.name),a);
  fs.unlinkSync(path.join(input.source,a.name));
  fs.appendFileSync(journal+'.events',JSON.stringify({name:a.name,state:'evicted'})+'\n');
 }
 return {id,evicted:input.assets.length};
}
export function restoreArchivedMaster(source:string,archive:string,a:Asset){
 separate(source,archive);checkAsset(a);match(path.join(archive,a.name),a);
 fs.copyFileSync(path.join(archive,a.name),path.join(source,a.name),fs.constants.COPYFILE_EXCL);
 match(path.join(source,a.name),a);
}