import {NextRequest,NextResponse} from 'next/server';
import {requireAuth} from '@/server/middleware/authenticate';
import {applyRateLimit,rateLimiters} from '@/server/middleware/rate-limit';
import {rjApplicationSchema,submissionSchema} from '@/lib/rj-workflow';
import {rjWorkflow} from '@/server/services/rj-workflow';
import {notifyAdminNewSubmission} from '@/lib/send-notification';
export const dynamic='force-dynamic';
const reply=(d:unknown,status=200)=>NextResponse.json(d,{status,headers:{'Cache-Control':'no-store'}});
export async function GET(req:NextRequest){const auth=await requireAuth(req);if(auth instanceof NextResponse)return auth;if(!auth.is_verified)return reply({error:'Verified account required'},403);try{return reply({profile:rjWorkflow.own(auth.id)});}catch{return reply({error:'Unable to load RJ profile'},500);}}
export async function POST(req:NextRequest){const auth=await requireAuth(req);if(auth instanceof NextResponse)return auth;if(!auth.is_verified)return reply({error:'Verified account required'},403);const limit=await applyRateLimit(req,rateLimiters.strict);if(limit)return limit;const origin=req.headers.get('origin');if(origin&&origin!==new URL(req.url).origin)return reply({error:'Invalid origin'},403);
try{const b=await req.json();if(b.action==='apply'){const v=rjApplicationSchema.safeParse(b.data);if(!v.success)return reply({error:v.error.issues[0]?.message||'Invalid application'},400);const p=rjWorkflow.apply(auth,v.data);notifyAdminNewSubmission('RJ application',p.performance_name,p.referenceId).catch(()=>{});return reply({profile:p},201);}if(b.action==='submit'){const v=submissionSchema.safeParse(b.data);if(!v.success)return reply({error:'Script and HTTPS recording link required'},400);const d=v.data;return reply({profile:rjWorkflow.submit(auth.id,d.revision,d.assignmentId,d.script,d.recordingLink)});}return reply({error:'Invalid action'},400);}catch(e){return reply({error:e instanceof Error&&/Application already|unavailable|Programme no longer/i.test(e.message)?e.message:'Unable to process request'},409);}}
