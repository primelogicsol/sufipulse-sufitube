export type ProgrammeRequest={title:string;startAt:string;minutes:number;territory:string;releaseIds:string[]};
export type RadioCandidate={id:string;title:string;durationMs:number;fingerprint:string;rightsRevision:number};
export type RadioSlot={releaseId:string;title:string;startAt:string;endAt:string;fingerprint:string;rightsRevision:number};
export type ProgrammePlan={request:ProgrammeRequest;slots:RadioSlot[];gapMs:number;excluded:{id:string;reason:string}[]};
export type SavedProgramme=ProgrammePlan&{id:string;createdAt:string;createdBy:string;status:'draft'|'cancelled';cancelledAt?:string;cancelledBy?:string};
export function validateProgrammeRequest(value:unknown,now=Date.now()):ProgrammeRequest {
 if(!value||typeof value!=='object')throw Error('Invalid programme request');
 const v=value as Record<string,unknown>;
 if(typeof v.title!=='string'||!v.title.trim()||v.title.length>120)throw Error('Programme title required (maximum 120 characters)');
 if(typeof v.startAt!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(v.startAt)||!Number.isFinite(Date.parse(v.startAt)))throw Error('Use a valid UTC start time');
 const start=Date.parse(v.startAt);
 if(start<now||start>now+90*86400000)throw Error('Start must be in the next 90 days');
 if(typeof v.minutes!=='number'||!Number.isInteger(v.minutes)||v.minutes<5||v.minutes>1440)throw Error('Programme duration must be 5?1440 minutes');
 if(typeof v.territory!=='string'||!/^WORLDWIDE$|^[A-Z]{2}$/.test(v.territory))throw Error('Choose WORLDWIDE or a two-letter territory code');
 if(!Array.isArray(v.releaseIds)||v.releaseIds.length>200||v.releaseIds.some(id=>typeof id!=='string'||!id||id.length>200))throw Error('Invalid release selection (maximum 200)');
 return {title:v.title.trim(),startAt:new Date(start).toISOString(),minutes:v.minutes,territory:v.territory,releaseIds:[...new Set(v.releaseIds as string[])]};
}
export function buildProgrammePlan(request:ProgrammeRequest,candidates:RadioCandidate[],excluded:ProgrammePlan['excluded']=[]):ProgrammePlan{
 const start=Date.parse(request.startAt),end=start+request.minutes*60000;
 let cursor=start,last='',next=0;const slots:RadioSlot[]=[];
 const pool=[...new Map(candidates.filter(c=>Number.isSafeInteger(c.durationMs)&&c.durationMs>=1000&&c.fingerprint&&c.rightsRevision>0).map(c=>[c.id,c])).values()];
 while(cursor<end&&slots.length<2000){
  let picked=-1;
  for(let j=0;j<pool.length;j++){const i=(next+j)%pool.length;const c=pool[i];if(c.id!==last&&cursor+c.durationMs<=end){picked=i;break;}}
  if(picked<0)break;
  const c=pool[picked],finish=cursor+c.durationMs;
  slots.push({releaseId:c.id,title:c.title,startAt:new Date(cursor).toISOString(),endAt:new Date(finish).toISOString(),fingerprint:c.fingerprint,rightsRevision:c.rightsRevision});
  cursor=finish;last=c.id;next=(picked+1)%pool.length;
 }
 return {request,slots,gapMs:end-cursor,excluded};
}
export function programmesOverlap(a:ProgrammeRequest,b:ProgrammeRequest){
 const x=Date.parse(a.startAt),y=Date.parse(b.startAt);
 return x<y+b.minutes*60000&&y<x+a.minutes*60000;
}
