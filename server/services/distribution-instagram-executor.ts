import 'server-only';
import type {DistributionQueue} from './distribution-queue-store';
import type {ReelIntent,ReelEvidence} from '@/lib/distribution-instagram-execution';
type Transport={verifyIdentity(i:ReelIntent):Promise<boolean>;create(i:ReelIntent):Promise<string>;status(id:string):Promise<string>;publish(id:string):Promise<string>;verify(i:ReelIntent,containerId:string,id:string,now:number):Promise<ReelEvidence|null>};
type Inputs={queue:DistributionQueue;transport:Transport;certify:(i:ReelIntent)=>Promise<boolean>;clock?:()=>number};
function enabled(){if(process.env.SUFIPULSE_INSTAGRAM_DISPATCH_ENABLED!=='true')throw Error('INSTAGRAM_DISPATCH_DISABLED');}
/** Trusted offline caller only. Certify must establish live permissions, source,
 * exact anonymous staged bytes, approved JPEG cover, portrait clip and indirect
 * profile navigation. The real certificate collector is not yet implemented. */
export async function startInstagramReel(input:Inputs&{intent:ReelIntent}){
 enabled();const now=input.clock||Date.now,{queue,transport:t,intent:i}=input;
 if(queue.reelDispatch(i.jobId))throw Error('INSTAGRAM_INTENT_EXISTS');
 if(!await t.verifyIdentity(i)||!await input.certify(i))throw Error('INSTAGRAM_CERTIFICATION_REQUIRED');
 queue.beginReelDispatch(i,now());
 try{const id=await t.create(i);queue.recordReelContainer(i.jobId,id,now());return {state:'container_pending' as const};}
 catch{return {state:'manual_review_required' as const};}
}
/** One tick only, never waits or loops. Unknown outcomes cannot be retried. */
export async function advanceInstagramReel(input:Inputs&{jobId:string}){
 enabled();const now=input.clock||Date.now,{queue,transport:t}=input,r=queue.reelDispatch(input.jobId);
 if(!r||r.state==='creating'||r.state==='publishing')return {state:'manual_review_required' as const};
 if(r.state==='verified')return {state:'already_verified' as const};
 if(!r.containerId)return {state:'manual_review_required' as const};
 try{
  if(!await t.verifyIdentity(r.intent)||!await input.certify(r.intent))return {state:'certification_required' as const};
  if(r.state==='container'){
   const status=await t.status(r.containerId);
   if(status==='IN_PROGRESS')return {state:'container_pending' as const};
   if(status!=='FINISHED')return {state:'manual_review_required' as const};
   queue.beginReelPublish(input.jobId,r.containerId,now());
   const id=await t.publish(r.containerId);queue.recordReelCandidate(input.jobId,id,now());
   return {state:'readback_pending' as const};
  }
  if(r.state==='candidate'&&r.mediaId){
   const e=await t.verify(r.intent,r.containerId,r.mediaId,now());
   if(!e)return {state:'readback_pending' as const};
   return {state:'succeeded' as const,receipt:queue.completeReelDispatch(input.jobId,e,now())};
  }
  return {state:'manual_review_required' as const};
 }catch{return {state:'reconcile' as const};}
}
