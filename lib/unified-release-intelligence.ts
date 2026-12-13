export type Platform='youtube'|'youtube_shorts'|'facebook'|'instagram'|'pinterest'|'telegram'|'tiktok';
export type RegistryRelease={id:string;youtubeId:string;slug:string;title:string};
export type Observation={releaseId:string;platform:Platform;remoteId:string;kind:'registered_video'|'promotion';metric:'video_views'|'video_plays';value:number;observedAt:string;verified:true;source:string};
export type ReleaseConsumption={youtubeId:string;slug:string;title:string;total:number|null;registeredVideoViews:number|null;promotionalPlays:number|null;platforms:Partial<Record<Platform,number>>;observedAt:string|null;assets:number};
export type ConsumptionReport={total:number|null;registeredVideoViews:number|null;promotionalPlays:number|null;releaseCount:number;observedReleaseCount:number;verifiedAssets:number;conflicts:number;asOf:string;releases:Record<string,ReleaseConsumption>};
const idPattern=/^[A-Za-z0-9_-]{11}$/;
const platforms=new Set<Platform>(['youtube','youtube_shorts','facebook','instagram','pinterest','telegram','tiktok']);
const sum=(a:number|null,b:number)=>{const x=(a??0)+b;if(!Number.isSafeInteger(x))throw Error('METRIC_TOTAL_OVERFLOW');return x;};
export function uniqueRegistry(rows:RegistryRelease[]){
 const byId=new Map<string,RegistryRelease>(),bad=new Set<string>(),releaseIds=new Map<string,string>();
 for(const r of rows){
  if(!idPattern.test(r.youtubeId)||!r.id||!r.slug||!r.title)continue;
  const previous=byId.get(r.youtubeId),alias=releaseIds.get(r.id);
  if(previous&&(previous.id!==r.id||previous.slug!==r.slug))bad.add(r.youtubeId);
  if(alias&&alias!==r.youtubeId){bad.add(alias);bad.add(r.youtubeId);}
  byId.set(r.youtubeId,r);releaseIds.set(r.id,r.youtubeId);
 }
 return [...byId.values()].filter(r=>!bad.has(r.youtubeId));
}
/** Latest lifetime snapshot per immutable remote media asset. Never sum observations over time. */
export function aggregateConsumption(registry:RegistryRelease[],observations:Observation[],now:number):ConsumptionReport{
 const rows=uniqueRegistry(registry),byRelease=new Map(rows.map(r=>[r.id,r])),canonicalIds=new Set(registry.map(r=>r.youtubeId));
 const releases:Record<string,ReleaseConsumption>=Object.create(null);
 for(const r of rows)releases[r.youtubeId]={youtubeId:r.youtubeId,slug:r.slug,title:r.title,total:null,registeredVideoViews:null,promotionalPlays:null,platforms:{},observedAt:null,assets:0};
 const latest=new Map<string,Observation>(),conflict=new Set<string>();
 for(const o of observations){
  if(o?.verified!==true||!platforms.has(o.platform)||!['video_views','video_plays'].includes(o.metric)||!Number.isSafeInteger(o.value)||o.value<0||!o.source||typeof o.remoteId!=='string'||!o.remoteId.trim()||o.remoteId.length>150)continue;
  const t=Date.parse(o.observedAt);if(!Number.isFinite(t)||t>now||t<now-7*86400000)continue;
  const youtube=o.platform==='youtube'||o.platform==='youtube_shorts';
  const key=(youtube?'youtube':o.platform)+':'+o.remoteId;
  const previous=latest.get(key);
  if(previous&&(previous.releaseId!==o.releaseId||previous.kind!==o.kind||previous.metric!==o.metric||previous.platform!==o.platform)){conflict.add(key);continue;}
  if(previous&&Date.parse(previous.observedAt)===t&&previous.value!==o.value){conflict.add(key);continue;}
  if(!previous||Date.parse(previous.observedAt)<t)latest.set(key,o);
 }
 let total:number|null=null,registeredVideoViews:number|null=null,promotionalPlays:number|null=null,verifiedAssets=0;
 for(const [key,o] of latest){
  if(conflict.has(key))continue;
  const r=byRelease.get(o.releaseId);if(!r)continue;
  if(o.kind==='registered_video'){
   if(o.platform!=='youtube'||o.remoteId!==r.youtubeId||o.metric!=='video_views')continue;
  }else if(o.kind==='promotion'){
   if(o.platform==='youtube'||(o.platform==='youtube_shorts'&&(!idPattern.test(o.remoteId)||canonicalIds.has(o.remoteId))))continue;
  }else continue;
  const row=releases[r.youtubeId];
  row.total=sum(row.total,o.value);row.platforms[o.platform]=sum(row.platforms[o.platform]??null,o.value);
  row.assets++;verifiedAssets++;total=sum(total,o.value);
  if(o.kind==='registered_video'){row.registeredVideoViews=sum(row.registeredVideoViews,o.value);registeredVideoViews=sum(registeredVideoViews,o.value);}
  else{row.promotionalPlays=sum(row.promotionalPlays,o.value);promotionalPlays=sum(promotionalPlays,o.value);}
  if(!row.observedAt||Date.parse(row.observedAt)<Date.parse(o.observedAt))row.observedAt=o.observedAt;
 }
 return {total,registeredVideoViews,promotionalPlays,releaseCount:rows.length,observedReleaseCount:Object.values(releases).filter(r=>r.total!==null).length,verifiedAssets,conflicts:conflict.size,asOf:new Date(now).toISOString(),releases};
}
export function verifiedYouTubeObservation(r:RegistryRelease,item:any,channel:string,observedAt:string):Observation|null{
 if(item?.id!==r.youtubeId||item.snippet?.channelId!==channel||item.status?.privacyStatus!=='public'||item.status?.uploadStatus!=='processed')return null;
 const raw=item.statistics?.viewCount;
 if(typeof raw!=='string'||!/^\d+$/.test(raw))return null;
 const value=Number(raw);if(!Number.isSafeInteger(value)||value<0)return null;
 return {releaseId:r.id,platform:'youtube',remoteId:r.youtubeId,kind:'registered_video',metric:'video_views',value,observedAt,verified:true,source:'youtube_data_api_v3_videos_statistics'};
}