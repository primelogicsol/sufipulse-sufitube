import {NextRequest,NextResponse} from 'next/server';
import {requireAdmin} from '@/server/middleware/authenticate';
import {applyRateLimit,rateLimiters} from '@/server/middleware/rate-limit';
import {getSufiWaveDistributionContext} from '@/server/services/sufiwave-distribution-context';
import {privateProductionSourceStorage} from '@/server/storage/private-production-source-storage';
import {probeRenewableAudio} from '@/server/services/sufi-suno-renewable-source';
import {validateSufiWaveDistribution,distributionRightsReady,distributionIsPublic,type SufiWaveDistributionDraft} from '@/lib/sufiwave-distribution';
import {loadVerifiedStudioSource} from '@/server/services/sufiwave-studio-pilot';
import {verifiedExternalBytes} from '@/server/services/sufiwave-external-media';
import {onAudioPremierePublication} from '@/server/services/premiere-publication-alerts';
export const dynamic='force-dynamic';export const runtime='nodejs';
type Params={params:Promise<{id:string}>};
const reply=(value:unknown,status=200)=>NextResponse.json(value,{status,headers:{'Cache-Control':'private, no-store'}});
export async function GET(req:NextRequest,{params}:Params){
 const admin=await requireAdmin(req);if(admin instanceof NextResponse)return admin;
 try{const {id}=await params;const ctx=await getSufiWaveDistributionContext(id);return ctx?reply(ctx):reply({error:'Release not found'},404);}catch{return reply({error:'Distribution context unavailable'},503);}
}
export async function PUT(req:NextRequest,{params}:Params){
 const admin=await requireAdmin(req);if(admin instanceof NextResponse)return admin;
 if(req.headers.get('sec-fetch-site')==='cross-site'||req.headers.get('origin')&&req.headers.get('origin')!==req.nextUrl.origin)return reply({error:'Forbidden'},403);
 const limited=await applyRateLimit(req,rateLimiters.strict);if(limited)return limited;
 try{
 const {id}=await params;const ctx=await getSufiWaveDistributionContext(id);if(!ctx)return reply({error:'Release not found'},404);
 const body=await req.json();if(!['save','probe','publish','withdraw','download_permission'].includes(body?.action))return reply({error:'Unsupported distribution action.'},400);
 const expected=ctx.record?.revision||0;if(!Number.isSafeInteger(body.expectedRevision)||body.expectedRevision!==expected)return reply({error:'Record changed; reload before saving.'},409);
 if(body.action==='download_permission'){
  const previous=ctx.record;
  if(!distributionIsPublic(previous)||!ctx.canonicalPublic||!ctx.publicationEnabled||!id.startsWith('studio_'))return reply({error:'An active, verified public audio release is required.'},409);
  if(typeof body.enabled!=='boolean'||body.confirmDownload!==true)return reply({error:'Explicit download authorization or withdrawal confirmation required.'},400);
  const evidence=typeof body.downloadEvidence==='string'?body.downloadEvidence.trim():'';
  if(body.enabled&&(!evidence||evidence.length>1000))return reply({error:'Enter documentary evidence that permits worldwide MP3 downloads.'},400);
  const record:SufiWaveDistributionDraft={...previous,downloadRequested:body.enabled,downloadEvidence:body.enabled?evidence:previous.downloadEvidence,revision:expected+1,updatedAt:new Date().toISOString(),updatedBy:String(admin.id)};
  if(!distributionRightsReady(record))return reply({error:'Existing rights are expired or incomplete.'},409);
  if(body.enabled){
   if(!ctx.connection)return reply({error:'Private audio source connection unavailable.'},503);
   const verified=await loadVerifiedStudioSource(id.slice(7));
   if(verified.record.revision!==expected||verified.proof.sourceHash!==previous.sourceEquivalence?.sourceHash)return reply({error:'Source or permission record changed.'},409);
   try{await verifiedExternalBytes(verified.proof,req.signal);}catch{return reply({error:'Original audio unavailable or changed. Permissions unchanged.'},502);}
  }
  const latest=await requireAdmin(req);if(latest instanceof NextResponse)return latest;if(latest.id!==admin.id)return reply({error:'Forbidden'},403);
  const current=await getSufiWaveDistributionContext(id);
  if(!current?.publicationEnabled||current.record?.revision!==expected||current.record.sourceEquivalence?.sourceHash!==previous.sourceEquivalence?.sourceHash)return reply({error:'Release or permissions changed; reload.'},409);
  if(!privateProductionSourceStorage.saveSufiWaveDraft(id,record,expected))return reply({error:'Record changed; reload.'},409);
  return reply(await getSufiWaveDistributionContext(id));
 }
 if(body.action==='withdraw'){
 if(!ctx.record)return reply({error:'No distribution record'},404);
 const record:SufiWaveDistributionDraft={...ctx.record,state:'draft',publishedAt:undefined,worldwideConfirmed:false,revision:expected+1,updatedAt:new Date().toISOString(),updatedBy:String(admin.id)};
 if(!privateProductionSourceStorage.saveSufiWaveDraft(id,record,expected))return reply({error:'Record changed'},409);
 return reply(await getSufiWaveDistributionContext(id));
 }
 let input;try{input=validateSufiWaveDistribution(body.input);}catch(e){return reply({error:e instanceof Error?e.message:'Invalid draft'},400);}
 if(input.sourceAssetId!==ctx.record?.sourceAssetId&&input.rightsStatus==='reviewed')return reply({error:'Save the new source with pending rights before recording its evidence review.'},400);
 let sourceProbe=ctx.record?.sourceProbe?.assetId===input.sourceAssetId?ctx.record.sourceProbe:undefined;
 if(body.action==='probe'){
  if(!ctx.connection||!input.sourceAssetId)return reply({error:'Connect Suno in Studio Audio Settings and enter a source.'},400);
  try{await probeRenewableAudio(input.sourceAssetId);sourceProbe={assetId:input.sourceAssetId,verifiedAt:new Date().toISOString(),rangeSupported:true,permanentMediaBytes:0};}
  catch{return reply({error:'Source probe failed. No audio stored. Check the Studio Audio Settings connection and song access.'},502);}
 }
 const record:SufiWaveDistributionDraft={...input,releaseId:id,revision:expected+1,state:'draft',updatedAt:new Date().toISOString(),updatedBy:String(admin.id),sourceProbe,sourceEquivalence:ctx.record?.sourceEquivalence?.assetId===input.sourceAssetId?ctx.record.sourceEquivalence:undefined};
 if(body.action==='publish'){
 if(body.confirmWorldwide!==true||!ctx.canonicalPublic||!ctx.connection||!ctx.studioBound||!ctx.masterTimingBound||!ctx.fourLanguages||!ctx.sourceMasterEquivalenceVerified||!record.sourceEquivalence||!id.startsWith('studio_'))return reply({error:'Verified original source, approved timeline and worldwide distribution confirmation required.'},400);
 record.worldwideConfirmed=true;
 if(!distributionRightsReady(record))return reply({error:'Reviewed rights, evidence and a current validity end date are required.'},400);
 const v=await loadVerifiedStudioSource(id.slice(7));if(v.proof.sourceHash!==record.sourceEquivalence.sourceHash||v.proof.assetId!==input.sourceAssetId)return reply({error:'Verified source changed'},409);
 try{await verifiedExternalBytes(v.proof,req.signal);}catch{return reply({error:'Original source unavailable or changed. Nothing published.'},502);}
 const latest=await requireAdmin(req);if(latest instanceof NextResponse)return latest;if(latest.id!==admin.id)return reply({error:'Forbidden'},403);
 const current=await loadVerifiedStudioSource(id.slice(7));if(current.record.revision!==expected||current.proof.sourceHash!==v.proof.sourceHash||current.proof.timelineHash!==v.proof.timelineHash)return reply({error:'Source or record changed'},409);
 record.state='published';record.publishedAt=ctx.record?.state==='published'?ctx.record.publishedAt:new Date().toISOString();
 }
 if(!privateProductionSourceStorage.saveSufiWaveDraft(id,record,expected))return reply({error:'Record changed; reload before saving.'},409);
 if(body.action==='publish'&&ctx.record?.state!=='published')await onAudioPremierePublication(id,String(admin.id));
 return reply(await getSufiWaveDistributionContext(id));
 }catch{return reply({error:'Unable to save distribution draft'},503);}
}
