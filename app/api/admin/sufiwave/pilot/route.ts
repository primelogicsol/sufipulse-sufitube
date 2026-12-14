import {NextRequest,NextResponse} from 'next/server';
import {requireAdmin} from '@/server/middleware/authenticate';
import {loadSufiWavePilot,loadSufiWaveRehearsals} from '@/server/services/sufiwave-studio-pilot';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export async function GET(req:NextRequest){
 const auth=await requireAdmin(req);if(auth instanceof NextResponse)return auth;
 try{return NextResponse.json(req.nextUrl.searchParams.get("catalogue")==="1"?await loadSufiWaveRehearsals():await loadSufiWavePilot(),{headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});}
 catch{return NextResponse.json({error:'Approved pilot source or timeline unavailable'},{status:409,headers:{'Cache-Control':'private, no-store'}});}
}
