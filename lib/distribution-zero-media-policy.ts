import {DISTRIBUTION_EFFECTIVE_AT,type Gate} from './distribution-publication-gate';
export const ZERO_MEDIA_POLICY='zero-persistent-song-media-v1';
export type CompletionReceipt={slot:string;platform:string;accountId:string;remoteId:string;verifiedAt:number};
export type CompletionProof={
 publication:Gate; releaseId:string; draftId:string; videoId:string; now:number;
 websiteVerified:boolean; metadataVerified:boolean; sunoSourceVerified:boolean;
 sealedCampaign:boolean; expectedSlots:string[]; receipts:CompletionReceipt[];
 unresolvedJobs:number; completedAt:number; verifiedAt:number;
 exclusiveMaintenance:boolean; externalDependenciesClear:boolean;
};
const nonempty=(s:string)=>typeof s==='string'&&s.trim().length>0;
export function evaluateZeroMediaCleanup(p:CompletionProof){
 const block=(code:string)=>({ready:false as const,code});
 if(!p.publication.ready||!p.publication.websitePublished||p.publication.videoId!==p.videoId||!nonempty(p.releaseId)||!/^draft_\d+_[a-f0-9]+$/i.test(p.draftId))return block('PUBLICATION_REQUIRED');
 const published=Date.parse(p.publication.youtubePublishedAt);
 if(!Number.isSafeInteger(p.now)||!Number.isFinite(published)||published<Date.parse(DISTRIBUTION_EFFECTIVE_AT)||published>p.now)return block('HISTORICAL_OR_INVALID_PUBLICATION');
 if(!p.websiteVerified)return block('LIVE_WEBSITE_PROOF_REQUIRED');
 if(!p.metadataVerified)return block('PERMANENT_METADATA_PROOF_REQUIRED');
 if(!p.sunoSourceVerified)return block('SUNO_SOURCE_PROOF_REQUIRED');
 if(!p.sealedCampaign||p.unresolvedJobs!==0||!p.expectedSlots.length)return block('CAMPAIGN_CLOSURE_REQUIRED');
 const slots=new Set(p.expectedSlots);
 if(slots.size!==p.expectedSlots.length||p.receipts.length!==slots.size||new Set(p.receipts.map(r=>r.slot)).size!==slots.size||new Set(p.receipts.map(r=>JSON.stringify([r.platform,r.accountId,r.remoteId]))).size!==slots.size||p.receipts.some(r=>!slots.has(r.slot)||!nonempty(r.platform)||!nonempty(r.accountId)||!nonempty(r.remoteId)||!Number.isSafeInteger(r.verifiedAt)||r.verifiedAt<published||r.verifiedAt>p.now))return block('DISTRIBUTION_RECEIPTS_REQUIRED');
 if(!Number.isSafeInteger(p.completedAt)||p.completedAt<published||p.completedAt>p.now||p.receipts.some(r=>r.verifiedAt>p.completedAt))return block('COMPLETION_DATE_INVALID');
 if(!Number.isSafeInteger(p.verifiedAt)||p.verifiedAt<p.completedAt||p.verifiedAt>p.now||p.now-p.verifiedAt>300000)return block('FRESH_VERIFICATION_REQUIRED');
 if(!p.externalDependenciesClear)return block('EXTERNAL_DEPENDENCY_REVIEW_REQUIRED');
 if(!p.exclusiveMaintenance)return block('EXCLUSIVE_MAINTENANCE_REQUIRED');
 return {ready:true as const,eligibleAt:p.completedAt,retentionDays:0,archiveRequired:false};
}
// Strict, draft-relative, song-specific media allowlist; no images or evidence files.
export function zeroMediaDisposition(relative:string){
 const p=relative.replace(/\\/g,'/');
 if(p.split('/').some(s=>!s||s==='.'||s==='..')||/[:<>|?*\0]/.test(p))return 'unsafe';
 if(/^audio\/(master(_rev\d+)?\.wav|var_[A-Za-z0-9_]+\.(wav|mp3))$/.test(p)
 ||/^alignment\/vocals\/master_rev\d+_\(Vocals\)_UVR-MDX-NET-Voc_FT\.wav$/.test(p)
 ||/^video\/(video_(lyric_master|clean_cinematic)_(landscape|portrait)_rev\d+|(lyric_master|clean_cinematic)(_portrait)?|part_b_[a-f0-9]{64}|part_b_preview_(landscape|portrait)|part_a_video_\d+)\.mp4$/.test(p)
 ||/^distribution-assets\/clips\/[a-f0-9]{64}\/clip\.mp4$/.test(p))return 'song_media';
 // Canva sources may be shared/unique source assets; require explicit ownership certification.
 if(/^video\/canva_part_[abc]_\d+\.mp4$/.test(p))return 'source_ownership_review';
 if(/\.(wav|mp3|mp4|m4a|aac|flac|ogg|webm|mov|mkv|avi|wma|aif|aiff|opus)$/i.test(p))return 'unknown_media';
 return 'preserve';
}