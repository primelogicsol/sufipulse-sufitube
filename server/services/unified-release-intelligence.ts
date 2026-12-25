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

const dataRoot=()=>path.join(path.dirname(path.dirname(getDraftDir('draft_0_0'))),'release-intelligence');
const file=()=>path.join(dataRoot(),'verified-youtube.json');
const channelFile=()=>path.join(dataRoot(),'verified-youtube-channel.json');

const SEVEN_DAYS_MS=7*86400000;
const TWO_HOURS_MS=2*3600000;

export async function publicReleaseRegistry(){
 const q=await getReleaseReadStore().query({status:'published',requirePublicEligibility:true,page:1,pageSize:1000,paginate:false});
 if(!Array.isArray(q.items))throw Error('REGISTRY_UNAVAILABLE');
 return q.items.map(toCanonicalCMSRelease).filter((r:any)=>r.status==='published'&&r.visibility==='public'&&r.showViews!==false).map((r:any):RegistryRelease=>({id:r.id,youtubeId:r.youtubeId,slug:r.slug,title:r.canonicalTitle||r.title}));
}

type Snapshot={version:1;observedAt:string;observations:Observation[]};
export type CanonicalYouTubeChannelSnapshot={
 version:1;
 channelId:string;
 observedAt:string;
 totalViews:number;
 fullLengthViews:number;
 shortsPlays:number;
 fullLengthCount:number;
 shortsCount:number;
 publicUploadCount:number;
 channelUploadCount:number;
};

let memorySnapshot:Snapshot|null=null;
let memoryChannelSnapshot:CanonicalYouTubeChannelSnapshot|null=null;

function validateChannelSnapshot(s:any):CanonicalYouTubeChannelSnapshot|null{
 if(
  s?.version!==1||
  s.channelId!==CANONICAL_CHANNEL_ID||
  typeof s.observedAt!=='string'||
  !Number.isFinite(Date.parse(s.observedAt))||
  ![s.totalViews,s.fullLengthViews,s.shortsPlays,s.fullLengthCount,s.shortsCount,s.publicUploadCount,s.channelUploadCount].every((n:any)=>Number.isSafeInteger(n)&&n>=0)||
  s.fullLengthViews+s.shortsPlays!==s.totalViews
 )return null;
 return s as CanonicalYouTubeChannelSnapshot;
}

function readSnapshot():Snapshot|null{
 const p=file();
 if(fs.existsSync(p)){
  try{return validateYouTubeSnapshot(JSON.parse(fs.readFileSync(p,'utf8')));}catch{}
 }
 return memorySnapshot;
}

function readChannelSnapshot():CanonicalYouTubeChannelSnapshot|null{
 const p=channelFile();
 if(fs.existsSync(p)){
  try{
   const parsed=validateChannelSnapshot(JSON.parse(fs.readFileSync(p,'utf8')));
   if(parsed)return parsed;
  }catch{}
 }
 return memoryChannelSnapshot;
}

function canPersistSnapshots():boolean{
 return process.env.SUFIPULSE_RELEASE_INTELLIGENCE_WRITE_ENABLED==='true'||process.env.NODE_ENV!=='production';
}

function isFresh(observedAt:string|null|undefined,now:number,maxAgeMs:number):boolean{
 if(!observedAt)return false;
 const t=Date.parse(observedAt);
 return Number.isFinite(t)&&t<=now&&now-t<maxAgeMs;
}

async function fetchPlaylistVideoIds(
 playlistId:string,
 conn:Awaited<ReturnType<typeof getYouTubeConnection>>
):Promise<{ids:string[];totalResults:number}>{
 const ids:string[]=[];
 let pageToken='';
 let totalResults=0;
 while(ids.length<1000){
  const u=new URL('https://www.googleapis.com/youtube/v3/playlistItems');
  u.searchParams.set('part','contentDetails');
  u.searchParams.set('playlistId',playlistId);
  u.searchParams.set('maxResults','50');
  if(pageToken)u.searchParams.set('pageToken',pageToken);
  const res=await conn.fetch(u.toString(),{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(20000)});
  if(!res.ok){
   // If a channel has zero Shorts, YouTube Data API may return 404 for UUSH playlist
   if(res.status===404&&playlistId.startsWith('UUSH'))return {ids:[],totalResults:0};
   throw Error('YOUTUBE_PLAYLIST_UNAVAILABLE');
  }
  const payload=await res.json();
  totalResults=Number(payload?.pageInfo?.totalResults??totalResults)||ids.length;
  for(const item of payload?.items||[]){
   const vid=String(item?.contentDetails?.videoId||'').trim();
   if(/^[A-Za-z0-9_-]{11}$/.test(vid)&&!ids.includes(vid))ids.push(vid);
  }
  pageToken=String(payload?.nextPageToken||'');
  if(!pageToken||!(payload?.items||[]).length)break;
 }
 return {ids,totalResults:Math.max(totalResults,ids.length)};
}

