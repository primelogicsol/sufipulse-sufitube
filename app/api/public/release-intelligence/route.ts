import {NextResponse} from 'next/server';
import {readReleaseIntelligence} from '@/server/services/unified-release-intelligence';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export async function GET(){
 try{return NextResponse.json(await readReleaseIntelligence(),{headers:{'Cache-Control':'public, max-age=60'}});}
 catch{return NextResponse.json({error:'RELEASE_INTELLIGENCE_UNAVAILABLE'},{status:503,headers:{'Cache-Control':'no-store'}});}
}