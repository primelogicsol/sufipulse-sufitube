import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './server-data-dir';
import { cmsServerStorage } from './cms-storage-server';
import { YOUTUBE_CANONICAL_PUBLIC_URL, YOUTUBE_CHANNEL_ID } from './youtube-identity';
import {
  DISTRIBUTION_RELATIONSHIP_STATES,
  OFFICIAL_CHANNEL_CATEGORIES,
  OFFICIAL_CHANNEL_ICON_KEYS,
  OFFICIAL_CHANNEL_STATUSES,
  buildRecordingDistributionMetadata,
  canActivatePublicChannelLink,
  getStatusBadgeTone,
  isRecordingDistributionCategory,
  isValidHttpsPublicUrl,
  isValidPublicDestinationUrl,
  normalizeLegacyCategory,
  requiresVerifiedLiveDestinationGate,
  resolveInactiveButtonLabel,
  type DistributionRelationshipState,
  type OfficialChannelCategory,
  type OfficialChannelIconKey,
  type OfficialChannelMetadataItem,
  type OfficialChannelRecord,
  type OfficialChannelStatus,
  type PublicOfficialChannelCard,
} from './official-channels-types';

const OFFICIAL_CHANNELS_FILE = path.join(DATA_DIR, 'official-channels.json');
const REGISTRY_SCHEMA_VERSION = 6;

interface PersistedOfficialChannelsPayload {
  version: number;
  channels: OfficialChannelRecord[];
}

interface CatalogDestinationSeed {
  id: string;
  name: string;
  category:
    | 'streaming_service'
    | 'regional_music_service'
    | 'music_recognition'
    | 'short_form_creative';
  iconKey: OfficialChannelIconKey;
  cmsPlatformKey: string;
  sortOrder: number;
  buttonText: string;
  territories: string;
  strategicRegionOrRole: string;
  description: string;
  purpose: string;
  evidenceSource: string;
  analyticsReference: string | null;
  isVisibleByDefault?: boolean;
  defaultStatus?: OfficialChannelStatus;
  defaultRelationship?: DistributionRelationshipState;
}

