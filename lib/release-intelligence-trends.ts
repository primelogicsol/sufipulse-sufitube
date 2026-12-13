import {aggregateConsumption,type Observation,type RegistryRelease} from './unified-release-intelligence';
export type HistorySnapshot={version:1;observedAt:string;observations:Observation[]};
export const DAY=86400000;
export function snapshotFreshness(s:HistorySnapshot|null,now:number){
 const age=s?now-Date.parse(s.observedAt):NaN;
 return !Number.isFinite(age)||age<0?'unavailable':age>7*DAY?'expired':age>DAY?'stale':'fresh';
}
export function consumptionTrends(registry:RegistryRelease[],latest:HistorySnapshot|null,history:HistorySnapshot[],now:number){
 const freshness=snapshotFreshness(latest,now);
 const end=latest?Date.parse(latest.observedAt):NaN;
 const windows=[1,7,30].map(days=>{
  const unavailable={days,netChange:null as number|null,baselineAt:null as string|null,endAt:latest?.observedAt??null,matchedReleases:0,excludedReleases:0,rankings:[] as {youtubeId:string;slug:string;title:string;change:number}[],status:'insufficient_history'};
  if(!latest||freshness==='expired'||freshness==='unavailable')return {...unavailable,status:'snapshot_unavailable'};
  if(freshness==='stale')return {...unavailable,status:'snapshot_stale'};
  const target=end-days*DAY;
  // Require a real observation within three hours of the requested boundary.
  const baseline=history.filter(s=>Date.parse(s.observedAt)<end&&Math.abs(Date.parse(s.observedAt)-target)<=3*3600000).sort((a,b)=>Math.abs(Date.parse(a.observedAt)-target)-Math.abs(Date.parse(b.observedAt)-target))[0];
  if(!baseline)return unavailable;
  const a=aggregateConsumption(registry,baseline.observations,Date.parse(baseline.observedAt));
  const b=aggregateConsumption(registry,latest.observations,end);
  const assetKeys=(s:HistorySnapshot,id:string)=>s.observations.filter(o=>o.releaseId===id&&o.verified===true).map(o=>[o.platform,o.remoteId,o.kind,o.metric,o.source].join(':')).sort().join('|');
  const byId=new Map(registry.map(r=>[r.youtubeId,r.id]));
  const rows=Object.values(b.releases).flatMap(r=>{
   const old=a.releases[r.youtubeId],id=byId.get(r.youtubeId);
   if(!id||old?.total==null||r.total==null||!old.assets||old.assets!==r.assets||assetKeys(baseline,id)!==assetKeys(latest,id))return [];
   return [{youtubeId:r.youtubeId,slug:r.slug,title:r.title,change:r.total-old.total}];
  });
  if(!rows.length)return {...unavailable,status:'no_comparable_assets'};
  const netChange=rows.reduce((s,r)=>s+r.change,0);
  if(!Number.isSafeInteger(netChange))throw Error('TREND_TOTAL_OVERFLOW');
  return {days,netChange,baselineAt:baseline.observedAt,endAt:latest.observedAt,matchedReleases:rows.length,excludedReleases:b.releaseCount-rows.length,rankings:rows.filter(r=>r.change>0).sort((a,b)=>b.change-a.change||a.youtubeId.localeCompare(b.youtubeId)).slice(0,20),status:'observed_net_change'};
 });
 return {freshness,snapshotCount:new Set([...history,...(latest?[latest]:[])].map(x=>x.observedAt)).size,windows};
}