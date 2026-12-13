import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/server/middleware/authenticate';
import { verifyDistributionPublication } from '@/server/services/distribution-publication-verifier';
import {verifyPublicWebsiteRelease} from '@/server/services/distribution-website-verifier';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export async function GET(request: NextRequest, { params }: { params: Promise<{ releaseId: string }> }) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;
  const { releaseId } = await params;
  const result = await verifyDistributionPublication(releaseId);
  const website=result.ready&&result.websitePublished?await verifyPublicWebsiteRelease(releaseId,result):{ready:false,code:'WEBSITE_PUBLICATION_REQUIRED'};
  return NextResponse.json({...result,website}, { headers: { 'Cache-Control': 'no-store' } });
}