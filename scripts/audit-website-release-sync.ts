import {loadEnvConfig} from '@next/env';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {createReleasePackage,planReleaseImport} from '../server/services/website-release-package';
import {parseCoverPath} from '../lib/distribution-website-proof';
import {offsetYouTubeSrt} from '../server/services/youtube-caption-timeline';
import {captionContentHash,CAPTION_TRACKS} from '../server/services/youtube-delivery-recovery';
loadEnvConfig(process.cwd(),true);
async function main(){
 const {cmsServerStorage}=await import('../lib/cms-storage-server');
 const {pipelineDraftStorage,getDraftDir}=await import('../server/storage/pipeline-draft-storage');
 const {verifyDistributionPublication}=await import('../server/services/distribution-publication-verifier');
 const {inspectNativeMediaSources}=await import('../server/services/distribution-media-source');
 const {requireCompletedUploadBinding}=await import('../server/services/distribution-upload-integrity');
 const {prepareApprovedArtwork}=await import('../server/services/distribution-website-artwork');
 const id=process.argv[3];if(!id)throw Error('RELEASE_ID_REQUIRED');
 const r=cmsServerStorage.getRelease(id);if(!r?.studioProduction?.draftId)throw Error('RELEASE_NOT_FOUND');
 const draftId=r.studioProduction.draftId,d=pipelineDraftStorage.getDraft(draftId),master=d?.video?.formats?.lyric_master_landscape;
 const proof=await verifyDistributionPublication(id);if(!proof.ready||!proof.websitePublished)throw Error('PUBLIC_YOUTUBE_PROOF_REQUIRED');
 if(!master||!d)throw Error('MASTER_REQUIRED');
 const session=JSON.parse(fs.readFileSync(path.join(getDraftDir(draftId),'youtube-upload-session.json'),'utf8'));
 const media=await inspectNativeMediaSources(draftId);
 requireCompletedUploadBinding(session,proof.videoId,media.sourceFingerprint,master.sha256!);
 if(session.releaseId!==r.id||!media.artwork||!media.audioMatches||media.native.length!==4||media.native.some(n=>!n.ready))throw Error('SOURCE_PROOF_REQUIRED');
 const cover=parseCoverPath(r.thumbnailUrl!,r.slug);if(!cover||cover.sha!==media.artwork.sha256)throw Error('APPROVED_ARTWORK_REQUIRED');
 const art=await prepareApprovedArtwork(media.artworkPath,r.slug,cover.sha,getDraftDir(draftId));
 const pkg=createReleasePackage(r,art.bytes);
 const captionProofs=Object.entries(CAPTION_TRACKS).filter(([code,t])=>{
  const s=offsetYouTubeSrt(fs.readFileSync(path.join(getDraftDir(draftId),'subtitles',t.file),'utf8'),master.partASeconds!,master.partBSeconds!,master.durationSeconds);
  const p=session.captionProofs?.[code];return p?.hash===captionContentHash(s)&&typeof p.remoteId==='string'&&Date.parse(p.verifiedAt)>Date.now()-15*60000;
 }).length;
 // Read the production catalog in memory over authenticated SSH. Never print records or send a write.
 const remote="docker exec sufipulse-new-app cat /app/.data/cms-releases.json";
 const response=spawnSync('ssh',['-i','deploy_key','-o','IdentitiesOnly=yes','-o','BatchMode=yes','-o','StrictHostKeyChecking=yes','-o','ConnectTimeout=8','root@66.179.81.46',remote],{maxBuffer:32*1024*1024,timeout:30000,windowsHide:true});
 if(response.status!==0)throw Error('TARGET_READ_FAILED');
 const raw=response.stdout,catalog=JSON.parse(raw.toString('utf8')),plan=planReleaseImport(catalog,pkg);
 const sha=(x:Buffer|string)=>crypto.createHash('sha256').update(x).digest('hex');
 const unchanged=JSON.stringify(plan.rows.slice(0,catalog.length))===JSON.stringify(catalog);
 console.log(JSON.stringify({mode:'read_only',releaseId:id,videoId:proof.videoId,packageDigest:pkg.digest,packageBytes:Buffer.byteLength(JSON.stringify(pkg)),artworkBytes:art.bytes.length,cueCount:pkg.release.subtitleCues.length,captionProofs,productionCatalogCount:catalog.length,targetSnapshotSha256:sha(raw),plan:plan.state,plannedCount:plan.rows.length,existingRowsUnchanged:unchanged,repeatPlan:planReleaseImport(plan.rows,pkg).state,writeAuthorized:false,blockers:['PRODUCTION_ARTWORK_ROUTE_NOT_DEPLOYED',...(captionProofs===4?[]:['FRESH_FOUR_CAPTION_PROOF_REQUIRED']),'PRODUCTION_SINGLE_WRITER_CERTIFICATION_REQUIRED']},null,2));
}
main().catch(e=>{console.error(e instanceof Error&&/^[A-Z0-9_]+$/.test(e.message)?e.message:'SYNC_DRY_RUN_FAILED');process.exitCode=1;});
