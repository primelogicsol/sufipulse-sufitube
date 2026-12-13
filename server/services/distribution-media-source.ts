import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {getDraftDir,isValidDraftId,pipelineDraftStorage} from '@/server/storage/pipeline-draft-storage';
import {computeDraftDependencyFingerprints} from '@/lib/hybrid-studio-dependencies';
import {MASTER_FORMAT_KEYS,evaluateMasterFormatReadiness,validateDraftVocalSynchronization} from '@/lib/hybrid-studio-integrity';
import {checkNativeSource,type SourceFact} from '@/lib/distribution-media-source';
import {loadClipPlan} from './distribution-clip-plan';
const sha=(x:unknown)=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
async function fileFact(p:string):Promise<SourceFact|null>{
 try{
  const before=fs.statSync(p);if(!before.isFile()||before.size===0)return null;
  const h=crypto.createHash('sha256');
  for await(const chunk of fs.createReadStream(p))h.update(chunk);
  const after=fs.statSync(p);
  if(before.size!==after.size||before.mtimeMs!==after.mtimeMs||before.ino!==after.ino)throw new Error('SOURCE_CHANGED_DURING_HASH');
  return {sha256:h.digest('hex'),size:after.size};
 }catch{return null;}
}
function inside(p:string,root:string):boolean{
 try{const rel=path.relative(fs.realpathSync(root),fs.realpathSync(p));return !!rel&&!rel.startsWith('..')&&!path.isAbsolute(rel);}catch{return false;}
}
/** Read-only inspector; no approval, publication or rendering side effects. */
export async function inspectNativeMediaSources(id:string){
 if(!isValidDraftId(id))throw new Error('INVALID_DRAFT_ID');
 const draft=pipelineDraftStorage.getDraft(id);
 if(!draft)throw new Error('DRAFT_NOT_FOUND');
 const root=getDraftDir(id);
 const a=draft.video?.partA,b=draft.video?.partB;
 const thumb=a?.thumbnailPath||a?.filePath||'';
 const background=b?.filePath||'';
 const audio=draft.masterAudio?.filePath||'';
 const shared=path.join(process.cwd(),'.data','shared-assets');
 const artwork=inside(thumb,root)&&/\.(jpg|jpeg|png|webp)$/i.test(thumb)?await fileFact(thumb):null;
 const cinematic=inside(background,root)||inside(background,shared)?await fileFact(background):null;
 const masterAudio=inside(audio,root)?await fileFact(audio):null;
 const audioMatches=!!masterAudio&&masterAudio.sha256===draft.masterAudio?.sha256;
 const fp=computeDraftDependencyFingerprints(draft),sync=validateDraftVocalSynchronization(draft);
 let captions:any=null;
 try{captions=JSON.parse(fs.readFileSync(path.join(root,'subtitles','caption_validation.json'),'utf8'));}catch{}
 const style=draft.video?.captionStyleOverrides||{};
 const gold=String(style.highlightGoldHex||'#FFC83D').toUpperCase();
 const captionMode=draft.video?.captionMode||'progressive_word';
 const native=[];
 for(const key of MASTER_FORMAT_KEYS){
  const info=draft.video?.formats?.[key],p=info?.outputPath||'';
  const fact=inside(p,root)?await fileFact(p):null;
  const orientation=key.endsWith('_portrait')?'portrait':'landscape';
  const captionValid=!!captions?.passed&&!!captions?.[orientation]?.passed&&captionMode==='progressive_word'&&gold==='#FFC83D'&&sync.valid;
  const ready=evaluateMasterFormatReadiness(draft,key,{exists:!!fact,sizeBytes:fact?.size||0,sha256Matches:!!fact&&fact.sha256===info?.sha256,captionValidationPassed:captionValid},sync);
  const check=checkNativeSource(key,info,fact,fp.formats[key],draft.masterAudio?.durationSeconds||0,a?.audioPolicy||'',ready.ready,captionValid);
  native.push({key,...check,...(check.ready?{path:p}:{})});
 }
 const latest=pipelineDraftStorage.getDraft(id);
 if(!latest||latest.storageRevision!==draft.storageRevision||sha(computeDraftDependencyFingerprints(latest))!==sha(fp))throw new Error('DRAFT_CHANGED_RETRY');
 return {draftId:id,artwork,cinematic,audioMatches,captionMode,gold,native,sourceFingerprint:sha([artwork,cinematic,masterAudio,fp,native.map(n=>n.ready?n.source:n.code)]),artworkPath:thumb,backgroundPath:background};
}
/** Distribution entry point: publication gate before any media work. */
export async function loadDistributionMediaSources(id:string){
 const plan=await loadClipPlan(id);
 const media=await inspectNativeMediaSources(id);
 const after=await loadClipPlan(id);
 if(after.source!==plan.source||after.version!==plan.version)throw new Error('CLIP_PLAN_CHANGED_RETRY');
 if(!media.artwork||!media.cinematic||!media.audioMatches)throw new Error('PRODUCTION_SOURCE_INTEGRITY_FAILED');
 return {plan,media};
}