const SOUNDON_DESTINATION_CATALOG: CatalogDestinationSeed[] = [
  // ── Confirmed Selected SufiPulse USA SoundOn Destinations ──────────────────
  {
    id: 'spotify',
    name: 'Spotify',
    category: 'streaming_service',
    iconKey: 'music2',
    cmsPlatformKey: 'spotify',
    sortOrder: 30,
    buttonText: 'Open Spotify',
    territories: 'Worldwide',
    strategicRegionOrRole: 'International audio streaming',
    description:
      'Authorized international audio streaming endpoint for official SufiPulse USA studio recordings delivered via SoundOn.',
    purpose:
      'Global on-demand audio streaming, catalog indexing, and verified listener access across international territories.',
    evidenceSource: 'Approved SoundOn Distribution Selection + SufiPulse CMS Release Registry',
    analyticsReference: 'Spotify for Artists (pending first live release & artist profile claim)',
    isVisibleByDefault: true,
    defaultStatus: 'Distribution Destination',
    defaultRelationship: 'selected_for_distribution',
  },
  {
    id: 'apple_music',
    name: 'Apple Music',
    category: 'streaming_service',
    iconKey: 'music',
    cmsPlatformKey: 'apple_music',
    sortOrder: 40,
    buttonText: 'Open Apple Music',
    territories: 'Worldwide',
    strategicRegionOrRole: 'Apple ecosystem lossless & catalog streaming',
    description:
      'Authorized digital audio streaming destination for official SufiPulse USA master recordings across the Apple ecosystem.',
    purpose:
      'High-fidelity catalog streaming, lossless audio delivery, and structured listener access for Apple Music audiences worldwide.',
    evidenceSource: 'Approved SoundOn Distribution Selection + SufiPulse CMS Release Registry',
    analyticsReference: 'Apple Music for Artists (pending first live release & artist profile claim)',
    isVisibleByDefault: true,
    defaultStatus: 'Distribution Destination',
    defaultRelationship: 'selected_for_distribution',
  },
  {
    id: 'youtube_music',
    name: 'YouTube Music',
    category: 'streaming_service',
    iconKey: 'headphones',
    cmsPlatformKey: 'youtube_music',
    sortOrder: 50,
    buttonText: 'Open YouTube Music',
    territories: 'Worldwide',
    strategicRegionOrRole: 'Global audio catalog streaming',
    description:
      'Dedicated audio streaming destination for official SufiPulse USA sound recordings complementing the SufiTube audiovisual archive.',
    purpose:
      'Structured audio-track streaming, release catalog indexing, and cross-surface music discovery across YouTube Music.',
    evidenceSource: 'Approved SoundOn Distribution Selection + SufiPulse CMS Release Registry',
    analyticsReference: 'YouTube Studio & YouTube Analytics for Artists',
    isVisibleByDefault: true,
    defaultStatus: 'Distribution Destination',
    defaultRelationship: 'selected_for_distribution',
  },
  {
    id: 'amazon_music',
    name: 'Amazon Music',
    category: 'streaming_service',
    iconKey: 'music',
    cmsPlatformKey: 'amazon_music',
    sortOrder: 60,
    buttonText: 'Open Amazon Music',
    territories: 'Worldwide',
    strategicRegionOrRole: 'Global & voice-enabled streaming',
    description:
      'Authorized global streaming and voice-enabled audio destination for official SufiPulse USA studio releases.',
    purpose:
      'Worldwide streaming catalog distribution and structured listener access across Amazon Music web, mobile, and smart-speaker endpoints.',
    evidenceSource: 'Approved SoundOn Distribution Selection + SufiPulse CMS Release Registry',
    analyticsReference: 'Amazon Music for Artists (pending first live release & profile claim)',
    isVisibleByDefault: true,
    defaultStatus: 'Distribution Destination',
    defaultRelationship: 'selected_for_distribution',
  },
  {
    id: 'tiktok_official_sounds',
    name: 'TikTok Sounds',
    category: 'short_form_creative',
    iconKey: 'music2',
    cmsPlatformKey: 'tiktok',
    sortOrder: 70,
    buttonText: 'Open TikTok Sounds',
    territories: 'Worldwide',
    strategicRegionOrRole: 'Short-form official sound library',
    description:
      'Official short-form sound library registration for authenticated SufiPulse USA recordings distributed through SoundOn.',
    purpose:
      'Canonical audio attribution, official artist sound indexing, and governed short-form cultural discovery.',
    evidenceSource: 'Approved SoundOn Distribution Selection + SufiPulse CMS Release Registry',
    analyticsReference: 'SoundOn Short-Form Audio Telemetry',
    isVisibleByDefault: true,
    defaultStatus: 'Distribution Destination',
    defaultRelationship: 'selected_for_distribution',
  },

  // ── Section 2A: Music Recognition & Discovery ──────────────────────────────
  {
    id: 'shazam',
    name: 'Shazam',
    category: 'music_recognition',
    iconKey: 'search',
    cmsPlatformKey: 'shazam',
    sortOrder: 71,
    buttonText: 'View on Shazam',
    territories: 'Worldwide',
    strategicRegionOrRole: 'International music recognition & discovery',
    description:
      'Global acoustic recognition and song identification service enabling listeners to identify official SufiPulse USA recordings and connect with the artist catalog via Apple Music.',
    purpose: 'Audio recognition, artist discovery and music identification',
    evidenceSource: 'SoundOn Official Partner Network & Apple Music Delivery Specification',
    analyticsReference:
      'Apple Music for Artists — Shazam Recognition Analytics (activates upon Apple Music artist profile verification)',
    isVisibleByDefault: true,
    defaultStatus: 'Availability Pending Confirmation',
    defaultRelationship: 'distributor_supported',
  },
  {
    id: 'gracenote',
    name: 'Gracenote',
    category: 'music_recognition',
    iconKey: 'globe',
    cmsPlatformKey: 'gracenote',
    sortOrder: 72,
    buttonText: 'View Metadata Record',
    territories: 'Supported Global Ecosystem',
    strategicRegionOrRole: 'Music metadata & recognition infrastructure',
    description:
      'Global recording identification, structured music metadata registry, and cross-device discovery infrastructure supported within the SoundOn distribution ecosystem.',
    purpose: 'Recording identification, music metadata and discovery infrastructure',
    evidenceSource: 'SoundOn Official Distribution Network Documentation',
    analyticsReference: null,
    isVisibleByDefault: true,
    defaultStatus: 'Availability Pending Confirmation',
    defaultRelationship: 'distributor_supported',
  },

  // ── Section 2B: International Music Streaming ──────────────────────────────
  {
    id: 'deezer',
    name: 'Deezer',
    category: 'streaming_service',
    iconKey: 'music',
    cmsPlatformKey: 'deezer',
    sortOrder: 73,
    buttonText: 'Open Deezer',
    territories: 'Supported International Territories',
    strategicRegionOrRole: 'International streaming & editorial discovery',
    description:
      'International digital music streaming service supported through SoundOn for global catalog access and editorial discovery of SufiPulse USA recordings.',
    purpose: 'International music streaming and discovery',
    evidenceSource: 'SoundOn Official Distribution Network Documentation',
    analyticsReference: 'Deezer for Creators (pending delivery & profile claim)',
    isVisibleByDefault: true,
    defaultStatus: 'Availability Pending Confirmation',
    defaultRelationship: 'distributor_supported',
  },
  {
    id: 'pandora',
    name: 'Pandora',
    category: 'streaming_service',
    iconKey: 'headphones',
    cmsPlatformKey: 'pandora',
    sortOrder: 74,
    buttonText: 'Open Pandora',
    territories: 'United States',
    strategicRegionOrRole: 'United States streaming & personalized radio',
    description:
      'United States digital music streaming and personalized audio discovery platform supported within the SoundOn distribution network.',
    purpose: 'United States music streaming and personalized listening',
    evidenceSource: 'SoundOn Official Distribution Network Documentation',
    analyticsReference: 'Pandora AMP (Artist Marketing Platform — pending catalog delivery)',
    isVisibleByDefault: true,
    defaultStatus: 'Availability Pending Confirmation',
    defaultRelationship: 'distributor_supported',
  },
  {
    id: 'tidal',
    name: 'TIDAL',
    category: 'streaming_service',
    iconKey: 'headphones',
    cmsPlatformKey: 'tidal',
    sortOrder: 75,
    buttonText: 'Open TIDAL',
    territories: 'Supported International Territories',
    strategicRegionOrRole: 'Lossless & high-fidelity international streaming',
    description:
      'High-fidelity digital music streaming service supporting lossless studio-master playback and detailed contributor credit presentation.',
    purpose: 'International high-fidelity music streaming',
    evidenceSource: 'SoundOn Official Distribution Network Documentation',
    analyticsReference: 'TIDAL Artist Home (pending catalog delivery & profile claim)',
    isVisibleByDefault: true,
    defaultStatus: 'Availability Pending Confirmation',
    defaultRelationship: 'distributor_supported',
  },
  {
    id: 'soundcloud',
    name: 'SoundCloud',
    category: 'streaming_service',
    iconKey: 'headphones',
    cmsPlatformKey: 'soundcloud',
    sortOrder: 76,
    buttonText: 'Open SoundCloud',
    territories: 'Worldwide',
    strategicRegionOrRole: 'Independent streaming & creator discovery',
    description:
      'Global online audio streaming and independent music discovery platform supported through SoundOn catalog delivery.',
    purpose: 'Independent music streaming and creator discovery',
    evidenceSource: 'SoundOn Official Distribution Network Documentation',
    analyticsReference: 'SoundCloud for Artists Insights (pending delivery)',
    isVisibleByDefault: true,
    defaultStatus: 'Availability Pending Confirmation',
    defaultRelationship: 'distributor_supported',
  },
  {
    id: 'iheartradio',
    name: 'iHeartRadio',
    category: 'streaming_service',
    iconKey: 'radio',
    cmsPlatformKey: 'iheartradio',
    sortOrder: 77,
    buttonText: 'Open iHeartRadio',
    territories: 'North America & Selected Territories',
    strategicRegionOrRole: 'Digital broadcast & on-demand audio discovery',
    description:
      'Digital broadcast radio and on-demand streaming platform supported within the SoundOn distribution ecosystem.',
    purpose: 'Digital audio distribution and audience discovery',
    evidenceSource: 'SoundOn Official Distribution Network Documentation',
    analyticsReference: null,
    isVisibleByDefault: true,
    defaultStatus: 'Availability Pending Confirmation',
    defaultRelationship: 'distributor_supported',
  },
  {
    id: 'qobuz',
    name: 'Qobuz',
    category: 'streaming_service',
    iconKey: 'headphones',
    cmsPlatformKey: 'qobuz',
    sortOrder: 78,
    buttonText: 'Open Qobuz',
    territories: 'Supported International Territories',
    strategicRegionOrRole: 'Audiophile high-resolution streaming',
    description:
      'High-resolution audiophile streaming and digital music platform preserving uncompressed studio acoustic fidelity.',
    purpose: 'High-resolution audio streaming and music discovery',
    evidenceSource: 'SoundOn Official Distribution Network Documentation',
    analyticsReference: null,
    isVisibleByDefault: true,
    defaultStatus: 'Availability Pending Confirmation',
    defaultRelationship: 'distributor_supported',
  },
  {
    id: 'napster',
    name: 'Napster',
    category: 'streaming_service',
    iconKey: 'music',
    cmsPlatformKey: 'napster',
    sortOrder: 79,
    buttonText: 'Open Napster',
    territories: 'Supported International Territories',
    strategicRegionOrRole: 'International subscription music catalog',
    description:
      'Established international subscription music platform supporting licensed digital catalog streaming across connected devices.',
    purpose: 'International digital music catalog access',
    evidenceSource: 'SoundOn Official Distribution Network Documentation',
    analyticsReference: null,
    isVisibleByDefault: true,
    defaultStatus: 'Availability Pending Confirmation',
    defaultRelationship: 'distributor_supported',
  },
  {
    id: 'audiomack',
    name: 'Audiomack',
    category: 'streaming_service',
    iconKey: 'headphones',
    cmsPlatformKey: 'audiomack',
    sortOrder: 80,
    buttonText: 'Open Audiomack',
    territories: 'Worldwide',
    strategicRegionOrRole: 'Independent artist discovery',
    description:
      'Global artist-forward music streaming and discovery service accessible across international mobile and web audiences.',
    purpose: 'Independent artist streaming and music discovery',
    evidenceSource: 'SoundOn Official Distribution Network Documentation',
    analyticsReference: 'Audiomack Creator Dashboard (pending delivery)',
    isVisibleByDefault: true,
    defaultStatus: 'Availability Pending Confirmation',
    defaultRelationship: 'distributor_supported',
  },

  // ── Section 2C: Regional Music Distribution ────────────────────────────────
  {
    id: 'jiosaavn',
    name: 'JioSaavn',
    category: 'regional_music_service',
    iconKey: 'music',
    cmsPlatformKey: 'jiosaavn',
    sortOrder: 81,
    buttonText: 'Open JioSaavn',
    territories: 'South Asia & Global Diaspora',
    strategicRegionOrRole: 'South Asian audiences (Kashmiri, Urdu & devotional reach)',
    description:
      'Leading South Asian digital music streaming platform connecting Kashmiri, Urdu, and Sufi devotional recordings with regional and diaspora listeners.',
    purpose: 'South Asian music discovery and regional audience access',
    evidenceSource: 'SoundOn Official Distribution Network Documentation',
    analyticsReference: 'JioSaavn ArtistOne (pending delivery & profile claim)',
    isVisibleByDefault: true,
    defaultStatus: 'Availability Pending Confirmation',
    defaultRelationship: 'distributor_supported',
  },
  {
    id: 'anghami',
    name: 'Anghami',
    category: 'regional_music_service',
    iconKey: 'music',
    cmsPlatformKey: 'anghami',
    sortOrder: 82,
    buttonText: 'Open Anghami',
    territories: 'Middle East, North Africa & Global',
    strategicRegionOrRole: 'Middle Eastern & North African audiences',
    description:
      'Premier Middle Eastern and North African digital music platform supporting regional discovery of contemporary and traditional Sufi recordings.',
    purpose: 'Middle Eastern and North African music distribution',
    evidenceSource: 'SoundOn Official Distribution Network Documentation',
    analyticsReference: 'Anghami for Artists (pending delivery & profile claim)',
    isVisibleByDefault: true,
    defaultStatus: 'Availability Pending Confirmation',
    defaultRelationship: 'distributor_supported',
  },
  {
    id: 'boomplay',
    name: 'Boomplay',
    category: 'regional_music_service',
    iconKey: 'music',
    cmsPlatformKey: 'boomplay',
    sortOrder: 83,
    buttonText: 'Open Boomplay',
    territories: 'Africa & International',
    strategicRegionOrRole: 'African & international mobile music audiences',
    description:
      'Pan-African and international music streaming and discovery service supported through SoundOn worldwide distribution.',
    purpose: 'African music streaming and international audience discovery',
    evidenceSource: 'SoundOn Official Distribution Network Documentation',
    analyticsReference: 'Boomplay for Artists (pending delivery & profile claim)',
    isVisibleByDefault: true,
    defaultStatus: 'Availability Pending Confirmation',
    defaultRelationship: 'distributor_supported',
  },

  // ── Section 2D: Short-Form Creative Distribution ───────────────────────────
  {
    id: 'capcut',
    name: 'CapCut',
    category: 'short_form_creative',
    iconKey: 'video',
    cmsPlatformKey: 'capcut',
    sortOrder: 84,
    buttonText: 'Open CapCut Audio',
    territories: 'Worldwide',
    strategicRegionOrRole: 'Short-form audiovisual creation workflows',
    description:
      'Creative audiovisual editing sound library integrated with SoundOn for licensed short-form creator usage and canonical audio attribution.',
    purpose: 'Authorized music usage within short-form audiovisual creation workflows',
    evidenceSource: 'SoundOn Official Distribution Network Documentation',
    analyticsReference: 'SoundOn Commercial Music Library Telemetry',
    isVisibleByDefault: true,
    defaultStatus: 'Availability Pending Confirmation',
    defaultRelationship: 'distributor_supported',
  },

  // ── Additional Documented SoundOn Regional & Ecosystem Partners ────────────
  {
    id: 'meta_audio_library',
    name: 'Meta Audio Library (Instagram & FB Music)',
    category: 'short_form_creative',
    iconKey: 'music2',
    cmsPlatformKey: 'instagram_music',
    sortOrder: 85,
    buttonText: 'View Audio Library',
    territories: 'Worldwide',
    strategicRegionOrRole: 'Reels & Stories licensed audio library',
    description:
      'Licensed social audio catalog delivering official SufiPulse USA recordings to Instagram Reels, Stories, and FB Music features.',
    purpose:
      'Authenticated social music sticker attribution and short-form audiovisual discovery across Meta platforms.',
    evidenceSource: 'SoundOn Official Distribution Network Documentation',
    analyticsReference: null,
    defaultStatus: 'Distributor Supported',
    defaultRelationship: 'distributor_supported',
  },
  {
    id: 'kkbox',
    name: 'KKBOX',
    category: 'regional_music_service',
    iconKey: 'music',
    cmsPlatformKey: 'kkbox',
    sortOrder: 86,
    buttonText: 'Open KKBOX',
    territories: 'East & Southeast Asia',
    strategicRegionOrRole: 'East & Southeast Asian streaming',
    description:
      'East and Southeast Asian digital music streaming platform supported through SoundOn international delivery.',
    purpose: 'Regional Asian catalog distribution, synchronized lyric display, and lossless audio streaming.',
    evidenceSource: 'SoundOn Official Distribution Network Documentation',
    analyticsReference: null,
    defaultStatus: 'Distributor Supported',
    defaultRelationship: 'distributor_supported',
  },
  {
    id: 'joox',
    name: 'JOOX',
    category: 'regional_music_service',
    iconKey: 'music',
    cmsPlatformKey: 'joox',
    sortOrder: 87,
    buttonText: 'Open JOOX',
    territories: 'Southeast Asia & Selected Markets',
    strategicRegionOrRole: 'Asian & emerging-market streaming',
    description:
      'Digital music streaming platform serving Southeast Asian and emerging mobile audiences via SoundOn.',
    purpose: 'Mobile-first regional music streaming and listener discovery across supported Asian territories.',
    evidenceSource: 'SoundOn Official Distribution Network Documentation',
    analyticsReference: null,
    defaultStatus: 'Distributor Supported',
    defaultRelationship: 'distributor_supported',
  },
  {
    id: 'netease_cloud_music',
    name: 'NetEase Cloud Music',
    category: 'regional_music_service',
    iconKey: 'headphones',
    cmsPlatformKey: 'netease_cloud_music',
    sortOrder: 88,
    buttonText: 'Open NetEase Music',
    territories: 'China',
    strategicRegionOrRole: 'East Asian music discovery',
    description:
      'Digital music streaming and listener community platform available within SoundOn international distribution.',
    purpose: 'Licensed digital audio catalog delivery and cross-cultural world-music discovery.',
    evidenceSource: 'SoundOn Official Distribution Network Documentation',
    analyticsReference: null,
    defaultStatus: 'Distributor Supported',
    defaultRelationship: 'distributor_supported',
  },
  {
    id: 'tencent_music',
    name: 'Tencent Music (QQ Music, Kugou & Kuwo)',
    category: 'regional_music_service',
    iconKey: 'music',
    cmsPlatformKey: 'tencent_music',
    sortOrder: 89,
    buttonText: 'Open Tencent Music',
    territories: 'China',
    strategicRegionOrRole: 'East Asian multi-platform network',
    description:
      'Integrated digital music streaming network encompassing QQ Music, Kugou, and Kuwo via SoundOn.',
    purpose: 'Authorized multi-service audio catalog distribution and international recording identification.',
    evidenceSource: 'SoundOn Official Distribution Network Documentation',
    analyticsReference: null,
    defaultStatus: 'Distributor Supported',
    defaultRelationship: 'distributor_supported',
  },
  {
    id: 'line_music',
    name: 'LINE Music',
    category: 'regional_music_service',
    iconKey: 'music',
    cmsPlatformKey: 'line_music',
    sortOrder: 90,
    buttonText: 'Open LINE Music',
    territories: 'Japan',
    strategicRegionOrRole: 'Japanese streaming',
    description:
      'Japanese on-demand digital music streaming service supported through SoundOn worldwide distribution.',
    purpose: 'Licensed audio streaming and catalog presence for listeners in Japan.',
    evidenceSource: 'SoundOn Official Distribution Network Documentation',
    analyticsReference: null,
    defaultStatus: 'Distributor Supported',
    defaultRelationship: 'distributor_supported',
  },
  {
    id: 'awa',
    name: 'AWA',
    category: 'regional_music_service',
    iconKey: 'headphones',
    cmsPlatformKey: 'awa',
    sortOrder: 91,
    buttonText: 'Open AWA',
    territories: 'Japan',
    strategicRegionOrRole: 'Japanese subscription streaming',
    description:
      'Japanese subscription audio streaming and curated playlist platform available through SoundOn.',
    purpose: 'High-quality audio streaming and curated discovery across Japanese digital music audiences.',
    evidenceSource: 'SoundOn Official Distribution Network Documentation',
    analyticsReference: null,
    defaultStatus: 'Distributor Supported',
    defaultRelationship: 'distributor_supported',
  },
  {
    id: 'melon',
    name: 'Melon',
    category: 'regional_music_service',
    iconKey: 'music',
    cmsPlatformKey: 'melon',
    sortOrder: 92,
    buttonText: 'Open Melon',
    territories: 'South Korea',
    strategicRegionOrRole: 'South Korean streaming',
    description:
      'South Korean digital music store and streaming platform supported through SoundOn international delivery.',
    purpose: 'Authorized catalog indexing and on-demand streaming for South Korean listeners.',
    evidenceSource: 'SoundOn Official Distribution Network Documentation',
    analyticsReference: null,
    defaultStatus: 'Distributor Supported',
    defaultRelationship: 'distributor_supported',
  },
  {
    id: 'flo',
    name: 'FLO',
    category: 'regional_music_service',
    iconKey: 'headphones',
    cmsPlatformKey: 'flo',
    sortOrder: 93,
    buttonText: 'Open FLO',
    territories: 'South Korea',
    strategicRegionOrRole: 'South Korean personalized streaming',
    description:
      'South Korean personalized music streaming platform available within the SoundOn distribution network.',
    purpose: 'Licensed audio streaming and recommendation-driven listener discovery in South Korea.',
    evidenceSource: 'SoundOn Official Distribution Network Documentation',
    analyticsReference: null,
    defaultStatus: 'Distributor Supported',
    defaultRelationship: 'distributor_supported',
  },
  {
    id: 'genie',
    name: 'Genie Music',
    category: 'regional_music_service',
    iconKey: 'music',
    cmsPlatformKey: 'genie',
    sortOrder: 94,
    buttonText: 'Open Genie',
    territories: 'South Korea',
    strategicRegionOrRole: 'South Korean audio catalog',
    description:
      'South Korean digital music streaming service supported via SoundOn worldwide distribution.',
    purpose: 'Structured catalog availability and high-fidelity audio streaming in South Korea.',
    evidenceSource: 'SoundOn Official Distribution Network Documentation',
    analyticsReference: null,
    defaultStatus: 'Distributor Supported',
    defaultRelationship: 'distributor_supported',
  },
  {
    id: 'claro_musica',
    name: 'Claro Música',
    category: 'regional_music_service',
    iconKey: 'music',
    cmsPlatformKey: 'claro_musica',
    sortOrder: 95,
    buttonText: 'Open Claro Música',
    territories: 'Latin America',
    strategicRegionOrRole: 'Latin American streaming',
    description:
      'Latin American digital music streaming and download platform supported through SoundOn distribution.',
    purpose: 'Regional catalog streaming and listener reach across Latin American territories.',
    evidenceSource: 'SoundOn Official Distribution Network Documentation',
    analyticsReference: null,
    defaultStatus: 'Distributor Supported',
    defaultRelationship: 'distributor_supported',
  },
  {
    id: 'yandex_music',
    name: 'Yandex Music',
    category: 'regional_music_service',
    iconKey: 'headphones',
    cmsPlatformKey: 'yandex_music',
    sortOrder: 96,
    buttonText: 'Open Yandex Music',
    territories: 'Central Asia & Eastern Europe',
    strategicRegionOrRole: 'Central Asian & Eastern European streaming',
    description:
      'Regional audio streaming and recommendation platform reaching Central Asian and Eastern European listeners.',
    purpose: 'Cross-regional catalog streaming and discovery across Central Asian cultural corridors.',
    evidenceSource: 'SoundOn Official Distribution Network Documentation',
    analyticsReference: null,
    defaultStatus: 'Distributor Supported',
    defaultRelationship: 'distributor_supported',
  },
];

