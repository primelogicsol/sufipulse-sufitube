import { NextResponse } from 'next/server';
import { getPublicOfficialChannelsDirectory } from '@/lib/official-channels-registry';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const directory = getPublicOfficialChannelsDirectory();
    return NextResponse.json({
      ownedRadioBanner: directory.ownedRadioBanner,
      channels: directory.platforms,
    });
  } catch (error: unknown) {
    console.error('[API/PUBLIC/OFFICIAL-CHANNELS] Error:', error);
    return NextResponse.json({ error: 'Failed to load official channels' }, { status: 500 });
  }
}
