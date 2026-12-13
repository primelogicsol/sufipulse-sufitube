import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import { cmsServerStorage } from '@/lib/cms-storage-server';
import { pipelineDraftStorage,isValidDraftId,getDraftDir } from '@/server/storage/pipeline-draft-storage';
import { validateDraftVocalSynchronization } from '@/lib/hybrid-studio-integrity';
import { CANONICAL_CHANNEL_ID } from '@/lib/youtube-connection';
import { verifyDistributionPublication } from './distribution-publication-verifier';
import { planWebsitePublication } from '@/lib/distribution-website-plan';
import {inspectNativeMediaSources} from './distribution-media-source';
import {requireCompletedUploadBinding} from './distribution-upload-integrity';
import {prepareApprovedArtwork,storeApprovedArtwork} from './distribution-website-artwork';
import {verifyPublicWebsiteRelease} from './distribution-website-verifier';
import { getReleaseStorageBackend } from '@/server/storage/release-read-backend';
import { revalidatePath } from 'next/cache';
import {selectWebsiteVerificationCandidates} from '@/lib/distribution-website-recovery';

let running=false;
/** Intended for a single CMS writer process; disabled for multi-writer/Postgres until certified. */
export async function reconcileWebsiteReleases(apply=false) {
 if(running)return {ok:false,code:'RECONCILIATION_BUSY',results:[]};
 if(apply&&(process.env.SUFIPULSE_AUTO_WEBSITE_PUBLISH!=='true'||getReleaseStorageBackend()!=='filesystem'))return {ok:false,code:'AUTOMATIC_WRITES_DISABLED',results:[]};
 running=true;
 try{
  const results:{id:string;state:string;code?:string}[]=[];
  const candidates=cmsServerStorage.getAllReleases().filter(r=>r.status==='approved'&&r.visibility==='private'&&r.studioProduction?.draftId&&r.youtubeId);
  for(const initial of candidates.slice(0,20)){
   try{
    const proof=await verifyDistributionPublication(initial.id);
    if(!proof.ready){results.push({id:initial.id,state:'blocked',code:proof.code});continue;}
    const r=cmsServerStorage.getRelease(initial.id);
    if(!r||r.updatedAt!==initial.updatedAt||r.youtubeId!==initial.youtubeId){results.push({id:initial.id,state:'blocked',code:'RELEASE_CHANGED_RETRY'});continue;}
    const id=r.studioProduction?.draftId||'';
    if(!isValidDraftId(id)){results.push({id:r.id,state:'blocked',code:'INVALID_DRAFT_ID'});continue;}
    const draft=pipelineDraftStorage.getDraft(id);
    if(!draft){results.push({id:r.id,state:'blocked',code:'DRAFT_NOT_FOUND'});continue;}
    let session:any=null;
    try{session=JSON.parse(fs.readFileSync(path.join(getDraftDir(id),'youtube-upload-session.json'),'utf8'));}catch{}
    const selected=draft.video?.formats?.lyric_master_landscape;
    const bound=!!session&&session.state==='completed'&&session.releaseId===r.id&&session.videoId===r.youtubeId&&session.offset===session.size&&session.size>0&&session.path===selected?.outputPath;
    if(!bound||!selected?.sha256){results.push({id:r.id,state:'blocked',code:'REAL_UPLOAD_SESSION_REQUIRED'});continue;}
    const media=await inspectNativeMediaSources(id);
    if(!media.artwork||!media.cinematic||!media.audioMatches||media.native.some(n=>!n.ready)){results.push({id:r.id,state:'blocked',code:'PRODUCTION_SOURCE_INTEGRITY_FAILED'});continue;}
    requireCompletedUploadBinding(session,proof.videoId,media.sourceFingerprint,selected.sha256);
    const artwork=await prepareApprovedArtwork(media.artworkPath,r.slug,media.artwork.sha256,getDraftDir(id));
    const validation=validateDraftVocalSynchronization(draft);
    const duration=draft.masterAudio?.durationSeconds||0;
    const timingOK=!!selected&&Math.abs((selected.partBSeconds??-1)-duration)<0.15&&draft.video?.partA?.audioPolicy==='suno_starts_at_part_b';
    const plan=planWebsitePublication(r,proof,{
      lines:draft.masterTimeline?.lines||[],offset:selected?.partASeconds??-1,duration,
      valid:validation.valid&&timingOK&&!!draft.downstreamStatus?.subtitlesValid,sessionBound:bound,
      artworkUrl:artwork.url,approvedArtworkSha256:artwork.sha256,channelId:CANONICAL_CHANNEL_ID
    },cmsServerStorage.getAllReleases(),new Date().toISOString());
    if(plan.state!=='ready'){results.push({id:r.id,state:plan.state,...(plan.state==='blocked'?{code:plan.code}:{})});continue;}
    if(!apply){results.push({id:r.id,state:'ready_dry_run'});continue;}
    // No await between final recheck and save; keep other CMS records unchanged.
    const latest=cmsServerStorage.getRelease(r.id);
    if(!latest||latest.updatedAt!==r.updatedAt||latest.status!=='approved'||latest.visibility!=='private'||latest.youtubeId!==r.youtubeId){results.push({id:r.id,state:'blocked',code:'RELEASE_CHANGED_RETRY'});continue;}
    const latestDraft=pipelineDraftStorage.getDraft(id);
    if(!latestDraft||latestDraft.storageRevision!==draft.storageRevision||latestDraft.publishingTx?.youtubeVideoId!==proof.videoId){results.push({id:r.id,state:'blocked',code:'DRAFT_CHANGED_RETRY'});continue;}
    storeApprovedArtwork(artwork);
    cmsServerStorage.bulkSaveReleasesTransactional([plan.release]);
    const saved=cmsServerStorage.getRelease(r.id);
    if(saved?.status!=='published'||saved.visibility!=='public'||saved.youtubeId!==proof.videoId)throw new Error('CMS_READBACK_FAILED');
    try{revalidatePath('/');revalidatePath('/release-detail/'+r.slug);revalidatePath('/api/releases');revalidatePath('/api/releases/'+r.id);revalidatePath('/api/releases/youtube/'+r.youtubeId);}catch{results.push({id:r.id,state:'published_cache_refresh_pending'});continue;}
    const web=await verifyPublicWebsiteRelease(r.id,{...proof,websitePublished:true});
    results.push({id:r.id,state:web.ready?'published_http_verified':'published_public_verification_pending',...(!web.ready?{code:web.code}:{})});
   }catch(e){const code=e instanceof Error&&/^[A-Z0-9_]+$/.test(e.message)?e.message:'RECONCILIATION_ERROR';results.push({id:initial.id,state:'blocked',code});}
  }
  // Recover visibility proof after a crash, cache refresh failure or deployment lag.
  // Never republish or mutate a previously public record.
  const recovery=selectWebsiteVerificationCandidates(cmsServerStorage.getAllReleases());
  const publicVerification:{id:string;state:string;code?:string}[]=[];
  for(const r of recovery.rows){
   try{
    const proof=await verifyDistributionPublication(r.id);
    if(!proof.ready||!proof.websitePublished){publicVerification.push({id:r.id,state:'verification_pending',code:proof.ready?'WEBSITE_PUBLICATION_REQUIRED':proof.code});continue;}
    const evidence=await verifyPublicWebsiteRelease(r.id,proof);
    publicVerification.push(evidence.ready?{id:r.id,state:'public_http_verified'}:{id:r.id,state:'verification_pending',code:evidence.code});
   }catch{publicVerification.push({id:r.id,state:'verification_pending',code:'PUBLIC_WEBSITE_VERIFICATION_UNAVAILABLE'});}
  }
  return {ok:true,dryRun:!apply,results,publicVerification,publicVerificationTotal:recovery.total,publicVerificationScanLimitReached:recovery.scanLimitReached};
 }finally{running=false;}
}