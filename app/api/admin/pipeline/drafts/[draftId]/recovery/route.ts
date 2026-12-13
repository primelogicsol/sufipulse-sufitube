import {NextRequest,NextResponse} from 'next/server';
import {requireAdmin} from '@/server/middleware/authenticate';
import {pipelineDraftStorage,isValidDraftId} from '@/server/storage/pipeline-draft-storage';
import {inspectStudioRecovery,verifyStudioRetrySource} from '@/server/services/studio-recovery';
import {POST as produce} from '../produce/route';
export const runtime='nodejs';
export const dynamic='force-dynamic';
type Params={params:Promise<{draftId:string}>};
export async function GET(request:NextRequest,ctx:Params){
 const auth=await requireAdmin(request);if(auth instanceof NextResponse)return auth;
 const {draftId}=await ctx.params;
 if(!isValidDraftId(draftId))return NextResponse.json({error:'INVALID_DRAFT_ID'},{status:400});
 const d=pipelineDraftStorage.getDraft(draftId);
 if(!d)return NextResponse.json({error:'DRAFT_NOT_FOUND'},{status:404});
 return NextResponse.json(inspectStudioRecovery(d),{headers:{'Cache-Control':'no-store'}});
}
export async function POST(request:NextRequest,ctx:Params){
 const auth=await requireAdmin(request);if(auth instanceof NextResponse)return auth;
 const {draftId}=await ctx.params;
 if(!isValidDraftId(draftId))return NextResponse.json({error:'INVALID_DRAFT_ID'},{status:400});
 const body=await request.json().catch(()=>null),d=pipelineDraftStorage.getDraft(draftId);
 if(!d)return NextResponse.json({error:'DRAFT_NOT_FOUND'},{status:404});
 const plan=inspectStudioRecovery(d);
 if(!plan.retry||body?.revision!==plan.revision||body?.confirm!==true)return NextResponse.json({error:'Recovery state changed or retry is not permitted. Refresh the assessment.',plan},{status:409});
 if(!verifyStudioRetrySource(d))return NextResponse.json({error:'Recording or master integrity check failed. Review the source before retrying.'},{status:422});
 const fresh=pipelineDraftStorage.getDraft(draftId);
 if(!fresh||fresh.storageRevision!==d.storageRevision||!inspectStudioRecovery(fresh).retry)return NextResponse.json({error:'Draft changed. Refresh and retry.'},{status:409});
 // Existing production route remains the single dispatch path. No upload or release.
 return produce(request,ctx);
}
