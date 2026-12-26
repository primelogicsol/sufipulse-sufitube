import React from 'react';
import type { GlobalStreamingPlatformId } from '@/lib/cms-storage';

export const STREAMING_PLATFORM_LABELS: Record<GlobalStreamingPlatformId, string> = {
  spotify: 'Spotify',
  apple_music: 'Apple Music',
  youtube_music: 'YouTube Music',
  amazon_music: 'Amazon Music',
  tidal: 'TIDAL',
  deezer: 'Deezer',
  tiktok: 'TikTok',
  instagram_music: 'Instagram',
};

export function StreamingPlatformLogo({
  platform,
  className = 'w-4 h-4 shrink-0',
}: {
  platform: GlobalStreamingPlatformId;
  className?: string;
}) {
  switch (platform) {
    case 'spotify':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" className={className} fill="none">
          <circle cx="12" cy="12" r="10.5" fill="#1ED760" />
          <path
            d="M16.9 16.45a.72.72 0 0 1-.99.24c-2.71-1.66-6.12-2.03-10.14-1.11a.72.72 0 1 1-.32-1.4c4.4-1.01 8.17-.58 11.2 1.28.34.21.45.65.25.99Zm1.41-3.15a.9.9 0 0 1-1.24.3c-3.1-1.91-7.83-2.46-11.5-1.35a.9.9 0 0 1-.52-1.72c4.19-1.27 9.4-.65 12.96 1.54.42.26.56.81.3 1.23Zm.12-3.28c-3.72-2.21-9.86-2.41-13.41-1.33a1.08 1.08 0 1 1-.63-2.06c4.08-1.24 10.86-1 15.14 1.54a1.08 1.08 0 0 1-1.1 1.85Z"
            fill="#070D19"
          />
        </svg>
      );

    case 'apple_music':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" className={className} fill="none">
          <rect x="1.5" y="1.5" width="21" height="21" rx="5.2" fill="#FA2D48" />
          <path
            d="M16.5 6.3v8.42a2.45 2.45 0 1 1-1.45-2.24V9.02l-5.1 1.08v5.82a2.45 2.45 0 1 1-1.45-2.24V7.85c0-.54.38-1 .91-1.11l5.95-1.25c.63-.13 1.14.28 1.14.81Z"
            fill="#FFFFFF"
          />
        </svg>
      );

    case 'youtube_music':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" className={className} fill="none">
          <circle cx="12" cy="12" r="10.5" fill="#FF0033" />
          <circle cx="12" cy="12" r="6.1" stroke="#FFFFFF" strokeWidth="1.35" />
          <polygon points="10.35,9.3 15.2,12 10.35,14.7" fill="#FFFFFF" />
        </svg>
      );

    case 'amazon_music':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" className={className} fill="none">
          <rect x="1.5" y="1.5" width="21" height="21" rx="5.2" fill="#0F2233" stroke="#25D1DA" strokeOpacity="0.45" />
          <path
            d="M15.2 6.6v6.42a2.05 2.05 0 1 1-1.3-1.9V8.55l-3.7.78v4.59a2.05 2.05 0 1 1-1.3-1.9V7.82c0-.43.3-.8.72-.89l4.7-.99c.5-.1.88.23.88.66Z"
            fill="#25D1DA"
          />
          <path
            d="M6.2 17.1c3.25 2.15 8.15 2.15 11.45.1"
            stroke="#25D1DA"
            strokeWidth="1.45"
            strokeLinecap="round"
          />
          <path
            d="M16.5 16.45l1.55.55-.45 1.55"
            stroke="#25D1DA"
            strokeWidth="1.35"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    case 'tidal':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" className={className} fill="none">
          <rect x="1.5" y="1.5" width="21" height="21" rx="5.2" fill="#131B2E" stroke="#94A3B8" strokeOpacity="0.35" />
          <polygon points="12,7.2 14.4,9.6 12,12 9.6,9.6" fill="#F8FAFC" />
          <polygon points="7.2,7.2 9.6,9.6 7.2,12 4.8,9.6" fill="#F8FAFC" />
          <polygon points="16.8,7.2 19.2,9.6 16.8,12 14.4,9.6" fill="#F8FAFC" />
          <polygon points="12,12 14.4,14.4 12,16.8 9.6,14.4" fill="#F8FAFC" />
        </svg>
      );

    case 'deezer':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" className={className} fill="none">
          <rect x="1.5" y="1.5" width="21" height="21" rx="5.2" fill="#1A102B" stroke="#A238FF" strokeOpacity="0.45" />
          <rect x="4.5" y="14.6" width="3" height="2.4" rx="0.5" fill="#A238FF" />
          <rect x="8.5" y="12.2" width="3" height="4.8" rx="0.5" fill="#A238FF" />
          <rect x="12.5" y="9.6" width="3" height="7.4" rx="0.5" fill="#C084FC" />
          <rect x="16.5" y="7.2" width="3" height="9.8" rx="0.5" fill="#A238FF" />
        </svg>
      );

    case 'tiktok':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" className={className} fill="none">
          <rect x="1.5" y="1.5" width="21" height="21" rx="5.2" fill="#0F172A" stroke="#38BDF8" strokeOpacity="0.35" />
          <path
            d="M14.3 6.2h2.05c.2 1.45 1.15 2.55 2.65 2.8v2.05a4.9 4.9 0 0 1-2.6-.78v4.33a4.05 4.05 0 1 1-3.5-4.01v2.12a1.98 1.98 0 1 0 1.4 1.89V6.2Z"
            fill="#F8FAFC"
          />
        </svg>
      );

    case 'instagram_music':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" className={className} fill="none">
          <rect x="2" y="2" width="20" height="20" rx="5.5" stroke="#E1306C" strokeWidth="1.8" fill="#1F1022" />
          <circle cx="12" cy="12" r="4.2" stroke="#F8FAFC" strokeWidth="1.7" />
          <circle cx="17.2" cy="6.8" r="1.15" fill="#F8FAFC" />
        </svg>
      );

    default:
      return null;
  }
}
