import 'server-only';
import crypto from 'node:crypto';
import {cmsServerStorage} from '@/lib/cms-storage-server';
import {toCanonicalCMSRelease,toPublicRelease} from '@/server/storage/release-dto';
import {WEBSITE_ORIGIN,parseCoverPath,evaluateWebsiteEvidence,publicReleaseContent} from '@/lib/distribution-website-proof';
import type {Gate} from '@/lib/distribution-publication-gate';
import {pipelineDraftStorage,getDraftDir,isValidDraftId} from '@/server/storage/pipeline-draft-storage';
import {prepareApprovedArtwork} from './distribution-website-artwork';
const hash=(v:unknown)=>crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');
async function get(url:string,kind:'json'|'image'|'html'){
 const res=await fetch(url,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000),headers:{Accept:kind==='json'?'application/json':kind==='image'?'image/*':'text/html'}});
 if(!res.ok)throw Error('PUBLIC_WEBSITE_UNAVAILABLE');
 const type=res.headers.get('content-type')||'';
 if(kind==='json'&&!type.includes('application/json')||kind==='image'&&!/^image\/(jpeg|png|webp)(;|$)/i.test(type)||kind==='html'&&!type.includes('text/html'))throw Error('PUBLIC_WEBSITE_CONTENT_TYPE');
 if(kind==='html'){await res.body?.cancel();return true;}
 const limit=kind==='image'?10485760:8388608,reader=res.body?.getReader();
 if(!reader)throw Error('PUBLIC_WEBSITE_EMPTY_BODY');
 const chunks:Uint8Array[]=[];let size=0;
 try{while(true){const v=await reader.read();if(v.done)break;size+=v.value.length;if(size>limit)throw Error('PUBLIC_WEBSITE_RESPONSE_TOO_LARGE');chunks.push(v.value);}}finally{await reader.cancel().catch(()=>{});}
 const b=Buffer.concat(chunks);return kind==='image'?b:JSON.parse(b.toString('utf8'));
}
/** Production origin only, anonymous fetches, no cookie/token forwarding. HTTP/API evidence, not a browser playback certificate. */
export async function verifyPublicWebsiteRelease(releaseId:string,proof:Gate){
 const deny=(code:string)=>({ready:false as const,code});
 if(!proof.ready||!proof.websitePublished)return deny('WEBSITE_PUBLICATION_REQUIRED');
 const r=cmsServerStorage.getRelease(releaseId);
 if(!r||r.youtubeId!==proof.videoId||proof.releaseUrl!==WEBSITE_ORIGIN+'/release-detail/'+r.slug)return deny('WEBSITE_IDENTITY_MISMATCH');
 const expected=toPublicRelease(toCanonicalCMSRelease(r)),cover=parseCoverPath(expected.thumbnailUrl||'',r.slug);
 if(!cover)return deny('APPROVED_PUBLIC_ARTWORK_REQUIRED');
 try{
  const draftId=r.studioProduction?.draftId||'';
  if(!isValidDraftId(draftId))return deny('WEBSITE_DRAFT_BINDING_REQUIRED');
  const draft=pipelineDraftStorage.getDraft(draftId);
  if(!draft||draft.publishingTx?.cmsReleaseId!==r.id||draft.publishingTx?.youtubeVideoId!==proof.videoId)return deny('WEBSITE_DRAFT_BINDING_REQUIRED');
  const thumbnail=draft.video?.partA?.thumbnailPath||draft.video?.partA?.filePath||'';
  const source=await prepareApprovedArtwork(thumbnail,r.slug,cover.sha,getDraftDir(draftId));
  if(source.url!==expected.thumbnailUrl)return deny('APPROVED_ARTWORK_MISMATCH');
  const [actual,runtime,art,page]=await Promise.all([
   get(WEBSITE_ORIGIN+'/api/releases?key='+encodeURIComponent(r.slug)+'&nocache=1','json'),
   get(WEBSITE_ORIGIN+'/api/releases/'+encodeURIComponent(r.id)+'/runtime-media','json'),
   get(WEBSITE_ORIGIN+expected.thumbnailUrl,'image'),
   get(proof.releaseUrl,'html'),
  ]);
  const latest=cmsServerStorage.getRelease(releaseId);
  const latestDraft=pipelineDraftStorage.getDraft(draftId);
  if(!latestDraft||latestDraft.storageRevision!==draft.storageRevision)return deny('WEBSITE_DRAFT_CHANGED_RETRY');
  if(!latest||hash(publicReleaseContent(toPublicRelease(toCanonicalCMSRelease(latest))))!==hash(publicReleaseContent(expected)))return deny('WEBSITE_RELEASE_CHANGED_RETRY');
  return evaluateWebsiteEvidence(expected,actual,runtime,crypto.createHash('sha256').update(art).digest('hex'),page===true);
 }catch{return deny('PUBLIC_WEBSITE_VERIFICATION_UNAVAILABLE');}
}