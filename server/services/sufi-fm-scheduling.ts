import 'server-only';
import { getReleaseReadStore } from '@/server/storage/release-read-backend';
import { privateProductionSourceStorage } from '@/server/storage/private-production-source-storage';
import { getRadioRightsContext } from '@/server/services/sufi-fm-rights';
import { evaluateRadioEligibility } from '@/lib/sufi-fm-rights';
import { buildProgrammePlan,type ProgrammeRequest,type RadioCandidate,type ProgrammePlan,type SavedProgramme } from '@/lib/sufi-fm-scheduling';
export async function radioInventory(){
 const result=await getReleaseReadStore().query({status:'published',requirePublicEligibility:true,paginate:false,pageSize:1000});
 const sources=privateProductionSourceStorage.listAll();
 return {canonicalCount:result.count??result.items.length,linkedSourceCount:sources.length,candidates:await Promise.all(sources.slice(0,200).map(async s=>{
 const r=await getReleaseReadStore().getById(s.releaseId),c=await getRadioRightsContext(s.releaseId);
 return {id:s.releaseId,title:String(r?.canonicalTitle||r?.title||s.releaseId),worldwideEligible:c?.evaluation.eligible===true,rightsStatus:c?.record?.status||'unreviewed'};
 }))};
}
async function candidate(id:string,req:ProgrammeRequest):Promise<RadioCandidate|string>{
 const c=await getRadioRightsContext(id),r=await getReleaseReadStore().getById(id),s=privateProductionSourceStorage.get(id);
 if(!c||!r||!s)return 'Canonical release or audio source unavailable';
 const country=req.territory==='WORLDWIDE'?undefined:req.territory;
 const start=new Date(req.startAt),end=new Date(start.getTime()+req.minutes*60000-1);
 const checks=[new Date(),start,end].map(t=>evaluateRadioEligibility(c.record,c.fingerprint,c.releaseEligible,country,t));
 const reasons=[...new Set(checks.flatMap(x=>x.reasons))];
 if(reasons.length||!c.record||!c.fingerprint)return reasons.join('; ')||'Rights unavailable';
 const durationMs=Math.ceil(Number(s.alignment.durationSeconds)*1000);
 if(!Number.isSafeInteger(durationMs)||durationMs<1000)return 'Invalid audio duration';
 return {id,title:String(r.canonicalTitle||r.title||id),durationMs,fingerprint:c.fingerprint,rightsRevision:c.record.revision};
}
export async function planProgramme(req:ProgrammeRequest):Promise<ProgrammePlan>{
 const ids=req.releaseIds.length?req.releaseIds:privateProductionSourceStorage.listAll().slice(0,200).map(s=>s.releaseId).sort();
 const candidates:RadioCandidate[]=[],excluded:ProgrammePlan['excluded']=[];
 for(const id of ids){const c=await candidate(id,req);if(typeof c==='string')excluded.push({id,reason:c});else candidates.push(c);}
 return buildProgrammePlan(req,candidates,excluded);
}
export async function revalidateProgramme(plan:SavedProgramme){
 const checks=new Map<string,RadioCandidate|string>();
 const failures:string[]=[];
 for(const s of plan.slots){if(!checks.has(s.releaseId))checks.set(s.releaseId,await candidate(s.releaseId,plan.request));const c=checks.get(s.releaseId)!;
 if(typeof c==='string'||c.fingerprint!==s.fingerprint||c.rightsRevision!==s.rightsRevision||c.durationMs!==Date.parse(s.endAt)-Date.parse(s.startAt))failures.push(s.releaseId);}
 return {valid:plan.status==='draft'&&plan.slots.length>0&&failures.length===0,failedReleaseIds:[...new Set(failures)],gapMs:plan.gapMs};
}
