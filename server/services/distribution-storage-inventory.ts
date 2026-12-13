import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import {getBaseDataDir,isValidDraftId} from '@/server/storage/pipeline-draft-storage';
import {CACHE_ID,PARTIAL_ID,capacityStatus,classifyCacheEntry,type CacheKind} from '@/lib/distribution-storage-policy';
type Totals={files:number;bytes:number;unsafe:number;errors:number;newest:number};
const empty=():Totals=>({files:0,bytes:0,unsafe:0,errors:0,newest:0});
function add(a:Totals,b:Totals){a.files+=b.files;a.bytes+=b.bytes;a.unsafe+=b.unsafe;a.errors+=b.errors;a.newest=Math.max(a.newest,b.newest);}
export function scanTree(root:string):Totals{
 const out=empty();
 const walk=(p:string)=>{
  try{
   const s=fs.lstatSync(p);
   if(s.isSymbolicLink()){out.unsafe++;return;}
   out.newest=Math.max(out.newest,s.mtimeMs);
   if(s.isDirectory()){
    // Do not follow junctions or redirects, including directory mounts.
    if(path.relative(path.resolve(p),fs.realpathSync(p))!==''){out.unsafe++;return;}
    for(const n of fs.readdirSync(p))walk(path.join(p,n));
   }else if(s.isFile()){out.files++;out.bytes+=s.size;if(s.nlink>1)out.unsafe++;}
   else out.unsafe++;
  }catch{out.errors++;}
 };
 if(fs.existsSync(root))walk(root);
 return out;
}
export function assertPlainDirectory(dir:string){
 const resolved=path.resolve(dir),s=fs.lstatSync(resolved);
 if(!s.isDirectory()||s.isSymbolicLink()||path.relative(resolved,fs.realpathSync(resolved))!=='')throw Error('UNSAFE_STORAGE_PATH');
}
export function cacheEntryAssessment(root:string,name:string,now:number){
 assertPlainDirectory(root);
 if(!CACHE_ID.test(name)&&!PARTIAL_ID.test(name))return null;
 const p=path.join(root,name),s=fs.lstatSync(p),totals=scanTree(p);
 const id=PARTIAL_ID.exec(name)?.[1]||name;
 // A leftover lock is a blocker regardless of age. Never break it automatically.
 let locked=false;try{fs.lstatSync(path.join(root,id+'.lock'));locked=true;}catch(e:any){if(e?.code!=='ENOENT')locked=true;}
 const status=classifyCacheEntry({name,directory:s.isDirectory(),unsafe:s.isSymbolicLink()||totals.unsafe>0||totals.errors>0,modifiedAt:Math.max(s.mtimeMs,totals.newest),now,locked});
 return {name,status,...totals};
}
export function inventoryDistributionStorage(draftsRoot=getBaseDataDir(),now=Date.now()){
 assertPlainDirectory(draftsRoot);
 const dataRoot=path.dirname(draftsRoot),rootName=path.basename(draftsRoot);
 assertPlainDirectory(dataRoot);
 const categories=fs.readdirSync(dataRoot,{withFileTypes:true}).filter(e=>e.isDirectory()).map(e=>({category:e.name,policy:e.name==='distribution-quarantine'?'protected_recovery':e.name===rootName?'protected_production_except_scoped_cache':'protected',...scanTree(path.join(dataRoot,e.name))}));
 const draftRows=[] as {draftId:string;files:number;bytes:number;unsafe:number;errors:number;cacheEntries:number}[];
 const entries=[] as {draftId:string;kind:CacheKind;name:string;status:string;files:number;bytes:number;unsafe:number;errors:number;newest:number}[];
 const warnings:string[]=[];
 for(const e of fs.readdirSync(draftsRoot,{withFileTypes:true})){
  if(!e.isDirectory()||!isValidDraftId(e.name))continue;
  const draft=path.join(draftsRoot,e.name),totals=scanTree(draft);
  const row={draftId:e.name,files:totals.files,bytes:totals.bytes,unsafe:totals.unsafe,errors:totals.errors,cacheEntries:0};
  draftRows.push(row);
  const cache=path.join(draft,'distribution-assets');
  if(!fs.existsSync(cache))continue;
  try{assertPlainDirectory(draft);assertPlainDirectory(cache);}catch{warnings.push(e.name+':UNSAFE_CACHE_ROOT');continue;}
  for(const kind of ['clips','artwork'] as const){
   const root=path.join(cache,kind);
   if(!fs.existsSync(root))continue;
   try{
    assertPlainDirectory(root);
    for(const name of fs.readdirSync(root)){
     const a=cacheEntryAssessment(root,name,now);
     if(a){entries.push({draftId:e.name,kind,...a});row.cacheEntries++;}
     else warnings.push(e.name+':'+kind+':UNCLASSIFIED_ENTRY');
    }
   }catch{warnings.push(e.name+':'+kind+':CACHE_SCAN_INCOMPLETE');}
  }
 }
 let capacity:{total:number|null;free:number|null;status:string}={total:null,free:null,status:'unavailable'};
 try{const s=fs.statfsSync(dataRoot);const total=s.blocks*s.bsize,free=s.bavail*s.bsize;capacity={total,free,status:capacityStatus(free,total)};}catch{}
 return {observedAt:new Date(now).toISOString(),dryRun:true,capacity,categories,drafts:draftRows,entries,warnings,quarantineCandidates:entries.filter(x=>x.status==='quarantine_candidate').length,quarantineCandidateBytes:entries.filter(x=>x.status==='quarantine_candidate').reduce((a,x)=>a+x.bytes,0),automaticDeletionEnabled:false};
}