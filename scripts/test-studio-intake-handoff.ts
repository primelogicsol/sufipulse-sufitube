import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pipelineDraftStorage,getDraftAudioDir,computeFileSha256} from '../server/storage/pipeline-draft-storage';
import {createEmptyWavBuffer} from '../server/services/audio-splicer';
import {resumeImportedRecording} from '../server/services/studio-intake-continuity';
async function main(){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'sufi-intake-'));
 process.env.SUFIPULSE_DRAFTS_DIR=root;
 try{
  const make=(tamper=false)=>{
   const d=pipelineDraftStorage.createDraft({title:'Isolated intake fixture',initialSourceAssetId:'fixture-audio-123'});
   assert.equal(pipelineDraftStorage.getDraft(d.draftId)?.initialSourceAssetId,'fixture-audio-123');
   assert.equal(Object.keys(d.variants).length,0);
   const filePath=path.join(getDraftAudioDir(d.draftId),'var_fixture.wav');
   fs.writeFileSync(filePath,createEmptyWavBuffer(3,48000,2,16,true));
   const sha256=computeFileSha256(filePath);
   pipelineDraftStorage.addVariant(d.draftId,{variantId:'fixture',label:'Test fixture only',sourceType:'audio_upload',filePath,fileName:'var_fixture.wav',format:'wav',durationSeconds:3,sampleRate:48000,channels:2,sha256,importedAt:new Date().toISOString()});
   if(tamper)fs.appendFileSync(filePath,Buffer.from('tamper'));
   return d.draftId;
  };
  const id=make();
  const first=resumeImportedRecording(id,'fixture');
  const second=await resumeImportedRecording(id,'fixture');
  assert.equal(second.state,'already_running');
  const result=await first;
  assert.equal(result.state,'lyrics_required',JSON.stringify(result));
  const d=pipelineDraftStorage.getDraft(id)!;
  assert.ok(d.masterAudio&&fs.existsSync(d.masterAudio.filePath));
  assert.equal(d.masterAudio.sha256,computeFileSha256(d.masterAudio.filePath));
  assert.equal(d.downstreamStatus.approvalStatus,'assembly_pending_review');
  assert.equal(d.publishingTx,null);
  assert.equal((await resumeImportedRecording(id,'fixture')).state,'review_required');
  const bad=make(true);
  assert.equal((await resumeImportedRecording(bad)).state,'review_required');
  assert.equal(pipelineDraftStorage.getDraft(bad)?.masterAudio,null);
  const conflict=make();
  const out=path.join(getDraftAudioDir(conflict),'master_rev1.wav');
  fs.writeFileSync(out,'previous file');
  assert.equal((await resumeImportedRecording(conflict)).state,'retry_required');
  assert.equal(fs.readFileSync(out,'utf8'),'previous file');
  assert.equal(pipelineDraftStorage.getDraft(conflict)?.masterAudio,null);
  assert.equal(fs.readdirSync(getDraftAudioDir(conflict)).some(f=>f.includes('.partial.wav')),false);
  console.log('PASS isolated source-reference persistence, master creation, concurrent request, resume, tampering, collision preservation, temporary cleanup; no provider or publication calls');
 }finally{delete process.env.SUFIPULSE_DRAFTS_DIR;fs.rmSync(root,{recursive:true,force:true});}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
