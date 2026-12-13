import {NextRequest,NextResponse} from 'next/server';
import {requireAdmin} from '@/server/middleware/authenticate';
import {prepareDistributionArtwork} from '@/server/services/distribution-artwork-service';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export async function POST(req:NextRequest,{params}:{params:Promise<{draftId:string}>}){
 const auth=await requireAdmin(req);if(auth instanceof NextResponse)return auth;
 const headers={'Cache-Control':'no-store'};
 try{const {draftId}=await params;const result=await prepareDistributionArtwork(draftId);return NextResponse.json({receipt:result.receipt,cached:result.cached},{headers});}
 catch(e){const message=e instanceof Error?e.message:'ARTWORK_FAILED';return NextResponse.json({error:/^[A-Z_]+$/.test(message)?message:'ARTWORK_FAILED'},{status:409,headers});}
}