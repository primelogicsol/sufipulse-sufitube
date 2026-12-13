import {DISTRIBUTION_EFFECTIVE_AT,type Gate} from './distribution-publication-gate';
import type {ClipRange} from './distribution-clip-selection';
export const DAY=86400000;
export type QueueSpec={releaseId:string;videoId:string;platform:string;accountKey:string;slot:string;source:string;planVersion:string;range:ClipRange|null;dueAt:number;expiresAt:number;blockCode:string};
const targets=[15,30,45,60],days=[0,2,5,8];
export function buildDistributionSchedule(input:{proof:Gate;releaseId:string;source:string;planVersion:string;overrides:ClipRange[];recommended:(ClipRange&{target:number})[];now:number;includeExpired?:boolean}):QueueSpec[]{
 const {proof,releaseId,source,planVersion,now}=input;
 if(!proof.ready||!proof.websitePublished||!Number.isFinite(now)||!releaseId||!/^[a-f0-9]{64}$/.test(source)||!/^[A-Za-z0-9_-]{11}$/.test(proof.videoId)||proof.youtubeUrl!=='https://www.youtube.com/watch?v='+proof.videoId)return [];
 const published=Date.parse(proof.youtubePublishedAt);
 if(!Number.isFinite(published)||published<Date.parse(DISTRIBUTION_EFFECTIVE_AT)||published>now)return [];
 const out:QueueSpec[]=[];
 const add=(platform:string,accountKey:string,slot:string,range:ClipRange|null,day:number,blockCode:string)=>{
  if(range&&(!Number.isFinite(range.start)||!Number.isFinite(range.end)||range.start<0||range.end-range.start<5||range.end-range.start>60.001))return;
  const dueAt=published+day*DAY,expiresAt=dueAt+2*DAY;
  if(expiresAt<=now&&!input.includeExpired)return;
  out.push({releaseId,videoId:proof.videoId,platform,accountKey,slot,source,planVersion,range:range?{start:range.start,end:range.end}:null,dueAt,expiresAt,blockCode});
 };
 const choices=input.overrides.length?input.overrides.slice(0,4):targets.map(t=>input.recommended.find(r=>r.target===t));
 const unique=new Set<string>();
 choices.forEach((r,i)=>{if(!r||unique.has(r.start+':'+r.end))return;unique.add(r.start+':'+r.end);add('youtube_shorts','sufipulse-youtube','short-'+(i+1),r,days[i],'RELATED_VIDEO_API_NOT_CERTIFIED');});
 const first=choices.find(r=>r&&r.end-r.start<=60.001);
 add('facebook_link','sufipulse-facebook','release-card',null,0,'FACEBOOK_ACCOUNT_AND_TRANSPORT_NOT_CERTIFIED');
 add('facebook_link','zarf-e-noori-facebook','release-card',null,2,'FACEBOOK_ACCOUNT_AND_TRANSPORT_NOT_CERTIFIED');
 if(first)add('instagram_reels','sufipulse-instagram','release-reel',first,1,'INSTAGRAM_DESTINATION_AND_ACCOUNT_NOT_CERTIFIED');
 return out;
}