import type {SavedProgramme,RadioSlot} from './sufi-fm-scheduling';
export type BroadcastControl={revision:number;mode:'stopped'|'private_armed';programmeId:string|null;updatedAt:string|null;updatedBy:string|null};
export const stoppedControl=():BroadcastControl=>({revision:0,mode:'stopped',programmeId:null,updatedAt:null,updatedBy:null});
export function validateTimeline(p:SavedProgramme){
 if(p.status!=='draft'||!p.slots.length||p.slots.length>2000)throw Error('Active programme draft required');
 const start=Date.parse(p.request.startAt),end=start+p.request.minutes*60000;
 if(!Number.isFinite(start)||!Number.isFinite(end)||!Number.isInteger(p.request.minutes)||p.request.minutes<5||p.request.minutes>1440)throw Error('Invalid programme window');
 let cursor=start;
 for(const s of p.slots){const a=Date.parse(s.startAt),b=Date.parse(s.endAt);if(a!==cursor||!Number.isFinite(b)||b-a<1000||b>end||!s.releaseId||!s.fingerprint||!Number.isInteger(s.rightsRevision)||s.rightsRevision<1)throw Error('Invalid or noncontiguous programme timeline');cursor=b;}
 if(p.gapMs!==end-cursor||p.gapMs<0)throw Error('Invalid gap duration');
 return {start,end,playableEnd:cursor};
}
export function slotAt(p:SavedProgramme,now:number):RadioSlot|null{
 const t=validateTimeline(p);
 if(now<t.start||now>=t.playableEnd)return null;
 return p.slots.find(s=>Date.parse(s.startAt)<=now&&now<Date.parse(s.endAt))||null;
}
export function controlAllows(c:BroadcastControl,revision:number,id:string){return c.mode==='private_armed'&&c.revision===revision&&c.programmeId===id;}