async function fetchCanonicalChannelBreakdown(
 conn:Awaited<ReturnType<typeof getYouTubeConnection>>,
 observedAt:string
):Promise<{channelSnapshot:CanonicalYouTubeChannelSnapshot;itemsById:Map<string,any>}>{
 const suffix=CANONICAL_CHANNEL_ID.startsWith('UC')?CANONICAL_CHANNEL_ID.slice(2):CANONICAL_CHANNEL_ID;
 const [uploads,shorts]=await Promise.all([
  fetchPlaylistVideoIds('UU'+suffix,conn),
  fetchPlaylistVideoIds('UUSH'+suffix,conn),
 ]);
 const shortIds=new Set(shorts.ids);
 const allIds=Array.from(new Set([...uploads.ids,...shorts.ids]));
 const itemsById=new Map<string,any>();

 for(let n=0;n<allIds.length;n+=50){
  const batch=allIds.slice(n,n+50);
  const url=new URL('https://www.googleapis.com/youtube/v3/videos');
  url.searchParams.set('part','id,snippet,status,statistics');
  url.searchParams.set('id',batch.join(','));
  const response=await conn.fetch(url.toString(),{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(20000)});
  if(!response.ok)throw Error('YOUTUBE_STATISTICS_UNAVAILABLE');
  const payload=await response.json();
  if(!Array.isArray(payload.items))throw Error('YOUTUBE_STATISTICS_INVALID');
  for(const item of payload.items){
   if(typeof item?.id==='string')itemsById.set(item.id,item);
  }
 }

 let fullLengthViews=0,shortsPlays=0,fullLengthCount=0,shortsCount=0,publicUploadCount=0;
 for(const vid of uploads.ids){
  const item=itemsById.get(vid);
  if(!item||item.snippet?.channelId!==CANONICAL_CHANNEL_ID||item.status?.privacyStatus!=='public'||item.status?.uploadStatus!=='processed')continue;
  const raw=item.statistics?.viewCount;
  if(typeof raw!=='string'||!/^\d+$/.test(raw))continue;
  const views=Number(raw);
  if(!Number.isSafeInteger(views)||views<0)continue;
  publicUploadCount++;
  if(shortIds.has(vid)){
   shortsCount++;
   shortsPlays+=views;
  }else{
   fullLengthCount++;
   fullLengthViews+=views;
  }
 }

 const channelSnapshot:CanonicalYouTubeChannelSnapshot={
  version:1,
  channelId:CANONICAL_CHANNEL_ID,
  observedAt,
  totalViews:fullLengthViews+shortsPlays,
  fullLengthViews,
  shortsPlays,
  fullLengthCount,
  shortsCount,
  publicUploadCount,
  channelUploadCount:uploads.ids.length,
 };
 return {channelSnapshot,itemsById};
}

let busy=false;
let bgRefreshPromise:Promise<unknown>|null=null;

export async function readReleaseIntelligence(){
 const now=Date.now();
 let s=readSnapshot();
 let ch=readChannelSnapshot();

 const snapshotValid=isFresh(s?.observedAt,now,SEVEN_DAYS_MS);
 const channelValid=isFresh(ch?.observedAt,now,SEVEN_DAYS_MS);

 // If either snapshot is missing or older than 7 days, refresh synchronously from canonical YouTube API
 if(!snapshotValid||!channelValid){
  try{
   if(!busy){
    await refreshReleaseIntelligence(canPersistSnapshots());
   }else if(bgRefreshPromise){
    await bgRefreshPromise.catch(()=>{});
   }
   s=readSnapshot();
   ch=readChannelSnapshot();
  }catch(err){
   console.warn('[release-intelligence] Live YouTube fallback refresh failed:',err);
  }
 }else if(!isFresh(s?.observedAt,now,TWO_HOURS_MS)||!isFresh(ch?.observedAt,now,TWO_HOURS_MS)){
  // Stale-while-revalidate background refresh after 2 hours
  if(!busy&&!bgRefreshPromise){
   bgRefreshPromise=refreshReleaseIntelligence(canPersistSnapshots()).catch(()=>{}).finally(()=>{bgRefreshPromise=null;});
  }
 }

 const currentNow=Date.now();
 const registry=await publicReleaseRegistry();
 const report=aggregateConsumption(registry,s?.observations||[],currentNow);
 const trends=consumptionTrends(registry,s,readHistory(file(),currentNow),currentNow);
 const freshChannel=ch&&isFresh(ch.observedAt,currentNow,SEVEN_DAYS_MS)?ch:null;

 return {
  ...report,
  ...(freshChannel?{
   total:freshChannel.totalViews,
   registeredVideoViews:freshChannel.fullLengthViews,
   promotionalPlays:freshChannel.shortsPlays,
   releaseCount:freshChannel.channelUploadCount,
   observedReleaseCount:freshChannel.publicUploadCount,
   verifiedAssets:freshChannel.publicUploadCount,
  }:{}),
  channelBreakdown:freshChannel,
  trends,
  observedAt:freshChannel?.observedAt||s?.observedAt||null,
  coverage:'canonical_youtube_channel_only',
  platformStatus:{
   youtube:freshChannel||trends.freshness==='fresh'?'snapshot_available':trends.freshness,
   youtube_shorts:freshChannel?'snapshot_available':'unavailable',
  },
 };
}

