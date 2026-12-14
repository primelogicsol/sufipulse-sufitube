import { NextResponse } from 'next/server';
import { getPortalVisitorTotal } from '@/server/services/portal-visitors';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export async function GET() {
  try {
    return NextResponse.json({ total: getPortalVisitorTotal() }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'Counter unavailable' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
