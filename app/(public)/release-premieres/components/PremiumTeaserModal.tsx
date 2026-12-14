"use client";

import { ForegroundYouTubeFrame } from "@/app/components/media/ForegroundYouTubeFrame";
import React, { useEffect } from 'react';
import { X } from 'lucide-react';

export function PremiumTeaserModal({ youtubeId, onClose }: { youtubeId: string; onClose: () => void }) {
  // Prevent body scroll when modal is open
  useEffect(() => {
    document.body.style.overflow = 'hidden';

    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleEscape);

    return () => {
      document.body.style.overflow = 'unset';
      window.removeEventListener('keydown', handleEscape);
    };
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/95 p-4 md:p-12 animate-in fade-in duration-200" onClick={onClose}>
      <button
        onClick={onClose}
        className="absolute top-4 right-4 md:top-8 md:right-8 w-12 h-12 flex items-center justify-center bg-white/10 hover:bg-white/20 text-white rounded-full transition-colors z-10 border border-white/20"
        aria-label="Close Player"
      >
        <X className="w-6 h-6" />
      </button>

      <div className="w-full max-w-6xl aspect-video bg-black rounded-xl overflow-hidden shadow-2xl relative border border-white/10" onClick={e => e.stopPropagation()}>
        {/^[A-Za-z0-9_-]{11}$/.test(youtubeId) ? (
          <ForegroundYouTubeFrame
            width="100%"
            height="100%"
            src={`https://www.youtube.com/embed/${youtubeId}?autoplay=0&playsinline=1&rel=0&enablejsapi=1`}
            title="Premium Teaser"
            frameBorder="0"
            referrerPolicy="strict-origin-when-cross-origin"
            allow="accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
            className="absolute inset-0 w-full h-full"
          ></ForegroundYouTubeFrame>
        ) : (
          <div className="flex items-center justify-center w-full h-full text-white/50">
            Invalid Teaser Video ID
          </div>
        )}
      </div>
    </div>
  );
}
