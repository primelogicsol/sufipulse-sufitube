import { NextResponse } from 'next/server';
import { getWaveAnalytics, publicWaveAnalytics } from '@/server/services/sufiwave-listening-intelligence';

export const dynamic = 'force-dynamic';
export async function GET() {
  const report = publicWaveAnalytics(await getWaveAnalytics());
  return NextResponse.json(report, { status:report.status==='unavailable'?503:200, headers:{'Cache-Control':'no-store'} });
}
