import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import {getBaseDataDir,isValidDraftId,pipelineDraftStorage} from '@/server/storage/pipeline-draft-storage';
import {cmsServerStorage} from '@/lib/cms-storage-server';
import {MASTER_FORMAT_KEYS} from '@/lib/hybrid-studio-integrity';
import {DISTRIBUTION_EFFECTIVE_AT} from '@/lib/distribution-publication-gate';
import {assertPlainDirectory} from './distribution-storage-inventory';
import {DEFAULT_RETENTION_DAYS} from '@/lib/distribution-retention';
import {inspectArchiveState} from './distribution-archive-state';
export function retentionInventory(){
 const root=getBaseDataDir(),rows=[];
 assertPlainDirectory(root);
 for(const e of fs.readdirSync(root,{withFileTypes:true})){
  if(!e.isDirectory()||!isValidDraftId(e.name))continue;
  const d=pipelineDraftStorage.getDraft(e.name);if(!d)continue;
  const releaseId=d.publishingTx?.cmsReleaseId||'',r=releaseId?cmsServerStorage.getRelease(releaseId):null;
  const dir=path.join(root,e.name),video=path.join(dir,'video'),files=new Map<string,number>();
  try{
   assertPlainDirectory(dir);assertPlainDirectory(video);
   for(const key of MASTER_FORMAT_KEYS){
    const output=d.video?.formats?.[key]?.outputPath;
    if(!output)continue;
    const p=path.resolve(output),relative=path.relative(video,p);
    if(path.dirname(relative)!=='.'||!/^video_(lyric_master|clean_cinematic)_(landscape|portrait)_rev\d+\.mp4$/.test(relative))continue;
    let st:fs.Stats;try{st=fs.lstatSync(p);}catch{continue;}
    if(st.isFile()&&!st.isSymbolicLink()&&st.nlink===1&&fs.realpathSync(p)===p)files.set(relative,st.size);
   }
  }catch{/* missing or unsafe paths stay protected */}
  const published=!!r&&r.status==='published'&&r.visibility==='public'&&!!r.youtubeId;
  const historical=published&&(!r?.publishedAt||Date.parse(r.publishedAt)<Date.parse(DISTRIBUTION_EFFECTIVE_AT));
  // No current campaign seal, external publication receipts or archive certification exists.
  // Never interpret empty queues or old timestamps as completed distribution.
  const blockers=historical?['HISTORICAL_RELEASE_EXCLUDED']:published?['LIVE_WEBSITE_PROOF_REQUIRED','CAMPAIGN_CLOSURE_REQUIRED','VERIFIED_ARCHIVE_REQUIRED','EXCLUSIVE_MAINTENANCE_REQUIRED']:['PUBLICATION_REQUIRED'];
  let archiveState='not_archived',archivedBytes=0,independentArchive=false;
  const sidecar=path.join(dir,'distribution-archive-manifest.json');
  try{
   let st:fs.Stats|undefined;
   try{st=fs.lstatSync(sidecar);}catch(err:any){if(err?.code!=='ENOENT')throw err;}
   if(st){
    if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||st.size>16384)throw Error('INVALID_MANIFEST');
    const m=JSON.parse(fs.readFileSync(sidecar,'utf8')),archiveRoot=process.env.SUFIPULSE_PRODUCTION_ARCHIVE_DIR;
    if(!archiveRoot){archiveState='archive_configuration_required';}
    else{
     if(!r||m.draftId!==e.name||m.releaseId!==r.id||m.videoId!==r.youtubeId||!Array.isArray(m.masters)||m.masters.length!==4)throw Error('ARCHIVE_RELEASE_MISMATCH');
     for(const key of MASTER_FORMAT_KEYS){
      const asset=m.masters.find((x:any)=>x.key===key),info=d.video?.formats?.[key];
      if(!asset||!info?.outputPath||info.sha256!==asset.sha256||path.resolve(info.outputPath)!==path.join(video,asset.name))throw Error('ARCHIVE_MASTER_BINDING_MISMATCH');
     }
     const state=inspectArchiveState(root,archiveRoot,{draftId:e.name,releaseId:r.id,videoId:r.youtubeId,masters:m.masters});
     archiveState=state.state;independentArchive=state.independentVolume;archivedBytes=state.files.filter(f=>f.archive==='verified').reduce((a,f)=>a+f.size,0);
    }
   }
  }catch{archiveState='recovery_required';}
  rows.push({draftId:e.name,title:d.title,approval:d.downstreamStatus?.approvalStatus||null,publication:published?'cms_published_unverified':'not_published',masterFiles:files.size,masterBytes:[...files.values()].reduce((a,b)=>a+b,0),eligibleBytes:0,blockers,archiveState,archivedBytes,independentArchive});
 }
 return {retentionDays:DEFAULT_RETENTION_DAYS,automaticDeletionEnabled:false,archiveConfigured:!!process.env.SUFIPULSE_PRODUCTION_ARCHIVE_DIR,rows};
}