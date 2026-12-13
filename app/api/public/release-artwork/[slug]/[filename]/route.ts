import {NextResponse} from 'next/server';
import {getReleaseReadStore} from '@/server/storage/release-read-backend';
import {toCanonicalCMSRelease} from '@/server/storage/release-dto';
import {SAFE_SLUG} from '@/lib/distribution-website-proof';
import {readPublishedArtwork} from '@/server/services/distribution-website-artwork';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(_req:Request,{params}:{params:Promise<{slug:string;filename:string}>}){
 const {slug,filename}=await params;
 const missing=()=>new NextResponse(null,{status:404,headers:{'Cache-Control':'no-store'}});
 if(!SAFE_SLUG.test(slug)||!/^[a-f0-9]{64}\.(jpg|png|webp)$/.test(filename))return missing();
 try{
  const raw=await getReleaseReadStore().getBySlug(slug);if(!raw)return missing();
  const a=readPublishedArtwork(toCanonicalCMSRelease(raw),slug,filename);if(!a)return missing();
  return new NextResponse(new Uint8Array(a.bytes),{headers:{'Content-Type':a.contentType,'X-Content-Type-Options':'nosniff','Cache-Control':'public, max-age=0, must-revalidate','ETag':'"'+a.sha256+'"'}});
 }catch{return missing();}
}