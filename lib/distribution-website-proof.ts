export const WEBSITE_ORIGIN='https://sufipulse.com';
export const COVER_HASH=/^[a-f0-9]{64}$/;
export const SAFE_SLUG=/^[a-z0-9][a-z0-9-]{0,159}$/i;
export const COVER_EXT=/^(jpg|png|webp)$/;
export const LANGUAGES=['ur','en-rom','hi','en'] as const;
export function coverPath(slug:string,sha:string,ext:string){
 if(!SAFE_SLUG.test(slug)||!COVER_HASH.test(sha)||!COVER_EXT.test(ext))throw Error('INVALID_COVER_IDENTITY');
 return '/api/public/release-artwork/'+slug+'/'+sha+'.'+ext;
}
export function parseCoverPath(value:string,slug:string){
 const m=/^\/api\/public\/release-artwork\/([A-Za-z0-9-]+)\/([a-f0-9]{64})\.(jpg|png|webp)$/.exec(value||'');
 return m&&m[1]===slug&&SAFE_SLUG.test(slug)?{sha:m[2],ext:m[3]}:null;
}
function stable(v:any):string{
 if(v===undefined||v===null)return 'null';
 if(Array.isArray(v))return '['+v.map(stable).join(',')+']';
 if(typeof v==='object')return '{'+Object.keys(v).filter(k=>v[k]!==undefined).sort().map(k=>JSON.stringify(k)+':'+stable(v[k])).join(',')+'}';
 return JSON.stringify(v);
}
const same=(a:any,b:any)=>stable(a)===stable(b);
export function publicReleaseContent(r:any){
 return {id:r.id,slug:r.slug,title:r.title,description:r.description,youtubeId:r.youtubeId,status:r.status,visibility:r.visibility,thumbnailUrl:r.thumbnailUrl,canonicalThumbnail:r.canonicalThumbnail,canonicalLyrics:r.canonicalLyrics,subtitleCues:r.subtitleCues,subtitleTranslations:Object.fromEntries(LANGUAGES.map(l=>[l,r.subtitleTranslations?.[l]])),availableLanguages:[...(r.availableLanguages||[])].sort()};
}
export function evaluateWebsiteEvidence(expected:any,actual:any,runtime:any,artworkSha:string,pageOK:boolean){
 const deny=(code:string)=>({ready:false as const,code});
 if(!expected||expected.status!=='published'||expected.visibility!=='public'||!SAFE_SLUG.test(expected.slug)||!/^[A-Za-z0-9_-]{11}$/.test(expected.youtubeId||''))return deny('PUBLIC_REGISTRY_REQUIRED');
 const cover=parseCoverPath(expected.thumbnailUrl,expected.slug);
 if(!cover||expected.canonicalThumbnail!==expected.thumbnailUrl||cover.sha!==artworkSha)return deny('APPROVED_ARTWORK_MISMATCH');
 if(expected.canonicalLyrics?.status!=='APPROVED'||!Array.isArray(expected.subtitleCues)||!expected.subtitleCues.length||!expected.subtitleCues.some((c:any)=>c.active!==false)||expected.subtitleCues.filter((c:any)=>c.active!==false).some((c:any)=>LANGUAGES.some(l=>!expected.subtitleTranslations?.[l]?.[c.id]?.trim())))return deny('PUBLIC_LYRICS_INCOMPLETE');
 if(!actual||!same(publicReleaseContent(expected),publicReleaseContent(actual)))return deny('PUBLIC_RELEASE_CONTENT_MISMATCH');
 if(runtime?.releaseId!==expected.id||runtime.mode!=='youtube'||runtime.youtubeId!==expected.youtubeId||runtime.audioUrl!==null||runtime.audioDownloadAllowed!==false)return deny('PUBLIC_RUNTIME_MEDIA_MISMATCH');
 if(!pageOK)return deny('PUBLIC_PAGE_UNAVAILABLE');
 return {ready:true as const,videoId:expected.youtubeId,releaseId:expected.id,artworkSha256:artworkSha,cueCount:expected.subtitleCues.filter((c:any)=>c.active!==false).length};
}