function buildSeedChannels(nowIso: string): OfficialChannelRecord[] {
  const verifiedDate = nowIso.slice(0, 10);

  const ownedAndCore: OfficialChannelRecord[] = [
    {
      id: 'sufi_fm',
      name: 'Sufi FM by SufiPulse USA',
      category: 'owned_institutional',
      placement: 'owned_banner',
      isDistributionDestination: false,
      iconKey: 'radio',
      status: 'Awaiting Broadcast Clearance',
      description:
        'Dedicated digital radio destination for planned continuous programming, authorized music and curated spiritual soundscapes. Public broadcasting has not yet begun.',
      purpose:
        'The planned continuous radio endpoint complements SufiTube video releases and SufiWave on-demand audio, subject to rights review and final broadcast authorization.',
      primaryArtist: 'SufiPulse USA',
      recordLabel: 'SufiPulse USA',
      territories: 'Worldwide',
      metadata: [
        { label: 'Broadcast Identity', value: 'SufiPulse USA' },
        { label: 'Channel Layer', value: 'Owned Digital Radio' },
        { label: 'Broadcast Reach', value: 'Worldwide' },
      ],
      url: '/sufi-fm',
      urlVerified: true,
      externalId: 'sufi-fm',
      associatedAppleMusicArtistId: null,
      evidenceSource: 'SufiPulse Institutional Broadcast Clearance Registry',
      lastVerifiedAt: verifiedDate,
      distributionRelationship: 'owned_or_direct_channel',
      distributorPartner: 'Direct Institutional',
      analyticsReference: 'Sufi FM Internal Playout & Clearance Telemetry',
      buttonText: 'View Sufi FM',
      inactiveButtonText: 'Awaiting Broadcast Clearance',
      isVisible: true,
      sortOrder: 5,
      cmsPlatformKey: null,
      strategicRegionOrRole: 'Owned 24/7 digital radio broadcast layer',
      updatedAt: nowIso,
      updatedBy: 'system',
    },
    {
      id: 'youtube',
      name: 'YouTube',
      category: 'owned_institutional',
      placement: 'directory_grid',
      isDistributionDestination: false,
      iconKey: 'youtube',
      status: 'Verified',
      description: 'Primary video archive and global release channel.',
      purpose: 'Official release publication, legacy archival, and multilingual visual distribution.',
      primaryArtist: 'SufiPulse USA',
      recordLabel: 'SufiPulse USA',
      territories: 'Worldwide',
      metadata: [
        { label: 'Institutional Identity', value: 'SufiPulse USA' },
        { label: 'Channel Role', value: 'Primary Video Archive' },
        { label: 'Audience Reach', value: 'Worldwide' },
      ],
      url: YOUTUBE_CANONICAL_PUBLIC_URL,
      urlVerified: true,
      externalId: YOUTUBE_CHANNEL_ID,
      associatedAppleMusicArtistId: null,
      evidenceSource: 'Canonical YouTube Identity SSOT Registry (@SufiPulseUSA)',
      lastVerifiedAt: verifiedDate,
      distributionRelationship: 'owned_or_direct_channel',
      distributorPartner: 'Direct Institutional',
      analyticsReference: 'YouTube Data API v3 & YouTube Analytics OAuth Integration',
      buttonText: 'Visit Channel',
      inactiveButtonText: 'Confirmation Pending',
      isVisible: true,
      sortOrder: 10,
      cmsPlatformKey: null,
      strategicRegionOrRole: 'Canonical SufiTube audiovisual release channel',
      updatedAt: nowIso,
      updatedBy: 'system',
    },
    {
      id: 'soundon',
      name: 'SoundOn',
      category: 'distributor',
      placement: 'directory_grid',
      isDistributionDestination: false,
      iconKey: 'globe',
      status: 'Approved Distributor Account',
      description:
        'Authorized digital music distribution for official SufiPulse USA recordings across supported international music platforms.',
      purpose:
        'Worldwide audio release coordination, recording identification and distribution to selected digital streaming services.',
      primaryArtist: 'SufiPulse USA',
      recordLabel: 'SufiPulse USA',
      territories: 'Worldwide',
      metadata: buildRecordingDistributionMetadata('SufiPulse USA', 'SufiPulse USA', 'Worldwide'),
      url: null,
      urlVerified: false,
      externalId: null,
      associatedAppleMusicArtistId: null,
      evidenceSource: 'Approved SufiPulse USA SoundOn Distributor Account Record',
      lastVerifiedAt: verifiedDate,
      distributionRelationship: 'approved_distributor',
      distributorPartner: 'SoundOn',
      analyticsReference: 'SoundOn Artist & Royalty Reporting Portal (Administrative)',
      buttonText: 'Authorized Distribution Account',
      inactiveButtonText: 'Authorized Distribution Account',
      isVisible: true,
      sortOrder: 20,
      cmsPlatformKey: null,
      strategicRegionOrRole: 'Approved global digital music distributor',
      updatedAt: nowIso,
      updatedBy: 'system',
    },
  ];

  const soundOnDestinations: OfficialChannelRecord[] = SOUNDON_DESTINATION_CATALOG.map((dest) => {
    const status = dest.defaultStatus || 'Distributor Supported';
    const relationship = dest.defaultRelationship || 'distributor_supported';
    return {
      id: dest.id,
      name: dest.name,
      category: dest.category,
      placement: 'directory_grid',
      isDistributionDestination: true,
      iconKey: dest.iconKey,
      status,
      description: dest.description,
      purpose: dest.purpose,
      primaryArtist: 'SufiPulse USA',
      recordLabel: 'SufiPulse USA',
      territories: dest.territories,
      metadata: buildRecordingDistributionMetadata('SufiPulse USA', 'SufiPulse USA', dest.territories),
      url: null,
      urlVerified: false,
      externalId: null,
      associatedAppleMusicArtistId: null,
      evidenceSource: dest.evidenceSource,
      lastVerifiedAt: relationship === 'selected_for_distribution' ? verifiedDate : null,
      distributionRelationship: relationship,
      distributorPartner: 'SoundOn',
      analyticsReference: dest.analyticsReference,
      buttonText: dest.buttonText,
      inactiveButtonText: resolveInactiveButtonLabel({
        category: dest.category,
        status,
        inactiveButtonText: null,
      }),
      isVisible: dest.isVisibleByDefault === true,
      sortOrder: dest.sortOrder,
      cmsPlatformKey: dest.cmsPlatformKey,
      strategicRegionOrRole: dest.strategicRegionOrRole,
      updatedAt: nowIso,
      updatedBy: 'system',
    };
  });

  const socialAndInstitutional: OfficialChannelRecord[] = [
    {
      id: 'instagram',
      name: 'Instagram',
      category: 'social_platform',
      placement: 'directory_grid',
      isDistributionDestination: false,
      iconKey: 'instagram',
      status: 'Verified',
      description: 'Visual excerpts, release announcements, and structured updates.',
      purpose: 'Visual storytelling and community engagement through strategic content curation.',
      primaryArtist: null,
      recordLabel: null,
      territories: 'Worldwide',
      metadata: [
        { label: 'Institutional Identity', value: 'SufiPulse USA' },
        { label: 'Channel Role', value: 'Visual & Release Updates' },
        { label: 'Audience Reach', value: 'Worldwide' },
      ],
      url: 'https://www.instagram.com/sufipulseusa/',
      urlVerified: true,
      externalId: 'sufipulseusa',
      associatedAppleMusicArtistId: null,
      evidenceSource: 'Direct Institutional Social Account Verification (@sufipulseusa)',
      lastVerifiedAt: verifiedDate,
      distributionRelationship: 'owned_or_direct_channel',
      distributorPartner: 'Direct Institutional',
      analyticsReference: 'Meta Business Suite Insights',
      buttonText: 'View Instagram',
      inactiveButtonText: 'Confirmation Pending',
      isVisible: true,
      sortOrder: 200,
      cmsPlatformKey: null,
      strategicRegionOrRole: 'Official visual excerpts & release announcements',
      updatedAt: nowIso,
      updatedBy: 'system',
    },
    {
      id: 'x',
      name: 'X',
      category: 'social_platform',
      placement: 'directory_grid',
      isDistributionDestination: false,
      iconKey: 'twitter',
      status: 'Pending Confirmation',
      description: 'Institutional communication, public statements, and thought leadership.',
      purpose: 'Real-time updates, governance communications, and interfaith dialogue.',
      primaryArtist: null,
      recordLabel: null,
      territories: 'Worldwide',
      metadata: [
        { label: 'Institutional Identity', value: 'SufiPulse' },
        { label: 'Channel Role', value: 'Public Statements' },
        { label: 'Audience Reach', value: 'Worldwide' },
      ],
      url: 'https://x.com/sufipulse',
      urlVerified: false,
      externalId: '@sufipulse',
      associatedAppleMusicArtistId: null,
      evidenceSource: 'Pending Handle Control Confirmation (@sufipulse)',
      lastVerifiedAt: null,
      distributionRelationship: 'owned_or_direct_channel',
      distributorPartner: 'Direct Institutional',
      analyticsReference: null,
      buttonText: 'Visit X',
      inactiveButtonText: 'Confirmation Pending',
      isVisible: true,
      sortOrder: 210,
      cmsPlatformKey: null,
      strategicRegionOrRole: 'Institutional communications & statements',
      updatedAt: nowIso,
      updatedBy: 'system',
    },
    {
      id: 'facebook_official',
      name: 'FB (Official)',
      category: 'social_platform',
      placement: 'directory_grid',
      isDistributionDestination: false,
      iconKey: 'facebook',
      status: 'Verified',
      description: 'Official SufiPulse USA presence, releases, and announcements.',
      purpose: 'Institutional outreach and official community updates.',
      primaryArtist: null,
      recordLabel: null,
      territories: 'Worldwide',
      metadata: [
        { label: 'Institutional Identity', value: 'SufiPulse USA' },
        { label: 'Channel Role', value: 'Institutional Outreach' },
        { label: 'Audience Reach', value: 'Worldwide' },
      ],
      url: 'https://www.facebook.com/profile.php?id=61591758150138',
      urlVerified: true,
      externalId: '61591758150138',
      associatedAppleMusicArtistId: null,
      evidenceSource: 'Direct Institutional Social Account Verification (ID 61591758150138)',
      lastVerifiedAt: verifiedDate,
      distributionRelationship: 'owned_or_direct_channel',
      distributorPartner: 'Direct Institutional',
      analyticsReference: 'Meta Business Suite Insights',
      buttonText: 'Visit FB',
      inactiveButtonText: 'Confirmation Pending',
      isVisible: true,
      sortOrder: 220,
      cmsPlatformKey: null,
      strategicRegionOrRole: 'Official FB institutional outreach',
      updatedAt: nowIso,
      updatedBy: 'system',
    },
    {
      id: 'facebook_group_video_archive',
      name: 'FB Group (SufiPulse USA Video Archive)',
      category: 'social_platform',
      placement: 'directory_grid',
      isDistributionDestination: false,
      iconKey: 'facebook',
      status: 'Verified',
      description: 'Official SufiPulse USA Video Archive community group.',
      purpose: 'Community communion, video archive access, and spiritual engagement.',
      primaryArtist: null,
      recordLabel: null,
      territories: 'Worldwide',
      metadata: [
        { label: 'Institutional Identity', value: 'SufiPulse USA' },
        { label: 'Channel Role', value: 'Video Archive Community' },
        { label: 'Audience Reach', value: 'Worldwide' },
      ],
      url: 'https://www.facebook.com/groups/1100263345262190',
      urlVerified: true,
      externalId: '1100263345262190',
      associatedAppleMusicArtistId: null,
      evidenceSource: 'Direct Institutional Group Verification (Group ID 1100263345262190)',
      lastVerifiedAt: verifiedDate,
      distributionRelationship: 'owned_or_direct_channel',
      distributorPartner: 'Direct Institutional',
      analyticsReference: null,
      buttonText: 'Join Group',
      inactiveButtonText: 'Confirmation Pending',
      isVisible: true,
      sortOrder: 230,
      cmsPlatformKey: null,
      strategicRegionOrRole: 'Official video archive community group',
      updatedAt: nowIso,
      updatedBy: 'system',
    },
    {
      id: 'facebook_cofounder_zarf_e_noori',
      name: 'FB (Co-Founder - Dr. Zarf-e-Noori)',
      category: 'social_platform',
      placement: 'directory_grid',
      isDistributionDestination: false,
      iconKey: 'facebook',
      status: 'Verified',
      description: 'Dr. Zarf-e-Noori, Co-Founder official presence.',
      purpose: 'Contemplative discourse, thought leadership, and institutional vision.',
      primaryArtist: null,
      recordLabel: null,
      territories: 'Worldwide',
      metadata: [
        { label: 'Profile Identity', value: 'Dr. Zarf-e-Noori' },
        { label: 'Institutional Role', value: 'Co-Founder, SufiPulse' },
        { label: 'Audience Reach', value: 'Worldwide' },
      ],
      url: 'https://www.facebook.com/profile.php?id=61585776993670',
      urlVerified: true,
      externalId: '61585776993670',
      associatedAppleMusicArtistId: null,
      evidenceSource: 'Direct Co-Founder Profile Verification (ID 61585776993670)',
      lastVerifiedAt: verifiedDate,
      distributionRelationship: 'owned_or_direct_channel',
      distributorPartner: 'Direct Institutional',
      analyticsReference: null,
      buttonText: 'View Profile',
      inactiveButtonText: 'Confirmation Pending',
      isVisible: true,
      sortOrder: 240,
      cmsPlatformKey: null,
      strategicRegionOrRole: 'Co-Founder scholarly & contemplative presence',
      updatedAt: nowIso,
      updatedBy: 'system',
    },
  ];

  return [...ownedAndCore, ...soundOnDestinations, ...socialAndInstitutional];
}

