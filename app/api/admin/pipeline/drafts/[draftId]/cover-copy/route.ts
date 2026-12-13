import {NextRequest,NextResponse} from 'next/server';
import {requireAdmin} from '@/server/middleware/authenticate';
import {getCoverMetadata,saveCoverMetadata} from '@/server/services/distribution-cover-metadata';
export const dynamic='force-dynamic';
export const runtime='nodejs';
const headers={'Cache-Control':'no-store'};
const failure=(e:unknown)=>{const msg=e instanceof Error?e.message:'COVER_COPY_FAILED';return NextResponse.json({error:/^[A-Z_]+$/.test(msg)?msg:'COVER_COPY_FAILED'},{status:409,headers});};
export async function GET(req:NextRequest,{params}:{params:Promise<{draftId:string}>}){
 const auth=await requireAdmin(req);if(auth instanceof NextResponse)return auth;
 try{return NextResponse.json(getCoverMetadata((await params).draftId),{headers});}catch(e){return failure(e);}
}
export async function POST(req:NextRequest,{params}:{params:Promise<{draftId:string}>}){
 const auth=await requireAdmin(req);if(auth instanceof NextResponse)return auth;
 try{const b=await req.json();if(b.confirmExactCoverCopy!==true||typeof b.version!=='string')throw new Error('COVER_COPY_CONFIRMATION_REQUIRED');return NextResponse.json(saveCoverMetadata((await params).draftId,b.copy,b.version),{headers});}catch(e){return failure(e);}
}