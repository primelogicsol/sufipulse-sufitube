import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/server/db/pool';
import {getAuthUser,checkIsAdmin} from '@/server/middleware/authenticate';
import {getPublishedWaveSource} from '@/server/home-wave';
import { crawlerRegistry } from '@/lib/crawler-registry';
import { applyRateLimit, rateLimiters } from '@/server/middleware/rate-limit';

export const dynamic = 'force-dynamic';
export async function POST(request: NextRequest) {
  const reply = (body: object, status = 200) => NextResponse.json(body,{status,headers:{'Cache-Control':'no-store'}});
  if (request.headers.get('sec-fetch-site') === 'cross-site') return reply({error:'Forbidden'},403);
  if (request.headers.get('sec-gpc')==='1' || request.headers.get('dnt')==='1' || crawlerRegistry.isBot(request.headers.get('user-agent')||'')) return reply({recorded:false});
  const limited = await applyRateLimit(request,rateLimiters.standard);
  if(limited) return limited;
  try {
    if(checkIsAdmin(await getAuthUser(request)))return reply({recorded:false});
    const raw = await request.text();
    if(raw.length>2048) return reply({error:'Invalid request'},400);
    const body = JSON.parse(raw);
    const {id,slug,event} = body;
    if(typeof id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)||
       typeof slug!=='string'||slug.length>200||!['share_copy','share_native','shared_link_visit'].includes(event)) return reply({error:'Invalid event'},400);
    const source=await getPublishedWaveSource(slug);if(!source||!source.record.sharingRequested)return reply({error:'Not found'},404);
    const release=source.release;
    const result=await db.query('INSERT INTO sufiwave_distribution_events(id,release_id,event_type) VALUES($1,$2,$3) ON CONFLICT(id) DO NOTHING',[id,release.id,event]);
    return reply({recorded:result.rowCount===1});
  } catch {return reply({recorded:false},503);}
}
