import type {Gate} from './distribution-publication-gate';
export const SOCIAL_PLATFORMS=['youtube_shorts','telegram','pinterest','instagram_reels','instagram_stories','tiktok','threads','linkedin','x','whatsapp_group','facebook_group','institutional_sites'] as const;
export type SocialPlatform=typeof SOCIAL_PLATFORMS[number];
export type AccountProof={verified:boolean;writeAuthorized:boolean;accountId:string;zeroCostCertified:boolean;profileRoute?:{verified:boolean;url:string}};
export type VideoProof={verified:boolean;videoId:string;sha256:string;size:number;width:number;height:number;duration:number;introSeconds:number;sourceKey:string};
export type CoverProof={verified:boolean;videoId:string;sha256:string;width:number;height:number;url?:string;publicFetchVerified?:boolean};
export type Input={platform:SocialPlatform;proof:Gate;title:string;account:AccountProof;video?:VideoProof;cover?:CoverProof;allowIndirectProfileRoute?:boolean;publicVideoUrl?:string;publicVideoFetchVerified?:boolean};
export type SocialPlan={ready:false;code:string}|{ready:true;platform:SocialPlatform;accountId:string;destination:string;destinationKind:'native_button'|'pin_link'|'profile_route';clipSha256:string;coverSha256?:string;advertisingCost:0;operation:Record<string,unknown>};
const deny=(code:string):SocialPlan=>({ready:false,code});
const hex=(s:string)=>/^[a-f0-9]{64}$/.test(s||'');
const trustedAsset=(url:string|undefined)=>{try{const u=new URL(url||'');return u.protocol==='https:'&&u.hostname==='sufipulse.com'&&!u.username&&!u.password&&u.port===''&&u.pathname.startsWith('/distribution-media/')&&!u.hash;}catch{return false;}};
export function planSocialPlatform(i:Input):SocialPlan{
 const {platform,proof,account,video,cover}=i;
 if(!proof.ready)return deny(proof.code);
 if(!proof.websitePublished)return deny('WEBSITE_PUBLICATION_REQUIRED');
 if(!/^[A-Za-z0-9_-]{11}$/.test(proof.videoId)||proof.youtubeUrl!=='https://www.youtube.com/watch?v='+proof.videoId)return deny('CANONICAL_DESTINATION_INVALID');
 if(!i.title.trim()||i.title.length>100||/https?:\/\/|www\./i.test(i.title))return deny('INVALID_RELEASE_TITLE');
 // Unsupported routes are blocked before any upload, including private staging.
 switch(platform){
 case 'youtube_shorts':return deny('RELATED_VIDEO_API_NOT_CERTIFIED');
 case 'instagram_stories':return deny('STORY_LINK_STICKER_API_NOT_CERTIFIED');
 case 'tiktok':return deny('PRIVATE_UTILITY_AND_CONSENT_RESTRICTIONS');
 case 'whatsapp_group':return deny('GROUP_ONBOARDING_AND_API_DEFERRED');
 case 'facebook_group':return deny('GROUP_PUBLISHING_API_UNAVAILABLE');
 case 'institutional_sites':return deny('INSTITUTIONAL_INTEGRATION_DEFERRED');
 case 'threads':case 'linkedin':case 'x':return deny('PLATFORM_ADAPTER_DEFERRED');
 }
 if(!account.verified||!account.writeAuthorized||!account.accountId)return deny('ACCOUNT_AUTHORIZATION_REQUIRED');
 if(!account.zeroCostCertified)return deny('ZERO_COST_POLICY_NOT_CERTIFIED');
 if(!video?.verified||video.videoId!==proof.videoId||!hex(video.sha256)||!Number.isFinite(video.duration)||video.duration<5||video.duration>90.12||!Number.isSafeInteger(video.size)||video.size<=0||video.introSeconds!==0||!((video.width===1080&&video.height===1920&&video.sourceKey==='lyric_master_portrait')||(video.width===1920&&video.height===1080&&video.sourceKey==='lyric_master_landscape')))return deny('VERIFIED_LYRIC_CLIP_REQUIRED');
 const base={ready:true as const,platform,accountId:account.accountId,destination:proof.youtubeUrl,clipSha256:video.sha256,advertisingCost:0 as const};
 if(platform==='telegram'){
  if(!/^-100\d+$/.test(account.accountId))return deny('TELEGRAM_CHANNEL_ID_REQUIRED');
  if(video.size>50_000_000)return deny('TELEGRAM_VIDEO_SIZE_LIMIT');
  return {...base,destinationKind:'native_button',operation:{method:'sendVideo',chat_id:account.accountId,caption:i.title+' | SufiPulse USA',supports_streaming:true,reply_markup:{inline_keyboard:[[{text:'Watch Full Song on YouTube',url:proof.youtubeUrl}]]}}};
 }
 if(!cover?.verified||cover.videoId!==proof.videoId||!hex(cover.sha256)||cover.width!==1080||cover.height!==1920||!cover.publicFetchVerified||!trustedAsset(cover.url))return deny('VERIFIED_PUBLIC_PORTRAIT_COVER_REQUIRED');
 if(video.width!==1080||video.height!==1920)return deny('NATIVE_PORTRAIT_REQUIRED');
 if(platform==='pinterest'){
  if(!/^\d+$/.test(account.accountId))return deny('PINTEREST_BOARD_ID_REQUIRED');
  return {...base,coverSha256:cover.sha256,destinationKind:'pin_link',operation:{register:{media_type:'video'},create:{board_id:account.accountId,title:i.title,description:'Discover the complete original song by SufiPulse USA.',link:proof.youtubeUrl,media_source:{source_type:'video_id',cover_image_url:cover.url}}}};
 }
 if(platform==='instagram_reels'){
  if(!i.allowIndirectProfileRoute||!account.profileRoute?.verified||account.profileRoute.url!=='https://sufipulse.com/listen')return deny('VERIFIED_PROFILE_ROUTE_AND_POLICY_REQUIRED');
  if(!/^\d+$/.test(account.accountId)||!i.publicVideoFetchVerified||!trustedAsset(i.publicVideoUrl))return deny('VERIFIED_PUBLIC_VIDEO_REQUIRED');
  return {...base,coverSha256:cover.sha256,destinationKind:'profile_route',operation:{create:{media_type:'REELS',video_url:i.publicVideoUrl,cover_url:cover.url,caption:i.title+' | SufiPulse USA\nFind this song through the link in our profile.'}}};
 }
 return deny('PLATFORM_ADAPTER_DEFERRED');
}
/** Build final Pin only after the worker persisted and verified the remote media stage. */
export function pinterestCreateBody(plan:SocialPlan,media:{id:string;status:string;clipSha256:string;accountId:string}){
 if(!plan.ready||plan.platform!=='pinterest'||plan.destinationKind!=='pin_link'||media.status!=='succeeded'||!/^\d+$/.test(media.id)||media.clipSha256!==plan.clipSha256||media.accountId!==plan.accountId)throw Error('PINTEREST_MEDIA_NOT_VERIFIED');
 const body=plan.operation.create as {media_source:Record<string,unknown>};
 return {...body,media_source:{...body.media_source,media_id:media.id}};
}
/** External responses must prove the intended target, not just HTTP success. */
export function verifyTelegramReceipt(plan:SocialPlan,response:any){
 if(!plan.ready||plan.platform!=='telegram'||response?.ok!==true||String(response.result?.chat?.id)!==plan.accountId||!Number.isSafeInteger(response.result?.message_id)||response.result.message_id<=0||!response.result?.video||!response.result?.reply_markup?.inline_keyboard?.some((row:any)=>Array.isArray(row)&&row.some((button:any)=>button?.url===plan.destination)))return {verified:false as const,code:'TELEGRAM_PUBLICATION_UNCONFIRMED'};
 return {verified:true as const,remoteId:String(response.result.message_id)};
}
export function verifyPinterestReceipt(plan:SocialPlan,response:any){
 if(!plan.ready||plan.platform!=='pinterest'||!/^\d+$/.test(response?.id||'')||response.board_id!==plan.accountId||response.link!==plan.destination||response.media?.media_type!=='video')return {verified:false as const,code:'PINTEREST_PUBLICATION_UNCONFIRMED'};
 return {verified:true as const,remoteId:response.id as string};
}