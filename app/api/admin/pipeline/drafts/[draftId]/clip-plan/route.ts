import {NextRequest,NextResponse} from 'next/server';
import {requireAdmin} from '@/server/middleware/authenticate';
import {loadClipPlan,saveClipPlan} from '@/server/services/distribution-clip-plan';
export const dynamic='force-dynamic';
export const runtime='nodejs';
const headers={'Cache-Control':'no-store'};
export async function GET(req:NextRequest,{params}:{params:Promise<{draftId:string}>}){
 const auth=await requireAdmin(req);if(auth instanceof NextResponse)return auth;
 try{const {draftId}=await params;const {file,lines,...plan}=await loadClipPlan(draftId);return NextResponse.json({...plan,lines:lines.filter(l=>!l.isProductionDirection).map(l=>({startSeconds:l.startSeconds,endSeconds:l.endSeconds,romanUrdu:l.romanUrdu,urduNastaliq:l.urduNastaliq,devanagariUrdu:l.devanagariUrdu,englishTranslation:l.englishTranslation}))},{headers});}
 catch(e){return NextResponse.json({error:e instanceof Error?e.message:'CLIP_PLAN_UNAVAILABLE'},{status:409,headers});}
}
export async function POST(req:NextRequest,{params}:{params:Promise<{draftId:string}>}){
 const auth=await requireAdmin(req);if(auth instanceof NextResponse)return auth;
 try{const {draftId}=await params;const b=await req.json();if(typeof b.source!=='string'||typeof b.version!=='string')throw new Error('INVALID_PLAN_VERSION');return NextResponse.json(await saveClipPlan(draftId,b.source,b.version,b.ranges),{headers});}
 catch(e){return NextResponse.json({error:e instanceof Error?e.message:'CLIP_PLAN_UNAVAILABLE'},{status:409,headers});}
}