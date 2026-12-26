/**
 * lib/official-channels-types.ts
 *
 * Isomorphic types and verification governance rules for SufiPulse Official Channels
 * and Verified Distribution Platforms (/official-channels & /admin/official-channels).
 *
 * Supports SP-GDI-03D Permanent Administrative Architecture (17-field canonical model):
 * - Platform name, canonical platform identifier, platform classification, distribution purpose,
 *   institutional description, primary artist identity, record label identity, territorial coverage,
 *   official platform URL, artist profile identifier (+ optional Apple Music artist ID linkage for Shazam),
 *   verification status, evidence source, last verification date, public visibility control,
 *   display order, supported distribution relationship, and optional analytics integration reference.
 */

export const OFFICIAL_CHANNEL_STATUSES = [
  'Approved Distributor Account',
  'Awaiting Broadcast Clearance',
  'Distribution Destination',
  'Availability Pending Confirmation',
  'Distributor Supported',
  'Pending Confirmation',
  'Selected for Distribution',
  'Delivered',
  'Live',
  'Artist Profile Established',
  'Artist Profile Claimed',
  'Verified',
] as const;

export type OfficialChannelStatus = (typeof OFFICIAL_CHANNEL_STATUSES)[number];

export const OFFICIAL_CHANNEL_CATEGORIES = [
  'owned_institutional',
  'distributor',
  'streaming_service',
  'regional_music_service',
  'music_recognition',
  'short_form_creative',
  'social_platform',
] as const;

export type OfficialChannelCategory = (typeof OFFICIAL_CHANNEL_CATEGORIES)[number];

export const OFFICIAL_CHANNEL_CATEGORY_LABELS: Record<OfficialChannelCategory, string> = {
  owned_institutional: 'Owned Institutional Channel',
  distributor: 'Digital Music Distributor',
  streaming_service: 'International Music Streaming',
  regional_music_service: 'Regional Music Distribution',
  music_recognition: 'Music Recognition & Discovery',
  short_form_creative: 'Short-Form Creative Distribution',
  social_platform: 'Social & Community Platform',
};

export const DISTRIBUTION_RELATIONSHIP_STATES = [
  'owned_or_direct_channel',
  'approved_distributor',
  'distributor_supported',
  'selected_for_distribution',
  'confirmed_delivery',
  'live_recording_available',
  'artist_profile_established',
  'artist_profile_claimed_or_verified',
] as const;

export type DistributionRelationshipState = (typeof DISTRIBUTION_RELATIONSHIP_STATES)[number];

export const DISTRIBUTION_RELATIONSHIP_LABELS: Record<DistributionRelationshipState, string> = {
  owned_or_direct_channel: 'Owned / Direct Institutional Endpoint',
  approved_distributor: 'Approved Digital Music Distributor',
  distributor_supported: 'Distributor-Supported Destination (Unselected)',
  selected_for_distribution: 'Selected for SufiPulse Distribution',
  confirmed_delivery: 'Confirmed Delivery',
  live_recording_available: 'Live Recording Availability',
  artist_profile_established: 'Artist Profile Established',
  artist_profile_claimed_or_verified: 'Artist Profile Claimed or Verified',
};

export const OFFICIAL_CHANNEL_ICON_KEYS = [
  'radio',
  'youtube',
  'globe',
  'music2',
  'music',
  'headphones',
  'search',
  'video',
  'instagram',
  'twitter',
  'facebook',
] as const;

export type OfficialChannelIconKey = (typeof OFFICIAL_CHANNEL_ICON_KEYS)[number];

export interface OfficialChannelMetadataItem {
  label: string;
  value: string;
}

