import 'server-only';
import crypto from 'node:crypto';
import {LANGUAGES,parseCoverPath,SAFE_SLUG} from '@/lib/distribution-website-proof';
import {DISTRIBUTION_EFFECTIVE_AT,OFFICIAL_VIDEO_ID} from '@/lib/distribution-publication-gate';
import {YOUTUBE_CHANNEL_ID} from '@/lib/youtube-identity';
const CHANNEL=YOUTUBE_CHANNEL_ID;
const hash=(x:Buffer|string)=>crypto.createHash('sha256').update(x).digest('hex');
const stable=(x:any):string=>x===null||typeof x!=='object'?JSON.stringify(x):Array.isArray(x)?'['+x.map(stable).join(',')+']':'{'+Object.keys(x).sort().filter(k=>x[k]!==undefined).map(k=>JSON.stringify(k)+':'+stable(x[k])).join(',')+'}';
const fields=['id','title','canonicalTitle','slug','description','youtubeId','youtubeUrl','youtubeChannelId','youtubeTitle','releaseDate','durationSeconds','durationFormatted','status','visibility','format','source','releaseType','govType','governanceOrigin','createdAt','updatedAt','publishedAt','officialReleaseAt','releaseLifecycle','publicationOverride','thumbnailUrl','canonicalThumbnail','canonicalLyrics','availableLanguages','defaultLanguage','lyrics','lyricsStructure','subtitleCues','subtitleTranslations','subtitleLanguageStatuses','subtitleStylePacks','subtitleLanguages','subtitlesAvailable','masterTimingVersion','publicCredits','writer','lyricist','composer','musicDirector','vocalist','producer','enableLyrics','enableCommentary','enableCredits','enableSponsors','enableAdoption','publicCommentary','publicSponsorsIntro','publicSponsors','tags','targetRegions','targetDiaspora','targetLanguages','sufiConcepts','themes','moods','seoKeywords','relatedReleases'] as const;
export type ReleasePackage={version:1;release:Record<string,any>;artwork:{sha256:string;ext:string;bytesBase64:string};digest:string};
export function projectRelease(r:any){
 if(!r||r.status!=='published'||r.visibility!=='public'||r.unpublishedAt||r.enableLyrics===false||!r.studioProduction?.draftId||r.id!=='studio_'+r.studioProduction.draftId||!/^draft_\d+_[a-f0-9]+$/.test(r.studioProduction.draftId)||!Number.isFinite(Date.parse(r.studioProduction.approvedAt))||!SAFE_SLUG.test(r.slug||'')||!OFFICIAL_VIDEO_ID.test(r.youtubeId||'')||r.youtubeChannelId!==CHANNEL||r.youtubeUrl!=='https://www.youtube.com/watch?v='+r.youtubeId||!(Date.parse(r.publishedAt)>=Date.parse(DISTRIBUTION_EFFECTIVE_AT)))throw Error('PUBLIC_RELEASE_IDENTITY_REQUIRED');
 const out:Record<string,any>={};
 for(const k of fields)if(r[k]!==undefined)out[k]=r[k];
 // Confirmed active production registry aliases; do not change source records.
 const diasporaAliases:Record<string,string>={urdu_diaspora:'urdu-diaspora',punjabi_diaspora:'punjabi-diaspora',turkish_diaspora:'turkish-diaspora',arabic_diaspora:'arabic-diaspora',bengali_diaspora:'bengali-diaspora'};
 if(out.targetDiaspora!==undefined){
  if(!Array.isArray(out.targetDiaspora)||out.targetDiaspora.some((v:any)=>typeof v!=='string'||!v.trim()))throw Error('DIASPORA_IDENTITY_INVALID');
  out.targetDiaspora=[...new Set(out.targetDiaspora.map((v:string)=>Object.prototype.hasOwnProperty.call(diasporaAliases,v)?diasporaAliases[v]:v))];
 }
 out.studioProduction={draftId:r.studioProduction.draftId,approvedAt:r.studioProduction.approvedAt,format:r.studioProduction.format,orientation:r.studioProduction.orientation};
 out.distribution={youtube:{platform:'youtube',status:'published',url:r.youtubeUrl,isVerified:true,isVisible:true,publishedAt:r.publishedAt,youtubeContentType:'VIDEO_ON_DEMAND'}};
 // Reject nested local media paths and private route references, rather than copying them.
 if(/(?:[A-Za-z]:\\\\|\/api\/admin\/|\/app\/\.data\/|file:\/\/)/i.test(JSON.stringify(out)))throw Error('PRIVATE_MEDIA_REFERENCE');
 return JSON.parse(JSON.stringify(out));
}
function validateContent(r:any,bytes:Buffer){
 const cover=parseCoverPath(r.thumbnailUrl,r.slug);
 if(!cover||r.canonicalThumbnail!==r.thumbnailUrl||bytes.length<1||bytes.length>10485760||hash(bytes)!==cover.sha)throw Error('ARTWORK_BINDING_INVALID');
 if(r.canonicalLyrics?.status!=='APPROVED'||!Array.isArray(r.subtitleCues)||!r.subtitleCues.length)throw Error('CAPTION_CONTENT_REQUIRED');
 const cues=r.subtitleCues.filter((c:any)=>c.active!==false);
 const ids=new Set<string>();
 const ms=(t:unknown)=>{if(typeof t!=='string'||!/^\d{2}:[0-5]\d:[0-5]\d\.\d{3}$/.test(t))return NaN;const [h,m,s]=t.split(':').map(Number);return h*3600+m*60+s;};
 let end=0;
 for(const c of cues){const a=ms(c.startTime),b=ms(c.endTime);if(!c.id||ids.has(c.id)||!Number.isFinite(a)||!Number.isFinite(b)||a<end-0.001||b<=a||b>Number(r.durationSeconds)+0.001||LANGUAGES.some(l=>!['verified','published'].includes(r.subtitleLanguageStatuses?.[l])||typeof r.subtitleTranslations?.[l]?.[c.id]!=='string'||!r.subtitleTranslations[l][c.id].trim()))throw Error('CAPTION_CONTENT_INVALID');ids.add(c.id);end=b;}
 if(!cues.length||!Number.isFinite(Number(r.durationSeconds)))throw Error('CAPTION_CONTENT_INVALID');
 return cover;
}
export function createReleasePackage(source:any,bytes:Buffer):ReleasePackage{
 const release=projectRelease(source),cover=validateContent(release,bytes);
 const payload={version:1 as const,release,artwork:{sha256:cover.sha,ext:cover.ext,bytesBase64:bytes.toString('base64')}};
 return {...payload,digest:hash(stable(payload))};
}
export function verifyReleasePackage(p:ReleasePackage){
 if(!p||p.version!==1||typeof p.artwork?.bytesBase64!=='string'||p.artwork.bytesBase64.length>14000000||!p.release)throw Error('PACKAGE_INVALID');
 const {digest,...body}=p;if(hash(stable(body))!==digest)throw Error('PACKAGE_DIGEST_INVALID');
 const clean=projectRelease(p.release);if(stable(clean)!==stable(p.release))throw Error('PACKAGE_FIELDS_INVALID');
 const bytes=Buffer.from(p.artwork.bytesBase64,'base64'),cover=validateContent(clean,bytes);
 if(cover.sha!==p.artwork.sha256||cover.ext!==p.artwork.ext)throw Error('ARTWORK_BINDING_INVALID');
 return {release:clean,bytes};
}
export function planReleaseImport(catalog:any[],p:ReleasePackage){
 if(!Array.isArray(catalog))throw Error('TARGET_CATALOG_INVALID');
 const {release}=verifyReleasePackage(p);
 const conflicts=catalog.filter(r=>r.id===release.id||String(r.slug||'').toLowerCase()===release.slug.toLowerCase()||r.youtubeId===release.youtubeId||r.youtube_id===release.youtubeId);
 if(conflicts.length){
  if(conflicts.length===1&&conflicts[0].id===release.id){try{if(stable(projectRelease(conflicts[0]))===stable(release))return {state:'already_present' as const,rows:catalog};}catch{}}
  return {state:'conflict_review_required' as const,rows:catalog};
 }
 return {state:'insert_ready' as const,rows:[...catalog,release]};
}
