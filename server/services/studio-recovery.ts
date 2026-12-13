import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import {pipelineDraftStorage,getDraftDir,computeFileSha256} from '@/server/storage/pipeline-draft-storage';
import {computeDiskBackedIntegritySummary} from './hybrid-studio-disk-verifier';
import {observeWorkerLock} from './studio-worker-observation';
import {planStudioRecovery} from '@/lib/studio-recovery';
import {resumableRecording} from '@/lib/studio-intake-continuity';
import type {PipelineDraft} from '@/server/types/pipeline-draft';
function safeFile(root:string,p:string|undefined){
 if(!p)return false;
 try{const s=fs.lstatSync(p),rel=path.relative(fs.realpathSync(root),fs.realpathSync(p));return s.isFile()&&!s.isSymbolicLink()&&s.size>0&&!!rel&&!rel.startsWith('..')&&!path.isAbsolute(rel);}catch{return false;}
}
export function inspectStudioRecovery(d:PipelineDraft){
 const root=getDraftDir(d.draftId);
 const locks=['.production.lock','alignment/.auto-align.lock','.master-handoff.lock','.draft.write.lock'];
 const workers=locks.map(p=>observeWorkerLock(path.join(root,p)));
 for(const p of locks.slice(0,3)){const claim=observeWorkerLock(path.join(root,p+'.claim.lock'));if(claim!=='absent')workers.push(claim==='live'?'live':'unknown');}
 let mastersReady=false;
 if(d.productionStatus?.state==='done')try{mastersReady=computeDiskBackedIntegritySummary(d).allFourMastersReady;}catch{}
 const plan=planStudioRecovery(d,{workers,masterPresent:safeFile(root,d.masterAudio?.filePath),mastersReady});
 return {...plan,workers,stage:d.productionStatus?.failedStage||d.productionStatus?.stage||null};
}
export function verifyStudioRetrySource(d:PipelineDraft){
 const root=getDraftDir(d.draftId),v=resumableRecording(d);
 const p=d.masterAudio?.filePath||v?.filePath,sha=d.masterAudio?.sha256||v?.sha256;
 try{return !!p&&!!sha&&/^[a-f0-9]{64}$/.test(sha)&&safeFile(root,p)&&computeFileSha256(p)===sha;}catch{return false;}
}
export function listStudioRecovery(){
 return pipelineDraftStorage.listDrafts().map(d=>({draftId:d.draftId,title:d.title,...inspectStudioRecovery(d)}));
}
