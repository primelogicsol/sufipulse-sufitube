import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/server/middleware/authenticate';
import { getWaveAnalytics } from '@/server/services/sufiwave-listening-intelligence';

export const dynamic = 'force-dynamic';
export async function GET(request: NextRequest) {
  const user = await requireAdmin(request);
  if (user instanceof NextResponse) return user;
  const roles = [user.role, ...(user.assigned_roles || [])].map(role=>String(role).toLowerCase());
  if (!roles.some(role=>['admin','administrator','super_admin'].includes(role))) return NextResponse.json({error:'Forbidden'},{status:403});
  const report = await getWaveAnalytics(true);
  return NextResponse.json(report, { status:report.status==='unavailable'?503:200, headers:{'Cache-Control':'no-store'} });
}
