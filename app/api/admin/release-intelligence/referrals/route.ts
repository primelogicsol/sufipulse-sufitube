import {NextRequest,NextResponse} from 'next/server';
import {requireAdmin} from '@/server/middleware/authenticate';
import {readReleaseReferrals} from '@/server/services/release-intelligence-referrals';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(req:NextRequest){
 const auth=await requireAdmin(req);if(auth instanceof NextResponse)return auth;
 try{return NextResponse.json(await readReleaseReferrals(req.nextUrl.searchParams.get('videoId')||''),{headers:{'Cache-Control':'no-store'}});}
 catch{return NextResponse.json({error:'REFERRAL_DATA_UNAVAILABLE'},{status:503,headers:{'Cache-Control':'no-store'}});}
}