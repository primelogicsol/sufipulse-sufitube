import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {assertPlainDirectory} from './distribution-storage-inventory';
import {evaluateZeroMediaCleanup,zeroMediaDisposition,ZERO_MEDIA_POLICY,type CompletionProof} from '@/lib/distribution-zero-media-policy';
type Fact={relative:string;bytes:number;mtime:number;ino:number;sha256?:string};
const norm=(s:string)=>s.replace(/\\/g,'/');
function digest(file:string){const h=crypto.createHash('sha256'),fd=fs.openSync(file,'r'),buf=Buffer.alloc(1024*1024);try{let n:number;while((n=fs.readSync(fd,buf,0,buf.length,null))>0)h.update(buf.subarray(0,n));}finally{fs.closeSync(fd);}return h.digest('hex');}
function suspiciousImage(file:string){
 const fd=fs.openSync(file,'r'),b=Buffer.alloc(16);
 let n=0;try{n=fs.readSync(fd,b,0,b.length,0);}finally{fs.closeSync(fd);}
 // Fail closed on multimedia disguised with an image extension.
 return n>=8&&(b.toString('ascii',4,8)==='ftyp'||b.toString('ascii',0,4)==='OggS'||b.toString('ascii',0,3)==='ID3'||b.toString('ascii',0,4)==='RIFF'&&b.toString('ascii',8,12)!=='WEBP'||b.subarray(0,4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3])));
}
function fileFact(root:string,relative:string,hash:boolean):Fact{
 const p=path.resolve(root,relative),rel=norm(path.relative(root,p));
 if(rel!==relative||rel.startsWith('../')||path.isAbsolute(rel))throw Error('UNSAFE_MEDIA_PATH');
 assertPlainDirectory(path.dirname(p));
 const s=fs.lstatSync(p);
 if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1||fs.realpathSync(p)!==p)throw Error('UNSAFE_MEDIA_FILE');
 const sha256=hash?digest(p):undefined,a=fs.lstatSync(p);
 if(a.ino!==s.ino||a.size!==s.size||a.mtimeMs!==s.mtimeMs||a.nlink!==1)throw Error('MEDIA_CHANGED');
 return {relative,bytes:s.size,mtime:s.mtimeMs,ino:s.ino,...(sha256?{sha256}:{})};
}
export function planZeroMediaWorkspace(root:string,hash=false,ownedSourcePaths:string[]=[]){
 assertPlainDirectory(root);
 const media:Fact[]=[],preserved:Fact[]=[],blockers:string[]=[],review:Fact[]=[];
 const owned=new Set(ownedSourcePaths);
 function walk(dir:string){
  assertPlainDirectory(dir);
  for(const e of fs.readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){
   const p=path.join(dir,e.name),relative=norm(path.relative(root,p));
   // Intent and receipt records remain permanent; existing locks or partials block cleanup.
   if(/(^|\/)[^/]*(\.lock|\.partial|\.restore|\.tmp)$/.test(relative)){blockers.push('ACTIVE_OR_UNRESOLVED_WORKSPACE_ARTIFACT');continue;}
   if(e.isSymbolicLink()){blockers.push('UNSAFE_LINK');continue;}
   if(e.isDirectory()){walk(p);continue;}
   if(!e.isFile()){blockers.push('UNKNOWN_FILE_TYPE');continue;}
   try{
    const kind=zeroMediaDisposition(relative),f=fileFact(root,relative,hash);
    if(/\.(jpg|jpeg|png|webp)$/i.test(relative)&&suspiciousImage(p)){review.push(f);blockers.push('MISLABELED_MULTIMEDIA_REVIEW');}
    else if(kind==='song_media'||kind==='source_ownership_review'&&owned.has(relative))media.push(f);
    else if(kind==='source_ownership_review'||kind==='unknown_media'||kind==='unsafe'){review.push(f);blockers.push('UNCLASSIFIED_OR_SHARED_MEDIA');}
    else preserved.push(f);
   }catch{blockers.push('WORKSPACE_FILE_UNSAFE_OR_CHANGED');}
  }
 }
 try{walk(root);}catch{blockers.push('WORKSPACE_SCAN_INCOMPLETE');}
 return {media,preserved,review,blockers:[...new Set(blockers)],mediaBytes:media.reduce((s,f)=>s+f.bytes,0),reviewBytes:review.reduce((s,f)=>s+f.bytes,0),preservedBytes:preserved.reduce((s,f)=>s+f.bytes,0)};
}
export function assessZeroMediaWorkspace(root:string,proof:CompletionProof,ownedSourcePaths:string[]=[]){
 const gate=evaluateZeroMediaCleanup(proof),plan=planZeroMediaWorkspace(root,false,ownedSourcePaths);
 return {policy:ZERO_MEDIA_POLICY,retentionDays:0,archiveRequired:false,ready:gate.ready&&plan.blockers.length===0,blockers:[...(!gate.ready?[gate.code]:[]),...plan.blockers],candidateBytes:plan.mediaBytes,eligibleBytes:gate.ready&&!plan.blockers.length?plan.mediaBytes:0};
}
/** Offline primitive. No HTTP, scheduled or production caller until evidence collectors and reader/writer fencing are certified.
 * Fresh trusted proof and source ownership must be supplied by a future offline coordinator, never from client JSON.
 */
