import {NextRequest,NextResponse} from 'next/server';
import {requireAdmin} from '@/server/middleware/authenticate';
import {coordinatorStatus} from '@/server/services/distribution-coordinator';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(req:NextRequest){
 const auth=await requireAdmin(req);if(auth instanceof NextResponse)return auth;
 const headers={'Cache-Control':'no-store'};
 try{return NextResponse.json(await coordinatorStatus(),{headers});}
 catch{return NextResponse.json({error:'COORDINATOR_STATUS_UNAVAILABLE'},{status:409,headers});}
}