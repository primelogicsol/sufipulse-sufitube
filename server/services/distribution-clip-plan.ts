import 'server-only';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pipelineDraftStorage,getDraftDir,isValidDraftId } from '@/server/storage/pipeline-draft-storage';
import { verifyDistributionPublication } from './distribution-publication-verifier';
import {verifyPublicWebsiteRelease} from './distribution-website-verifier';
import { validateDraftVocalSynchronization } from '@/lib/hybrid-studio-integrity';
import { recommendClipRanges,validateClipRange,type ClipRange } from '@/lib/distribution-clip-selection';
const hash=(x:unknown)=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
export async function loadClipPlan(id:string){
 if(!isValidDraftId(id))throw new Error('INVALID_DRAFT_ID');
 const draft=pipelineDraftStorage.getDraft(id);
 if(!draft)throw new Error('DRAFT_NOT_FOUND');
 const releaseId=draft.publishingTx?.cmsReleaseId;
 if(!releaseId)throw new Error('YOUTUBE_PUBLICATION_REQUIRED');
 const proof=await verifyDistributionPublication(releaseId);
 if(!proof.ready)throw new Error(proof.code);
 if(!proof.websitePublished)throw new Error('WEBSITE_PUBLICATION_REQUIRED');
 const website=await verifyPublicWebsiteRelease(releaseId,proof);if(!website.ready)throw Error(website.code);
 const latest=pipelineDraftStorage.getDraft(id);
 if(!latest||latest.storageRevision!==draft.storageRevision||latest.publishingTx?.youtubeVideoId!==proof.videoId)throw new Error('DRAFT_CHANGED_RETRY');
 const duration=latest.masterAudio?.durationSeconds||0;
 const lines=latest.masterTimeline?.lines||[];
 if(!validateDraftVocalSynchronization(latest).valid||!latest.masterAudio?.sha256)throw new Error('VERIFIED_TIMELINE_REQUIRED');
 const source=hash([proof.videoId,latest.masterAudio.sha256,duration,lines]);
 const file=path.join(getDraftDir(id),'distribution-clip-plan.json');
 let saved:{source:string;ranges:ClipRange[];version:string}|null=null;
 if(fs.existsSync(file)){try{saved=JSON.parse(fs.readFileSync(file,'utf8'));if(!saved||!Array.isArray(saved.ranges)||typeof saved.version!=='string')throw new Error();}catch{throw new Error('CLIP_PLAN_RECOVERY_REQUIRED');}}
 const recommended=recommendClipRanges(lines,duration);
 return {source,version:saved?.version||'',duration,recommended,overrides:saved?.source===source?saved.ranges.map(r=>validateClipRange(r,lines,duration)):[],stale:!!saved&&saved.source!==source,videoId:proof.videoId,lines,file};
}
export async function saveClipPlan(id:string,source:string,version:string,ranges:ClipRange[]){
 if(!Array.isArray(ranges)||ranges.length>12)throw new Error('INVALID_CLIP_COUNT');
 const plan=await loadClipPlan(id);
 if(plan.source!==source||plan.version!==version)throw new Error('CLIP_PLAN_CHANGED_RETRY');
 const checked=ranges.map(r=>validateClipRange(r,plan.lines,plan.duration));
 if(new Set(checked.map(r=>r.start+':'+r.end)).size!==checked.length)throw new Error('DUPLICATE_CLIP_RANGE');
 const lock=plan.file+'.lock';
 let fd:number;
 try{fd=fs.openSync(lock,'wx');}catch{throw new Error('CLIP_PLAN_BUSY_OR_RECOVERY_REQUIRED');}
 const temp=plan.file+'.'+crypto.randomUUID()+'.tmp';
 try{
  const current=fs.existsSync(plan.file)?JSON.parse(fs.readFileSync(plan.file,'utf8')):null;
  if((current?.version||'')!==version)throw new Error('CLIP_PLAN_CHANGED_RETRY');
  const draft=pipelineDraftStorage.getDraft(id);
  if(!draft||hash([plan.videoId,draft.masterAudio?.sha256,draft.masterAudio?.durationSeconds,draft.masterTimeline?.lines])!==source||draft.publishingTx?.youtubeVideoId!==plan.videoId)throw new Error('DRAFT_CHANGED_RETRY');
  const next={source,ranges:checked,version:crypto.randomUUID(),updatedAt:new Date().toISOString()};
  fs.writeFileSync(temp,JSON.stringify(next,null,2),{flag:'wx',mode:0o600});
  fs.renameSync(temp,plan.file);
  return next;
 }finally{fs.rmSync(temp,{force:true});fs.closeSync(fd);fs.rmSync(lock,{force:true});}
}