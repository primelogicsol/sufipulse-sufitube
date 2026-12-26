"use client";

import React from 'react';
import {
  Facebook,
  Globe,
  Headphones,
  Instagram,
  Music,
  Music2,
  Radio,
  Search,
  Twitter,
  Video,
  Youtube,
} from 'lucide-react';
import type { OfficialChannelIconKey } from '@/lib/official-channels-types';

interface Props {
  channelId: string;
  iconKey: OfficialChannelIconKey;
  className?: string;
}

/**
 * Renders an accurate, platform-specific monochrome vector glyph (`currentColor`)
 * preserving the existing Official Channels card palette (`text-neutral-400 group-hover:text-amber-400`).
 * Falls back gracefully to the configured Lucide icon key for future admin-added destinations.
 */
export function OfficialChannelPlatformIcon({
  channelId,
  iconKey,
  className = 'w-6 h-6 text-neutral-400 group-hover:text-amber-400 transition-colors',
}: Props) {
  const key = (channelId || '').toLowerCase();

  switch (key) {
    case 'soundon':
      return (
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
          <circle cx="12" cy="12" r="9.25" stroke="currentColor" strokeWidth="1.75" />
          <path
            d="M7.5 13.5V10.5M10.5 15.75V8.25M13.5 14.5V9.5M16.5 12.75V11.25"
            stroke="currentColor"
            strokeWidth="1.85"
            strokeLinecap="round"
          />
        </svg>
      );

    case 'spotify':
      return (
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
          <circle cx="12" cy="12" r="9.5" stroke="currentColor" strokeWidth="1.75" />
          <path
            d="M7.4 10.1c3.1-.9 6.6-.7 9.4.85M8.1 13c2.5-.68 5.25-.5 7.55.72M8.85 15.75c1.9-.48 3.95-.34 5.7.56"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
          />
        </svg>
      );

    case 'apple_music':
      return (
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
          <rect x="3" y="3" width="18" height="18" rx="4.5" stroke="currentColor" strokeWidth="1.75" />
          <path
            d="M15.5 7.2v7.1a1.9 1.9 0 1 1-1.3-1.8V9.25l-4.2.9v5.15a1.9 1.9 0 1 1-1.3-1.8V8.4c0-.44.31-.82.74-.91l5.1-1.08c.52-.11.96.26.96.79Z"
            fill="currentColor"
          />
        </svg>
      );

    case 'youtube_music':
      return (
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
          <circle cx="12" cy="12" r="9.5" stroke="currentColor" strokeWidth="1.75" />
          <circle cx="12" cy="12" r="5.5" stroke="currentColor" strokeWidth="1.35" />
          <polygon points="10.6,9.5 14.9,12 10.6,14.5" fill="currentColor" />
        </svg>
      );

    case 'amazon_music':
      return (
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
          <path
            d="M15.2 5.8v6.8a2.1 2.1 0 1 1-1.4-1.98V7.9l-4 .85v4.95a2.1 2.1 0 1 1-1.4-1.98V7.05c0-.45.31-.84.76-.94l5.1-1.08c.53-.11.94.26.94.77Z"
            fill="currentColor"
          />
          <path
            d="M5.5 17.4c3.6 2.3 9.1 2.3 12.8.1"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
          />
          <path
            d="M16.9 16.6l1.8.65-.55 1.8"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    case 'tiktok_official_sounds':
    case 'tiktok':
      return (
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
          <path
            d="M14.2 4.5h2.2c.22 1.68 1.32 2.95 3.05 3.24v2.28a5.6 5.6 0 0 1-2.98-.88v5.08a4.62 4.62 0 1 1-3.98-4.57v2.38a2.28 2.28 0 1 0 1.71 2.2V4.5Z"
            fill="currentColor"
          />
        </svg>
      );

    case 'shazam':
      return (
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
          <circle cx="12" cy="12" r="9.5" stroke="currentColor" strokeWidth="1.75" />
          <path
            d="M13.6 8.3l-2.3 2.3a2.1 2.1 0 0 0 2.97 2.97l1.35-1.35"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          <path
            d="M10.4 15.7l2.3-2.3a2.1 2.1 0 0 0-2.97-2.97L8.38 11.78"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </svg>
      );

    case 'gracenote':
      return (
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
          <rect x="3.25" y="3.25" width="17.5" height="17.5" rx="4.25" stroke="currentColor" strokeWidth="1.75" />
          <path
            d="M15.4 9.4A4.2 4.2 0 1 0 16.2 12h-3.6"
            stroke="currentColor"
            strokeWidth="1.85"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    case 'tidal':
      return (
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
          <polygon points="12,6.5 14.6,9.1 12,11.7 9.4,9.1" fill="currentColor" />
          <polygon points="6.8,6.5 9.4,9.1 6.8,11.7 4.2,9.1" fill="currentColor" />
          <polygon points="17.2,6.5 19.8,9.1 17.2,11.7 14.6,9.1" fill="currentColor" />
          <polygon points="12,11.7 14.6,14.3 12,16.9 9.4,14.3" fill="currentColor" />
        </svg>
      );

    case 'deezer':
      return (
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
          <rect x="3.5" y="15.2" width="3.2" height="2.8" rx="0.6" fill="currentColor" />
          <rect x="8" y="12.4" width="3.2" height="5.6" rx="0.6" fill="currentColor" />
          <rect x="12.5" y="9.4" width="3.2" height="8.6" rx="0.6" fill="currentColor" />
          <rect x="17" y="6.4" width="3.2" height="11.6" rx="0.6" fill="currentColor" />
        </svg>
      );

    case 'pandora':
      return (
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
          <path
            d="M7 4.75h5.8a4.85 4.85 0 0 1 0 9.7H10.2v4.8H7V4.75Zm3.2 2.8v4.1h2.4a2.05 2.05 0 0 0 0-4.1h-2.4Z"
            fill="currentColor"
          />
        </svg>
      );

    case 'soundcloud':
      return (
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
          <path
            d="M11.5 17.5h6.2a3.3 3.3 0 0 0 .35-6.58 4.8 4.8 0 0 0-6.55-3.2v9.78Z"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinejoin="round"
          />
          <path
            d="M4 13.5v4M6.5 11.5v6M9 9.5v8"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
          />
        </svg>
      );

    case 'iheartradio':
      return (
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
          <path
            d="M12 18.8s-5.8-3.65-5.8-8.1a3.35 3.35 0 0 1 5.8-2.3 3.35 3.35 0 0 1 5.8 2.3c0 4.45-5.8 8.1-5.8 8.1Z"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinejoin="round"
          />
          <circle cx="12" cy="11.6" r="1.3" fill="currentColor" />
        </svg>
      );

    case 'qobuz':
      return (
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
          <circle cx="12" cy="12" r="8.75" stroke="currentColor" strokeWidth="1.75" />
          <circle cx="12" cy="12" r="3.25" stroke="currentColor" strokeWidth="1.6" />
          <path d="M15.2 15.2L19.5 19.5" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
        </svg>
      );

    case 'napster':
      return (
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
          <path
            d="M5 13a7 7 0 0 1 14 0v3.5a1.5 1.5 0 0 1-3 0V13M5 13v3.5a1.5 1.5 0 0 0 3 0V13"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
          />
          <path
            d="M8.2 10.2L9.5 7.8l1.8 1.6M15.8 10.2l-1.3-2.4-1.8 1.6"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    case 'audiomack':
      return (
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
          <path
            d="M4.5 14.5l2.5-5 2.5 7 2.5-10 2.5 11 2.5-7 2.5 4"
            stroke="currentColor"
            strokeWidth="1.85"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    case 'jiosaavn':
      return (
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
          <circle cx="12" cy="12" r="9.25" stroke="currentColor" strokeWidth="1.75" />
          <path
            d="M7.5 14.8c2-4.8 4-4.8 4.5 0 .5 4.8 2.5 4.8 4.5 0"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
          />
        </svg>
      );

    case 'anghami':
      return (
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
          <circle cx="11.5" cy="13" r="6.5" stroke="currentColor" strokeWidth="1.75" />
          <circle cx="11.5" cy="13" r="2.75" stroke="currentColor" strokeWidth="1.6" />
          <path d="M16.2 8.3L19.5 5" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" />
        </svg>
      );

    case 'boomplay':
      return (
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
          <rect x="3.5" y="3.5" width="17" height="17" rx="4.5" stroke="currentColor" strokeWidth="1.75" />
          <polygon points="10,8.4 16,12 10,15.6" fill="currentColor" />
        </svg>
      );

    case 'capcut':
      return (
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
          <rect x="3.25" y="5" width="17.5" height="14" rx="3" stroke="currentColor" strokeWidth="1.75" />
          <path
            d="M7.5 9l9 6M16.5 9l-9 6"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
          />
        </svg>
      );

    case 'x':
      return (
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
          <path
            d="M4.5 4.5h4.3l3.95 5.42L17.3 4.5h2.1l-5.65 6.56L20 19.5h-4.3l-4.28-5.88L6.35 19.5h-2.1l6.02-6.98L4.5 4.5Z"
            stroke="currentColor"
            strokeWidth="1.65"
            strokeLinejoin="round"
          />
        </svg>
      );

    case 'meta_audio_library':
      return (
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
          <path
            d="M7.2 15.8c-1.9 0-3.2-1.45-3.2-3.45 0-2.55 2-5.15 4.3-5.15 1.65 0 2.85 1.1 3.7 2.55.85-1.45 2.05-2.55 3.7-2.55 2.3 0 4.3 2.6 4.3 5.15 0 2-1.3 3.45-3.2 3.45-1.55 0-2.75-1.05-4.8-3.85-2.05 2.8-3.25 3.85-4.8 3.85Z"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinejoin="round"
          />
        </svg>
      );

    case 'kkbox':
      return (
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
          <rect x="3.5" y="3.5" width="17" height="17" rx="4.25" stroke="currentColor" strokeWidth="1.75" />
          <path
            d="M8.5 8v8M14.8 8l-4.5 4 4.8 4"
            stroke="currentColor"
            strokeWidth="1.85"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    case 'joox':
      return (
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
          <circle cx="12" cy="12" r="9.25" stroke="currentColor" strokeWidth="1.75" />
          <path
            d="M14 7.5v6.1a2.6 2.6 0 0 1-5.2 0"
            stroke="currentColor"
            strokeWidth="1.85"
            strokeLinecap="round"
          />
        </svg>
      );

    case 'netease_cloud_music':
      return (
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
          <circle cx="12" cy="12" r="9.25" stroke="currentColor" strokeWidth="1.75" />
          <path
            d="M14.5 8.2c-2.6-.6-5.3 1.1-5.6 3.8-.25 2.2 1.4 4.1 3.6 4.1 1.7 0 3-1.2 3-2.8 0-1.3-1-2.3-2.3-2.3-1.1 0-1.9.8-1.9 1.8"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
          />
        </svg>
      );

    case 'tencent_music':
      return (
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
          <circle cx="10.8" cy="13.5" r="4.3" stroke="currentColor" strokeWidth="1.75" />
          <path
            d="M15.1 13.5V6.5l4.1 1.4"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    case 'line_music':
      return (
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
          <path
            d="M12 4.5c-4.97 0-9 3.22-9 7.2 0 3.55 3.2 6.52 7.53 7.1l-.45 2.2 2.75-2.12c4.58-.2 8.17-3.33 8.17-7.18 0-3.98-4.03-7.2-9-7.2Z"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinejoin="round"
          />
          <path
            d="M10.5 9.5v4.2a1.3 1.3 0 1 1-1-.95M14 9.5v4.2"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
        </svg>
      );

    case 'awa':
      return (
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
          <path
            d="M4.5 16.5L8 7.5l3.5 9L15 7.5l4.5 9"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    case 'melon':
      return (
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
          <circle cx="12" cy="12.5" r="7.75" stroke="currentColor" strokeWidth="1.75" />
          <path d="M12 4.75c1.1-1.5 2.6-1.8 4-1.25" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
          <circle cx="9.8" cy="12.5" r="1" fill="currentColor" />
          <circle cx="14.2" cy="12.5" r="1" fill="currentColor" />
        </svg>
      );

    case 'flo':
      return (
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
          <path
            d="M7 17V7h9M7 12h6.5"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="16.5" cy="15" r="2.5" stroke="currentColor" strokeWidth="1.75" />
        </svg>
      );

    case 'genie':
      return (
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
          <circle cx="12" cy="12" r="9.25" stroke="currentColor" strokeWidth="1.75" />
          <path
            d="M15 9.8a3.6 3.6 0 1 0 .6 2.4H12.4"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    case 'claro_musica':
      return (
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
          <circle cx="12" cy="12" r="9.25" stroke="currentColor" strokeWidth="1.75" />
          <path
            d="M14.8 9.2a4 4 0 1 0 0 5.6"
            stroke="currentColor"
            strokeWidth="1.85"
            strokeLinecap="round"
          />
        </svg>
      );

    case 'yandex_music':
      return (
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
          <circle cx="12" cy="12" r="9.25" stroke="currentColor" strokeWidth="1.75" />
          <path
            d="M9 7.8l3 4.7v4.2M15 7.8l-3 4.7"
            stroke="currentColor"
            strokeWidth="1.85"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
  }

  switch (iconKey) {
    case 'radio':
      return <Radio className={className} />;
    case 'youtube':
      return <Youtube className={className} />;
    case 'music2':
      return <Music2 className={className} />;
    case 'music':
      return <Music className={className} />;
    case 'headphones':
      return <Headphones className={className} />;
    case 'search':
      return <Search className={className} />;
    case 'video':
      return <Video className={className} />;
    case 'instagram':
      return <Instagram className={className} />;
    case 'twitter':
      return <Twitter className={className} />;
    case 'facebook':
      return <Facebook className={className} />;
    case 'globe':
    default:
      return <Globe className={className} />;
  }
}
