import { NextRequest, NextResponse } from 'next/server';
import { kashmirPartnerStore } from '@/server/services/kashmir-partner-store';
import { generatePartnerCampaignKit } from '@/server/services/kashmir-campaign-generator';
import { rateLimiters, applyRateLimit } from '@/server/middleware/rate-limit';
import type { KashmirPartner } from '@/server/types/kashmir-reach';

/**
 * Public Kashmir Partner Network portal endpoint.
 *
 * Partners are not SufiPulse user accounts, so the portal must not call /api/admin/* routes
 * (those require an admin session and always rejected real partners). Access is granted by the
 * partner's assigned code (exact match only — never a name search, never a list of partners),
 * and only the fields the partner dashboard displays are returned. Contact details, verification
 * notes and other partners' records are never exposed.
 */

const RELEASE_SLUGS = new Set(['footprints-behind', 'how-long-will-you-remain-silent']);
const CHANNELS = new Set(['instagram', 'facebook', 'whatsapp', 'telegram', 'youtube', 'community_network']);

function resolvePartner(rawCode: unknown): KashmirPartner | undefined {
  const code = typeof rawCode === 'string' ? rawCode.trim() : '';
  if (!code || code.length > 120) return undefined;
  return kashmirPartnerStore.getByTrackingCode(code) || kashmirPartnerStore.getById(code);
}

function publicView(p: KashmirPartner) {
  return {
    id: p.id,
    name: p.name,
    trackingCode: p.trackingCode,
    locationDetails: p.locationDetails,
    district: p.district,
    pillar: p.pillar,
    estimatedCommunityReach: p.estimatedCommunityReach,
    verificationStatus: p.verificationStatus,
    metrics: {
      totalReferralClicks: p.metrics?.totalReferralClicks || 0,
      engagedListens: p.metrics?.engagedListens || 0,
      completedListens: p.metrics?.completedListens || 0,
      campaignsReceived: p.metrics?.campaignsReceived || 0,
      campaignsAccepted: p.metrics?.campaignsAccepted || 0,
    },
  };
}

const notRecognized = () =>
  NextResponse.json(
    { success: false, error: 'Partner identifier not recognized. Please check your assigned tracking code or contact SufiPulse admin.' },
    { status: 404 }
  );

export async function POST(req: NextRequest) {
  const limited = await applyRateLimit(req, rateLimiters.strict);
  if (limited) return limited;

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ success: false, error: 'Invalid JSON' }, { status: 400 });
  }

  const partner = resolvePartner(body?.code);
  if (!partner) return notRecognized();

  try {
    switch (body?.action) {
      case 'login':
        return NextResponse.json({ success: true, partner: publicView(partner) });

      case 'kit': {
        const releaseSlug = String(body?.releaseSlug || '');
        if (!RELEASE_SLUGS.has(releaseSlug)) {
          return NextResponse.json({ success: false, error: 'Unknown release' }, { status: 400 });
        }
        return NextResponse.json({ success: true, kit: generatePartnerCampaignKit(partner, releaseSlug) });
      }

      case 'report': {
        const releaseSlug = String(body?.releaseSlug || '');
        const channel = String(body?.channel || 'community_network');
        const publishedUrl = String(body?.publishedUrl || '').trim();
        if (!RELEASE_SLUGS.has(releaseSlug)) {
          return NextResponse.json({ success: false, error: 'Unknown release' }, { status: 400 });
        }
        let parsed: URL | null = null;
        try { parsed = new URL(publishedUrl); } catch {}
        if (!parsed || !/^https?:$/.test(parsed.protocol) || publishedUrl.length > 500) {
          return NextResponse.json({ success: false, error: 'Please enter a valid link (https://...)' }, { status: 400 });
        }
        const ok = kashmirPartnerStore.recordPublication(partner.id, {
          releaseSlug,
          channel: (CHANNELS.has(channel) ? channel : 'community_network') as any,
          publishedUrl,
        });
        if (!ok) return notRecognized();
        return NextResponse.json({ success: true, message: 'Publication URL recorded' });
      }

      default:
        return NextResponse.json({ success: false, error: 'Invalid action. Use: login | kit | report' }, { status: 400 });
    }
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || 'Partner request failed' }, { status: 500 });
  }
}
