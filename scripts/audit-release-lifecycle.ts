import {loadEnvConfig} from '@next/env';
import fs from 'node:fs';
import path from 'node:path';
loadEnvConfig(process.cwd(),true);
async function main(){
 const {pipelineDraftStorage,getDraftDir,computeFileSha256,isValidDraftId}=await import('../server/storage/pipeline-draft-storage');
 const {cmsServerStorage}=await import('../lib/cms-storage-server');
 const {validateDraftVocalSynchronization}=await import('../lib/hybrid-studio-integrity');
 const {inspectNativeMediaSources}=await import('../server/services/distribution-media-source');
 const {requireCompletedUploadBinding}=await import('../server/services/distribution-upload-integrity');
 const {prepareApprovedArtwork}=await import('../server/services/distribution-website-artwork');
 const {verifyDistributionPublication}=await import('../server/services/distribution-publication-verifier');
 const {verifyPublicWebsiteRelease}=await import('../server/services/distribution-website-verifier');
 const {planWebsitePublication}=await import('../lib/distribution-website-plan');
 const {CANONICAL_CHANNEL_ID}=await import('../lib/youtube-connection');
 const {getReleaseStorageBackend}=await import('../server/storage/release-read-backend');
 const argv=process.argv.slice(2);
 if(argv.length && (argv.length!==2||argv[0]!=='--draft'||!isValidDraftId(argv[1])))throw Error('USAGE: --draft <draftId>');
 const catalog=cmsServerStorage.getAllReleases();
 const candidates=catalog.filter(r=>r.status==='approved'&&r.visibility==='private'&&!!r.studioProduction?.draftId&&!!r.youtubeId);
 if(!argv.length&&candidates.length!==1){console.log(JSON.stringify({state:'SELECT_DRAFT',candidates:candidates.map(r=>({id:r.studioProduction!.draftId,title:r.title}))},null,2));process.exitCode=2;return;}
 const id=argv[1]||candidates[0].studioProduction!.draftId;
 const d=pipelineDraftStorage.getDraft(id);if(!d)throw Error('DRAFT_NOT_FOUND');
 const root=getDraftDir(id);
 const r=catalog.find(x=>x.id===d.publishingTx?.cmsReleaseId&&x.studioProduction?.draftId===id);
 const stages:Record<string,unknown>={};
 const segments=d.assembly.segments.filter(s=>s.enabled);
 const variants=segments.map(s=>d.variants[s.sourceVariantId]);
 function within(p:string){try{const rel=path.relative(fs.realpathSync(root),fs.realpathSync(p));return !!rel&&!rel.startsWith('..')&&!path.isAbsolute(rel);}catch{return false;}}
 const genuine=variants.length>0&&variants.every(v=>{try{return v?.sourceType==='audio_upload'&&within(v.filePath)&&computeFileSha256(v.filePath)===v.sha256;}catch{return false;}});
 stages.ingestion={ready:genuine,sourceCount:variants.length,sunoLinked:variants.some(v=>!!v?.sourceAssetId),action:genuine?null:'Import genuine authorized recording and select assembly source'};
 const sync=validateDraftVocalSynchronization(d),lines=(d.masterTimeline?.lines||[]).filter(l=>!l.isProductionDirection);
 const langs=['urduNastaliq','romanUrdu','devanagariUrdu','englishTranslation'] as const;
 const coverage=Object.fromEntries(langs.map(k=>[k,lines.filter(l=>!!l[k]?.trim()).length]));
 stages.lyrics={ready:!!lines.length&&langs.every(k=>coverage[k]===lines.length),lineCount:lines.length,coverage};
 stages.alignment={ready:sync.valid,subtitlesValid:!!d.downstreamStatus?.subtitlesValid};
 const approved=['approved_for_publishing','published'].includes(d.downstreamStatus?.approvalStatus||'');
 stages.approval={ready:approved,status:d.downstreamStatus?.approvalStatus};
 try{
 const media=await inspectNativeMediaSources(id);
 const master=d.video?.formats?.lyric_master_landscape;
 stages.masterAudio={ready:media.audioMatches,duration:d.masterAudio?.durationSeconds||0};
 stages.masters={ready:media.native.length===4&&media.native.every(n=>n.ready),formats:media.native.map(n=>({key:n.key,ready:n.ready}))};
 stages.artwork={ready:!!media.artwork,bytes:media.artwork?.size||0};
 if(r&&master?.sha256&&media.artwork){
  let bound=false;
  try{const session=JSON.parse(fs.readFileSync(path.join(root,'youtube-upload-session.json'),'utf8'));requireCompletedUploadBinding(session,r.youtubeId!,media.sourceFingerprint,master.sha256);bound=session.releaseId===r.id&&session.path===master.outputPath;}catch{}
  stages.uploadReceipt={ready:bound};
  const proof=await verifyDistributionPublication(r.id);
  stages.youtube=proof;
  const art=await prepareApprovedArtwork(media.artworkPath,r.slug,media.artwork.sha256,root);
  const duration=d.masterAudio?.durationSeconds||0;
  const plan=planWebsitePublication(r,proof,{lines:d.masterTimeline?.lines||[],offset:master.partASeconds??-1,duration,valid:sync.valid&&Math.abs((master.partBSeconds??-1)-duration)<0.15&&d.video?.partA?.audioPolicy==='suno_starts_at_part_b'&&!!d.downstreamStatus?.subtitlesValid,sessionBound:bound,artworkUrl:art.url,approvedArtworkSha256:art.sha256,channelId:CANONICAL_CHANNEL_ID},catalog,new Date().toISOString());
  stages.websitePlan=plan.state==='ready'?{state:plan.state,cues:plan.release.subtitleCues?.length||0,languages:Object.keys(plan.release.subtitleTranslations||{})}:plan;
  stages.websitePublic=proof.ready&&proof.websitePublished?await verifyPublicWebsiteRelease(r.id,proof):{ready:false,code:'WEBSITE_PUBLICATION_REQUIRED'};
 }else{stages.uploadReceipt={ready:false};stages.youtube={ready:false,code:'CMS_OR_MASTER_BINDING_REQUIRED'};}
 }catch(e){stages.sourceInspection={ready:false,code:e instanceof Error&&/^[A-Z0-9_]+$/.test(e.message)?e.message:'SOURCE_INSPECTION_FAILED'};}
 const unchanged=pipelineDraftStorage.getDraft(id)?.storageRevision===d.storageRevision&&(!r||cmsServerStorage.getRelease(r.id)?.updatedAt===r.updatedAt);
 console.log(JSON.stringify({mode:'read_only',draftId:id,title:d.title,releaseId:r?.id||null,unchanged,storageBackend:getReleaseStorageBackend(),stages,executionAllowed:false,cleanupAllowed:false},null,2));
 if(!unchanged)process.exitCode=2;
}
main().catch(e=>{console.error(e instanceof Error&&/^[A-Z0-9_ :<>-]+$/.test(e.message)?e.message:'RELEASE_AUDIT_FAILED');process.exitCode=1;});
