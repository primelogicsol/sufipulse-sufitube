import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/server/middleware/authenticate';
import { readAtmosphere, protectedVersions, prepareAtmosphere, saveAtmosphere } from '@/server/services/atmosphere';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(req: NextRequest) {
  const auth=await requireAdmin(req);if(auth instanceof NextResponse)return auth;
  return NextResponse.json({settings:readAtmosphere(),versions:protectedVersions()});
}
export async function POST(req: NextRequest) {
  const auth=await requireAdmin(req);if(auth instanceof NextResponse)return auth;
  try{
    const b=await req.json(), old=readAtmosphere();
    if(typeof b.enabled!=='boolean'||typeof b.rightsConfirmed!=='boolean'||!Number.isInteger(b.volume)||b.volume<0||b.volume>100||!protectedVersions().includes(b.sourceVersion))return NextResponse.json({error:'Invalid settings'},{status:400});
    if((b.sourceVersion!==old.sourceVersion||b.enabled!==old.enabled||b.rightsConfirmed!==old.rightsConfirmed)&&b.confirm!==true)return NextResponse.json({error:'Explicit confirmation required'},{status:409});
    if(b.enabled) await prepareAtmosphere(b.sourceVersion);
    const settings={enabled:b.enabled,rightsConfirmed:b.rightsConfirmed,sourceVersion:b.sourceVersion,volume:b.volume};
    saveAtmosphere(settings);
    return NextResponse.json({settings});
  }catch{return NextResponse.json({error:'Unable to prepare or save soundtrack. Previous settings retained.'},{status:422});}
}
