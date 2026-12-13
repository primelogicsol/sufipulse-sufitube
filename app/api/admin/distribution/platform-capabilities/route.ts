import {NextRequest,NextResponse} from 'next/server';
import {requireAdmin} from '@/server/middleware/authenticate';
import {distributionPlatformCapabilities} from '@/server/services/distribution-platform-capabilities';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export async function GET(req:NextRequest){
 const auth=await requireAdmin(req);if(auth instanceof NextResponse)return auth;
 return NextResponse.json({platforms:distributionPlatformCapabilities()},{headers:{'Cache-Control':'no-store'}});
}