export interface OfficialChannelRecord {
  /** 1. Canonical platform identifier */
  id: string;
  /** 2. Platform name */
  name: string;
  /** 3. Platform classification */
  category: OfficialChannelCategory;
  placement?: 'owned_banner' | 'directory_grid';
  isDistributionDestination?: boolean;
  iconKey: OfficialChannelIconKey;
  /** 4. Distribution purpose */
  purpose: string;
  /** 5. Permanent institutional description */
  description: string;
  /** 6. Primary artist identity (for recording distribution & recognition services) */
  primaryArtist: string | null;
  /** 7. Record label identity (for recording distribution & recognition services) */
  recordLabel: string | null;
  /** 8. Territorial coverage */
  territories: string | null;
  /** Canonical 3-field institutional metadata panel (derived from artist/label/territories or custom institutional rows) */
  metadata: OfficialChannelMetadataItem[];
  /** 9. Official platform URL */
  url: string | null;
  urlVerified: boolean;
  /** 10. Artist profile identifier / external channel ID */
  externalId: string | null;
  /** Optional linked Apple Music Artist ID (specifically supports Shazam <-> Apple Music identity linkage) */
  associatedAppleMusicArtistId?: string | null;
  /** 11. Verification status */
  status: OfficialChannelStatus;
  /** 12. Evidence source */
  evidenceSource: string | null;
  /** 13. Last verification date (ISO date/timestamp) */
  lastVerifiedAt: string | null;
  /** 14. Public visibility control */
  isVisible: boolean;
  visibilityLockedByAdmin?: boolean;
  statusLockedByAdmin?: boolean;
  /** 15. Display order */
  sortOrder: number;
  /** 16. Supported distribution relationship */
  distributionRelationship: DistributionRelationshipState;
  distributorPartner?: string | null;
  /** 17. Optional analytics integration reference */
  analyticsReference: string | null;
  buttonText: string;
  inactiveButtonText: string | null;
  cmsPlatformKey?: string | null;
  strategicRegionOrRole?: string | null;
  isBuiltInChannel?: boolean;
  updatedAt: string;
  updatedBy?: string | null;
}

export interface PublicOfficialChannelCard {
  id: string;
  name: string;
  category: OfficialChannelCategory;
  placement: 'owned_banner' | 'directory_grid';
  iconKey: OfficialChannelIconKey;
  status: OfficialChannelStatus;
  badgeTone: 'verified' | 'pending';
  description: string;
  purpose: string;
  metadata: OfficialChannelMetadataItem[];
  activeUrl: string | null;
  buttonText: string;
  inactiveButtonText: string;
}

const LIVE_DESTINATION_STATUSES = new Set<OfficialChannelStatus>([
  'Live',
  'Artist Profile Established',
  'Artist Profile Claimed',
  'Verified',
]);

const EMERALD_BADGE_STATUSES = new Set<OfficialChannelStatus>([
  'Approved Distributor Account',
  'Live',
  'Artist Profile Claimed',
  'Verified',
]);

export function isRecordingDistributionCategory(category: OfficialChannelCategory): boolean {
  return (
    category === 'distributor' ||
    category === 'streaming_service' ||
    category === 'regional_music_service' ||
    category === 'music_recognition' ||
    category === 'short_form_creative'
  );
}

export function buildRecordingDistributionMetadata(
  primaryArtist?: string | null,
  recordLabel?: string | null,
  territories?: string | null
): OfficialChannelMetadataItem[] {
  return [
    { label: 'Primary Artist', value: (primaryArtist || 'SufiPulse USA').trim() },
    { label: 'Record Label', value: (recordLabel || 'SufiPulse USA').trim() },
    { label: 'Territories', value: (territories || 'Worldwide').trim() },
  ];
}

export function normalizeLegacyCategory(
  raw: string | undefined | null,
  channelId?: string
): OfficialChannelCategory {
  const id = (channelId || '').toLowerCase();
  if (id === 'jiosaavn' || id === 'anghami' || id === 'boomplay') {
    if (raw === 'regional_music_service' || raw === 'streaming_service' || raw === 'streaming') {
      return 'regional_music_service';
    }
  }
  if (id === 'tiktok_official_sounds' || id === 'capcut' || id === 'meta_audio_library') {
    if (raw === 'short_form_creative' || raw === 'social_platform' || raw === 'streaming') {
      return 'short_form_creative';
    }
  }
  switch (raw) {
    case 'owned_institutional':
    case 'video':
      return 'owned_institutional';
    case 'distributor':
      return 'distributor';
    case 'regional_music_service':
      return 'regional_music_service';
    case 'music_recognition':
      return 'music_recognition';
    case 'short_form_creative':
      return 'short_form_creative';
    case 'social_platform':
    case 'social':
      return 'social_platform';
    case 'streaming_service':
    case 'streaming':
    default:
      return 'streaming_service';
  }
}