/**
 * Inspects confirmed SoundOn globalDistribution records in CMS storage to detect which
 * destinations have been selected for SufiPulse USA distribution (without pulling any
 * song-specific titles, ISRCs, UPCs, or release dates onto the Official Channels page).
 */
function inspectConfirmedSoundOnDestinations(): Map<
  string,
  { status: 'scheduled' | 'verified'; url?: string; isVerified?: boolean }
> {
  const confirmedDestinations = new Map<
    string,
    { status: 'scheduled' | 'verified'; url?: string; isVerified?: boolean }
  >();

  try {
    const releases = cmsServerStorage.getAllReleases();
    for (const r of releases) {
      const gd = r.globalDistribution;
      if (!gd || gd.enabled === false) continue;
      if (String(gd.distributor || '').trim().toLowerCase() !== 'soundon') continue;
      if (!['approved', 'scheduled', 'live'].includes(String(gd.approvalStatus || ''))) continue;

      for (const dest of gd.destinations || []) {
        if (!dest || dest.isVisible === false) continue;
        if (dest.status !== 'scheduled' && dest.status !== 'verified') continue;
        const prev = confirmedDestinations.get(dest.platform);
        if (!prev || dest.status === 'verified') {
          confirmedDestinations.set(dest.platform, {
            status: dest.status,
            url: dest.url,
            isVerified: dest.isVerified === true,
          });
        }
      }
    }
  } catch (err) {
    console.warn('[OFFICIAL-CHANNELS] Could not inspect CMS SoundOn releases:', err);
  }

  return confirmedDestinations;
}

