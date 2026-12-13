import {NextRequest,NextResponse} from 'next/server';
import {timingSafeEqual} from 'node:crypto';
import {refreshReleaseIntelligence} from '@/server/services/unified-release-intelligence';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export async function POST(req:NextRequest){
 const token=process.env.SUFIPULSE_DISTRIBUTION_WORKER_TOKEN||'';
 const a=Buffer.from('Bearer '+token),b=Buffer.from(req.headers.get('authorization')||'');
 if(token.length<32||a.length!==b.length||!timingSafeEqual(a,b))return NextResponse.json({error:'UNAUTHORIZED'},{status:401});
 try{return NextResponse.json(await refreshReleaseIntelligence(req.nextUrl.searchParams.get('apply')==='true'),{headers:{'Cache-Control':'no-store'}});}
 catch{return NextResponse.json({error:'ANALYTICS_REFRESH_BLOCKED'},{status:409,headers:{'Cache-Control':'no-store'}});}
}