export function isValidHttpsPublicUrl(candidate: string | null | undefined): candidate is string {
  if (!candidate || typeof candidate !== 'string') return false;
  const trimmed = candidate.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' && Boolean(parsed.hostname) && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

export function isValidPublicDestinationUrl(
  candidate: string | null | undefined,
  allowInternalPath = false
): candidate is string {
  if (!candidate || typeof candidate !== 'string') return false;
  const trimmed = candidate.trim();
  if (!trimmed) return false;
  if (allowInternalPath && trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return true;
  }
  return isValidHttpsPublicUrl(trimmed);
}

export function getStatusBadgeTone(status: OfficialChannelStatus): 'verified' | 'pending' {
  return EMERALD_BADGE_STATUSES.has(status) ? 'verified' : 'pending';
}

export function requiresVerifiedLiveDestinationGate(
  channel: Pick<OfficialChannelRecord, 'category' | 'isDistributionDestination' | 'cmsPlatformKey'>
): boolean {
  if (
    channel.category === 'streaming_service' ||
    channel.category === 'regional_music_service' ||
    channel.category === 'music_recognition' ||
    channel.category === 'short_form_creative'
  ) {
    return true;
  }
  return Boolean(channel.isDistributionDestination || channel.cmsPlatformKey);
}

/**
 * Determines whether a public outbound listening / visit button may be activated.
 * - Distributor accounts never expose private administrative or commercial portal links.
 * - Every channel requires `urlVerified === true` so no unverified URL can ever become active.
 * - Directory grid channels (recording distribution, recognition, regional, short-form, social, and owned)
 *   additionally require a verified HTTPS URL and an active Live / Established / Claimed / Verified status.
 * - The owned radio banner (`placement === 'owned_banner'`) permits a verified internal route (e.g. `/sufi-fm`).
 */
export function canActivatePublicChannelLink(
  channel: Pick<
    OfficialChannelRecord,
    'category' | 'placement' | 'isDistributionDestination' | 'cmsPlatformKey' | 'status' | 'url' | 'urlVerified'
  >
): boolean {
  if (channel.category === 'distributor') {
    return false;
  }

  const allowInternal = channel.placement === 'owned_banner';
  if (!isValidPublicDestinationUrl(channel.url, allowInternal)) {
    return false;
  }

  if (channel.urlVerified !== true) {
    return false;
  }

  if (allowInternal) {
    return true;
  }

  return isValidHttpsPublicUrl(channel.url) && LIVE_DESTINATION_STATUSES.has(channel.status);
}

export function resolveInactiveButtonLabel(
  channel: Pick<OfficialChannelRecord, 'category' | 'status' | 'inactiveButtonText'>
): string {
  if (channel.inactiveButtonText && channel.inactiveButtonText.trim()) {
    return channel.inactiveButtonText.trim();
  }

  switch (channel.status) {
    case 'Approved Distributor Account':
      return 'Authorized Distribution Account';
    case 'Distribution Destination':
    case 'Selected for Distribution':
    case 'Delivered':
      return 'Listening Link Pending Verification';
    case 'Availability Pending Confirmation':
      return 'Availability Pending Confirmation';
    case 'Distributor Supported':
      return 'Supported · Not Yet Selected';
    case 'Pending Confirmation':
      return 'Confirmation Pending';
    default:
      return 'Verification Pending';
  }
}

export const MUSIC_DISTRIBUTION_STANDARD_METADATA: OfficialChannelMetadataItem[] =
  buildRecordingDistributionMetadata('SufiPulse USA', 'SufiPulse USA', 'Worldwide');