function hasTemporaryCampaignLanguage(text: string | undefined | null): boolean {
  if (!text) return false;
  return /january\s+4,\s*2027|2027-01-04|aakhiri\s+muqaam|scheduled\s+debut:|gxd7g|5064087/i.test(text);
}

function sanitizeMetadataItems(
  items: unknown,
  fallback: OfficialChannelMetadataItem[]
): OfficialChannelMetadataItem[] {
  if (!Array.isArray(items) || items.length === 0) return fallback;
  const cleaned = items
    .filter(
      (i): i is OfficialChannelMetadataItem =>
        Boolean(
          i &&
            typeof i === 'object' &&
            typeof (i as Record<string, unknown>).label === 'string' &&
            typeof (i as Record<string, unknown>).value === 'string'
        )
    )
    .map((i) => ({ label: i.label.trim(), value: i.value.trim() }))
    .filter(
      (i) =>
        i.label.length > 0 &&
        i.value.length > 0 &&
        !/first\s+approved\s+release|scheduled\s+global\s+distribution\s+debut|isrc|upc/i.test(i.label) &&
        !hasTemporaryCampaignLanguage(i.value)
    );
  return cleaned.length > 0 ? cleaned : fallback;
}

function syncCanonicalMetadataForRecord(
  record: OfficialChannelRecord,
  fallbackMetadata: OfficialChannelMetadataItem[]
): OfficialChannelMetadataItem[] {
  if (record.category === 'music_recognition') {
    if (record.id === 'gracenote') {
      return [
        { label: 'Catalog Identity', value: (record.primaryArtist || 'SufiPulse USA').trim() },
        { label: 'Service Role', value: 'Metadata & Identification' },
        { label: 'Coverage', value: (record.territories || 'Supported Global Ecosystem').trim() },
      ];
    }
    return [
      { label: 'Primary Artist', value: (record.primaryArtist || 'SufiPulse USA').trim() },
      { label: 'Service Role', value: 'Audio Recognition & Discovery' },
      { label: 'Territories', value: (record.territories || 'Worldwide').trim() },
    ];
  }

  if (record.category === 'short_form_creative') {
    return [
      { label: 'Primary Artist', value: (record.primaryArtist || 'SufiPulse USA').trim() },
      { label: 'Record Label', value: (record.recordLabel || 'SufiPulse USA').trim() },
      { label: 'Ecosystem Scope', value: (record.territories || 'Worldwide').trim() },
    ];
  }

  if (isRecordingDistributionCategory(record.category)) {
    return buildRecordingDistributionMetadata(
      record.primaryArtist,
      record.recordLabel,
      record.territories
    );
  }
  return sanitizeMetadataItems(record.metadata, fallbackMetadata);
}

