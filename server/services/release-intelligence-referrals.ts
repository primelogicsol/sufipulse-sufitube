import 'server-only';
import {getYouTubeConnection,CANONICAL_CHANNEL_ID} from '@/lib/youtube-connection';
import {publicReleaseRegistry} from './unified-release-intelligence';
import {uniqueRegistry} from '@/lib/unified-release-intelligence';
import {parseReferralReport} from '@/lib/release-intelligence-referrals';
export async function readReleaseReferrals(videoId:string){
 if(!/^[A-Za-z0-9_-]{11}$/.test(videoId))throw Error('INVALID_VIDEO');
 const registry=uniqueRegistry(await publicReleaseRegistry());
 if(!registry.some(r=>r.youtubeId===videoId))throw Error('RELEASE_NOT_REGISTERED');
 const conn=await getYouTubeConnection(),token=await conn.getAccessToken();
 if(!token)throw Error('ANALYTICS_AUTHORIZATION_REQUIRED');
 // Verify exact channel ownership and public availability independently.
 const check=new URL('https://www.googleapis.com/youtube/v3/videos');
 check.searchParams.set('part','id,snippet,status');check.searchParams.set('id',videoId);
 const headers={Authorization:'Bearer '+token};
 const response=await fetch(check,{headers,cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000)});
 if(!response.ok)throw Error('VIDEO_VERIFICATION_UNAVAILABLE');
 const items=(await response.json()).items;
 if(!Array.isArray(items)||items.length!==1||items[0].id!==videoId||items[0].snippet?.channelId!==CANONICAL_CHANNEL_ID||items[0].status?.privacyStatus!=='public'||items[0].status?.uploadStatus!=='processed')throw Error('VIDEO_NOT_VERIFIED');
 const end=new Date(Date.now()-3*86400000),start=new Date(end.getTime()-29*86400000);
 const startDate=start.toISOString().slice(0,10),endDate=end.toISOString().slice(0,10);
 const url=new URL('https://youtubeanalytics.googleapis.com/v2/reports');
 const params={ids:'channel=='+CANONICAL_CHANNEL_ID,startDate,endDate,dimensions:'insightTrafficSourceType',metrics:'views,estimatedMinutesWatched',filters:'video=='+videoId,sort:'-views',maxResults:'200'};
 for(const [key,value] of Object.entries(params))url.searchParams.set(key,value);
 const report=await fetch(url,{headers,cache:'no-store',redirect:'error',signal:AbortSignal.timeout(20000)});
 if(!report.ok)throw Error('TRAFFIC_REPORT_UNAVAILABLE');
 const data=parseReferralReport(await report.json());
 if(!uniqueRegistry(await publicReleaseRegistry()).some(r=>r.youtubeId===videoId))throw Error('RELEASE_CHANGED_RETRY');
 return {videoId,requestedStartDate:startDate,requestedEndDate:endDate,observedAt:new Date().toISOString(),...data,source:'youtube_analytics_api',note:'Reported rows only. Requested range may be incomplete or privacy-suppressed. Null is not zero. External views include all external sites, not just social networks. These views are already part of YouTube consumption.'};
}