import {NextRequest,NextResponse} from 'next/server';
import {sendEmail} from '@/app/lib/email';
import type {RJProfile} from '@/lib/rj-workflow';
import {requireAdmin} from '@/server/middleware/authenticate';
import {applyRateLimit,rateLimiters} from '@/server/middleware/rate-limit';
import {rjWorkflow} from '@/server/services/rj-workflow';
import {sufiFMProgrammes} from '@/server/storage/sufi-fm-programmes';
import {reviewSchema,assignmentSchema,assignmentReviewSchema} from '@/lib/rj-workflow';
export const dynamic='force-dynamic';
async function notify(profile:RJProfile,subject:string){
 try{await sendEmail({to:profile.email,subject,html:'<p>Your Sufi FM contributor record has been updated. Sign in to your SufiPulse account to view your status, feedback and programme assignments.</p><p>Contributor approval does not grant broadcast authorization.</p>',text:'Your Sufi FM contributor record has been updated. Sign in to SufiPulse to view details. Contributor approval does not grant broadcast authorization.'});return true;}catch{return false;}
}

const reply=(d:unknown,status=200)=>NextResponse.json(d,{status,headers:{'Cache-Control':'no-store'}});
export async function GET(req:NextRequest){const auth=await requireAdmin(req);if(auth instanceof NextResponse)return auth;try{return reply({profiles:rjWorkflow.list(),programmes:sufiFMProgrammes.list().filter(p=>p.status==='draft'&&Date.parse(p.request.startAt)>Date.now()).map(p=>({id:p.id,title:p.request.title,startAt:p.request.startAt}))});}catch{return reply({error:'Unable to read RJ registry'},500);}}
export async function POST(req:NextRequest){const auth=await requireAdmin(req);if(auth instanceof NextResponse)return auth;const limit=await applyRateLimit(req,rateLimiters.strict);if(limit)return limit;const origin=req.headers.get('origin');if(origin&&origin!==new URL(req.url).origin)return reply({error:'Invalid origin'},403);
try{const b=await req.json();if(b.action==='review'){const d=reviewSchema.parse(b.data);const profile=rjWorkflow.review(d.id,d.revision,d.status,d.feedback,auth.id);return reply({profile,notificationSent:await notify(profile,'Sufi FM RJ application update')});}if(b.action==='assign'){const d=assignmentSchema.parse(b.data);const profile=rjWorkflow.assign(d.id,d.revision,d.programmeId,d.instructions,auth.id);return reply({profile,notificationSent:await notify(profile,'Sufi FM programme assignment')});}if(b.action==='reviewAssignment'){const d=assignmentReviewSchema.parse(b.data);const profile=rjWorkflow.reviewAssignment(d.id,d.revision,d.assignmentId,d.status,d.feedback,auth.id);return reply({profile,notificationSent:await notify(profile,'Sufi FM programme review update')});}return reply({error:'Invalid action'},400);}catch(e){return reply({error:e instanceof Error&&/Record unavailable|Invalid.*transition|Feedback required|approval required|programme|Programme/i.test(e.message)?e.message:'Unable to process RJ workflow'},400);}}
