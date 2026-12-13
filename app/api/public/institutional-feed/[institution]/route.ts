import {NextResponse} from 'next/server';
import {INSTITUTIONS,isInstitution} from '@/lib/distribution-institutional';
import {publicInstitutionalFeed} from '@/server/services/distribution-institutional';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export async function GET(req:Request,{params}:{params:Promise<{institution:string}>}){
 const {institution}=await params;
 const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
 if(!isInstitution(institution))return NextResponse.json({error:'UNKNOWN_INSTITUTION'},{status:404,headers});
 try{
  const page=Number(new URL(req.url).searchParams.get('page')||'1');
  if(!Number.isSafeInteger(page)||page<1||page>1000)return NextResponse.json({error:'INVALID_PAGE'},{status:400,headers});
  const items=publicInstitutionalFeed(institution),size=50;
  return NextResponse.json({version:1,institution,origin:INSTITUTIONS[institution].origin,total:items.length,page,pageSize:size,items:items.slice((page-1)*size,page*size),nextPage:page*size<items.length?page+1:null},{headers});
 }catch{return NextResponse.json({error:'INSTITUTIONAL_FEED_UNAVAILABLE'},{status:503,headers});}
}