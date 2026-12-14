import {NextRequest,NextResponse} from 'next/server';
import {z} from 'zod';
import {requireAdmin} from '@/server/middleware/authenticate';
import {applyRateLimit,rateLimiters} from '@/server/middleware/rate-limit';
import {adminPremiereOverview,publishPremiereNotice,sendPremiereBatch} from '@/server/services/premiere-alerts';
export const dynamic='force-dynamic'; export const runtime='nodejs';
const reply=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
const schema=z.discriminatedUnion('action',[
 z.object({action:z.literal('publish'),platform:z.enum(['sufitube','sufiwave','sufi-fm']),title:z.string().trim().min(3).max(160).refine(s=>!/[\r\n]/.test(s)),message:z.string().trim().min(3).max(2000),confirm:z.literal(true)}),
 z.object({action:z.literal('send'),id:z.string().uuid(),confirm:z.literal(true)})
]);
export async function GET(req:NextRequest){const user=await requireAdmin(req);if(user instanceof NextResponse)return user;try{return reply(adminPremiereOverview());}catch{return reply({error:'Premiere alerts unavailable'},503);}}
export async function POST(req:NextRequest){
 const user=await requireAdmin(req);if(user instanceof NextResponse)return user;
 if(req.headers.get('sec-fetch-site')==='cross-site'||(req.headers.get('origin')&&req.headers.get('origin')!==req.nextUrl.origin))return reply({error:'Forbidden'},403);
 const limited=await applyRateLimit(req,rateLimiters.strict);if(limited)return limited;
 const parsed=schema.safeParse(await req.json().catch(()=>null));if(!parsed.success)return reply({error:'Invalid request or confirmation missing'},400);
 try{const data=parsed.data;if(data.action==='publish'){const result=publishPremiereNotice({...data,actor:String(user.id)});return reply(result,result.duplicate?200:201);}return reply(await sendPremiereBatch(data.id));}catch{return reply({error:'Unable to complete premiere alert action'},503);}
}
