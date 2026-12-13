import {OFFICIAL_VIDEO_ID} from './distribution-publication-gate';
import type {CampaignManifest} from './distribution-campaign';
import type {QueueSpec} from './distribution-schedule';
export const SHORTS_LINK_BLOCK='RELATED_VIDEO_STUDIO_VERIFICATION_REQUIRED';
const hex=(s:string)=>/^[a-f0-9]{64}$/.test(s||'');
export function buildShortsHandoff(m:CampaignManifest,s:QueueSpec,jobId:string,now:number){
 if(!hex(jobId)||!m.specs.some(x=>JSON.stringify(x)===JSON.stringify(s))||s.platform!=='youtube_shorts'||s.accountKey!=='sufipulse-youtube'||!s.range||s.videoId!==m.videoId||!OFFICIAL_VIDEO_ID.test(m.videoId)||!Number.isSafeInteger(now))throw Error('SHORTS_SLOT_INVALID');
 const duration=s.range.end-s.range.start;
 if(!Number.isFinite(duration)||duration<5||duration>60.001)throw Error('SHORTS_DURATION_INVALID');
 return {jobId,draftId:m.draftId,releaseId:m.releaseId,originalVideoId:m.videoId,originalUrl:'https://www.youtube.com/watch?v='+m.videoId,slot:s.slot,dueAt:s.dueAt,expiresAt:s.expiresAt,window:now<s.dueAt?'future':now>=s.expiresAt?'expired':'due',renderRequest:{source:s.source,version:s.planVersion,start:s.range.start,end:s.range.end,format:'lyric_master_portrait' as const},duration,width:1080,height:1920,productionFingerprint:m.productionFingerprint,automaticUploadAllowed:false,relatedVideoVerified:false,cleanupEligible:false,code:SHORTS_LINK_BLOCK};
}
export function isoDurationSeconds(v:unknown){
 if(typeof v!=='string')return NaN;
 const m=/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/.exec(v);
 return m&&(m[1]||m[2]||m[3])?Number(m[1]||0)*3600+Number(m[2]||0)*60+Number(m[3]||0):NaN;
}
/** Data API candidate metadata is not proof of the Related Video setting,
 * actual Shorts classification, or original uploaded media checksum. */
export function inspectShortCandidate(input:{originalId:string;candidateId:string;channelId:string;duration:number;publishedAt:number;now:number},v:any){
 const deny=(code:string)=>({candidateVerified:false as const,relatedVideoVerified:false as const,cleanupEligible:false as const,code});
 if(!OFFICIAL_VIDEO_ID.test(input.candidateId)||input.candidateId===input.originalId)return deny('SHORTS_CANDIDATE_ID_INVALID');
 if(v?.id!==input.candidateId||v.snippet?.channelId!==input.channelId)return deny('SHORTS_CHANNEL_OR_ID_MISMATCH');
 if(v.status?.uploadStatus!=='processed'||!['private','unlisted','public'].includes(v.status?.privacyStatus)||v.snippet?.liveBroadcastContent!=='none')return deny('SHORTS_PROCESSING_NOT_VERIFIED');
 const observed=isoDurationSeconds(v.contentDetails?.duration),created=Date.parse(v.snippet?.publishedAt||'');
 if(!Number.isFinite(created)||created<input.publishedAt||created>input.now)return deny('SHORTS_DATE_INVALID');
 if(!Number.isFinite(observed)||Math.abs(observed-input.duration)>1.001||observed<4||observed>61)return deny('SHORTS_DURATION_MISMATCH');
 const streams=v.fileDetails?.videoStreams;
 if(!Array.isArray(streams)||streams.length!==1||streams[0].widthPixels!==1080||streams[0].heightPixels!==1920||!['none',undefined].includes(streams[0].rotation))return deny('SHORTS_PORTRAIT_METADATA_UNVERIFIED');
 return {candidateVerified:true as const,relatedVideoVerified:false as const,uploadedBytesVerified:false as const,shortsClassificationVerified:false as const,cleanupEligible:false as const,privacy:v.status.privacyStatus as string,videoId:input.candidateId,studioUrl:'https://studio.youtube.com/video/'+input.candidateId+'/edit',shortsUrl:'https://www.youtube.com/shorts/'+input.candidateId,code:SHORTS_LINK_BLOCK};
}