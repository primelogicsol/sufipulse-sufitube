import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {getBaseDataDir,isValidDraftId,pipelineDraftStorage} from '@/server/storage/pipeline-draft-storage';
import {MASTER_FORMAT_KEYS} from '@/lib/hybrid-studio-integrity';
import {assertPlainDirectory} from './distribution-storage-inventory';
import {workspaceKind,workspaceDisposition,type WorkspaceKind} from '@/lib/distribution-workspace-policy';
const norm=(s:string)=>s.replace(/\\/g,'/');
function safeRelative(root:string,p:string){
 if(!path.isAbsolute(p))return '';
 const rel=path.relative(root,path.resolve(p));
 return rel&&!rel.startsWith('..')&&!path.isAbsolute(rel)?norm(rel):'';
}
export function collectReferences(value:unknown,root:string):Set<string>{
 const refs=new Set<string>();
 const visit=(v:unknown)=>{
  if(typeof v==='string'){
   const relative=safeRelative(root,v);
   if(relative)refs.add(relative);
   // Capture exact relative paths when stored without an absolute root.
   if(/^(audio|video|alignment|subtitles|distribution-assets)[\\/][^<>:"|?*\r\n]+$/.test(v)&&!norm(v).split('/').includes('..'))refs.add(norm(v));
  }else if(Array.isArray(v))v.forEach(visit);
  else if(v&&typeof v==='object')Object.values(v).forEach(visit);
 };
 visit(value);return refs;
}
function hashFile(file:string){
 const st=fs.lstatSync(file);
 if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1)throw Error('UNSAFE_WORKSPACE_FILE');
 const h=crypto.createHash('sha256'),fd=fs.openSync(file,'r'),buffer=Buffer.alloc(1024*1024);
 try{let n:number;while((n=fs.readSync(fd,buffer,0,buffer.length,null))>0)h.update(buffer.subarray(0,n));}finally{fs.closeSync(fd);}
 const a=fs.lstatSync(file);if(a.ino!==st.ino||a.size!==st.size||a.mtimeMs!==st.mtimeMs)throw Error('WORKSPACE_FILE_CHANGED');
 return h.digest('hex');
}
export function inspectWorkspace(root:string,draft:any,verifyAliases=false){
 assertPlainDirectory(root);
 const refs=collectReferences(draft,root),masters=new Set<string>(),masterInfo=new Map<string,{relative:string;sha256:string}>();
 for(const k of MASTER_FORMAT_KEYS){
  const info=draft.video?.formats?.[k],rel=info?.outputPath?safeRelative(root,info.outputPath):'';
  if(rel){masters.add(rel);masterInfo.set(k,{relative:rel,sha256:info.sha256||''});}
 }
 const audio=safeRelative(root,draft.masterAudio?.filePath||''),segments=new Set([...masterInfo.values()].filter(v=>/^[a-f0-9]{64}$/.test(v.sha256)).map(v=>'video/part_b_'+v.sha256+'.mp4'));
 // All local JSON is potential dependency evidence, not just current draft metadata.
 // Unreadable metadata makes the entire workspace ineligible.
 const files:{relative:string;bytes:number;unsafe:boolean}[]=[],warnings:string[]=[];
 function walk(dir:string){
  try{
   assertPlainDirectory(dir);
   for(const e of fs.readdirSync(dir,{withFileTypes:true})){
    const p=path.join(dir,e.name),relative=safeRelative(root,p),st=fs.lstatSync(p);
    if(st.isSymbolicLink()){warnings.push('UNSAFE_LINK');continue;}
    if(st.isDirectory())walk(p);
    else if(st.isFile()){
     files.push({relative,bytes:st.size,unsafe:st.nlink!==1});
     if(/\.json$/i.test(e.name)&&relative!=='draft.json'){
      try{if(st.size>16*1024*1024)throw Error();for(const r of collectReferences(JSON.parse(fs.readFileSync(p,'utf8')),root))refs.add(r);}catch{warnings.push('METADATA_SCAN_INCOMPLETE');}
     }
    }else warnings.push('UNKNOWN_FILE_TYPE');
   }
  }catch{warnings.push('WORKSPACE_SCAN_INCOMPLETE');}
 }
 walk(root);
 const counts:Partial<Record<WorkspaceKind,{files:number;bytes:number}>>={},review={files:0,bytes:0},aliases={files:0,bytes:0,verifiedFiles:0,verifiedBytes:0},protectedTotals={files:0,bytes:0};
 for(const f of files){
  const kind=workspaceKind(f.relative,masters,audio),g=counts[kind]??{files:0,bytes:0};g.files++;g.bytes+=f.bytes;counts[kind]=g;
  const disposition=workspaceDisposition(kind,refs.has(f.relative)||f.unsafe,segments.has(f.relative));
  if(disposition==='review_after_campaign_closure'){review.files++;review.bytes+=f.bytes;}else{protectedTotals.files++;protectedTotals.bytes+=f.bytes;}
  if(kind==='master_alias'){
   aliases.files++;aliases.bytes+=f.bytes;
   if(verifyAliases&&!f.unsafe){
    const base=path.basename(f.relative,'.mp4'),key=base.endsWith('_portrait')?base:base+'_landscape',m=masterInfo.get(key);
    try{if(m&&/^[a-f0-9]{64}$/.test(m.sha256)&&hashFile(path.join(root,m.relative))===m.sha256&&hashFile(path.join(root,f.relative))===m.sha256){aliases.verifiedFiles++;aliases.verifiedBytes+=f.bytes;}}catch{}
   }
  }
 }
 return {counts,review,aliases,protectedTotals,warnings:[...new Set(warnings)],eligibleBytes:0};
}
export function workspaceLifecycleInventory(verifyAliases=false,draftsRoot=getBaseDataDir()){
 assertPlainDirectory(draftsRoot);
 const rows=[];
 for(const e of fs.readdirSync(draftsRoot,{withFileTypes:true})){
  if(!e.isDirectory()||!isValidDraftId(e.name))continue;
  const d=pipelineDraftStorage.getDraft(e.name);
  if(d)rows.push({draftId:e.name,title:d.title,...inspectWorkspace(path.join(draftsRoot,e.name),d,verifyAliases)});
 }
 return {rows,automaticCleanupEnabled:false,eligibleBytes:0,aliasVerificationPerformed:verifyAliases};
}