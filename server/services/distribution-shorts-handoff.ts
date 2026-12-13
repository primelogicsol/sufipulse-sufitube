import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {getDraftDir} from '@/server/storage/pipeline-draft-storage';
import {getYouTubeConnection,CANONICAL_CHANNEL_ID} from '@/lib/youtube-connection';
import {buildCampaignManifest,type CampaignManifest} from '@/lib/distribution-campaign';
import {buildShortsHandoff,inspectShortCandidate} from '@/lib/distribution-shorts-handoff';
import {loadDistributionMediaSources} from './distribution-media-source';
import {requireCompletedUploadBinding} from './distribution-upload-integrity';
const hash=(v:unknown)=>crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');
export function readShortsSlot(file:string,campaignId:string,jobId:string,now:number){
 if(!/^[a-f0-9]{64}$/.test(campaignId)||!/^[a-f0-9]{64}$/.test(jobId)||!fs.existsSync(file))throw Error('SHORTS_CAMPAIGN_NOT_FOUND');
 const db=new DatabaseSync(file,{readOnly:true});
 try{
  const c=db.prepare('SELECT * FROM campaigns WHERE id=?').get(campaignId);
  if(!c)throw Error('SHORTS_CAMPAIGN_NOT_FOUND');
  const m=JSON.parse(String(c.manifest)) as CampaignManifest;
  if(hash(m)!==c.manifest_sha||hash([m.releaseId,m.videoId])!==campaignId||JSON.stringify(buildCampaignManifest(m))!==JSON.stringify(m))throw Error('CAMPAIGN_MANIFEST_CORRUPT');
  const s=m.specs.find(s=>hash([s.videoId,s.platform,s.accountKey,s.slot])===jobId),j=db.prepare('SELECT spec,state,code FROM jobs WHERE id=?').get(jobId);
  if(!s||!j||j.spec!==JSON.stringify(s))throw Error('SHORTS_SLOT_INVALID');
  const packet=buildShortsHandoff(m,s,jobId,now);
  return {manifest:m,packet,state:String(j.state),jobCode:String(j.code)};
 }finally{db.close();}
}
export async function inspectShortsHandoff(campaignId:string,jobId:string,candidateId?:string){
 const file=path.join(path.dirname(path.dirname(getDraftDir('draft_0_0'))),'distribution-queue','queue.sqlite');
 const r=readShortsSlot(file,campaignId,jobId,Date.now()),p=r.packet;
 const {plan,media}=await loadDistributionMediaSources(p.draftId);
 const master=media.native.find(n=>n.key==='lyric_master_landscape'),portrait=media.native.find(n=>n.key==='lyric_master_portrait');
 if(!master?.ready||!portrait?.ready||media.sourceFingerprint!==p.productionFingerprint||plan.source!==p.renderRequest.source||plan.version!==p.renderRequest.version||plan.stale||plan.videoId!==p.originalVideoId)throw Error('SHORTS_SOURCE_CHANGED');
 const session=JSON.parse(fs.readFileSync(path.join(getDraftDir(p.draftId),'youtube-upload-session.json'),'utf8'));
 if(session.releaseId!==p.releaseId)throw Error('UPLOAD_SOURCE_RECEIPT_REQUIRED');
 requireCompletedUploadBinding(session,p.originalVideoId,media.sourceFingerprint,master.source.sha256);
 let candidate=null;
 if(candidateId){
  if(!/^[A-Za-z0-9_-]{11}$/.test(candidateId)||candidateId===p.originalVideoId)throw Error('SHORTS_CANDIDATE_ID_INVALID');
  const conn=await getYouTubeConnection(),token=await conn.getAccessToken();
  if(!token)throw Error('YOUTUBE_OWNER_AUTHORIZATION_REQUIRED');
  const url='https://www.googleapis.com/youtube/v3/videos?part=id,snippet,status,contentDetails,fileDetails&id='+encodeURIComponent(candidateId);
  const res=await fetch(url,{headers:{Authorization:'Bearer '+token},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000)});
  if(!res.ok)throw Error('SHORTS_METADATA_UNAVAILABLE');
  const body=await res.json();
  candidate=inspectShortCandidate({originalId:p.originalVideoId,candidateId,channelId:CANONICAL_CHANNEL_ID,duration:p.duration,publishedAt:r.manifest.publishedAt,now:Date.now()},body.items?.find((v:any)=>v.id===candidateId));
 }
 return {...p,state:r.state,jobCode:r.jobCode,portraitSourceVerified:true,portraitSourceSha256:portrait.source.sha256,candidate,manualRelatedVideoRequired:true,mediaUploadExecuted:false};
}