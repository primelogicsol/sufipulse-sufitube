import type {Gate} from './distribution-publication-gate';
export type FacebookMode='link_card'|'native_video_with_card'|'native_video_description'|'paid_video';
export type FacebookCapabilities={pageId:string;verified:boolean;linkPosts:boolean;videoPosts:boolean};
export type FacebookPlan={ready:false;code:string}|{ready:true;pageId:string;mode:'link_card'|'native_video_description';endpoint:'feed'|'videos';destination:string;fields:Record<string,string>;dedicatedDestination:boolean;advertisingCost:0};
export function planFacebookPublication(proof:Gate,cap:FacebookCapabilities,mode:FacebookMode,title:string,allowDescriptionFallback=false,clipVerified=false):FacebookPlan{
 const deny=(code:string):FacebookPlan=>({ready:false,code});
 if(!proof.ready)return deny(proof.code);
 if(!proof.websitePublished)return deny('WEBSITE_PUBLICATION_REQUIRED');
 if(!/^[A-Za-z0-9_-]{11}$/.test(proof.videoId)||proof.youtubeUrl!=='https://www.youtube.com/watch?v='+proof.videoId)return deny('CANONICAL_DESTINATION_INVALID');
 if(mode==='paid_video')return deny('PAID_ADVERTISING_DISABLED');
 if(mode==='native_video_with_card')return deny('ORGANIC_VIDEO_CARD_NOT_CERTIFIED');
 if(!cap.verified||!/^\d+$/.test(cap.pageId))return deny('FACEBOOK_PAGE_NOT_VERIFIED');
 if(!title.trim()||title.length>300||/https?:\/\/|www\./i.test(title))return deny('INVALID_RELEASE_TITLE');
 const destination=proof.youtubeUrl;
 if(mode==='link_card'){
  if(!cap.linkPosts)return deny('LINK_POST_PERMISSION_REQUIRED');
  return {ready:true,pageId:cap.pageId,mode,endpoint:'feed',destination,fields:{message:title+' | SufiPulse USA',link:destination,published:'true',call_to_action:JSON.stringify({type:'WATCH_MORE',value:{link:destination}})},dedicatedDestination:true,advertisingCost:0};
 }
 if(mode!=='native_video_description')return deny('UNSUPPORTED_FACEBOOK_MODE');
 if(!allowDescriptionFallback)return deny('DESCRIPTION_FALLBACK_NOT_APPROVED');
 if(!cap.videoPosts)return deny('VIDEO_POST_PERMISSION_REQUIRED');
 if(!clipVerified)return deny('VERIFIED_PROMOTIONAL_CLIP_REQUIRED');
 return {ready:true,pageId:cap.pageId,mode,endpoint:'videos',destination,fields:{title,description:title+' | SufiPulse USA\nWatch the original full song: '+destination,published:'true'},dedicatedDestination:false,advertisingCost:0};
}