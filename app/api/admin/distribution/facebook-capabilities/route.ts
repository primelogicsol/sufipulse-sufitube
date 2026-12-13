import {NextRequest,NextResponse} from 'next/server';
import {requireAdmin} from '@/server/middleware/authenticate';
import {inspectFacebookCapabilities} from '@/server/services/distribution-facebook-capabilities';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export async function GET(req:NextRequest){
 const auth=await requireAdmin(req);if(auth instanceof NextResponse)return auth;
 return NextResponse.json(await inspectFacebookCapabilities(),{headers:{'Cache-Control':'no-store'}});
}