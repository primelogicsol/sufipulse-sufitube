import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import {getBaseDataDir,isValidDraftId,pipelineDraftStorage} from '@/server/storage/pipeline-draft-storage';
import {cmsServerStorage} from '@/lib/cms-storage-server';
import {DISTRIBUTION_EFFECTIVE_AT} from '@/lib/distribution-publication-gate';
import {ZERO_MEDIA_POLICY} from '@/lib/distribution-zero-media-policy';
import {assertPlainDirectory} from './distribution-storage-inventory';
import {planZeroMediaWorkspace} from './distribution-zero-media';
export function zeroMediaInventory(){
 const root=getBaseDataDir(),rows=[];
 assertPlainDirectory(root);
 for(const entry of fs.readdirSync(root,{withFileTypes:true})){
  if(!entry.isDirectory()||!isValidDraftId(entry.name))continue;
  const d=pipelineDraftStorage.getDraft(entry.name);if(!d)continue;
  const r=d.publishingTx?.cmsReleaseId?cmsServerStorage.getRelease(d.publishingTx.cmsReleaseId):null;
  const p=planZeroMediaWorkspace(path.join(root,entry.name));
  const published=r?.status==='published'&&r.visibility==='public'&&!!r.youtubeId;
  const historical=published&&(!r.publishedAt||Date.parse(r.publishedAt)<Date.parse(DISTRIBUTION_EFFECTIVE_AT));
  const blockers=historical?['HISTORICAL_RELEASE_EXCLUDED']:published?['LIVE_PUBLICATION_PROOF_REQUIRED','CAMPAIGN_CLOSURE_REQUIRED','PERMANENT_METADATA_PROOF_REQUIRED','SUNO_SOURCE_PROOF_REQUIRED','EXCLUSIVE_MAINTENANCE_REQUIRED']:['PUBLICATION_REQUIRED'];
  rows.push({draftId:entry.name,title:d.title,mediaFiles:p.media.length,mediaBytes:p.mediaBytes,reviewFiles:p.review.length,reviewBytes:p.reviewBytes,preservedFiles:p.preserved.length,preservedBytes:p.preservedBytes,eligibleBytes:0,blockers:[...new Set([...blockers,...p.blockers])],status:'protected_pending_certification'});
 }
 return {policy:ZERO_MEDIA_POLICY,retentionDays:0,archiveRequired:false,automaticCleanupEnabled:false,eligibleBytes:0,rows};
}