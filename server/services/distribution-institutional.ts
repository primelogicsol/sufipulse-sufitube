import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {DATA_DIR} from '@/lib/server-data-dir';
import {cmsServerStorage} from '@/lib/cms-storage-server';
import {getDraftDir} from '@/server/storage/pipeline-draft-storage';
import {loadDistributionMediaSources} from './distribution-media-source';
import {requireCompletedUploadBinding} from './distribution-upload-integrity';
import {verifyDistributionPublication} from './distribution-publication-verifier';
import {verifyPublicWebsiteRelease} from './distribution-website-verifier';
import {assertPlainDirectory} from './distribution-storage-inventory';
import {institutionKeys,validateEditorialDecisions,projectInstitutionalRelease,cardMatchesRegistry,suggestInstitutions,type ReleaseFacts,type EditorialDecision,type InstitutionalCard,type Institution} from '@/lib/distribution-institutional';
const sha=(x:unknown)=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
const base=()=>path.resolve(DATA_DIR,'institutional-distribution');
const asFacts=(r:unknown)=>r as ReleaseFacts;
export type InstitutionalRecord={version:1;releaseId:string;videoId:string;productionFingerprint:string;decisions:ReturnType<typeof validateEditorialDecisions>;cards:InstitutionalCard[];approvedAt:number};
function validateRecord(r:InstitutionalRecord){
 if(r.version!==1||!r.releaseId||!/^[A-Za-z0-9_-]{11}$/.test(r.videoId)||!/^[a-f0-9]{64}$/.test(r.productionFingerprint)||!Number.isSafeInteger(r.approvedAt)||r.approvedAt<=0||JSON.stringify(validateEditorialDecisions(r.decisions))!==JSON.stringify(r.decisions)||!Array.isArray(r.cards)||r.cards.length!==r.decisions.filter(d=>d.disposition==='include').length)throw Error('INSTITUTIONAL_RECORD_INVALID');
 for(const d of r.decisions){
  const cards=r.cards.filter(c=>c.institution===d.institution);
  if(cards.length!==(d.disposition==='include'?1:0))throw Error('INSTITUTIONAL_RECORD_INVALID');
  for(const c of cards)if(c.releaseId!==r.releaseId||c.youtubeId!==r.videoId||c.summary!==d.summary||c.mediaStorage!=='references_only'||c.youtubeUrl!=='https://www.youtube.com/watch?v='+r.videoId||c.embedUrl!=='https://www.youtube-nocookie.com/embed/'+r.videoId||c.releaseUrl!=='https://sufipulse.com/release-detail/'+c.slug||c.attribution!=='SufiPulse USA'||!Number.isFinite(Date.parse(c.sourcePublishedAt))||Date.parse(c.sourcePublishedAt)>r.approvedAt||typeof c.title!=='string'||!c.title.trim()||c.title.length>300)throw Error('INSTITUTIONAL_RECORD_INVALID');
 }
}
export function persistInstitutionalRecord(r:InstitutionalRecord,dir=base()){
 validateRecord(r);assertPlainDirectory(path.dirname(dir));if(!fs.existsSync(dir))fs.mkdirSync(dir);assertPlainDirectory(dir);
 const envelope={record:r,checksum:sha(r)},file=path.join(dir,sha(r.releaseId)+'.json'),tmp=path.join(dir,crypto.randomUUID()+'.tmp');
 if(fs.existsSync(file)){const old=readInstitutionalRecord(file);if(sha({...old,approvedAt:0})!==sha({...r,approvedAt:0}))throw Error('INSTITUTIONAL_REVISION_REVIEW_REQUIRED');return 'existing';}
 try{const fd=fs.openSync(tmp,'wx',0o600);try{fs.writeFileSync(fd,JSON.stringify(envelope));fs.fsyncSync(fd);}finally{fs.closeSync(fd);}fs.linkSync(tmp,file);}finally{fs.rmSync(tmp,{force:true});}
 return 'created';
}
export function readInstitutionalRecord(file:string):InstitutionalRecord{
 assertPlainDirectory(path.dirname(file));const s=fs.lstatSync(file);
 if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1||s.size>131072||fs.realpathSync(file)!==path.resolve(file))throw Error('INSTITUTIONAL_RECORD_UNSAFE');
 const e=JSON.parse(fs.readFileSync(file,'utf8'));validateRecord(e.record);
 if(sha(e.record)!==e.checksum||path.basename(file)!==sha(e.record.releaseId)+'.json')throw Error('INSTITUTIONAL_RECORD_CORRUPT');return e.record;
}
export function institutionalFeed(key:Institution,lookup:(id:string)=>ReleaseFacts|null,dir=base()){
 if(!institutionKeys.includes(key))throw Error('INSTITUTIONAL_DESTINATION_INVALID');
 if(!fs.existsSync(dir))return [];
 assertPlainDirectory(dir);const entries=fs.readdirSync(dir).filter(n=>/^[a-f0-9]{64}\.json$/.test(n));
 if(entries.length>10000)throw Error('INSTITUTIONAL_INVENTORY_LIMIT');
 const cards:InstitutionalCard[]=[];
 for(const n of entries){
  const r=readInstitutionalRecord(path.join(dir,n)),c=r.cards.find(c=>c.institution===key);
  if(!c)continue;const current=lookup(c.releaseId);
  if(current&&cardMatchesRegistry(c,current))cards.push({institution:c.institution,releaseId:c.releaseId,slug:c.slug,title:c.title,summary:c.summary,youtubeId:c.youtubeId,youtubeUrl:c.youtubeUrl,embedUrl:c.embedUrl,releaseUrl:c.releaseUrl,thumbnailUrl:c.thumbnailUrl,thumbnailSha256:c.thumbnailSha256,sourcePublishedAt:c.sourcePublishedAt,attribution:c.attribution,mediaStorage:'references_only'});
 }
 return cards.sort((a,b)=>Date.parse(b.sourcePublishedAt)-Date.parse(a.sourcePublishedAt)||a.releaseId.localeCompare(b.releaseId));
}
export function publicInstitutionalFeed(key:Institution){
 return institutionalFeed(key,id=>{const r=cmsServerStorage.getRelease(id);return r?asFacts(r):null;});
}
/** Trusted offline editorial approval only. No HTTP write or scheduler.
 * Explicit decisions for ALL three sites are required; no inferred approvals. */
