import type { CMSRelease } from './cms-storage';
import {parseCoverPath} from './distribution-website-proof';
import { DISTRIBUTION_EFFECTIVE_AT, type Gate } from './distribution-publication-gate';
const LANG = { ur:'urduNastaliq', 'en-rom':'romanUrdu', hi:'devanagariUrdu', en:'englishTranslation' } as const;
type Line = {startSeconds:number;endSeconds:number;isProductionDirection?:boolean;urduNastaliq?:string;romanUrdu?:string;devanagariUrdu?:string;englishTranslation?:string};
export type WebsiteInput = {lines:Line[];offset:number;duration:number;valid:boolean;sessionBound:boolean;artworkUrl:string;approvedArtworkSha256?:string;channelId:string};
export type WebsitePlan = {state:'blocked';code:string} | {state:'already_published'} | {state:'ready';release:CMSRelease};
const blocked=(code:string):WebsitePlan=>({state:'blocked',code});
const stamp=(s:number)=>{const ms=Math.round(s*1000);return new Date(ms).toISOString().slice(11,23)};
export function planWebsitePublication(r:CMSRelease, proof:Gate, input:WebsiteInput, catalog:CMSRelease[], now:string):WebsitePlan {
  if(!proof.ready)return blocked(proof.code);
  if(r.youtubeId!==proof.videoId || proof.releaseUrl!=='https://sufipulse.com/release-detail/'+r.slug)return blocked('IDENTITY_MISMATCH');
  if(!Number.isFinite(Date.parse(proof.youtubePublishedAt)) || Date.parse(proof.youtubePublishedAt)<Date.parse(DISTRIBUTION_EFFECTIVE_AT))return blocked('HISTORICAL_RELEASE');
  if(catalog.some(x=>x.id!==r.id&&(x.youtubeId===r.youtubeId||x.slug===r.slug)))return blocked('DUPLICATE_CANONICAL_IDENTITY');
  if(!input.sessionBound)return blocked('REAL_UPLOAD_SESSION_REQUIRED');
  if(r.status==='published'&&r.visibility==='public')return {state:'already_published'};
  if(r.status!=='approved'||r.visibility!=='private'||r.unpublishedAt||r.publicationOverride)return blocked('EDITORIAL_HOLD');
  if(!input.valid||!Number.isFinite(input.offset)||input.offset<0||!Number.isFinite(input.duration)||input.duration<=0||input.duration+input.offset>=86400)return blocked('STUDIO_TIMELINE_INVALID');
  if(r.canonicalLyrics?.status!=='APPROVED')return blocked('APPROVED_LYRICS_REQUIRED');
  const exactArtwork=parseCoverPath(input.artworkUrl,r.slug);
  if(input.approvedArtworkSha256){
    if(!exactArtwork||exactArtwork.sha!==input.approvedArtworkSha256)return blocked('APPROVED_ARTWORK_MISMATCH');
    const conflicting=[r.thumbnailUrl,r.canonicalThumbnail].some(s=>s&&s!==input.artworkUrl&&!s.includes('/api/admin/')&&!new RegExp('^https://(?:i\\.ytimg\\.com|img\\.youtube\\.com)/vi/'+r.youtubeId+'/[A-Za-z0-9_.-]+\\.jpg$').test(s));
    if(conflicting)return blocked('EXISTING_ARTWORK_REVIEW_REQUIRED');
  }else if(!/^https:\/\/i\.ytimg\.com\/vi\/[A-Za-z0-9_-]{11}\/[A-Za-z0-9_.-]+\.jpg$/.test(input.artworkUrl)||!input.artworkUrl.includes('/vi/'+r.youtubeId+'/'))return blocked('PUBLIC_ARTWORK_REQUIRED');
  if(r.enableLyrics===false)return blocked('PUBLIC_LYRICS_DISABLED');
  const lines=input.lines.filter(x=>!x.isProductionDirection);
  if(!lines.length||lines.some((x,i)=>!Number.isFinite(x.startSeconds)||!Number.isFinite(x.endSeconds)||x.startSeconds<0||x.endSeconds<=x.startSeconds||x.endSeconds>input.duration+0.001||(i>0&&x.startSeconds<lines[i-1].startSeconds)||Object.values(LANG).some(k=>!x[k]?.trim())))return blocked('INCOMPLETE_CAPTION_TRACKS');
  // Existing editorial cue content is never silently replaced, even if incomplete.
  let cues=r.subtitleCues||[];
  let translations=r.subtitleTranslations||{};
  let statuses=r.subtitleLanguageStatuses||{};
  if(cues.length||Object.keys(translations).length){
    if(!cues.length||Object.keys(LANG).some(k=>!['verified','published'].includes(statuses[k]||'')||cues.filter(c=>c.active!==false).some(c=>!translations[k]?.[c.id]?.trim()))||!cues.some(c=>c.active!==false))return blocked('EXISTING_EDITORIAL_CAPTIONS_REQUIRE_REVIEW');
  }else{
    cues=lines.map((x,i)=>({id:'studio-cue-'+(i+1),cueNumber:i+1,startTime:stamp(x.startSeconds+input.offset),endTime:stamp(x.endSeconds+input.offset),sourceType:'manual' as const,active:true}));
    translations=Object.fromEntries(Object.entries(LANG).map(([lang,field])=>[lang,Object.fromEntries(lines.map((x,i)=>[cues[i].id,x[field]!]))]));
    statuses={...statuses,...Object.fromEntries(Object.keys(LANG).map(k=>[k,'published' as const]))};
  }
  // Public URL must not point at an authenticated Studio media endpoint.
  const publicArt=(s?:string)=>input.approvedArtworkSha256?input.artworkUrl:s&&/^https:\/\//.test(s)&&!s.includes('/api/admin/')?s:input.artworkUrl;
  return {state:'ready',release:{...r,status:'published',visibility:'public',releaseLifecycle:'released',
    publishedAt:proof.youtubePublishedAt,officialReleaseAt:proof.youtubePublishedAt,updatedAt:now,publicationOverride:true,
    youtubeUrl:proof.youtubeUrl,youtubeChannelId:input.channelId,
    thumbnailUrl:publicArt(r.thumbnailUrl),canonicalThumbnail:publicArt(r.canonicalThumbnail),
    subtitleCues:cues,subtitleTranslations:translations,subtitleLanguageStatuses:statuses,
    availableLanguages:[...new Set([...(r.availableLanguages||[]),...Object.keys(LANG)])],
    distribution:{...r.distribution,youtube:{...r.distribution?.youtube,platform:'youtube',status:'published',url:proof.youtubeUrl,publishedAt:proof.youtubePublishedAt,lastCheckedAt:now,isVerified:true,isVisible:true,youtubeContentType:'VIDEO_ON_DEMAND'}}
  }};
}