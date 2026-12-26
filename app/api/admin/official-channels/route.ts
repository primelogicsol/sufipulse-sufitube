import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/server/middleware/authenticate';
import {
  DISTRIBUTION_RELATIONSHIP_STATES,
  OFFICIAL_CHANNEL_CATEGORIES,
  OFFICIAL_CHANNEL_ICON_KEYS,
  OFFICIAL_CHANNEL_STATUSES,
} from '@/lib/official-channels-types';
import {
  deleteCustomOfficialChannelByAdmin,
  getReconciledOfficialChannels,
  updateOfficialChannelByAdmin,
} from '@/lib/official-channels-registry';

export const dynamic = 'force-dynamic';

const metadataItemSchema = z.object({
  label: z.string().min(1).max(80),
  value: z.string().min(1).max(160),
});

const channelPatchSchema = z.object({
  id: z.string().min(2).max(80),
  name: z.string().min(1).max(160).optional(),
  category: z.enum(OFFICIAL_CHANNEL_CATEGORIES).optional(),
  isDistributionDestination: z.boolean().optional(),
  iconKey: z.enum(OFFICIAL_CHANNEL_ICON_KEYS).optional(),
  status: z.enum(OFFICIAL_CHANNEL_STATUSES).optional(),
  description: z.string().min(1).max(1000).optional(),
  purpose: z.string().min(1).max(1000).optional(),
  primaryArtist: z.string().max(200).nullable().optional(),
  recordLabel: z.string().max(200).nullable().optional(),
  territories: z.string().max(200).nullable().optional(),
  metadata: z.array(metadataItemSchema).min(1).max(6).optional(),
  url: z.string().max(500).nullable().optional(),
  urlVerified: z.boolean().optional(),
  externalId: z.string().max(200).nullable().optional(),
  associatedAppleMusicArtistId: z.string().max(200).nullable().optional(),
  evidenceSource: z.string().max(300).nullable().optional(),
  lastVerifiedAt: z.string().max(64).nullable().optional(),
  distributionRelationship: z.enum(DISTRIBUTION_RELATIONSHIP_STATES).optional(),
  distributorPartner: z.string().max(120).nullable().optional(),
  analyticsReference: z.string().max(300).nullable().optional(),
  buttonText: z.string().min(1).max(80).optional(),
  inactiveButtonText: z.string().max(80).nullable().optional(),
  isVisible: z.boolean().optional(),
  sortOrder: z.number().int().min(1).max(9999).optional(),
  cmsPlatformKey: z.string().max(80).nullable().optional(),
  strategicRegionOrRole: z.string().max(200).nullable().optional(),
});

export async function GET(request: NextRequest) {
  const authResult = await requireAdmin(request);
  if (authResult instanceof NextResponse) return authResult;

  try {
    const channels = getReconciledOfficialChannels();
    return NextResponse.json({ channels });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to read channels';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  const authResult = await requireAdmin(request);
  if (authResult instanceof NextResponse) return authResult;

  try {
    const body = await request.json();
    const parsed = channelPatchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Validation failed', details: parsed.error.format() },
        { status: 400 }
      );
    }

    const updated = updateOfficialChannelByAdmin(parsed.data, authResult.email || 'admin');
    const channels = getReconciledOfficialChannels();
    return NextResponse.json({ channel: updated, channels });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to update channel';
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function DELETE(request: NextRequest) {
  const authResult = await requireAdmin(request);
  if (authResult instanceof NextResponse) return authResult;

  try {
    const id = request.nextUrl.searchParams.get('id') || '';
    deleteCustomOfficialChannelByAdmin(id);
    const channels = getReconciledOfficialChannels();
    return NextResponse.json({ deletedId: id, channels });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to delete channel';
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
