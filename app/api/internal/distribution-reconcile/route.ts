import { NextRequest,NextResponse } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { reconcileWebsiteReleases } from '@/server/services/distribution-website-publisher';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function POST(request:NextRequest){
 const expected=process.env.SUFIPULSE_DISTRIBUTION_WORKER_TOKEN||'';
 const supplied=request.headers.get('authorization')||'';
 const a=Buffer.from('Bearer '+expected),b=Buffer.from(supplied);
 if(expected.length<32||a.length!==b.length||!timingSafeEqual(a,b))return NextResponse.json({ok:false,code:'UNAUTHORIZED'},{status:401});
 const apply=request.nextUrl.searchParams.get('apply')==='true';
 const result=await reconcileWebsiteReleases(apply);
 return NextResponse.json(result,{status:result.ok?200:409,headers:{'Cache-Control':'no-store'}});
}