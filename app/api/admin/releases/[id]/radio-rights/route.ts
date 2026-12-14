import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/server/middleware/authenticate';
import { applyRateLimit, rateLimiters } from '@/server/middleware/rate-limit';
import { getRadioRightsContext } from '@/server/services/sufi-fm-rights';
import { privateProductionSourceStorage } from '@/server/storage/private-production-source-storage';
import { validateRadioRights } from '@/lib/sufi-fm-rights';
export const dynamic='force-dynamic';
type Params={params:Promise<{id:string}>};
const reply=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'no-store'}});
export async function GET(req:NextRequest,{params}:Params){
 const auth=await requireAdmin(req);if(auth instanceof NextResponse)return auth;
 try{const {id}=await params;const ctx=await getRadioRightsContext(id);if(!ctx)return reply({error:'Release not found'},404);
 return reply({record:ctx.record,sourceLinked:!!ctx.fingerprint,releaseEligible:ctx.releaseEligible,evaluation:ctx.evaluation});
 }catch{return reply({error:'Unable to read radio rights'},500);}
}
export async function PUT(req:NextRequest,{params}:Params){
 const auth=await requireAdmin(req);if(auth instanceof NextResponse)return auth;
 const limited=await applyRateLimit(req,rateLimiters.strict);if(limited)return limited;
 const origin=req.headers.get('origin');if(origin&&origin!==new URL(req.url).origin)return reply({error:'Invalid origin'},403);
 try{
 const body=await req.json();let input;try{input=validateRadioRights(body);}catch(e){return reply({error:e instanceof Error?e.message:'Invalid record'},400);}
 const {id}=await params;const ctx=await getRadioRightsContext(id);if(!ctx)return reply({error:'Release not found'},404);
 if(!Number.isInteger(body.expectedRevision)||body.expectedRevision!==(ctx.record?.revision||0))return reply({error:'Record changed; reload before saving'},409);
 if(input.status==='cleared'&&(!ctx.fingerprint||!ctx.releaseEligible))return reply({error:'Clearance requires an eligible canonical release and compatible audio source'},400);
 if(input.status==='cleared'&&body.confirmReview!==true)return reply({error:'Explicit evidence review confirmation required'},400);
 const record=privateProductionSourceStorage.setRadioRights(id,{...input,reviewedBy:String(auth.id),reviewedAt:new Date().toISOString(),assetFingerprint:input.status==='cleared'?ctx.fingerprint:null,revision:body.expectedRevision+1},body.expectedRevision);
 if(!record)return reply({error:'Record changed; reload before saving'},409);
 const updated=await getRadioRightsContext(id);
 return reply({record,sourceLinked:!!updated?.fingerprint,releaseEligible:updated?.releaseEligible,evaluation:updated?.evaluation});
 }catch{return reply({error:'Unable to save radio rights'},500);}
}