function readPersistedRecords(): OfficialChannelRecord[] {
  const nowIso = new Date().toISOString();
  const seeds = buildSeedChannels(nowIso);
  const seedById = new Map(seeds.map((s) => [s.id, s]));

  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    if (!fs.existsSync(OFFICIAL_CHANNELS_FILE)) {
      persistRecords(seeds);
      return seeds;
    }

    const raw = fs.readFileSync(OFFICIAL_CHANNELS_FILE, 'utf8');
    const parsed = JSON.parse(raw || '{}') as Partial<PersistedOfficialChannelsPayload>;
    const list = Array.isArray(parsed.channels) ? parsed.channels : [];
    if (list.length === 0) {
      persistRecords(seeds);
      return seeds;
    }

    const schemaUpgrading = parsed.version !== REGISTRY_SCHEMA_VERSION;
    let dirty = schemaUpgrading;
    const byId = new Map<string, OfficialChannelRecord>();

    for (const item of list) {
      if (!item || typeof item.id !== 'string') continue;
      const seed = seedById.get(item.id);
      const normalizedCategory: OfficialChannelCategory =
        schemaUpgrading && seed
          ? seed.category
          : (OFFICIAL_CHANNEL_CATEGORIES as readonly string[]).includes(item.category)
          ? item.category
          : normalizeLegacyCategory(item.category, item.id);

      const nextName =
        schemaUpgrading && seed && !item.statusLockedByAdmin ? seed.name : item.name;
      const nextButtonText =
        schemaUpgrading && seed && !item.statusLockedByAdmin ? seed.buttonText : item.buttonText;
      let nextDescription = schemaUpgrading && seed && !item.statusLockedByAdmin ? seed.description : item.description;
      let nextPurpose = schemaUpgrading && seed && !item.statusLockedByAdmin ? seed.purpose : item.purpose;
      if (seed && (hasTemporaryCampaignLanguage(nextDescription) || !nextDescription?.trim())) {
        nextDescription = seed.description;
        dirty = true;
      }
      if (seed && (hasTemporaryCampaignLanguage(nextPurpose) || !nextPurpose?.trim())) {
        nextPurpose = seed.purpose;
        dirty = true;
      }

      const primaryArtist =
        item.primaryArtist !== undefined ? item.primaryArtist : seed?.primaryArtist ?? null;
      const recordLabel =
        item.recordLabel !== undefined ? item.recordLabel : seed?.recordLabel ?? null;
      const territories =
        schemaUpgrading && seed && !item.statusLockedByAdmin
          ? seed.territories
          : item.territories !== undefined
          ? item.territories
          : seed?.territories ?? 'Worldwide';

      const distributionRelationship: DistributionRelationshipState =
        (DISTRIBUTION_RELATIONSHIP_STATES as readonly string[]).includes(item.distributionRelationship)
          ? item.distributionRelationship
          : seed?.distributionRelationship || 'distributor_supported';

      const rawStatus = String(item.status || '');
      const normalizedItemStatus: OfficialChannelStatus =
        rawStatus === 'Distribution Scheduled'
          ? 'Distribution Destination'
          : (OFFICIAL_CHANNEL_STATUSES as readonly string[]).includes(rawStatus)
          ? (rawStatus as OfficialChannelStatus)
          : seed?.status || 'Availability Pending Confirmation';

      const upgradedStatus: OfficialChannelStatus =
        schemaUpgrading && seed && !item.statusLockedByAdmin
          ? seed.status
          : normalizedItemStatus;

      const upgradedVisibility =
        schemaUpgrading && seed && !item.visibilityLockedByAdmin
          ? seed.isVisible
          : item.isVisible;

      const upgradedInactiveButtonText =
        schemaUpgrading && seed && !item.statusLockedByAdmin
          ? seed.inactiveButtonText
          : item.inactiveButtonText;

      const mergedRecord: OfficialChannelRecord = {
        ...(seed || ({} as OfficialChannelRecord)),
        ...item,
        name: nextName,
        buttonText: nextButtonText,
        inactiveButtonText: upgradedInactiveButtonText,
        status: upgradedStatus,
        isVisible: upgradedVisibility,
        category: normalizedCategory,
        placement: item.placement || seed?.placement || 'directory_grid',
        isDistributionDestination:
          item.isDistributionDestination !== undefined
            ? item.isDistributionDestination
            : seed?.isDistributionDestination ?? Boolean(item.cmsPlatformKey),
        description: nextDescription,
        purpose: nextPurpose,
        primaryArtist,
        recordLabel,
        territories,
        evidenceSource: item.evidenceSource ?? seed?.evidenceSource ?? null,
        lastVerifiedAt: item.lastVerifiedAt ?? seed?.lastVerifiedAt ?? null,
        distributionRelationship,
        distributorPartner: item.distributorPartner ?? seed?.distributorPartner ?? null,
        analyticsReference: item.analyticsReference ?? seed?.analyticsReference ?? null,
        associatedAppleMusicArtistId:
          item.associatedAppleMusicArtistId ?? seed?.associatedAppleMusicArtistId ?? null,
        sortOrder: schemaUpgrading && seed ? seed.sortOrder : item.sortOrder,
        metadata: [],
      };

      mergedRecord.metadata = syncCanonicalMetadataForRecord(
        mergedRecord,
        seed?.metadata || buildRecordingDistributionMetadata('SufiPulse USA', 'SufiPulse USA', territories)
      );

      byId.set(item.id, mergedRecord);
    }

    for (const seed of seeds) {
      if (!byId.has(seed.id)) {
        byId.set(seed.id, seed);
        dirty = true;
      }
    }

    const yt = byId.get('youtube');
    if (yt && yt.url !== YOUTUBE_CANONICAL_PUBLIC_URL) {
      byId.set('youtube', { ...yt, url: YOUTUBE_CANONICAL_PUBLIC_URL });
      dirty = true;
    }
    const soundon = byId.get('soundon');
    if (soundon && soundon.url !== null) {
      byId.set('soundon', { ...soundon, url: null, urlVerified: false });
      dirty = true;
    }

    const merged = Array.from(byId.values()).sort((a, b) => a.sortOrder - b.sortOrder);
    if (dirty) {
      persistRecords(merged);
    }
    return merged;
  } catch (err) {
    console.error('[OFFICIAL-CHANNELS] Failed reading registry, falling back to seeds:', err);
    return seeds;
  }
}

function persistRecords(channels: OfficialChannelRecord[]): void {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const sorted = [...channels].sort((a, b) => a.sortOrder - b.sortOrder);
    const payload: PersistedOfficialChannelsPayload = {
      version: REGISTRY_SCHEMA_VERSION,
      channels: sorted,
    };
    const serialized = JSON.stringify(payload, null, 2);
    const tmpFile = `${OFFICIAL_CHANNELS_FILE}.tmp`;
    fs.writeFileSync(tmpFile, serialized, 'utf8');
    fs.renameSync(tmpFile, OFFICIAL_CHANNELS_FILE);

    const standaloneDataDir = path.join(process.cwd(), '.next', 'standalone', '.data');
    if (fs.existsSync(standaloneDataDir)) {
      fs.writeFileSync(path.join(standaloneDataDir, 'official-channels.json'), serialized, 'utf8');
    }
  } catch (err) {
    console.error('[OFFICIAL-CHANNELS] Failed writing registry:', err);
  }
}

/**
 * Reconciles persisted channel records with confirmed SoundOn CMS distribution selections
 * and links Shazam's associated Apple Music artist identity when Apple Music's artist ID is verified.
 */
