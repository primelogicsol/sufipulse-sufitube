import type {PipelineDraft} from '@/server/types/pipeline-draft';
import {resumableRecording} from './studio-intake-continuity';
export type WorkerState='absent'|'live'|'dead'|'unknown';
export type RecoveryFacts={workers:WorkerState[];masterPresent:boolean;mastersReady:boolean};
export function planStudioRecovery(d:PipelineDraft,f:RecoveryFacts){
 const result=(code:string,message:string,retry=false)=>({code,message,retry,revision:Number(d.storageRevision||1)});
 if((d.publishingTx&&d.publishingTx.status!=='NOT_STARTED')||d.publishingTx?.youtubeVideoId||['approved_for_publishing','published'].includes(d.downstreamStatus?.approvalStatus||''))return result('EDITORIAL_OR_RELEASE_HOLD','Approved or publishing release. Use the existing release controls; recovery will not modify it.');
 if(f.workers.includes('unknown'))return result('WORKER_OWNERSHIP_UNKNOWN','Worker ownership cannot be verified. Refresh and inspect the worker before attempting recovery.');
 if(f.workers.includes('live'))return result('WORKER_ACTIVE','A worker still owns this draft. Do not restart it until it finishes.');
 if(d.productionStatus?.state==='cancelled')return result('OPERATOR_STOPPED','Production was intentionally stopped. Use the normal Produce control when ready.');
 if(!d.masterAudio){
  if(resumableRecording(d))return result('RECORDING_SAVED','The selected recording is saved. Resume master preparation without another download.',true);
  return result('IMPORT_REQUIRED','Import the genuine recording or select the intended recording in Studio.');
 }
 if(!f.masterPresent)return result('MASTER_MISSING','The saved master is missing or unsafe. Review the recording and re-render the master.');
 if(!d.canonicalLyrics?.text?.trim())return result('LYRICS_REQUIRED','Paste and save the canonical lyrics before continuing.');
 if(f.mastersReady&&d.productionStatus?.state==='done')return result('MASTERS_READY','All four masters pass the current local readiness checks. Review and approve the release.');
 if(d.productionStatus?.state==='running'||d.alignmentStatus?.state==='running'||f.workers.includes('dead'))return result('INTERRUPTED','A saved production checkpoint has no active worker. Resume the existing production chain.',true);
 if(d.productionStatus?.state==='failed'||d.alignmentStatus?.state==='failed')return result('RETRY_REQUIRED','Production stopped at a failed stage. Review the Studio diagnostics and retry from saved checkpoints.',true);
 return result('PRODUCTION_REQUIRED','The recording and lyrics are saved. Continue production when ready.',true);
}
