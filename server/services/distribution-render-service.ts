import 'server-only';
import {requireCompletedUploadBinding} from './distribution-upload-integrity';
import fs from 'node:fs';
import path from 'node:path';
import {getDraftDir,isValidDraftId} from '@/server/storage/pipeline-draft-storage';
import {loadDistributionMediaSources} from './distribution-media-source';
import {renderNativeRange} from './distribution-range-renderer';
import {validateClipRange} from '@/lib/distribution-clip-selection';
import {MASTER_FORMAT_KEYS,type MasterFormatKey} from '@/lib/hybrid-studio-integrity';

export async function renderDistributionClip(id:string,request:{source:string;version:string;start:number;end:number;format:MasterFormatKey}){
 if(!isValidDraftId(id)||!MASTER_FORMAT_KEYS.includes(request.format))throw new Error('INVALID_RENDER_REQUEST');
 if(process.env.SUFIPULSE_DISTRIBUTION_RENDER_ENABLED!=='true')throw new Error('DISTRIBUTION_RENDER_NOT_CERTIFIED');
 const {plan,media}=await loadDistributionMediaSources(id);
 if(plan.source!==request.source||plan.version!==request.version||plan.stale)throw new Error('CLIP_PLAN_CHANGED_RETRY');
 const range=validateClipRange({start:request.start,end:request.end},plan.lines,plan.duration);
 const effective=plan.overrides.length?plan.overrides:plan.recommended;
 if(!effective.some(r=>r.start===range.start&&r.end===range.end))throw new Error('CLIP_RANGE_NOT_IN_SAVED_PLAN');
 const selected=media.native.find(n=>n.key===request.format);
 if(!selected?.ready||!selected.path)throw new Error('NATIVE_MASTER_NOT_READY');
 // Only a receipt captured by the genuine upload flow is acceptable. Existing
 // sessions lack this proof; never reconstruct it from current files after upload.
 const requireBinding=()=>{
  let session:any;
  try{session=JSON.parse(fs.readFileSync(path.join(process.cwd(),'.data','pipeline-drafts',id,'youtube-upload-session.json'),'utf8'));}catch{throw new Error('UPLOAD_SOURCE_RECEIPT_REQUIRED');}
  const master=media.native.find(n=>n.key==='lyric_master_landscape');
  if(!master?.ready)throw Error('UPLOAD_SOURCE_RECEIPT_REQUIRED');
  requireCompletedUploadBinding(session,plan.videoId,media.sourceFingerprint,master.source.sha256);
 };
 requireBinding();
 const root=path.join(getDraftDir(id),'distribution-assets','clips');
 return renderNativeRange({source:selected.source,sourcePath:selected.path,range,cacheRoot:root,binding:plan.videoId+':'+media.sourceFingerprint,recheck:async()=>{
  requireBinding();
  const current=await loadDistributionMediaSources(id);
  if(current.plan.source!==plan.source||current.plan.version!==plan.version||current.plan.stale||current.media.sourceFingerprint!==media.sourceFingerprint)throw new Error('DISTRIBUTION_SOURCE_CHANGED');
 }});
}