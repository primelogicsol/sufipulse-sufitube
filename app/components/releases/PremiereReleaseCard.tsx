"use client";

import { ForegroundYouTubeFrame } from "@/app/components/media/ForegroundYouTubeFrame";
import React, { useState } from 'react';
import Link from 'next/link';
import {
  Sparkles,
  Play,
  Info,
  Subtitles,
  AlignLeft,
  Bell,
  Calendar,
  ArrowRight,
  Share2,
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  Clock,
  ExternalLink,
} from 'lucide-react';

import { ShareModal } from '@/app/components/share/ShareModal';
import { NotifyMeModal } from '@/app/(public)/release-premieres/components/NotifyMeModal';
import {
  formatGlobalReleaseDualTime,
  hasActiveGlobalDistribution,
  type GlobalDistributionApprovalStatus,
  type GlobalDistributionDestination,
  type GlobalDistributionInfo,
} from '@/lib/cms-storage';
import {
  STREAMING_PLATFORM_LABELS,
  StreamingPlatformLogo,
} from './StreamingPlatformLogo';

const APPROVAL_STATUS_META: Record<
  GlobalDistributionApprovalStatus,
  { label: string; detailLabel: string; badgeClass: string; verifiedIcon: boolean }
> = {
  approved: {
    label: 'Distribution Approved',
    detailLabel: 'Approved',
    badgeClass: 'border-emerald-400/35 bg-emerald-500/10 text-emerald-300',
    verifiedIcon: true,
  },
  scheduled: {
    label: 'Distribution Scheduled',
    detailLabel: 'Scheduled',
    badgeClass: 'border-sky-400/35 bg-sky-500/10 text-sky-300',
    verifiedIcon: true,
  },
  live: {
    label: 'Available Worldwide',
    detailLabel: 'Live',
    badgeClass: 'border-emerald-400/45 bg-emerald-500/15 text-emerald-200',
    verifiedIcon: true,
  },
  submitted: {
    label: 'Submitted',
    detailLabel: 'Submitted',
    badgeClass: 'border-amber-400/35 bg-amber-500/10 text-amber-300',
    verifiedIcon: false,
  },
  pending: {
    label: 'Pending Review',
    detailLabel: 'Pending Review',
    badgeClass: 'border-white/20 bg-white/[0.06] text-slate-300',
    verifiedIcon: false,
  },
};

function isSafeHttpsUrl(value?: string | null): value is string {
  if (!value || typeof value !== 'string') return false;
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password && !parsed.port;
  } catch {
    return false;
  }
}