export function getReconciledOfficialChannels(): OfficialChannelRecord[] {
  const seedIds = new Set(buildSeedChannels(new Date().toISOString()).map((s) => s.id));
  const records = readPersistedRecords();
  const confirmedDestinations = inspectConfirmedSoundOnDestinations();
  const appleMusicRecord = records.find((r) => r.id === 'apple_music');
  const verifiedAppleArtistId =
    appleMusicRecord?.externalId &&
    (appleMusicRecord.status === 'Artist Profile Claimed' || appleMusicRecord.status === 'Verified')
      ? appleMusicRecord.externalId
      : null;

  return records
    .map((channel) => {
      const withBuiltInFlag: OfficialChannelRecord = {
        ...channel,
        isBuiltInChannel: seedIds.has(channel.id),
      };

      if (withBuiltInFlag.category === 'distributor') {
        return {
          ...withBuiltInFlag,
          url: null,
          urlVerified: false,
        };
      }

      let working = withBuiltInFlag;

      // Support Shazam <-> Apple Music artist identity linkage when verified
      if (working.id === 'shazam' && !working.associatedAppleMusicArtistId && verifiedAppleArtistId) {
        working = {
          ...working,
          associatedAppleMusicArtistId: verifiedAppleArtistId,
        };
      }

      if (requiresVerifiedLiveDestinationGate(working) && working.cmsPlatformKey) {
        const confirmed = confirmedDestinations.get(working.cmsPlatformKey);
        if (confirmed) {
          const nextVisible = working.visibilityLockedByAdmin ? working.isVisible : true;
          let nextStatus: OfficialChannelStatus = working.status;
          if (
            !working.statusLockedByAdmin &&
            (working.status === 'Pending Confirmation' ||
              working.status === 'Distributor Supported' ||
              working.status === 'Availability Pending Confirmation')
          ) {
            nextStatus = 'Distribution Destination';
          }
          const nextRelationship: DistributionRelationshipState =
            working.distributionRelationship === 'distributor_supported'
              ? 'selected_for_distribution'
              : working.distributionRelationship;

          const hasAdminUrl = isValidHttpsPublicUrl(working.url);
          const cmsVerifiedUrl =
            !hasAdminUrl && confirmed.isVerified && isValidHttpsPublicUrl(confirmed.url)
              ? confirmed.url.trim()
              : working.url;
          const nextUrlVerified = hasAdminUrl
            ? working.urlVerified
            : Boolean(cmsVerifiedUrl && confirmed.isVerified);

          const nextInactiveLabel =
            !working.inactiveButtonText ||
            working.inactiveButtonText === 'Confirmation Pending' ||
            working.inactiveButtonText === 'Supported · Not Yet Selected' ||
            working.inactiveButtonText === 'Availability Pending Confirmation'
              ? resolveInactiveButtonLabel({
                  category: working.category,
                  status: nextStatus,
                  inactiveButtonText: null,
                })
              : working.inactiveButtonText;

          return {
            ...working,
            isVisible: nextVisible,
            status: nextStatus,
            distributionRelationship: nextRelationship,
            url: cmsVerifiedUrl,
            urlVerified: nextUrlVerified,
            inactiveButtonText: nextInactiveLabel,
          };
        }
      }

      return working;
    })
    .sort((a, b) => a.sortOrder - b.sortOrder);
}

export interface PublicOfficialChannelsDirectory {
  ownedRadioBanner: PublicOfficialChannelCard | null;
  platforms: PublicOfficialChannelCard[];
}

function toPublicCard(ch: OfficialChannelRecord): PublicOfficialChannelCard {
  const linkActive = canActivatePublicChannelLink(ch);
  const canonicalMeta = syncCanonicalMetadataForRecord(
    ch,
    buildRecordingDistributionMetadata(ch.primaryArtist, ch.recordLabel, ch.territories)
  );
  return {
    id: ch.id,
    name: ch.name,
    category: ch.category,
    placement: ch.placement || 'directory_grid',
    iconKey: ch.iconKey,
    status: ch.status,
    badgeTone: getStatusBadgeTone(ch.status),
    description: ch.description,
    purpose: ch.purpose,
    metadata: canonicalMeta,
    activeUrl: linkActive && ch.url ? ch.url.trim() : null,
    buttonText: ch.buttonText,
    inactiveButtonText: resolveInactiveButtonLabel(ch),
  };
}

export function getPublicOfficialChannelsDirectory(): PublicOfficialChannelsDirectory {
  const reconciled = getReconciledOfficialChannels().filter((ch) => ch.isVisible);
  const bannerRecord = reconciled.find((ch) => ch.placement === 'owned_banner') || null;
  const gridRecords = reconciled.filter((ch) => (ch.placement || 'directory_grid') === 'directory_grid');

  return {
    ownedRadioBanner: bannerRecord ? toPublicCard(bannerRecord) : null,
    platforms: gridRecords.map(toPublicCard),
  };
}

export function getPublicOfficialChannels(): PublicOfficialChannelCard[] {
  return getPublicOfficialChannelsDirectory().platforms;
}

export interface OfficialChannelAdminPatch {
  id: string;
  name?: string;
  category?: OfficialChannelCategory;
  isDistributionDestination?: boolean;
  iconKey?: OfficialChannelIconKey;
  status?: OfficialChannelStatus;
  description?: string;
  purpose?: string;
  primaryArtist?: string | null;
  recordLabel?: string | null;
  territories?: string | null;
  metadata?: OfficialChannelMetadataItem[];
  url?: string | null;
  urlVerified?: boolean;
  externalId?: string | null;
  associatedAppleMusicArtistId?: string | null;
  evidenceSource?: string | null;
  lastVerifiedAt?: string | null;
  distributionRelationship?: DistributionRelationshipState;
  distributorPartner?: string | null;
  analyticsReference?: string | null;
  buttonText?: string;
  inactiveButtonText?: string | null;
  isVisible?: boolean;
  sortOrder?: number;
  cmsPlatformKey?: string | null;
  strategicRegionOrRole?: string | null;
}

