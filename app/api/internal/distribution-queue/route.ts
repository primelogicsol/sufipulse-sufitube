import {NextRequest,NextResponse} from 'next/server';
import {timingSafeEqual} from 'node:crypto';
import {reconcileDistributionQueue} from '@/server/services/distribution-queue-worker';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function POST(req:NextRequest){
 const token=process.env.SUFIPULSE_DISTRIBUTION_WORKER_TOKEN||'';
 const a=Buffer.from('Bearer '+token),b=Buffer.from(req.headers.get('authorization')||'');
 if(token.length<32||a.length!==b.length||!timingSafeEqual(a,b))return NextResponse.json({ok:false,code:'UNAUTHORIZED'},{status:401});
 try{const result=await reconcileDistributionQueue(req.nextUrl.searchParams.get('apply')==='true');return NextResponse.json(result,{status:result.ok?200:409,headers:{'Cache-Control':'no-store'}});}
 catch{return NextResponse.json({ok:false,code:'QUEUE_RECOVERY_REQUIRED'},{status:409,headers:{'Cache-Control':'no-store'}});}
}