export function PremiereReleaseCard({ 
  release, 
  variant = 'full',
  experience = 'video',
  onNext,
  onPrev,
  currentIndex = 0,
  totalCount = 1
}: { 
  release: any; 
  variant: 'homepage' | 'full';
  experience?: 'video' | 'audio';
  onNext?: () => void;
  onPrev?: () => void;
  currentIndex?: number;
  totalCount?: number;
}) {
  const [showShare, setShowShare] = useState(false);
  const [showNotify, setShowNotify] = useState(false);
  const [showIframe, setShowIframe] = useState(false);

  if (!release) return null;

  const isHomepage = variant === 'homepage';
  const isAudioExperience = experience === 'audio';

  const isPremiumTeaserReady = release.premiumTeaserAvailable && (
    (release.preReleaseAssets?.some((a: any) => a.type === 'premium_teaser' && (a.youtubeId || a.url)) || false) ||
    Boolean(release.studioProduction?.videoMasterPath)
  );
  const isCommentaryReady = release.commentaryAvailable && !!(
    release.commentary ||
    release.editorial_note ||
    release.editorialNote ||
    (Array.isArray(release.publicCommentary) && release.publicCommentary.some((c: any) => c.isPublished !== false && typeof c.content === 'string' && c.content.trim().length > 0))
  );
  const isLyricsReady = release.lyricsTranslationsAvailable && !!(
    (release.lyrics && Object.keys(release.lyrics).length > 0) ||
    (release.lyricsStructures && release.lyricsStructures.length > 0) ||
    (release.canonicalLyrics && typeof release.canonicalLyrics.text === 'string' && release.canonicalLyrics.text.trim().length > 0)
  );
  const isCreditsReady = release.creditsNotesAvailable && !!(
    release.credits ||
    (release.publicCredits && Object.values(release.publicCredits).some((sec: any) => sec && typeof sec === 'object' && Object.values(sec).some((val) => typeof val === 'string' && val.trim().length > 0)))
  );

  const hasAnyFeatures = isPremiumTeaserReady || isCommentaryReady || isLyricsReady || isCreditsReady;

  const descriptorParts = [];
  if (isAudioExperience) {
    descriptorParts.push('SufiWave Audio Premieres');
    descriptorParts.push('Worldwide Distribution');
    descriptorParts.push('SufiPulse.com');
  } else {
    if (release.premiereStatus === 'coming_soon' || release.releaseLifecycle === 'upcoming') descriptorParts.push('Coming Soon to The Premiere Room');
    else if (release.premiereStatus === 'live' || release.releaseLifecycle === 'teaser_live') descriptorParts.push('Live in The Premiere Room');
    else descriptorParts.push('The Premiere Room');
    
    if (isPremiumTeaserReady) descriptorParts.push('First Listen');
    if (release.premiereVisibility === 'public') descriptorParts.push('SufiPulse.com');
  }
  
  const descriptorLine = descriptorParts.join(' \u00B7 ');

  const statusDisplay = release.premiereStatus ? release.premiereStatus.replace('_', ' ') : 'Upcoming';
  
  let dateDisplay = 'To Be Announced';
  if (release.premiereDateTba) dateDisplay = 'To Be Announced';
  else if (release.premiereDate) dateDisplay = new Date(release.premiereDate).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
  else if (release.officialReleaseAt) dateDisplay = new Date(release.officialReleaseAt).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });

  // Strictly use approved 16:9 SufiPulse signature artwork from canonical release record.
  // Never substitute the 1:1 square distributionCoverUrl into the 16:9 Premiere Room presentation.
  const possibleImages = [
    release.premiereThumbnail,
    release.canonicalThumbnail,
    release.thumbnailUrl,
    release.youtubeId ? `https://i.ytimg.com/vi/${release.youtubeId}/maxresdefault.jpg` : null
  ].filter(Boolean);

  const [imageAttempt, setImageAttempt] = useState(0);
  const currentArtworkUrl = imageAttempt < possibleImages.length ? possibleImages[imageAttempt] : null;

  const hasVideo = !!(release.youtubeId || release.youtubeUrl);
  let DynamicCtaIcon = Bell;
  let dynamicCtaLabel = 'Notify Me';
  let dynamicCtaAction = () => setShowNotify(true);
  let showDynamicCta = false;
  let dynamicCtaHref: string | null = null;

  if (!hasVideo || isAudioExperience) {
    if (release.notifyEnabled) {
      DynamicCtaIcon = Bell;
      dynamicCtaLabel = 'Notify Me';
      showDynamicCta = true;
    }
  } else {
    if (release.premiereStatus === 'scheduled') {
      DynamicCtaIcon = Calendar;
      dynamicCtaLabel = 'Set YouTube Reminder';
      dynamicCtaHref = `https://www.youtube.com/watch?v=${release.youtubeId}`;
      showDynamicCta = true;
    } else if (release.premiereStatus === 'live') {
      DynamicCtaIcon = Play;
      dynamicCtaLabel = 'Join Premiere';
      dynamicCtaHref = `https://www.youtube.com/watch?v=${release.youtubeId}`;
      showDynamicCta = true;
    } else if (release.premiereStatus === 'completed' || release.releaseLifecycle === 'released') {
      DynamicCtaIcon = Play;
      dynamicCtaLabel = 'Watch & Listen';
      dynamicCtaHref = `https://www.youtube.com/watch?v=${release.youtubeId}`;
      showDynamicCta = true;
    } else {
      if (release.notifyEnabled) {
        DynamicCtaIcon = Bell;
        dynamicCtaLabel = 'Notify Me';
        showDynamicCta = true;
      }
    }
  }

  const handleDynamicCta = () => {
    if (dynamicCtaHref) window.open(dynamicCtaHref, '_blank');
    else dynamicCtaAction();
  };

  const fullDescription = release.premiereDescription || release.description || 'A forthcoming release exploring the boundaries of sacred contemporary expression.';
  const shortDescription = fullDescription.length > 220 ? fullDescription.substring(0, 220) + '...' : fullDescription;
  const renderDescription = isHomepage ? shortDescription : fullDescription;

  const gd: GlobalDistributionInfo | undefined = release.globalDistribution;
  const showGlobalDistribution = !isHomepage && hasActiveGlobalDistribution(gd);

  // ── Original Premiere Component (Preserved untouched when distribution data is absent) ──
  if (!showGlobalDistribution || !gd) {
    return (
      <>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-y-10 lg:gap-x-12 xl:gap-x-16 items-start w-full">
          
          {/* LEFT COLUMN WRAPPER (Desktop only wrapper, Mobile transparent) */}
          <div className="contents lg:flex lg:flex-col lg:col-span-5 xl:col-span-5 lg:col-start-1 xl:col-start-1 lg:row-start-1 w-full lg:gap-10">
            
            {/* 2. THUMBNAIL (Mobile: 2, Desktop: Left 1) */}
            <div className="order-2 lg:order-none w-full mt-2 lg:mt-0">
              <div className="w-full relative rounded-xl overflow-hidden shadow-2xl bg-black/40 ring-1 ring-white/10 group">
                <div className="aspect-[16/9] w-full relative">
                  {showIframe ? (
                    <ForegroundYouTubeFrame
                      src={`https://www.youtube.com/embed/${release.youtubeId}?autoplay=0&playsinline=1&rel=0&enablejsapi=1`}
                      title={release.canonicalTitle || release.title}
                      referrerPolicy="strict-origin-when-cross-origin"
                      allow="accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                      allowFullScreen
                      className="w-full h-full"
                    />
                  ) : currentArtworkUrl ? (
                    <>
                      <img 
                        src={currentArtworkUrl}
                        alt={release.canonicalTitle || release.title}
                        className="w-full h-full object-contain block bg-[#050810]"
                        onError={() => setImageAttempt(prev => prev + 1)}
                      />
                      <div className="absolute inset-0 ring-1 ring-inset ring-white/10 rounded-xl pointer-events-none" />
                    </>
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center bg-[var(--color-slate)]/20 text-[var(--color-text-tertiary)]">
                      <Sparkles size={32} className="mb-4 opacity-30" />
                      <span className="text-xs tracking-[0.2em] uppercase font-bold opacity-50">Forthcoming Artwork</span>
                    </div>
                  )}
                </div>
                
                {/* Carousel controls for homepage variant if multiple */}
                {isHomepage && totalCount > 1 && (
                  <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex items-center gap-4 bg-[var(--color-midnight)]/90 backdrop-blur-md px-6 py-2 rounded-full border border-white/10 shadow-lg z-20">
                    <button onClick={onPrev} className="text-[var(--color-text-tertiary)] hover:text-[var(--color-gold)] transition-colors"><ChevronLeft size={16} /></button>
                    <div className="flex gap-2">
                      {Array.from({ length: totalCount }).map((_, idx) => (
                        <div key={idx} className={`w-1.5 h-1.5 rounded-full transition-colors ${idx === currentIndex ? 'bg-[var(--color-gold)]' : 'bg-white/20'}`} />
                      ))}
                    </div>
                    <button onClick={onNext} className="text-[var(--color-text-tertiary)] hover:text-[var(--color-gold)] transition-colors"><ChevronRight size={16} /></button>
                  </div>
                )}
              </div>
            </div>

            {/* 4. FACTS (Mobile: 4, Desktop: Left 2) */}
            <div className="order-4 lg:order-none flex flex-col pt-2 lg:pt-0 w-full">
              <div className="grid grid-cols-2 gap-6 mb-10 w-full border-t border-white/5 lg:border-none pt-8 lg:pt-0">
                <div>
                  <h3 className="text-[20px] md:text-[22px] font-serif text-[var(--color-text-tertiary)] mb-2">Premiere Status</h3>
                  <p className="text-[14px] md:text-[15px] font-bold text-white tracking-widest uppercase">{statusDisplay}</p>
                </div>
                <div>
                  <h3 className="text-[20px] md:text-[22px] font-serif text-[var(--color-text-tertiary)] mb-2">Official Premiere</h3>
                  <p className="text-[14px] md:text-[15px] font-bold text-white tracking-widest uppercase">{dateDisplay}</p>
                </div>
              </div>

              {hasAnyFeatures && (
                <div className="w-full">
                  <h3 className="text-[18px] md:text-[20px] font-serif text-[var(--color-gold)]/80 mb-4">Available at Premiere</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {isPremiumTeaserReady && (
                      <div className="flex items-center gap-2 text-[11px] md:text-[12px] bg-white/5 border border-white/10 px-4 py-3 rounded-xl text-white/90 font-medium tracking-wide">
                        <Play size={14} className="text-[var(--color-gold)] shrink-0" /> Premium Teaser
                      </div>
                    )}
                    {isCommentaryReady && (
                      <div className="flex items-center gap-2 text-[11px] md:text-[12px] bg-white/5 border border-white/10 px-4 py-3 rounded-xl text-white/90 font-medium tracking-wide">
                        <Info size={14} className="text-[var(--color-gold)] shrink-0" /> Mystical Commentary
                      </div>
                    )}
                    {isLyricsReady && (
                      <div className="flex items-center gap-2 text-[11px] md:text-[12px] bg-white/5 border border-white/10 px-4 py-3 rounded-xl text-white/90 font-medium tracking-wide">
                        <Subtitles size={14} className="text-[var(--color-gold)] shrink-0" /> Lyrics & Translations
                      </div>
                    )}
                    {isCreditsReady && (
                      <div className="flex items-center gap-2 text-[11px] md:text-[12px] bg-white/5 border border-white/10 px-4 py-3 rounded-xl text-white/90 font-medium tracking-wide">
                        <AlignLeft size={14} className="text-[var(--color-gold)] shrink-0" /> Credits & Notes
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          
          </div>

          {/* RIGHT COLUMN WRAPPER (Desktop only wrapper, Mobile transparent) */}
          <div className="contents lg:flex lg:flex-col lg:col-span-7 xl:col-span-7 lg:col-start-6 xl:col-start-6 lg:row-start-1 pt-2 lg:pt-0">
            
            {/* 1. HEADER (Mobile: 1, Desktop: Right 1) */}
            <div className="order-1 lg:order-none flex flex-col lg:mb-8">
              <div className="mb-5">
                <span className="inline-block border border-[var(--color-gold)]/30 bg-[var(--color-gold)]/10 text-[var(--color-gold)] px-3.5 py-1.5 text-[11px] font-black uppercase tracking-[0.2em] rounded-full backdrop-blur-md">
                  {statusDisplay}
                </span>
              </div>
              
              <div className="text-[11px] md:text-[13px] text-[var(--color-gold)]/70 uppercase tracking-[0.25em] font-bold mb-5 flex items-center gap-2">
                THE PREMIERE ROOM <span className="opacity-50">&middot;</span> SUFIPULSE STUDIO USA
              </div>

              <h2 className="text-[42px] md:text-[48px] font-serif font-medium text-white mb-3 leading-[1.15] tracking-tight text-balance">
                {release.canonicalTitle || release.title}
              </h2>

              <p className="text-[11px] md:text-[13px] text-[var(--color-text-tertiary)] uppercase tracking-[0.2em] font-semibold text-balance">
                {descriptorLine}
              </p>
            </div>

            {/* 3. ABOUT (Mobile: 3, Desktop: Right 2) */}
            <div className="order-3 lg:order-none flex flex-col max-w-[600px] lg:max-w-[700px] lg:mb-8">
              <h3 className="text-[28px] md:text-[32px] font-serif text-[var(--color-gold)] mb-3">About the Release</h3>
              {isHomepage ? (
                <p className="text-[16px] md:text-[18px] text-[var(--color-text-secondary)] leading-[1.8] line-clamp-3">
                  {renderDescription}
                </p>
              ) : (
                <div className="text-[16px] md:text-[18px] text-[var(--color-text-secondary)] leading-[1.8] space-y-4">
                  {fullDescription.split('\n\n').map((para: string, i: number) => <p key={i}>{para}</p>)}
                </div>
              )}
            </div>

            {/* 5. ACTIONS (Mobile: 5, Desktop: Right 3) */}
            <div className="order-5 lg:order-none flex flex-wrap items-center gap-8 pt-4 lg:pt-0">
              <Link 
                href={`/release-detail/${release.slug || release.youtubeId}`}
                className="px-8 py-4 bg-[var(--color-gold)] text-[var(--color-midnight)] hover:bg-white rounded-full font-bold text-[12px] md:text-[14px] uppercase tracking-widest transition-colors shadow-lg flex items-center gap-2"
              >
                {release.premiereCtaLabel || 'Explore the Release'} {!isHomepage && <ArrowRight size={16} />}
              </Link>
              
              {showDynamicCta && (
                <button 
                  onClick={handleDynamicCta}
                  className={`flex items-center gap-2 text-[12px] md:text-[14px] font-bold uppercase tracking-widest transition-colors ${DynamicCtaIcon === Play ? "rounded-full bg-[#FF0000] hover:bg-[#CC0000] !text-white px-5 py-3" : "text-white/60 hover:text-white"}`}
                >
                  <DynamicCtaIcon size={16} /> {dynamicCtaLabel}
                </button>
              )}

              {!isHomepage && (
                <button onClick={() => setShowShare(true)} className="w-12 h-12 flex items-center justify-center rounded-full bg-white/5 hover:bg-white/10 text-white border border-white/10 transition-colors" aria-label="Share">
                  <Share2 size={16} />
                </button>
              )}
            </div>

          </div>

        </div>

        {showShare && ShareModal && (
          <ShareModal
            isOpen={showShare}
            onClose={() => setShowShare(false)}
            title={release.canonicalTitle || release.title}
            canonicalUrl={`https://sufipulse.com/release-detail/${release.slug || release.youtubeId}`}
            context="premiere"
          />
        )}
        
        {showNotify && NotifyMeModal && (
          <NotifyMeModal releaseId={release.id} onClose={() => setShowNotify(false)} />
        )}
      </>
    );
  }

  // ── SP-GDI-02 Shared Canonical Two-Column Premiere & Worldwide Distribution Layout ──
  const canonicalTitle = release.canonicalTitle || release.title;

  const englishTitle =
    (typeof gd.englishTitle === 'string' && gd.englishTitle.trim()) ||
    (typeof release.subtitle === 'string' && release.subtitle.trim()) ||
    null;

  const approvalMeta = gd.approvalStatus
    ? APPROVAL_STATUS_META[gd.approvalStatus] || null
    : null;

  const globalSchedule = formatGlobalReleaseDualTime(
    gd.globalReleaseAt,
    gd.globalReleaseTimezone || 'America/New_York'
  );

  const isGlobalLive =
    gd.approvalStatus === 'live' ||
    (gd.globalReleaseAt && Number.isFinite(Date.parse(gd.globalReleaseAt)) && Date.parse(gd.globalReleaseAt) <= Date.now());

  const rightBadgeLabel = isAudioExperience
    ? (isGlobalLive ? 'Available Worldwide' : 'Upcoming Release')
    : statusDisplay;

  const visibleDestinations: GlobalDistributionDestination[] = Array.isArray(gd.destinations)
    ? gd.destinations.filter(
        (d) => d && d.isVisible !== false && (d.status === 'scheduled' || d.status === 'verified')
      )
    : [];

  const hasWorldwideSection = Boolean(
    approvalMeta ||
      gd.distributor ||
      gd.territories ||
      globalSchedule ||
      visibleDestinations.length > 0
  );

  const hasReleaseInfoSection = Boolean(
    gd.isrc || gd.upc || gd.recordLabel || gd.primaryArtist
  );

  const allDestinationsUnverified =
    visibleDestinations.length > 0 &&
    visibleDestinations.every(
      (d) => !(d.status === 'verified' && d.isVerified === true && isSafeHttpsUrl(d.url))
    );

  return (
    <>
      <div
        data-premiere-distribution="active"
        data-premiere-experience={experience}
        className="mb-14 grid grid-cols-1 lg:grid-cols-12 gap-y-7 lg:gap-y-8 lg:gap-x-12 xl:gap-x-14 lg:items-stretch w-full"
      >
        {/* LEFT COLUMN: Official 16:9 Signature Artwork · Status/Schedule · Worldwide Distribution */}
        <div className="contents lg:flex lg:flex-col lg:col-span-5 lg:col-start-1 lg:row-start-1 w-full lg:gap-5">
          {/* Official 16:9 SufiPulse Signature Artwork */}
          <div className="order-2 lg:order-none w-full">
            <div className="w-full relative rounded-xl overflow-hidden shadow-2xl bg-[#070B14] ring-1 ring-white/10 group">
              <div className="aspect-[16/9] w-full relative">
                {showIframe && !isAudioExperience ? (
                  <ForegroundYouTubeFrame
                    src={`https://www.youtube.com/embed/${release.youtubeId}?autoplay=0&playsinline=1&rel=0&enablejsapi=1`}
                    title={canonicalTitle}
                    referrerPolicy="strict-origin-when-cross-origin"
                    allow="accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                    allowFullScreen
                    className="w-full h-full"
                  />
                ) : currentArtworkUrl ? (
                  <>
                    <img
                      src={currentArtworkUrl}
                      alt={canonicalTitle}
                      className="w-full h-full object-contain block bg-[#050810]"
                      onError={() => setImageAttempt((prev) => prev + 1)}
                    />
                    <div className="absolute inset-0 ring-1 ring-inset ring-white/10 rounded-xl pointer-events-none" />
                  </>
                ) : (
                  <div
                    data-signature-artwork-placeholder="true"
                    className="w-full h-full relative flex flex-col items-center justify-center p-5 text-center bg-gradient-to-b from-[#080C17] via-[#0E1526] to-[#070A12]"
                  >
                    <div className="w-full h-full rounded-lg border border-[var(--color-gold)]/35 bg-[radial-gradient(ellipse_at_center,rgba(232,199,125,0.10)_0%,rgba(7,11,20,0.92)_75%)] flex flex-col items-center justify-center px-5 py-4">
                      <span className="text-[10px] font-bold uppercase tracking-[0.22em] text-[var(--color-gold)]/75 mb-2">
                        SufiPulse Signature Artwork
                      </span>
                      <span className="font-serif text-2xl sm:text-3xl font-bold text-[var(--color-gold)] leading-tight text-balance">
                        {canonicalTitle}
                      </span>
                      {englishTitle && (
                        <span className="mt-1.5 font-serif text-xs sm:text-sm italic text-slate-300 text-balance">
                          {englishTitle}
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Premiere Status / Official Global Release Panel */}
          <div className="order-3 lg:order-none w-full">
            {isAudioExperience ? (
              <div className="rounded-xl border border-white/10 bg-[#0D1526]/80 px-5 py-3.5">
                <h3 className="text-[14px] md:text-[15px] font-serif text-[var(--color-gold)] mb-1">
                  Official Global Release
                </h3>
                {globalSchedule ? (
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                    <p className="text-sm font-bold text-white tracking-wide">
                      {globalSchedule.dateLine}
                    </p>
                    <p className="text-xs font-medium text-slate-300">
                      {globalSchedule.dualTimeLine}
                    </p>
                  </div>
                ) : (
                  <p className="text-xs font-bold text-white tracking-[0.12em] uppercase">
                    To Be Announced
                  </p>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-4 rounded-xl border border-white/10 bg-[#0D1526]/75 px-5 py-4">
                <div className="min-w-0">
                  <h3 className="text-[15px] md:text-[17px] font-serif text-[var(--color-text-tertiary)] mb-1">
                    Premiere Status
                  </h3>
                  <p className="text-xs md:text-[13px] font-bold text-white tracking-[0.14em] uppercase break-words">
                    {statusDisplay}
                  </p>
                </div>
                <div className="min-w-0">
                  <h3 className="text-[15px] md:text-[17px] font-serif text-[var(--color-text-tertiary)] mb-1">
                    Official Premiere
                  </h3>
                  <p className="text-xs md:text-[13px] font-bold text-white tracking-[0.12em] uppercase break-words">
                    {dateDisplay}
                  </p>
                </div>
              </div>
            )}

            {hasAnyFeatures && !isAudioExperience && (
              <div className="mt-4 w-full">
                <h3 className="text-[17px] md:text-[19px] font-serif text-[var(--color-gold)]/80 mb-3">
                  Available at Premiere
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {isPremiumTeaserReady && (
                    <div className="flex items-center gap-2 text-[11px] md:text-[12px] bg-white/5 border border-white/10 px-3.5 py-2.5 rounded-xl text-white/90 font-medium tracking-wide">
                      <Play size={14} className="text-[var(--color-gold)] shrink-0" /> Premium Teaser
                    </div>
                  )}
                  {isCommentaryReady && (
                    <div className="flex items-center gap-2 text-[11px] md:text-[12px] bg-white/5 border border-white/10 px-3.5 py-2.5 rounded-xl text-white/90 font-medium tracking-wide">
                      <Info size={14} className="text-[var(--color-gold)] shrink-0" /> Mystical Commentary
                    </div>
                  )}
                  {isLyricsReady && (
                    <div className="flex items-center gap-2 text-[11px] md:text-[12px] bg-white/5 border border-white/10 px-3.5 py-2.5 rounded-xl text-white/90 font-medium tracking-wide">
                      <Subtitles size={14} className="text-[var(--color-gold)] shrink-0" /> Lyrics &amp; Translations
                    </div>
                  )}
                  {isCreditsReady && (
                    <div className="flex items-center gap-2 text-[11px] md:text-[12px] bg-white/5 border border-white/10 px-3.5 py-2.5 rounded-xl text-white/90 font-medium tracking-wide">
                      <AlignLeft size={14} className="text-[var(--color-gold)] shrink-0" /> Credits &amp; Notes
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Worldwide Distribution */}
          {hasWorldwideSection && (
            <section
              aria-labelledby={`worldwide-distribution-${experience}-${release.id}`}
              className="order-6 lg:order-none w-full lg:flex-1 flex flex-col justify-between rounded-xl border border-white/10 bg-[#0D1526]/85 p-5 sm:p-6 gap-4"
            >
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2.5 pb-3 border-b border-white/[0.08]">
                  <h3
                    id={`worldwide-distribution-${experience}-${release.id}`}
                    className="font-serif text-[20px] md:text-[22px] font-semibold text-[var(--color-gold)] leading-tight"
                  >
                    Worldwide Distribution
                  </h3>
                  {approvalMeta && (
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-bold uppercase tracking-[0.14em] ${approvalMeta.badgeClass}`}
                    >
                      {approvalMeta.verifiedIcon ? (
                        <CheckCircle2 size={12} aria-hidden="true" className="shrink-0" />
                      ) : (
                        <Clock size={12} aria-hidden="true" className="shrink-0" />
                      )}
                      <span>{isAudioExperience ? approvalMeta.label : approvalMeta.detailLabel}</span>
                    </span>
                  )}
                </div>

                {(gd.distributor || gd.territories || (!isAudioExperience && globalSchedule)) && (
                  <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-3.5">
                    {gd.distributor && (
                      <div className="min-w-0">
                        <dt className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">
                          Distributor
                        </dt>
                        <dd className="mt-1 text-sm font-semibold text-white break-words">
                          {gd.distributor}
                        </dd>
                      </div>
                    )}
                    {gd.territories && (
                      <div className="min-w-0">
                        <dt className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">
                          Territories
                        </dt>
                        <dd className="mt-1 text-sm font-semibold text-white break-words">
                          {gd.territories}
                        </dd>
                      </div>
                    )}
                    {!isAudioExperience && globalSchedule && (
                      <div className="min-w-0 sm:col-span-2">
                        <dt className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">
                          Official Global Release
                        </dt>
                        <dd className="mt-1 text-sm font-semibold text-white break-words">
                          {globalSchedule.dateLine} &middot; {globalSchedule.dualTimeLine}
                        </dd>
                      </div>
                    )}
                  </dl>
                )}
              </div>

              {visibleDestinations.length > 0 && (
                <div className="pt-3 border-t border-white/[0.08]">
                  <div className="mb-2.5 flex items-center justify-between gap-2">
                    <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">
                      {allDestinationsUnverified
                        ? 'Scheduled Streaming Destinations'
                        : 'Streaming Destinations'}
                    </span>
                  </div>
                  <div
                    role="list"
                    aria-label="Worldwide streaming distribution destinations"
                    className="flex flex-wrap gap-2"
                  >
                    {visibleDestinations.map((dest) => {
                      const label =
                        STREAMING_PLATFORM_LABELS[dest.platform] || dest.platform;
                      const isClickableVerified =
                        dest.status === 'verified' &&
                        dest.isVerified === true &&
                        isSafeHttpsUrl(dest.url);

                      if (isClickableVerified) {
                        return (
                          <div key={dest.platform} role="listitem" className="min-w-0">
                            <a
                              href={dest.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              data-platform={dest.platform}
                              data-verified="true"
                              className="inline-flex min-w-0 items-center gap-2 rounded-lg border border-emerald-400/25 bg-white/[0.04] hover:bg-white/[0.09] hover:border-emerald-400/45 px-3 py-2 text-xs font-semibold !text-white transition-colors"
                            >
                              <StreamingPlatformLogo platform={dest.platform} />
                              <span className="whitespace-nowrap">{label}</span>
                              <ExternalLink
                                size={11}
                                aria-hidden="true"
                                className="shrink-0 text-emerald-300"
                              />
                            </a>
                          </div>
                        );
                      }

                      return (
                        <div key={dest.platform} role="listitem" className="min-w-0">
                          <span
                            data-platform={dest.platform}
                            data-verified="false"
                            aria-disabled="true"
                            title={`${label} — Scheduled for global distribution`}
                            className="inline-flex min-w-0 items-center gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-xs font-medium text-slate-200 select-none cursor-default"
                          >
                            <StreamingPlatformLogo platform={dest.platform} />
                            <span className="whitespace-nowrap">{label}</span>
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </section>
          )}
        </div>

        {/* RIGHT COLUMN: Status Badge · Institutional ID · Title · About · Release Information */}
        <div className="contents lg:flex lg:flex-col lg:col-span-7 lg:col-start-6 lg:row-start-1 w-full lg:gap-5">
          {/* Header */}
          <div className="order-1 lg:order-none flex flex-col">
            <div className="mb-4">
              <span className="inline-block border border-[var(--color-gold)]/30 bg-[var(--color-gold)]/10 text-[var(--color-gold)] px-3.5 py-1.5 text-[11px] font-black uppercase tracking-[0.2em] rounded-full backdrop-blur-md">
                {rightBadgeLabel}
              </span>
            </div>

            <div className="text-[11px] md:text-[13px] text-[var(--color-gold)]/70 uppercase tracking-[0.25em] font-bold mb-3.5 flex flex-wrap items-center gap-2">
              <span>THE PREMIERE ROOM</span>
              <span className="opacity-50">&middot;</span>
              <span>SUFIPULSE STUDIO USA</span>
            </div>

            <h2 className="text-[36px] sm:text-[42px] md:text-[48px] font-serif font-medium text-white leading-[1.12] tracking-tight text-balance">
              {canonicalTitle}
            </h2>

            {englishTitle && (
              <p className="mt-1.5 font-serif text-[18px] md:text-[22px] italic text-[var(--color-gold)]/90 leading-snug">
                {englishTitle}
              </p>
            )}

            <p className="mt-3 text-[11px] md:text-[12px] text-[var(--color-text-tertiary)] uppercase tracking-[0.2em] font-semibold text-balance">
              {descriptorLine}
            </p>
          </div>

          {/* About the Release */}
          <div className="order-4 lg:order-none flex flex-col">
            <h3 className="text-[24px] md:text-[28px] font-serif text-[var(--color-gold)] mb-2.5">
              About the Release
            </h3>
            <div className="text-[15px] md:text-[17px] text-[var(--color-text-secondary)] leading-[1.75] space-y-3.5">
              {fullDescription.split('\n\n').map((para: string, i: number) => (
                <p key={i}>{para}</p>
              ))}
            </div>
          </div>

          {/* Release Information */}
          {hasReleaseInfoSection && (
            <section
              aria-labelledby={`release-information-${experience}-${release.id}`}
              className="order-5 lg:order-none w-full lg:flex-1 flex flex-col rounded-xl border border-white/10 bg-[#0D1526]/85 p-5 sm:p-6"
            >
              <h3
                id={`release-information-${experience}-${release.id}`}
                className="font-serif text-[20px] md:text-[22px] font-semibold text-[var(--color-gold)] pb-3 mb-4 border-b border-white/[0.08] leading-tight"
              >
                Release Information
              </h3>
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-4">
                {gd.isrc && (
                  <div className="min-w-0">
                    <dt className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">
                      ISRC
                    </dt>
                    <dd className="mt-1 font-mono text-sm md:text-[15px] font-semibold tracking-wider text-white break-all">
                      {gd.isrc}
                    </dd>
                  </div>
                )}
                {gd.upc && (
                  <div className="min-w-0">
                    <dt className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">
                      UPC
                    </dt>
                    <dd className="mt-1 font-mono text-sm md:text-[15px] font-semibold tracking-wider text-white break-all">
                      {gd.upc}
                    </dd>
                  </div>
                )}
                {gd.recordLabel && (
                  <div className="min-w-0">
                    <dt className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">
                      Record Label
                    </dt>
                    <dd className="mt-1 text-sm md:text-[15px] font-semibold text-white break-words">
                      {gd.recordLabel}
                    </dd>
                  </div>
                )}
                {gd.primaryArtist && (
                  <div className="min-w-0">
                    <dt className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">
                      Primary Artist
                    </dt>
                    <dd className="mt-1 text-sm md:text-[15px] font-semibold text-white break-words">
                      {gd.primaryArtist}
                    </dd>
                  </div>
                )}
              </dl>
            </section>
          )}
        </div>

        {/* COMMON BOTTOM ACTION ROW */}
        <div className="order-7 lg:order-none lg:col-span-12 lg:row-start-2 pt-6 border-t border-white/10 flex flex-wrap items-center gap-4 sm:gap-5">
          <Link
            href={`/release-detail/${release.slug || release.youtubeId}`}
            className="px-7 py-3.5 bg-[var(--color-gold)] text-[var(--color-midnight)] hover:bg-white rounded-full font-bold text-xs md:text-sm uppercase tracking-widest transition-colors shadow-lg inline-flex items-center gap-2"
          >
            <span>{release.premiereCtaLabel || 'Explore Release'}</span>
            <ArrowRight size={16} aria-hidden="true" />
          </Link>

          {showDynamicCta && (
            <button
              type="button"
              onClick={handleDynamicCta}
              className={`inline-flex items-center gap-2 rounded-full px-6 py-3.5 text-xs md:text-sm font-bold uppercase tracking-widest transition-colors ${
                DynamicCtaIcon === Play
                  ? 'bg-[#FF0000] hover:bg-[#CC0000] !text-white'
                  : 'border border-white/15 bg-white/[0.04] hover:bg-white/[0.1] text-white'
              }`}
            >
              <DynamicCtaIcon size={16} aria-hidden="true" />
              <span>{dynamicCtaLabel}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowShare(true)}
            aria-label="Share release"
            className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.04] hover:bg-white/[0.1] px-6 py-3.5 text-xs md:text-sm font-bold uppercase tracking-widest text-white transition-colors"
          >
            <Share2 size={16} aria-hidden="true" />
            <span>Share</span>
          </button>
        </div>
      </div>

      {showShare && ShareModal && (
        <ShareModal
          isOpen={showShare}
          onClose={() => setShowShare(false)}
          title={canonicalTitle}
          canonicalUrl={`https://sufipulse.com/release-detail/${release.slug || release.youtubeId}`}
          context="premiere"
        />
      )}

      {showNotify && NotifyMeModal && (
        <NotifyMeModal releaseId={release.id} onClose={() => setShowNotify(false)} />
      )}
    </>
  );
}