export async function approveInstitutionalRelease(releaseId:string,decisions:EditorialDecision[],apply=false){
 const approved=validateEditorialDecisions(decisions);
 if(apply&&process.env.SUFIPULSE_INSTITUTIONAL_DISTRIBUTION_ENABLED!=='true')throw Error('INSTITUTIONAL_WRITES_DISABLED');
 const r=cmsServerStorage.getRelease(releaseId),id=r?.studioProduction?.draftId;
 if(!r||!id)throw Error('INSTITUTIONAL_RELEASE_REQUIRED');
 const proof=await verifyDistributionPublication(releaseId),web=await verifyPublicWebsiteRelease(releaseId,proof);
 if(!proof.ready||!web.ready)throw Error('INSTITUTIONAL_PUBLIC_PROOF_REQUIRED');
 const {plan,media}=await loadDistributionMediaSources(id),master=media.native.find(x=>x.key==='lyric_master_landscape');
 if(!master?.ready||plan.videoId!==proof.videoId||plan.stale)throw Error('INSTITUTIONAL_SOURCE_PROOF_REQUIRED');
 const session=JSON.parse(fs.readFileSync(path.join(getDraftDir(id),'youtube-upload-session.json'),'utf8'));
 if(session.releaseId!==releaseId)throw Error('UPLOAD_SOURCE_RECEIPT_REQUIRED');
 requireCompletedUploadBinding(session,proof.videoId,media.sourceFingerprint,master.source.sha256);
 const latest=cmsServerStorage.getRelease(releaseId);
 if(!latest||latest.updatedAt!==r.updatedAt)throw Error('INSTITUTIONAL_RELEASE_CHANGED');
 const cards=approved.filter(d=>d.disposition==='include').map(d=>projectInstitutionalRelease(asFacts(latest),proof,d.institution,d.summary!));
 const record:InstitutionalRecord={version:1,releaseId,videoId:proof.videoId,productionFingerprint:media.sourceFingerprint,decisions:approved,cards,approvedAt:Date.now()};
 // Persist only the card metadata, not media. Receiving site visibility is separate.
 return {dryRun:!apply,record,state:apply?persistInstitutionalRecord(record):'preview',destinationVisibilityVerified:false,cleanupEligible:false};
}
export function inspectInstitutionalRecommendations(releaseId:string){
 const r=cmsServerStorage.getRelease(releaseId);
 if(!r)throw Error('RELEASE_NOT_FOUND');
 return {releaseId,title:r.title,suggestions:suggestInstitutions(asFacts(r)),editorialApprovalRequired:true,automaticPublication:false};
}