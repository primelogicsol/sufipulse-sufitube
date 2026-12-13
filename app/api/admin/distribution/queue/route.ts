import {NextRequest,NextResponse} from 'next/server';
import {requireAdmin} from '@/server/middleware/authenticate';
import {distributionQueueSnapshot} from '@/server/services/distribution-queue-worker';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(req:NextRequest){
 const auth=await requireAdmin(req);if(auth instanceof NextResponse)return auth;
 try{return NextResponse.json(distributionQueueSnapshot(),{headers:{'Cache-Control':'no-store'}});}
 catch{return NextResponse.json({error:'QUEUE_STATUS_UNAVAILABLE'},{status:409,headers:{'Cache-Control':'no-store'}});}
}