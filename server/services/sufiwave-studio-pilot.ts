import 'server-only';
import {createHash} from 'node:crypto';
import {privateProductionSourceStorage} from '@/server/storage/private-production-source-storage';
import {pipelineDraftStorage} from '@/server/storage/pipeline-draft-storage';
import {getReleaseReadStore} from '@/server/storage/release-read-backend';
export const PILOT_DRAFT='draft_1797038874746_09c69b73';
export const PILOT_RELEASE='studio_draft_1797038874746_09c69b73';
export const REHEARSAL_DRAFTS=[PILOT_DRAFT,"draft_1794713823276_8baeb8cc","draft_1796193969262_f5fcb104"] as const;
export async function loadVerifiedStudioSource(draftId:string){
 if(!/^draft_\d+_[a-f0-9]+$/.test(draftId))throw Error("Invalid Studio draft");
 const releaseId="studio_"+draftId;
 const draft=pipelineDraftStorage.getDraft(draftId);
 const release=await getReleaseReadStore().getById(releaseId);
 if(!draft||!release||release.status!=="published"||release.visibility!=="public"||typeof release.slug!=="string"||!release.slug||(release as any).studioProduction?.draftId!==draftId||draft.downstreamStatus.approvalStatus!=='approved_for_publishing'||(draft.downstreamStatus as any).cmsReleaseId!==releaseId)throw Error('Approved Studio handoff unavailable');
 const master=draft.masterAudio,timeline=draft.masterTimeline;
 if(!master||!timeline||!master.sha256||(timeline as typeof timeline & {alignedToMasterSha256?:string}).alignedToMasterSha256!==master.sha256||!Number.isFinite(master.durationSeconds)||master.durationSeconds<=0||Math.abs(timeline.durationSeconds-master.durationSeconds)>0.05)throw Error('Master timing binding failed');
 const record=privateProductionSourceStorage.getSufiWaveDraft(releaseId),proof=record?.sourceEquivalence;
 if(!proof||record?.sourceAssetId!==proof.assetId||proof.masterHash!==master.sha256||proof.timelineHash!==createHash('sha256').update(JSON.stringify(timeline)).digest('hex')||proof.minimumCorrelation<.999||Math.abs(proof.masterSeconds-proof.sourceSeconds)>.05||Math.abs(proof.lagSeconds)>.01)throw Error('External audio equivalence not verified');
 const lines=timeline.lines.filter(l=>!l.isProductionDirection&&l.text?.trim());
 let previousEnd=0;let wordCount=0;
 const cues=lines.map(l=>{
 if(!Number.isFinite(l.startSeconds)||!Number.isFinite(l.endSeconds)||l.startSeconds<previousEnd||l.endSeconds<=l.startSeconds||l.endSeconds>master.durationSeconds)throw Error('Invalid audio-relative timing');
 const text={ur:l.urduNastaliq,'en-rom':l.romanUrdu,hi:l.devanagariUrdu,en:l.englishTranslation};
 if(Object.values(text).some(v=>typeof v!=='string'||!v.trim()))throw Error('Four-language text incomplete');
 previousEnd=l.endSeconds;wordCount+=(l.words||[]).length;
 return {start:l.startSeconds,end:l.endSeconds,text:text as Record<'ur'|'en-rom'|'hi'|'en',string>};
 });
 if(!cues.length||!wordCount)throw Error('Verified vocal timeline unavailable');
 const videoId=typeof release.youtubeId==='string'&&/^[\w-]{11}$/.test(release.youtubeId)?release.youtubeId:'';
 return {record:record!,proof,sha256:master.sha256,preview:{slug:release.slug,title:String(release.canonicalTitle||release.title),artwork:videoId?'https://i.ytimg.com/vi/'+videoId+'/hqdefault.jpg':'',youtubeUrl:videoId?'https://www.youtube.com/watch?v='+videoId:undefined,published:release.publishedAt||release.releaseDate||'',duration:master.durationSeconds,cues,wordCount,privatePreview:true,publicStreamingAuthorized:false,audioUrl:'/api/admin/sufiwave/audio?draft='+encodeURIComponent(draftId),downloadUrl:'/api/admin/sufiwave/download?draft='+encodeURIComponent(draftId)}};
}

export async function loadVerifiedRehearsal(draftId:string=PILOT_DRAFT){if(!REHEARSAL_DRAFTS.some(id=>id===draftId))throw Error("Rehearsal not registered");return loadVerifiedStudioSource(draftId);}

export async function loadSufiWavePilot(draftId:string=PILOT_DRAFT){return (await loadVerifiedRehearsal(draftId)).preview;}

export async function loadSufiWaveRehearsals(){
 const results=await Promise.allSettled(REHEARSAL_DRAFTS.map(id=>loadSufiWavePilot(id)));
 return {tracks:results.flatMap(r=>r.status==="fulfilled"?[r.value]:[]),unavailable:results.filter(r=>r.status==="rejected").length};
}
