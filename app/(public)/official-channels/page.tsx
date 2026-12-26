import { getPublicOfficialChannelsDirectory } from '@/lib/official-channels-registry';
import OfficialChannelsClient from './OfficialChannelsClient';

export const dynamic = 'force-dynamic';

export default function OfficialChannelsPage() {
    const directory = getPublicOfficialChannelsDirectory();
    return (
        <OfficialChannelsClient
            ownedRadioBanner={directory.ownedRadioBanner}
            platforms={directory.platforms}
        />
    );
}
