import {NextRequest,NextResponse} from 'next/server';
import {requireAdmin} from '@/server/middleware/authenticate';
import {inspectInstitutionalRecommendations} from '@/server/services/distribution-institutional';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export async function GET(req:NextRequest){
 const auth=await requireAdmin(req);if(auth instanceof NextResponse)return auth;
 const headers={'Cache-Control':'no-store'};
 try{return NextResponse.json(inspectInstitutionalRecommendations(req.nextUrl.searchParams.get('releaseId')||''),{headers});}
 catch{return NextResponse.json({error:'INSTITUTIONAL_RECOMMENDATIONS_UNAVAILABLE'},{status:404,headers});}
}