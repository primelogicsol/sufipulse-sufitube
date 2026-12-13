import 'server-only';
import {SOCIAL_PLATFORMS} from '@/lib/distribution-platform-plan';
/** Local configuration presence only. Never treats secrets as authorization. */
export function distributionPlatformCapabilities(){
 const env=(...keys:string[])=>keys.every(k=>!!process.env[k]?.trim());
 const configured:Record<string,boolean>={
 telegram:env('TELEGRAM_BOT_TOKEN','TELEGRAM_CHANNEL_ID'),
 pinterest:env('PINTEREST_ACCESS_TOKEN','PINTEREST_BOARD_ID'),
 instagram_reels:env('INSTAGRAM_ACCESS_TOKEN','INSTAGRAM_ACCOUNT_ID','META_GRAPH_API_VERSION'),
 instagram_stories:env('INSTAGRAM_ACCESS_TOKEN','INSTAGRAM_ACCOUNT_ID','META_GRAPH_API_VERSION'),
 };
 const reasons:Record<string,string>={
 youtube_shorts:'RELATED_VIDEO_API_NOT_CERTIFIED',instagram_stories:'STORY_LINK_STICKER_API_NOT_CERTIFIED',
 tiktok:'PRIVATE_UTILITY_AND_CONSENT_RESTRICTIONS',facebook_group:'GROUP_PUBLISHING_API_UNAVAILABLE',
 whatsapp_group:'GROUP_ONBOARDING_AND_API_DEFERRED',institutional_sites:'INSTITUTIONAL_INTEGRATION_DEFERRED',
 threads:'PLATFORM_ADAPTER_DEFERRED',linkedin:'PLATFORM_ADAPTER_DEFERRED',x:'PLATFORM_ADAPTER_DEFERRED',
 };
 return SOCIAL_PLATFORMS.map(platform=>({platform,configured:configured[platform]||false,authorized:false,livePublicationEnabled:false,code:reasons[platform]||(configured[platform]?'ACCOUNT_AND_QUEUE_CERTIFICATION_REQUIRED':'ACCOUNT_ONBOARDING_DEFERRED')}));
}