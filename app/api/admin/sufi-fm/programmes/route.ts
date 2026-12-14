import { NextRequest,NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { requireAdmin } from '@/server/middleware/authenticate';
import { applyRateLimit,rateLimiters } from '@/server/middleware/rate-limit';
import { validateProgrammeRequest } from '@/lib/sufi-fm-scheduling';
import { planProgramme,radioInventory,revalidateProgramme } from '@/server/services/sufi-fm-scheduling';
import { sufiFMProgrammes } from '@/server/storage/sufi-fm-programmes';
export const dynamic='force-dynamic';
const reply=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'no-store'}});
export async function GET(req:NextRequest){
 const auth=await requireAdmin(req);if(auth instanceof NextResponse)return auth;
 try{return reply({inventory:await radioInventory(),programmes:sufiFMProgrammes.list().slice(-100).reverse(),broadcastEnabled:false});}catch{return reply({error:'Unable to read programme registry'},500);}
}
export async function POST(req:NextRequest){
 const auth=await requireAdmin(req);if(auth instanceof NextResponse)return auth;
 const limit=await applyRateLimit(req,rateLimiters.strict);if(limit)return limit;
 const origin=req.headers.get('origin');if(origin&&origin!==new URL(req.url).origin)return reply({error:'Invalid origin'},403);
 try{
 const body=await req.json();
 if(body.action==='cancel')return reply({programme:sufiFMProgrammes.cancel(String(body.id),String(auth.id))});
 if(body.action==='revalidate'){const p=sufiFMProgrammes.list().find(p=>p.id===body.id);if(!p)return reply({error:'Programme not found'},404);return reply({validation:await revalidateProgramme(p)});}
 if(!['preview','save'].includes(body.action))return reply({error:'Invalid action'},400);
 const request=validateProgrammeRequest(body.request);
 const plan=await planProgramme(request);
 if(body.action==='preview')return reply({plan,broadcastEnabled:false});
 if(body.confirmDraft!==true)return reply({error:'Explicit draft confirmation required'},400);
 const programme=sufiFMProgrammes.save({...plan,id:randomUUID(),createdAt:new Date().toISOString(),createdBy:String(auth.id),status:'draft'});
 return reply({programme,broadcastEnabled:false},201);
 }catch(e){return reply({error:e instanceof Error&&/Programme|programme|draft|duration|territory|release selection|start time|90 days/i.test(e.message)?e.message:'Unable to process programme request'},400);}
}
