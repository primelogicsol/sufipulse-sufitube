import {NextRequest,NextResponse} from 'next/server';
import {requireAdmin} from '@/server/middleware/authenticate';
import {applyRateLimit,rateLimiters} from '@/server/middleware/rate-limit';
import {clearanceInput,summarizeClearance} from '@/lib/sufi-fm-clearance';
import {clearanceRegistry} from '@/server/storage/sufi-fm-clearance';
import {radioInventory} from '@/server/services/sufi-fm-scheduling';
export const dynamic='force-dynamic';
const reply=(d:unknown,status=200)=>NextResponse.json(d,{status,headers:{'Cache-Control':'private, no-store'}});
export async function GET(req:NextRequest){
 const auth=await requireAdmin(req);if(auth instanceof NextResponse)return auth;
 const territory=req.nextUrl.searchParams.get('territory')||'US';if(!/^[A-Z]{2}$/.test(territory))return reply({error:'A two-letter territory code is required'},400);
 try{const data=clearanceRegistry.read(),inventory=await radioInventory();return reply({summary:summarizeClearance(data.records,territory),history:data.history.filter(r=>r.territory===territory).slice(-100).reverse(),inventory:{canonicalCount:inventory.canonicalCount,linkedSourceCount:inventory.linkedSourceCount,worldwideEligibleListed:inventory.candidates.filter(c=>c.worldwideEligible).length},publicBroadcastEnabled:false});}catch{return reply({error:'Clearance registry or inventory unavailable'},503);}
}
export async function PUT(req:NextRequest){
 const auth=await requireAdmin(req);if(auth instanceof NextResponse)return auth;
 const limited=await applyRateLimit(req,rateLimiters.strict);if(limited)return limited;
 const origin=req.headers.get('origin');if(origin&&origin!==new URL(req.url).origin)return reply({error:'Invalid origin'},403);
 try{const input=clearanceInput.safeParse(await req.json());if(!input.success)return reply({error:input.error.issues[0]?.message||'Invalid evidence'},400);
 const record=clearanceRegistry.save(input.data,String(auth.id));return reply({record,publicBroadcastEnabled:false});}
 catch(e){return reply({error:e instanceof Error&&/Revision changed|Review date/.test(e.message)?e.message:'Unable to save clearance evidence'},409);}
}
