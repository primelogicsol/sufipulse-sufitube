import {loadEnvConfig} from '@next/env';
import fs from 'node:fs';
import path from 'node:path';
import {getYouTubeConnection,CANONICAL_CHANNEL_ID} from '../lib/youtube-connection';
import {pipelineDraftStorage,getDraftDir} from '../server/storage/pipeline-draft-storage';
import {CAPTION_TRACKS,chooseCaption,captionMatches} from '../server/services/youtube-delivery-recovery';
import {offsetYouTubeSrt} from '../server/services/youtube-caption-timeline';
loadEnvConfig(process.cwd(),true);
async function main(){
 const id=process.argv[3];if(!id)throw Error('DRAFT_ID_REQUIRED');
 const d=pipelineDraftStorage.getDraft(id);const v=d?.publishingTx?.youtubeVideoId,m=d?.video?.formats?.lyric_master_landscape;
 if(!d||!v||!m)throw Error('UPLOAD_BINDING_REQUIRED');
 const token=await (await getYouTubeConnection()).getAccessToken();if(!token)throw Error('REAUTH_REQUIRED');
 const get=(u:string)=>fetch('https://www.googleapis.com/youtube/v3/'+u,{headers:{Authorization:'Bearer '+token},cache:'no-store',signal:AbortSignal.timeout(30000)});
 const res=await get('channels?part=id&mine=true'),own=await res.json();if(!res.ok||!own.items?.some((i:any)=>i.id===CANONICAL_CHANNEL_ID))throw Error('CHANNEL_OWNERSHIP_REQUIRED');
 const vr=await get('videos?part=id,snippet,status&id='+v),video=(await vr.json()).items?.[0];
 if(!vr.ok||video?.id!==v||video?.snippet?.channelId!==CANONICAL_CHANNEL_ID)throw Error('VIDEO_OWNERSHIP_REQUIRED');
 const lr=await get('captions?part=id,snippet&videoId='+v),list=await lr.json();
 if(!lr.ok){console.log(JSON.stringify({mode:'read_only',videoId:v,privacy:video.status?.privacyStatus,captionListHttp:lr.status}));return;}
 console.log(JSON.stringify({inventory:list.items?.map((i:any)=>({name:i.snippet?.name,language:i.snippet?.language,status:i.snippet?.status,isDraft:i.snippet?.isDraft,videoMatches:i.snippet?.videoId===v}))})); const rows=[];
 for(const [code,track] of Object.entries(CAPTION_TRACKS)){
  try{
   const expected=offsetYouTubeSrt(fs.readFileSync(path.join(getDraftDir(id),'subtitles',track.file),'utf8'),m.partASeconds!,m.partBSeconds!,m.durationSeconds);
   let found;let legacy=false;try{found=chooseCaption(list.items,v,track);}catch{const matches=list.items.filter((i:any)=>i.snippet?.videoId===v&&i.snippet?.language===track.language&&i.snippet?.name===track.name.replace(' (full video v1)','')&&i.snippet?.isDraft===false);if(matches.length!==1)throw Error('CAPTION_IDENTITY_REVIEW_REQUIRED');found=matches[0];legacy=true;}
   if(!found||found.snippet.status!=='serving'){rows.push({code,state:found?.snippet.status||'missing'});continue;}
   const rr=await get('captions/'+encodeURIComponent(found.id)+'?tfmt=srt');
   const actual=rr.ok?await rr.text():'';const first=(s:string)=>s.match(/\d{2,}:\d{2}:\d{2},\d{3} --> \d{2,}:\d{2}:\d{2},\d{3}/)?.[0]; rows.push({code,legacy,state:rr.ok?(captionMatches(expected,actual)?'content_verified':'content_review_required'):'readback_unavailable',http:rr.status,cues:(expected.match(/ --> /g)||[]).length,remoteCues:(actual.match(/ --> /g)||[]).length,expectedFirst:first(expected),remoteFirst:first(actual),songRelativeMatch:rr.ok&&captionMatches(fs.readFileSync(path.join(getDraftDir(id),'subtitles',track.file),'utf8'),actual)});
  }catch(e){rows.push({code,state:'review_required',reason:e instanceof Error?e.message:'UNKNOWN'});}
 }
 console.log(JSON.stringify({mode:'read_only',videoId:v,privacy:video.status?.privacyStatus,uploadStatus:video.status?.uploadStatus,rows,verified:rows.filter(r=>r.state==='content_verified').length,publicationExecuted:false},null,2));
}
main().catch(()=>{console.error('READ_ONLY_YOUTUBE_AUDIT_FAILED');process.exitCode=1;});
