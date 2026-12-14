import {NextRequest,NextResponse} from 'next/server';
import {z} from 'zod';
import {requireAuth} from '@/server/middleware/authenticate';
import {applyRateLimit,rateLimiters} from '@/server/middleware/rate-limit';
import {userPremiereInbox,setUserPremiereSubscription,markPremiereRead} from '@/server/services/premiere-alerts';
export const dynamic='force-dynamic';export const runtime='nodejs';
const reply=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
const schema=z.discriminatedUnion('action',[z.object({action:z.literal('subscribe')}),z.object({action:z.literal('unsubscribe')}),z.object({action:z.literal('read'),id:z.string().uuid()})]);
export async function GET(req:NextRequest){const user=await requireAuth(req);if(user instanceof NextResponse)return user;if(!user.is_verified)return reply({error:'Verify your account email to access premiere alerts'},403);try{return reply(userPremiereInbox(user.email));}catch{return reply({error:'Premiere alerts unavailable'},503);}}
export async function POST(req:NextRequest){
 const user=await requireAuth(req);if(user instanceof NextResponse)return user;if(!user.is_verified)return reply({error:'Verify your account email to access premiere alerts'},403);
 if(req.headers.get('sec-fetch-site')==='cross-site'||(req.headers.get('origin')&&req.headers.get('origin')!==req.nextUrl.origin))return reply({error:'Forbidden'},403);
 const limited=await applyRateLimit(req,rateLimiters.standard);if(limited)return limited;
 const parsed=schema.safeParse(await req.json().catch(()=>null));if(!parsed.success)return reply({error:'Invalid action'},400);
 try{const data=parsed.data;if(data.action==='read'){if(!markPremiereRead(user.email,data.id))return reply({error:'Alert not found'},404);}else setUserPremiereSubscription(user.email,data.action==='subscribe');return reply(userPremiereInbox(user.email));}catch{return reply({error:'Unable to update premiere alerts'},503);}
}
