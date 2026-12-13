import 'server-only';
import type {DistributionQueue} from './distribution-queue-store';
import type {FacebookIntent,FacebookEvidence} from '@/lib/distribution-facebook-execution';
type Transport={verifyIdentity():Promise<boolean>;publish(i:FacebookIntent):Promise<string>;verify(i:FacebookIntent,id:string,now:number):Promise<FacebookEvidence|null>};
/** Offline integration boundary. No live caller or client-supplied certification.
 * A future trusted coordinator must obtain fresh source, website, permission
 * and destination-route certification. No blind retry after a POST. */
export async function executeFacebookLink(input:{queue:DistributionQueue;intent:FacebookIntent;transport:Transport;certify:()=>Promise<boolean>;clock?:()=>number}){
 if(process.env.SUFIPULSE_FACEBOOK_DISPATCH_ENABLED!=='true')throw Error('FACEBOOK_DISPATCH_DISABLED');
 const now=input.clock||Date.now,{queue,intent:i,transport:t}=input;
 if(queue.facebookDispatch(i.jobId))throw Error('FACEBOOK_INTENT_EXISTS');
 if(!await t.verifyIdentity()||!await input.certify())throw Error('FACEBOOK_CERTIFICATION_REQUIRED');
 queue.beginFacebookDispatch(i,now());
 try{
  const id=await t.publish(i);queue.recordFacebookCandidate(i.jobId,id,now());
  const e=await t.verify(i,id,now());
  if(!e)throw Error('FACEBOOK_READBACK_REQUIRED');
  return {state:'succeeded' as const,receipt:queue.completeFacebookDispatch(i.jobId,e,now())};
 }catch{queue.holdFacebookDispatch(i.jobId,now());return {state:'reconcile' as const};}
}
export async function reconcileFacebookLink(input:{queue:DistributionQueue;jobId:string;transport:Transport;clock?:()=>number}){
 if(process.env.SUFIPULSE_FACEBOOK_DISPATCH_ENABLED!=='true')throw Error('FACEBOOK_DISPATCH_DISABLED');
 const now=input.clock||Date.now,{queue,transport:t}=input,r=queue.facebookDispatch(input.jobId);
 if(!r||r.state==='verified'||!r.candidate)return {state:'manual_review_required' as const};
 try{
  if(!await t.verifyIdentity())throw Error('FACEBOOK_IDENTITY_REQUIRED');
  const e=await t.verify(r.intent,r.candidate,now());
  if(!e)throw Error('FACEBOOK_READBACK_REQUIRED');
  return {state:'succeeded' as const,receipt:queue.completeFacebookDispatch(input.jobId,e,now())};
 }catch{queue.holdFacebookDispatch(input.jobId,now());return {state:'reconcile' as const};}
}
