import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {pipelineDraftStorage,getDraftAudioDir,getDraftDir,isValidDraftId,computeFileSha256} from '@/server/storage/pipeline-draft-storage';
import {renderMasterWav} from './audio-splicer';
import {reconcileMasterTimestamps} from './timestamp-reconciler';
import {runProductionChain,isProductionRunning} from './production-runner';
import {validateDraftVocalSynchronization} from '@/lib/hybrid-studio-integrity';
import {resumableRecording} from '@/lib/studio-intake-continuity';
import {acquireStudioWorkerLock,releaseStudioWorkerLock} from './studio-worker-lock';
const globalState=globalThis as typeof globalThis & {__sufiIntakeActive?:Set<string>};
const active=globalState.__sufiIntakeActive??=new Set<string>();
export function tryBeginMasterHandoff(id:string){if(!isValidDraftId(id)||active.has(id)||!fs.existsSync(getDraftDir(id)))return false;if(!acquireStudioWorkerLock(path.join(getDraftDir(id),'.master-handoff.lock')))return false;active.add(id);return true;}
export function endMasterHandoff(id:string){if(active.delete(id))releaseStudioWorkerLock(path.join(getDraftDir(id),'.master-handoff.lock'));}
/** No provider publication. Durable variant selection is the restart checkpoint. */
export async function resumeImportedRecording(draftId:string,expected?:string){
 if(isProductionRunning(draftId)||!tryBeginMasterHandoff(draftId))return {state:'already_running' as const};
 let temporary='';
 try{
  const d=pipelineDraftStorage.getDraft(draftId);
  if(!d)return {state:'review_required' as const,code:'DRAFT_NOT_FOUND'};
  const v=resumableRecording(d,expected);
  if(!v)return {state:'review_required' as const,code:'SELECTED_RECORDING_REQUIRED'};
  const root=getDraftAudioDir(draftId),rel=path.relative(fs.realpathSync(root),fs.realpathSync(v.filePath)),sourceStat=fs.lstatSync(v.filePath);
  if(!sourceStat.isFile()||sourceStat.isSymbolicLink()||!rel||rel.startsWith('..')||path.isAbsolute(rel)||computeFileSha256(v.filePath)!==v.sha256)return {state:'review_required' as const,code:'RECORDING_INTEGRITY_FAILED'};
  const revision=Number(d.storageRevision||1);
  const output=path.join(root,'master_rev'+d.currentRevision+'.wav');
  temporary=path.join(root,'master_intake_'+crypto.randomUUID()+'.partial.wav');
  const rendered=await renderMasterWav(d.assembly,{[v.variantId]:v},temporary);
  const recon=reconcileMasterTimestamps(d.assembly,{[v.variantId]:v},rendered.durationSeconds);
  if(!recon.isValid)throw Error('MASTER_TIMELINE_INVALID');
  if(computeFileSha256(v.filePath)!==v.sha256||computeFileSha256(temporary)!==rendered.sha256)throw Error('RECORDING_CHANGED');
  const committed=pipelineDraftStorage.mutateDraftSync(draftId,latest=>{
   if(!resumableRecording(latest,v.variantId)||latest.currentRevision!==d.currentRevision)throw Error('ASSEMBLY_CHANGED');
   // Do not overwrite an older master or a concurrently created artifact.
   if(!fs.existsSync(output))fs.copyFileSync(temporary,output,fs.constants.COPYFILE_EXCL);
   const outputStat=fs.lstatSync(output);
   if(!outputStat.isFile()||outputStat.isSymbolicLink()||outputStat.nlink!==1||computeFileSha256(output)!==rendered.sha256)throw Error('MASTER_PATH_CONFLICT');
   latest.masterAudio={format:'wav',sampleRate:48000,bitDepth:16,channels:2,durationSeconds:rendered.durationSeconds,filePath:output,sha256:rendered.sha256,renderedAt:new Date().toISOString()};
   latest.masterTimeline=recon.timeline;
   const sync=validateDraftVocalSynchronization(latest);
   latest.downstreamStatus.timestampsValid=sync.wordSyncComplete;
   latest.downstreamStatus.subtitlesValid=false;
   latest.downstreamStatus.videoValid=false;
   latest.downstreamStatus.approvalStatus='assembly_pending_review';
  },{expectedStorageRevision:revision}).draft;
  if(!committed.canonicalLyrics?.text?.trim())return {state:'lyrics_required' as const};
  runProductionChain(draftId).catch(e=>console.warn('[studio-intake] Production stopped; resume from Studio.',e instanceof Error?e.message:'PRODUCTION_FAILED'));
  return {state:'started' as const};
 }catch(e){console.warn('[studio-intake] Master handoff needs retry.',e instanceof Error?e.message:'MASTER_FAILED');return {state:'retry_required' as const,code:'MASTER_HANDOFF_RETRY'};}
 finally{if(temporary)try{fs.rmSync(temporary,{force:true});}catch{}endMasterHandoff(draftId);}
}
