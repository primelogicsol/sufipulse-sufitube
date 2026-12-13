import {DISTRIBUTION_EFFECTIVE_AT,type Gate,OFFICIAL_VIDEO_ID} from './distribution-publication-gate';
import {parseCoverPath,SAFE_SLUG} from './distribution-website-proof';
export const INSTITUTIONS={
 sufi_science_center:{origin:'https://sufisciencecenter.info',name:'Sufi Science Center USA',themes:['consciousness','perception','neuroscience','scientific inquiry','science and spirituality','sufi science','cosmology','philosophy of mind','mysticism']},
 dr_kumar_foundation:{origin:'https://dkf.sufisciencecenter.info',name:'Dr. Kumar Foundation USA',themes:['kashmiri sufism','kashmiri sufi heritage','faqeeri','dr ghulam mohammad kumar','kumar ganderbal','kashmiri saints','spiritual mentorship']},
 interfaith_peace_bridge:{origin:'https://ifpb.sufisciencecenter.info',name:'Interfaith Peace Bridge',themes:['interfaith dialogue','religious harmony','peace','universal love','human dignity','human solidarity','nonviolence','compassion']}
} as const;
export type Institution=keyof typeof INSTITUTIONS;
export const institutionKeys=Object.keys(INSTITUTIONS) as Institution[];
export const isInstitution=(v:string):v is Institution=>Object.prototype.hasOwnProperty.call(INSTITUTIONS,v);
const norm=(s:string)=>s.normalize('NFKC').trim().toLowerCase().replace(/[–—_-]+/g,' ').replace(/\s+/g,' ');
const hex=(s:string)=>/^[a-f0-9]{64}$/.test(s||'');
export type ReleaseFacts={id:string;slug:string;title:string;youtubeId:string;status:string;visibility:string;publishedAt:string;thumbnailUrl:string;canonicalThumbnail:string;themes?:unknown;sufiConcepts?:unknown};
export function suggestInstitutions(r:Pick<ReleaseFacts,'themes'|'sufiConcepts'>){
 const terms=[r.themes,r.sufiConcepts].flatMap(a=>Array.isArray(a)?a.filter((s):s is string=>typeof s==='string').map(norm):[]);
 return institutionKeys.map(key=>({key,matched:INSTITUTIONS[key].themes.filter(t=>terms.includes(norm(t))),automaticPublication:false}));
}
export function projectInstitutionalRelease(r:ReleaseFacts,proof:Gate,key:Institution,summary:string){
 if(!isInstitution(key)||!proof.ready||!proof.websitePublished||!r.id||!SAFE_SLUG.test(r.slug)||!OFFICIAL_VIDEO_ID.test(r.youtubeId)||r.youtubeId!==proof.videoId||r.status!=='published'||r.visibility!=='public'||proof.releaseUrl!=='https://sufipulse.com/release-detail/'+r.slug||proof.youtubeUrl!=='https://www.youtube.com/watch?v='+r.youtubeId)throw Error('INSTITUTIONAL_PUBLICATION_REQUIRED');
 const at=Date.parse(proof.youtubePublishedAt);
 if(!Number.isFinite(at)||at<Date.parse(DISTRIBUTION_EFFECTIVE_AT))throw Error('INSTITUTIONAL_HISTORICAL_RELEASE_EXCLUDED');
 if(!r.title?.trim()||r.title.length>300||typeof summary!=='string'||!summary.trim()||summary.length>1200||/[<>]/.test(summary))throw Error('INSTITUTIONAL_EDITORIAL_CONTENT_INVALID');
 const art=parseCoverPath(r.thumbnailUrl,r.slug);
 if(!art||r.thumbnailUrl!==r.canonicalThumbnail)throw Error('INSTITUTIONAL_APPROVED_ARTWORK_REQUIRED');
 return {institution:key,releaseId:r.id,slug:r.slug,title:r.title,summary:summary.trim(),youtubeId:r.youtubeId,youtubeUrl:proof.youtubeUrl,embedUrl:'https://www.youtube-nocookie.com/embed/'+r.youtubeId,releaseUrl:proof.releaseUrl,thumbnailUrl:'https://sufipulse.com'+r.thumbnailUrl,thumbnailSha256:art.sha,sourcePublishedAt:proof.youtubePublishedAt,attribution:'SufiPulse USA',mediaStorage:'references_only' as const};
}
export type InstitutionalCard=ReturnType<typeof projectInstitutionalRelease>;
export type EditorialDecision={institution:Institution;disposition:'include'|'not_applicable';reason:string;summary?:string};
export function validateEditorialDecisions(decisions:EditorialDecision[]){
 if(!Array.isArray(decisions)||decisions.length!==3||new Set(decisions.map(d=>d.institution)).size!==3||decisions.some(d=>!isInstitution(d.institution)||!['include','not_applicable'].includes(d.disposition)||typeof d.reason!=='string'||!d.reason.trim()||d.reason.length>600||/[<>]/.test(d.reason)||d.disposition==='include'&&(typeof d.summary!=='string'||!d.summary.trim()||d.summary.length>1200||/[<>]/.test(d.summary))||d.disposition==='not_applicable'&&d.summary!==undefined))throw Error('INSTITUTIONAL_EDITORIAL_DECISION_REQUIRED');
 return institutionKeys.map(key=>{const d=decisions.find(x=>x.institution===key)!;return {institution:key,disposition:d.disposition,reason:d.reason.trim(),...(d.disposition==='include'?{summary:d.summary!.trim()}:{})};});
}
export function cardMatchesRegistry(card:InstitutionalCard,r:ReleaseFacts){
 return r.status==='published'&&r.visibility==='public'&&r.id===card.releaseId&&r.slug===card.slug&&r.title===card.title&&r.youtubeId===card.youtubeId&&r.canonicalThumbnail===r.thumbnailUrl&&card.thumbnailUrl==='https://sufipulse.com'+r.thumbnailUrl&&parseCoverPath(r.thumbnailUrl,r.slug)?.sha===card.thumbnailSha256&&hex(card.thumbnailSha256);
}