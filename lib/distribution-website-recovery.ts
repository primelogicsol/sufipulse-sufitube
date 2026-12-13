import {DISTRIBUTION_EFFECTIVE_AT} from './distribution-publication-gate';
export type WebsiteRecoveryCandidate={id:string;status?:string;visibility?:string;publishedAt?:string;youtubeId?:string;studioProduction?:{draftId?:string}};
/** Read-only recovery scan; never treats a local public flag as an external receipt. */
export function selectWebsiteVerificationCandidates<T extends WebsiteRecoveryCandidate>(catalog:T[],limit=20){
 const cutoff=Date.parse(DISTRIBUTION_EFFECTIVE_AT);
 const candidates=catalog.filter(r=>r.status==='published'&&r.visibility==='public'&&!!r.studioProduction?.draftId&&!!r.youtubeId&&Number.isFinite(Date.parse(r.publishedAt||''))&&Date.parse(r.publishedAt||'')>=cutoff).sort((a,b)=>Date.parse(b.publishedAt!)-Date.parse(a.publishedAt!)||a.id.localeCompare(b.id));
 const n=Math.max(1,Math.min(100,Number.isSafeInteger(limit)?limit:20));
 return {total:candidates.length,scanLimitReached:candidates.length>n,rows:candidates.slice(0,n)};
}
