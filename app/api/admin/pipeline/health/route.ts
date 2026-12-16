import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/server/middleware/authenticate';
import {
  buildStudioOperationalHealthReport,
  executeStudioHealthCenterAction,
  type StudioHealthCenterActionId,
} from '@/server/services/studio-health-center';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  const force = request.nextUrl.searchParams.get('fresh') === '1';
  const report = await buildStudioOperationalHealthReport({
    forceFreshBinaryChecks: force,
  });
  return NextResponse.json(report, {
    headers: { 'Cache-Control': 'no-store' },
  });
}

export async function POST(request: NextRequest) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  const body = await request.json().catch(() => ({}));
  const actionId = String(
    body?.actionId || 'run_full_health_verification'
  ) as StudioHealthCenterActionId;

  const allowed: StudioHealthCenterActionId[] = [
    'run_full_health_verification',
    'reclaim_all_dead_locks',
    'purge_temp_previews',
    'rebuild_missing_local_masters',
    'snapshot_all_working_configs',
  ];
  if (!allowed.includes(actionId)) {
    return NextResponse.json({ error: 'Unsupported Health Center action.' }, { status: 400 });
  }

  const res = await executeStudioHealthCenterAction(actionId);
  return NextResponse.json({ success: true, ...res }, {
    headers: { 'Cache-Control': 'no-store' },
  });
}