export function updateOfficialChannelByAdmin(
  patch: OfficialChannelAdminPatch,
  actorEmail: string
): OfficialChannelRecord {
  const cleanId = String(patch.id || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_');
  if (!cleanId || cleanId.length < 2) {
    throw new Error('Valid canonical platform identifier is required.');
  }

  if (hasTemporaryCampaignLanguage(patch.description) || hasTemporaryCampaignLanguage(patch.purpose)) {
    throw new Error(
      'Release-specific dates, song titles, ISRCs, or UPCs cannot be hardcoded into permanent Official Channel descriptions.'
    );
  }

  const records = readPersistedRecords();
  const idx = records.findIndex((r) => r.id === cleanId);
  const existing = idx >= 0 ? records[idx] : null;
  const nowIso = new Date().toISOString();
  const todayDate = nowIso.slice(0, 10);

  if (patch.status !== undefined && !OFFICIAL_CHANNEL_STATUSES.includes(patch.status)) {
    throw new Error(`Unsupported channel status: ${patch.status}`);
  }
  if (patch.category !== undefined && !OFFICIAL_CHANNEL_CATEGORIES.includes(patch.category)) {
    throw new Error(`Unsupported channel category: ${patch.category}`);
  }
  if (patch.iconKey !== undefined && !OFFICIAL_CHANNEL_ICON_KEYS.includes(patch.iconKey)) {
    throw new Error(`Unsupported icon key: ${patch.iconKey}`);
  }
  if (
    patch.distributionRelationship !== undefined &&
    !DISTRIBUTION_RELATIONSHIP_STATES.includes(patch.distributionRelationship)
  ) {
    throw new Error(`Unsupported distribution relationship: ${patch.distributionRelationship}`);
  }

  const allowInternalPath = existing?.placement === 'owned_banner';
  let normalizedUrl: string | null | undefined = undefined;
  if (patch.url !== undefined) {
    const trimmedUrl = typeof patch.url === 'string' ? patch.url.trim() : '';
    if (!trimmedUrl) {
      normalizedUrl = null;
    } else if (!isValidPublicDestinationUrl(trimmedUrl, allowInternalPath)) {
      throw new Error('Official platform URL must be a valid https:// URL without embedded credentials.');
    } else {
      normalizedUrl = trimmedUrl;
    }
  }

  if (!existing) {
    if (!patch.name?.trim() || !patch.description?.trim() || !patch.purpose?.trim()) {
      throw new Error('Platform name, description, and distribution purpose are required.');
    }
    const category: OfficialChannelCategory = patch.category || 'streaming_service';
    const isDistDest =
      patch.isDistributionDestination ?? isRecordingDistributionCategory(category);

    const nextStatus = patch.status || 'Distributor Supported';
    const effectiveUrl = category === 'distributor' ? null : (normalizedUrl ?? null);
    const effectiveUrlVerified =
      category === 'distributor' ? false : Boolean(patch.urlVerified && effectiveUrl);

    if (
      (nextStatus === 'Live' ||
        nextStatus === 'Artist Profile Established' ||
        nextStatus === 'Artist Profile Claimed' ||
        nextStatus === 'Verified') &&
      (!effectiveUrl || !isValidHttpsPublicUrl(effectiveUrl) || !effectiveUrlVerified)
    ) {
      throw new Error(
        `Cannot mark "${patch.name.trim()}" as "${nextStatus}" without an independently verified https:// platform URL.`
      );
    }

    const primaryArtist =
      patch.primaryArtist !== undefined
        ? patch.primaryArtist?.trim() || null
        : isRecordingDistributionCategory(category)
        ? 'SufiPulse USA'
        : null;
    const recordLabel =
      patch.recordLabel !== undefined
        ? patch.recordLabel?.trim() || null
        : isRecordingDistributionCategory(category)
        ? 'SufiPulse USA'
        : null;
    const territories = patch.territories?.trim() || 'Worldwide';

    const created: OfficialChannelRecord = {
      id: cleanId,
      name: patch.name.trim(),
      category,
      placement: 'directory_grid',
      isDistributionDestination: isDistDest,
      iconKey: patch.iconKey || (category === 'music_recognition' ? 'search' : 'music'),
      status: nextStatus,
      description: patch.description.trim(),
      purpose: patch.purpose.trim(),
      primaryArtist,
      recordLabel,
      territories,
      metadata: [],
      url: effectiveUrl,
      urlVerified: effectiveUrlVerified,
      externalId: patch.externalId?.trim() || null,
      associatedAppleMusicArtistId: patch.associatedAppleMusicArtistId?.trim() || null,
      evidenceSource: patch.evidenceSource?.trim() || 'Administrator Registry Entry',
      lastVerifiedAt:
        patch.lastVerifiedAt !== undefined
          ? patch.lastVerifiedAt?.trim() || null
          : effectiveUrlVerified
          ? todayDate
          : null,
      distributionRelationship:
        patch.distributionRelationship ||
        (category === 'social_platform' || category === 'owned_institutional'
          ? 'owned_or_direct_channel'
          : 'distributor_supported'),
      distributorPartner:
        patch.distributorPartner !== undefined
          ? patch.distributorPartner?.trim() || null
          : isRecordingDistributionCategory(category)
          ? 'SoundOn'
          : 'Direct Institutional',
      analyticsReference: patch.analyticsReference?.trim() || null,
      buttonText: patch.buttonText?.trim() || `Open ${patch.name.trim()}`,
      inactiveButtonText: patch.inactiveButtonText?.trim() || null,
      isVisible: patch.isVisible ?? false,
      visibilityLockedByAdmin: patch.isVisible !== undefined,
      statusLockedByAdmin: patch.status !== undefined,
      sortOrder: typeof patch.sortOrder === 'number' && Number.isFinite(patch.sortOrder) ? patch.sortOrder : 98,
      cmsPlatformKey: patch.cmsPlatformKey !== undefined ? patch.cmsPlatformKey : cleanId,
      strategicRegionOrRole: patch.strategicRegionOrRole?.trim() || null,
      updatedAt: nowIso,
      updatedBy: actorEmail,
    };

    created.metadata = syncCanonicalMetadataForRecord(
      { ...created, metadata: patch.metadata || [] },
      buildRecordingDistributionMetadata(created.primaryArtist, created.recordLabel, created.territories)
    );

    records.push(created);
    persistRecords(records);
    return getReconciledOfficialChannels().find((r) => r.id === cleanId) || created;
  }

  const nextCategory = patch.category ?? existing.category;
  const effectiveUrl =
    nextCategory === 'distributor'
      ? null
      : normalizedUrl !== undefined
      ? normalizedUrl
      : existing.url;

  const effectiveUrlVerified =
    nextCategory === 'distributor' || !effectiveUrl
      ? false
      : patch.urlVerified !== undefined
      ? Boolean(patch.urlVerified)
      : existing.urlVerified;

  const nextStatus = patch.status ?? existing.status;
  if (
    existing.placement !== 'owned_banner' &&
    nextCategory !== 'distributor' &&
    (nextStatus === 'Live' ||
      nextStatus === 'Artist Profile Established' ||
      nextStatus === 'Artist Profile Claimed' ||
      nextStatus === 'Verified') &&
    (!effectiveUrl || !isValidHttpsPublicUrl(effectiveUrl) || !effectiveUrlVerified)
  ) {
    throw new Error(
      `Cannot mark "${existing.name}" as "${nextStatus}" without an independently verified https:// platform URL.`
    );
  }

  const nextPrimaryArtist =
    patch.primaryArtist !== undefined
      ? patch.primaryArtist?.trim() || null
      : existing.primaryArtist;
  const nextRecordLabel =
    patch.recordLabel !== undefined ? patch.recordLabel?.trim() || null : existing.recordLabel;
  const nextTerritories =
    patch.territories !== undefined ? patch.territories?.trim() || null : existing.territories;

  const nextLastVerifiedAt =
    patch.lastVerifiedAt !== undefined
      ? patch.lastVerifiedAt?.trim() || null
      : effectiveUrlVerified && !existing.urlVerified
      ? todayDate
      : existing.lastVerifiedAt;

  const updated: OfficialChannelRecord = {
    ...existing,
    ...(patch.name !== undefined && patch.name.trim() ? { name: patch.name.trim() } : {}),
    category: nextCategory,
    ...(patch.isDistributionDestination !== undefined
      ? { isDistributionDestination: patch.isDistributionDestination }
      : {}),
    ...(patch.iconKey !== undefined ? { iconKey: patch.iconKey } : {}),
    status: nextStatus,
    ...(patch.description !== undefined && patch.description.trim()
      ? { description: patch.description.trim() }
      : {}),
    ...(patch.purpose !== undefined && patch.purpose.trim() ? { purpose: patch.purpose.trim() } : {}),
    primaryArtist: nextPrimaryArtist,
    recordLabel: nextRecordLabel,
    territories: nextTerritories,
    url: effectiveUrl,
    urlVerified: effectiveUrlVerified,
    ...(patch.externalId !== undefined
      ? { externalId: patch.externalId && patch.externalId.trim() ? patch.externalId.trim() : null }
      : {}),
    ...(patch.associatedAppleMusicArtistId !== undefined
      ? {
          associatedAppleMusicArtistId:
            patch.associatedAppleMusicArtistId && patch.associatedAppleMusicArtistId.trim()
              ? patch.associatedAppleMusicArtistId.trim()
              : null,
        }
      : {}),
    ...(patch.evidenceSource !== undefined
      ? {
          evidenceSource:
            patch.evidenceSource && patch.evidenceSource.trim() ? patch.evidenceSource.trim() : null,
        }
      : {}),
    lastVerifiedAt: nextLastVerifiedAt,
    ...(patch.distributionRelationship !== undefined
      ? { distributionRelationship: patch.distributionRelationship }
      : {}),
    ...(patch.distributorPartner !== undefined
      ? {
          distributorPartner:
            patch.distributorPartner && patch.distributorPartner.trim()
              ? patch.distributorPartner.trim()
              : null,
        }
      : {}),
    ...(patch.analyticsReference !== undefined
      ? {
          analyticsReference:
            patch.analyticsReference && patch.analyticsReference.trim()
              ? patch.analyticsReference.trim()
              : null,
        }
      : {}),
    ...(patch.buttonText !== undefined && patch.buttonText.trim()
      ? { buttonText: patch.buttonText.trim() }
      : {}),
    ...(patch.inactiveButtonText !== undefined
      ? {
          inactiveButtonText:
            patch.inactiveButtonText && patch.inactiveButtonText.trim()
              ? patch.inactiveButtonText.trim()
              : null,
        }
      : {}),
    ...(patch.isVisible !== undefined
      ? { isVisible: Boolean(patch.isVisible), visibilityLockedByAdmin: true }
      : {}),
    ...(patch.status !== undefined ? { statusLockedByAdmin: true } : {}),
    ...(typeof patch.sortOrder === 'number' && Number.isFinite(patch.sortOrder)
      ? { sortOrder: patch.sortOrder }
      : {}),
    ...(patch.cmsPlatformKey !== undefined ? { cmsPlatformKey: patch.cmsPlatformKey } : {}),
    ...(patch.strategicRegionOrRole !== undefined
      ? {
          strategicRegionOrRole:
            patch.strategicRegionOrRole && patch.strategicRegionOrRole.trim()
              ? patch.strategicRegionOrRole.trim()
              : null,
        }
      : {}),
    updatedAt: nowIso,
    updatedBy: actorEmail,
  };

  updated.metadata = syncCanonicalMetadataForRecord(
    {
      ...updated,
      metadata: patch.metadata !== undefined ? patch.metadata : existing.metadata,
    },
    existing.metadata
  );

  records[idx] = updated;
  persistRecords(records);
  return getReconciledOfficialChannels().find((r) => r.id === cleanId) || updated;
}

export function deleteCustomOfficialChannelByAdmin(id: string): void {
  const cleanId = String(id || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '');
  if (!cleanId) {
    throw new Error('Valid canonical platform identifier is required.');
  }

  const seedIds = new Set(buildSeedChannels(new Date().toISOString()).map((s) => s.id));
  if (seedIds.has(cleanId)) {
    throw new Error(
      'Core registry channels cannot be deleted; disable public visibility in the editor instead.'
    );
  }

  const records = readPersistedRecords();
  const next = records.filter((r) => r.id !== cleanId);
  if (next.length === records.length) {
    throw new Error(`Channel "${cleanId}" was not found.`);
  }
  persistRecords(next);
}