export async function executeZeroMediaCleanup(input:{draftsRoot:string;draftId:string;journalRoot:string;reverify:()=>Promise<CompletionProof>;ownedSourcePaths?:string[]}){
 if(process.env.SUFIPULSE_ZERO_MEDIA_CLEANUP_ENABLED!=='true')throw Error('ZERO_MEDIA_CLEANUP_DISABLED');
 if(!/^draft_\d+_[a-f0-9]+$/i.test(input.draftId))throw Error('INVALID_DRAFT_ID');
 const root=path.join(input.draftsRoot,input.draftId);assertPlainDirectory(input.draftsRoot);assertPlainDirectory(root);assertPlainDirectory(input.journalRoot);
 const journalRel=path.relative(path.resolve(root),path.resolve(input.journalRoot));if(!journalRel||!journalRel.startsWith('..')&&!path.isAbsolute(journalRel))throw Error('JOURNAL_MUST_BE_OUTSIDE_DRAFT');
 // The offline coordinator must stop all legacy writers/readers. This lock only coordinates cleanup calls.
 const lock=path.join(input.journalRoot,input.draftId+'.cleanup.lock');
 let fd:number;try{fd=fs.openSync(lock,'wx',0o600);}catch{throw Error('CLEANUP_LOCKED');}
 try{
  const proof=await input.reverify();
  if(proof.draftId!==input.draftId||!evaluateZeroMediaCleanup(proof).ready||Math.abs(Date.now()-proof.now)>300000)throw Error('ZERO_MEDIA_GATE_BLOCKED');
  const plan=planZeroMediaWorkspace(root,true,input.ownedSourcePaths);
  if(plan.blockers.length)throw Error('ZERO_MEDIA_PLAN_BLOCKED');
  if(!plan.preserved.some(x=>x.relative==='draft.json')||!plan.preserved.some(x=>/^video\/thumbnail[^/]*\.(jpg|jpeg|png|webp)$/i.test(x.relative))||!plan.preserved.some(x=>/^subtitles\/ur\.vtt$/.test(x.relative)))throw Error('RETAINED_RECORDS_MISSING');
  const id=crypto.randomUUID(),receipt=path.join(input.journalRoot,input.draftId+'.'+id+'.jsonl');
  const log=(event:unknown)=>{const h=fs.openSync(receipt,'a',0o600);try{fs.writeSync(h,JSON.stringify(event)+'\n');fs.fsyncSync(h);}finally{fs.closeSync(h);}};
  log({state:'intent',policy:ZERO_MEDIA_POLICY,draftId:input.draftId,releaseId:proof.releaseId,videoId:proof.videoId,media:plan.media,preserved:plan.preserved});
  const proof2=await input.reverify();
  if(proof2.draftId!==proof.draftId||proof2.releaseId!==proof.releaseId||proof2.videoId!==proof.videoId||!evaluateZeroMediaCleanup(proof2).ready||Math.abs(Date.now()-proof2.now)>300000)throw Error('CLEANUP_RECHECK_FAILED');
  const same=(a:Fact,b:Fact)=>JSON.stringify(a)===JSON.stringify(b);
  for(const f of [...plan.media,...plan.preserved])if(!same(f,fileFact(root,f.relative,true)))throw Error('CLEANUP_FILE_CHANGED');
  let removed=0,bytes=0;
  for(const f of plan.media){
   if(!same(f,fileFact(root,f.relative,true)))throw Error('CLEANUP_FILE_CHANGED');
   fs.unlinkSync(path.join(root,f.relative));removed++;bytes+=f.bytes;
   log({state:'removed',relative:f.relative,bytes:f.bytes,sha256:f.sha256});
  }
  const after=planZeroMediaWorkspace(root,true,input.ownedSourcePaths);
  if(after.blockers.length||after.media.length||JSON.stringify(after.preserved)!==JSON.stringify(plan.preserved))throw Error('CLEANUP_POSTCHECK_FAILED');
  log({state:'completed',removed,bytes,at:new Date().toISOString()});
  return {id,removed,bytes,state:'media_released'};
 }finally{fs.closeSync(fd);fs.unlinkSync(lock);}
}