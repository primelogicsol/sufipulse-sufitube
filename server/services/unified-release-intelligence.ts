import 'server-only';
import {consumptionTrends} from '@/lib/release-intelligence-trends';
import {archiveDailySnapshot,readHistory,validateYouTubeSnapshot} from './release-intelligence-history';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {getReleaseReadStore} from '@/server/storage/release-read-backend';
import {toCanonicalCMSRelease} from '@/server/storage/release-dto';
import {getDraftDir} from '@/server/storage/pipeline-draft-storage';
import {getYouTubeConnection,CANONICAL_CHANNEL_ID} from '@/lib/youtube-connection';
import {aggregateConsumption,uniqueRegistry,verifiedYouTubeObservation,type Observation,type RegistryRelease} from '@/lib/unified-release-intelligence';
const file=()=>path.join(path.dirname(path.dirname(getDraftDir('draft_0_0'))),'release-intelligence','verified-youtube.json');
export async function publicReleaseRegistry(){
 const q=await getReleaseReadStore().query({status:'published',requirePublicEligibility:true,page:1,pageSize:1000,paginate:false});
 if(!Array.isArray(q.items))throw Error('REGISTRY_UNAVAILABLE');
 return q.items.map(toCanonicalCMSRelease).filter((r:any)=>r.status==='published'&&r.visibility==='public'&&r.showViews!==false).map((r:any):RegistryRelease=>({id:r.id,youtubeId:r.youtubeId,slug:r.slug,title:r.canonicalTitle||r.title}));
}
type Snapshot={version:1;observedAt:string;observations:Observation[]};
function readSnapshot():Snapshot|null{
 const p=file();if(!fs.existsSync(p))return null;
 return validateYouTubeSnapshot(JSON.parse(fs.readFileSync(p,'utf8')));
}
export async function readReleaseIntelligence(){
 const registry=await publicReleaseRegistry(),s=readSnapshot(),now=Date.now();
 const report=aggregateConsumption(registry,s?.observations||[],now);
 const trends=consumptionTrends(registry,s,readHistory(file(),now),now);
 return {...report,trends,observedAt:s?.observedAt||null,coverage:'registered_youtube_videos_only',platformStatus:{youtube:trends.freshness==='fresh'?'snapshot_available':trends.freshness,youtube_shorts:'parent_receipt_sync_pending',facebook:'not_connected',instagram:'not_connected',pinterest:'not_connected',telegram:'not_connected',tiktok:'not_connected'}};
}
let busy=false;
/** Read-only upstream queries. Local snapshot replacement only after all batches succeed. */
export async function refreshReleaseIntelligence(apply=false){
 if(busy)throw Error('ANALYTICS_REFRESH_BUSY');
 if(apply&&process.env.SUFIPULSE_RELEASE_INTELLIGENCE_WRITE_ENABLED!=='true')throw Error('ANALYTICS_WRITES_DISABLED');
 busy=true;
 let fd:number|undefined,lock='',tmp='';
 try{
  const registry=await publicReleaseRegistry(),rows=uniqueRegistry(registry);
  if(rows.length>1000)throw Error('REGISTRY_BATCH_LIMIT');
  if(apply){const p=file();fs.mkdirSync(path.dirname(p),{recursive:true});lock=p+'.lock';fd=fs.openSync(lock,'wx',0o600);}
  const previous=readSnapshot();
  const conn=await getYouTubeConnection(),observedAt=new Date().toISOString(),observations:Observation[]=[];
  for(let n=0;n<rows.length;n+=50){
   const batch=rows.slice(n,n+50),url=new URL('https://www.googleapis.com/youtube/v3/videos');
   url.searchParams.set('part','id,snippet,status,statistics');url.searchParams.set('id',batch.map(r=>r.youtubeId).join(','));
   const response=await conn.fetch(url.toString(),{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(20000)});
   if(!response.ok)throw Error('YOUTUBE_STATISTICS_UNAVAILABLE');
   const payload=await response.json();if(!Array.isArray(payload.items))throw Error('YOUTUBE_STATISTICS_INVALID');
   for(const r of batch){const matches=payload.items.filter((x:any)=>x.id===r.youtubeId);if(matches.length!==1)continue;const item=verifiedYouTubeObservation(r,matches[0],CANONICAL_CHANNEL_ID,observedAt);if(item)observations.push(item);}
  }
  const latest=await publicReleaseRegistry();
  const identity=(r:RegistryRelease[])=>JSON.stringify(uniqueRegistry(r).map(x=>[x.id,x.youtubeId,x.slug]).sort());
  if(identity(latest)!==identity(registry))throw Error('REGISTRY_CHANGED_RETRY');
  const report=aggregateConsumption(latest,observations,Date.now());
  if(rows.length&&!observations.length)throw Error('NO_VERIFIED_VIDEO_STATISTICS');
  if(apply){
   if(previous?.observedAt&&Date.parse(previous.observedAt)>Date.parse(observedAt))throw Error('NEWER_SNAPSHOT_EXISTS');
   const snapshot:Snapshot={version:1,observedAt,observations};
   if(previous)archiveDailySnapshot(file(),previous);
   archiveDailySnapshot(file(),snapshot);
   tmp=file()+'.'+crypto.randomUUID()+'.tmp';
   fs.writeFileSync(tmp,JSON.stringify(snapshot),{flag:'wx',mode:0o600});
   fs.renameSync(tmp,file());
  }
  return {dryRun:!apply,observedAt,total:report.total,releaseCount:report.releaseCount,observedReleaseCount:report.observedReleaseCount,verifiedAssets:report.verifiedAssets,conflicts:report.conflicts};
 }finally{if(tmp)fs.rmSync(tmp,{force:true});if(fd!==undefined){fs.closeSync(fd);fs.rmSync(lock,{force:true});}busy=false;}
}