/** Read-only upstream queries to canonical YouTube channel. Local snapshot replacement only after all batches succeed. */
export async function refreshReleaseIntelligence(apply=false){
 if(busy)throw Error('ANALYTICS_REFRESH_BUSY');
 if(apply&&!canPersistSnapshots())throw Error('ANALYTICS_WRITES_DISABLED');
 busy=true;
 let fd:number|undefined,lock='',tmp='',chTmp='';
 try{
  const registry=await publicReleaseRegistry(),rows=uniqueRegistry(registry);
  if(rows.length>1000)throw Error('REGISTRY_BATCH_LIMIT');
  if(apply){const p=file();fs.mkdirSync(path.dirname(p),{recursive:true});lock=p+'.lock';fd=fs.openSync(lock,'wx',0o600);}
  const previous=readSnapshot();
  const conn=await getYouTubeConnection(),observedAt=new Date().toISOString(),observations:Observation[]=[];

  // 1. Fetch canonical YouTube channel uploads (UU) + Shorts (UUSH)
  const {channelSnapshot,itemsById}=await fetchCanonicalChannelBreakdown(conn,observedAt);

  // 2. Fetch any registered release IDs not already present in channel uploads batch
  const missingIds=rows.map(r=>r.youtubeId).filter(id=>!itemsById.has(id));
  for(let n=0;n<missingIds.length;n+=50){
   const batch=missingIds.slice(n,n+50),url=new URL('https://www.googleapis.com/youtube/v3/videos');
   url.searchParams.set('part','id,snippet,status,statistics');url.searchParams.set('id',batch.join(','));
   const response=await conn.fetch(url.toString(),{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(20000)});
   if(!response.ok)throw Error('YOUTUBE_STATISTICS_UNAVAILABLE');
   const payload=await response.json();if(!Array.isArray(payload.items))throw Error('YOUTUBE_STATISTICS_INVALID');
   for(const item of payload.items)if(typeof item?.id==='string')itemsById.set(item.id,item);
  }

  for(const r of rows){
   const item=itemsById.get(r.youtubeId);
   if(!item)continue;
   const obs=verifiedYouTubeObservation(r,item,CANONICAL_CHANNEL_ID,observedAt);
   if(obs)observations.push(obs);
  }

  const latest=await publicReleaseRegistry();
  const identity=(r:RegistryRelease[])=>JSON.stringify(uniqueRegistry(r).map(x=>[x.id,x.youtubeId,x.slug]).sort());
  if(identity(latest)!==identity(registry))throw Error('REGISTRY_CHANGED_RETRY');
  const report=aggregateConsumption(latest,observations,Date.now());
  if(rows.length&&!observations.length)throw Error('NO_VERIFIED_VIDEO_STATISTICS');

  const snapshot:Snapshot={version:1,observedAt,observations};
  memorySnapshot=snapshot;
  memoryChannelSnapshot=channelSnapshot;

  if(apply){
   if(previous?.observedAt&&Date.parse(previous.observedAt)>Date.parse(observedAt))throw Error('NEWER_SNAPSHOT_EXISTS');
   if(previous)archiveDailySnapshot(file(),previous);
   archiveDailySnapshot(file(),snapshot);
   tmp=file()+'.'+crypto.randomUUID()+'.tmp';
   fs.writeFileSync(tmp,JSON.stringify(snapshot),{flag:'wx',mode:0o600});
   fs.renameSync(tmp,file());

   chTmp=channelFile()+'.'+crypto.randomUUID()+'.tmp';
   fs.writeFileSync(chTmp,JSON.stringify(channelSnapshot),{flag:'wx',mode:0o600});
   fs.renameSync(chTmp,channelFile());
  }

  return {
   dryRun:!apply,
   observedAt,
   total:channelSnapshot.totalViews,
   registeredVideoViews:channelSnapshot.fullLengthViews,
   promotionalPlays:channelSnapshot.shortsPlays,
   releaseCount:channelSnapshot.channelUploadCount,
   observedReleaseCount:channelSnapshot.publicUploadCount,
   verifiedAssets:channelSnapshot.publicUploadCount,
   registryObservedCount:report.observedReleaseCount,
   conflicts:report.conflicts,
  };
 }finally{
  if(tmp)fs.rmSync(tmp,{force:true});
  if(chTmp)fs.rmSync(chTmp,{force:true});
  if(fd!==undefined){fs.closeSync(fd);fs.rmSync(lock,{force:true});}
  busy=false;
 }
}
