import 'server-only';
import {requireCompletedUploadBinding} from './distribution-upload-integrity';
import fs from 'node:fs';
import path from 'node:path';
import {getDraftDir,isValidDraftId} from '@/server/storage/pipeline-draft-storage';
import {loadDistributionMediaSources} from './distribution-media-source';
import {createNativeArtworkSet} from './distribution-native-artwork';
import {validateCoverCopy} from '@/lib/distribution-cover-copy';
import {pipelineDraftStorage} from '@/server/storage/pipeline-draft-storage';
export async function prepareDistributionArtwork(id:string){
 if(!isValidDraftId(id))throw new Error('INVALID_DRAFT_ID');
 if(process.env.SUFIPULSE_DISTRIBUTION_ARTWORK_ENABLED!=='true')throw new Error('ARTWORK_POLICY_NOT_CERTIFIED');
 const {plan,media}=await loadDistributionMediaSources(id);
  if(!media.artwork||!media.cinematic)throw new Error('ARTWORK_SOURCE_REQUIRED');
 const draft=pipelineDraftStorage.getDraft(id);
 const copyPath=path.join(getDraftDir(id),'distribution-cover-copy.json');
 const readCopy=()=>{
  let raw:unknown;try{raw=JSON.parse(fs.readFileSync(copyPath,'utf8'));}catch{throw new Error('APPROVED_COVER_COPY_REQUIRED');}
  return validateCoverCopy(raw,draft?.title||'',media.artwork!.sha256);
 };
 const copy=readCopy();
 const recheck=async()=>{
  const current=await loadDistributionMediaSources(id);
  if(JSON.stringify(readCopy())!==JSON.stringify(copy))throw new Error('COVER_COPY_CHANGED');
  if(current.plan.videoId!==plan.videoId||current.media.sourceFingerprint!==media.sourceFingerprint)throw new Error('ARTWORK_SOURCE_CHANGED');
  let session:any;
  try{session=JSON.parse(fs.readFileSync(path.join(getDraftDir(id),'youtube-upload-session.json'),'utf8'));}catch{throw new Error('UPLOAD_SOURCE_RECEIPT_REQUIRED');}
  const master=media.native.find(n=>n.key==='lyric_master_landscape');
  if(!master?.ready)throw Error('UPLOAD_SOURCE_RECEIPT_REQUIRED');
  requireCompletedUploadBinding(session,plan.videoId,media.sourceFingerprint,master.source.sha256);
 };
 return createNativeArtworkSet({sourcePath:media.artworkPath,backgroundPath:media.backgroundPath,backgroundSha256:media.cinematic.sha256,copy,expectedSha256:media.artwork.sha256,outputRoot:path.join(getDraftDir(id),'distribution-assets','artwork'),binding:plan.videoId+':'+media.sourceFingerprint,recheck});
}