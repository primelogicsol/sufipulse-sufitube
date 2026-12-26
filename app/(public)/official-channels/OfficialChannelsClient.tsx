"use client";
import { PageContainer } from '../../components/layout/PageContainer';
import { Section } from '../../components/layout/Section';
import { PrimaryButton } from '../../components/primitives/PrimaryButton';
import {
    Video,
    Headphones,
    Globe,
    Shield,
    ExternalLink,
    Radio,
    Youtube,
    ArrowRight,
} from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { StudioSpecialistRoster } from '@/app/components/studio/StudioSpecialistRoster';
import { YOUTUBE_CANONICAL_PUBLIC_URL } from '@/lib/youtube-identity';
import type {
    OfficialChannelMetadataItem,
    PublicOfficialChannelCard,
} from '@/lib/official-channels-types';
import { StudioSectionHeader, StudioCardGrid, StudioLinkCard, StudioGovernancePanel } from '../../components/studio/StudioLayoutComponents';
import { OfficialChannelPlatformIcon } from './OfficialChannelPlatformIcon';

function ChannelInstitutionalMetadataPanel({
    items,
    surfaceClassName = 'bg-black/20',
}: {
    items: OfficialChannelMetadataItem[];
    surfaceClassName?: string;
}) {
    if (!items || items.length === 0) return null;
    return (
        <dl
            data-institutional-metadata="true"
            className={`p-5 ${surfaceClassName} border border-white/5 rounded-2xl h-full flex-1 grid grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-3`}
        >
            {items.map((item) => (
                <div key={item.label} className="min-w-0">
                    <dt className="text-[9px] text-neutral-600 font-black uppercase tracking-[0.25em] mb-1 break-words">
                        {item.label}
                    </dt>
                    <dd className="text-neutral-300 text-xs font-medium leading-snug break-words">
                        {item.value}
                    </dd>
                </div>
            ))}
        </dl>
    );
}

function OfficialChannelCard({ platform }: { platform: PublicOfficialChannelCard }) {
    const hasMetadata = Boolean(platform.metadata && platform.metadata.length > 0);

    return (
        <div
            data-channel-card={platform.id}
            className="elite-card official-channel-card min-w-0 p-4 sm:p-10 flex flex-col group hover:border-amber-400/30 transition-all shadow-2xl"
        >
            {/* Zone 01: Platform icon and title */}
            <div data-zone="zone-01" className="pb-4 flex items-start">
                <div className="flex items-center gap-4 min-w-0 w-full">
                    <div className="p-3 shrink-0 bg-white/[0.03] rounded-xl border border-white/10 group-hover:border-amber-400/20 transition-colors">
                        <OfficialChannelPlatformIcon
                            channelId={platform.id}
                            iconKey={platform.iconKey}
                            className="w-6 h-6 text-neutral-400 group-hover:text-amber-400 transition-colors"
                        />
                    </div>
                    <h3 className="text-xl font-bold text-white tracking-tight leading-snug break-words min-w-0">
                        {platform.name}
                    </h3>
                </div>
            </div>

            {/* Zone 02: Status badge, always on its own aligned row */}
            <div data-zone="zone-02" className="pb-6 flex items-start">
                {platform.badgeTone === 'verified' ? (
                    <span className="inline-flex items-center max-w-full text-[9px] font-black text-emerald-500 uppercase tracking-widest bg-emerald-500/5 px-3 py-1 rounded-full border border-emerald-500/10 leading-relaxed whitespace-normal break-words">
                        {platform.status}
                    </span>
                ) : (
                    <span className="inline-flex items-center max-w-full text-[9px] font-black text-amber-500/70 uppercase tracking-widest bg-amber-500/5 px-3 py-1 rounded-full border border-amber-500/10 leading-relaxed whitespace-normal break-words">
                        {platform.status}
                    </span>
                )}
            </div>

            {/* Zone 03: Platform description */}
            <div data-zone="zone-03" className="pb-6">
                <p className="text-neutral-400 text-base leading-relaxed break-words">
                    {platform.description}
                </p>
            </div>

            {/* Zone 04: Distribution Purpose panel */}
            <div data-zone="zone-04" className="flex flex-col">
                <div
                    data-purpose-panel="true"
                    className="p-6 bg-black/20 border border-white/5 rounded-2xl h-full flex-1 flex flex-col justify-start"
                >
                    <p className="text-[9px] text-neutral-600 font-black uppercase tracking-[0.4em] mb-2">
                        Distribution Purpose
                    </p>
                    <p className="text-neutral-300 text-xs font-medium leading-relaxed uppercase tracking-wider break-words">
                        {platform.purpose}
                    </p>
                </div>
            </div>

            {/* Zone 05: Institutional metadata panel (consistent across every card) */}
            <div data-zone="zone-05" className="flex flex-col">
                {hasMetadata ? (
                    <div className="pt-4 h-full flex-1 flex flex-col">
                        <ChannelInstitutionalMetadataPanel items={platform.metadata} />
                    </div>
                ) : null}
            </div>

            {/* Zone 06: Action button or disabled verification status */}
            <div data-zone="zone-06" className="pt-8 flex flex-col justify-end">
                {platform.activeUrl ? (() => {
                    const platformSlug = platform.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
                    const trackUrl = `/api/track-click?type=playlist&slug=${platformSlug}&action=brand_asset_click&assetType=${platformSlug === 'youtube' ? 'youtube_channel' : platformSlug}&assetName=${encodeURIComponent(platform.name)}&sourcePage=official-channels&redirect=${encodeURIComponent(platform.activeUrl)}`;
                    return (
                        <a
                            href={trackUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="w-full h-full flex-1 py-4 px-4 text-center bg-white/[0.03] hover:bg-white/5 border border-white/10 rounded-xl flex items-center justify-center gap-3 text-[10px] font-black uppercase tracking-[0.3em] text-neutral-400 hover:text-white transition-all"
                        >
                            <span>{platform.buttonText}</span> <ExternalLink size={12} className="shrink-0" />
                        </a>
                    );
                })() : (
                    <div className="w-full h-full flex-1 py-4 px-4 text-center bg-white/[0.02] border border-white/5 rounded-xl flex items-center justify-center gap-3 text-[10px] font-black uppercase tracking-[0.3em] text-neutral-600 cursor-not-allowed">
                        <span>{platform.inactiveButtonText}</span>
                    </div>
                )}
            </div>
        </div>
    );
}

interface OfficialChannelsClientProps {
    ownedRadioBanner?: PublicOfficialChannelCard | null;
    platforms: PublicOfficialChannelCard[];
}

export default function OfficialChannelsClient({ ownedRadioBanner, platforms }: OfficialChannelsClientProps) {
    const digitalMandates = [
        {
            icon: Video,
            title: 'Video Archive',
            description: 'Official release publications and visual documentation across verified visual platforms.'
        },
        {
            icon: Headphones,
            title: 'Audio Distribution',
            description: 'Structured streaming access and high-fidelity audio presence across global networks.'
        },
        {
            icon: Globe,
            title: 'Global Outreach',
            description: 'Cross-regional accessibility and public engagement through authorized digital channels.'
        },
        {
            icon: Shield,
            title: 'Institutional Verification',
            description: 'All official channels are maintained under centralized governance and archival oversight.'
        }
    ];

    const sufiFmMetadata: OfficialChannelMetadataItem[] = ownedRadioBanner?.metadata?.length
        ? ownedRadioBanner.metadata
        : [
              { label: 'Broadcast Identity', value: 'SufiPulse USA' },
              { label: 'Channel Layer', value: 'Owned Digital Radio' },
              { label: 'Broadcast Reach', value: 'Worldwide' },
          ];

    return (
        <>
            {/* Cinematic Hero Section with /banner24.png */}
            <section className="relative w-full min-h-[85vh] md:min-h-[90vh] flex flex-col justify-center overflow-hidden bg-[var(--color-midnight)] pb-16 md:pb-24 border-b border-[var(--color-border)] hero-bleed">
                {/* Cinematic Background Banner */}
                <div className="absolute inset-0 z-0 pointer-events-none">
                    <Image
                        src="/banner24.png"
                        alt="SufiPulse SufiTube & Official Verified Digital Channels"
                        fill
                        priority
                        quality={95}
                        className="object-cover object-center scale-105 transform motion-safe:animate-fade-in"
                    />
                    {/* Layered brand gradient overlays */}
                    <div className="absolute inset-0 bg-gradient-to-b from-[var(--color-midnight)]/90 via-[var(--color-midnight)]/75 to-[var(--color-midnight)]" />
                    <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,_var(--tw-gradient-stops))] from-transparent via-[var(--color-midnight)]/70 to-[var(--color-midnight)]" />
                </div>

                {/* Hero Content */}
                <div className="relative z-10 pt-20 md:pt-32">
                    <PageContainer>
                        <div className="max-w-5xl mx-auto text-center">
                            <div className="mb-6 inline-flex items-center gap-2 px-4 py-1 border border-[var(--color-gold)]/30 rounded-full bg-[var(--color-midnight)]/80 backdrop-blur-md shadow-lg shadow-[var(--color-gold)]/5">
                                <span className="w-2 h-2 rounded-full bg-[var(--color-gold)] animate-pulse" />
                                <span className="text-[11px] md:text-xs text-[var(--color-gold)] uppercase tracking-widest font-semibold">
                                    SufiPulse USA — Digital Distribution & Broadcast
                                </span>
                            </div>

                            <h1 className="font-serif text-[var(--text-hero)] font-bold text-[var(--color-text-primary)] mb-6 leading-[1.1] tracking-tight drop-shadow-md">
                                Official Channels & Broadcast<br className="hidden md:block" />{" "}
                                <span className="bg-gradient-to-r from-[#FDE68A] via-[var(--color-gold)] to-[#FDE68A] bg-clip-text text-transparent">
                                    SufiTube (Verified Presence)
                                </span>
                            </h1>

                            <p className="text-base sm:text-lg md:text-xl text-[var(--color-text-secondary)] leading-[var(--leading-relaxed)] font-light max-w-3xl mx-auto mb-10 drop-shadow">
                                SufiPulse maintains verified digital broadcast endpoints across YouTube, Spotify, Apple Music, and global social channels for release publication, continuous radio streaming, and institutional communication.
                            </p>

                            <div className="flex flex-col sm:flex-row items-center justify-center gap-5 mb-14">
                                <a 
                                    href={YOUTUBE_CANONICAL_PUBLIC_URL}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="px-8 py-3.5 bg-[var(--color-gold)] hover:bg-[#FDE68A] text-[var(--color-midnight)] font-bold rounded-[var(--radius-sm)] shadow-xl transition-all uppercase tracking-wider text-sm flex items-center gap-2"
                                >
                                    <Youtube className="w-4 h-4" /> YouTube Channel
                                </a>
                                <Link href="/releases">
                                    <PrimaryButton variant="outline" size="medium" className="px-8 py-3.5 backdrop-blur-md">
                                        Browse All Releases
                                    </PrimaryButton>
                                </Link>
                            </div>

                            {/* Digital Mandates Strip */}
                            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 md:gap-6 pt-10 border-t border-[var(--color-border-strong)] bg-[var(--color-midnight)]/60 rounded-2xl p-6 backdrop-blur-md shadow-2xl border border-white/5">
                                {digitalMandates.map((item, idx) => (
                                    <div key={idx} className="text-center p-2">
                                        <item.icon className="w-7 h-7 text-[var(--color-gold)] mx-auto mb-2 opacity-90" />
                                        <div className="text-sm md:text-base font-bold text-[var(--color-text-primary)] mb-1">
                                            {item.title}
                                        </div>
                                        <div className="text-[11px] text-[var(--color-text-tertiary)] leading-snug line-clamp-2">
                                            {item.description}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    </PageContainer>
                </div>
            </section>

            <Section background="slate" spacing="normal">
                <PageContainer>
                    <div className="max-w-6xl mx-auto">
                        <StudioSectionHeader 
                            title="Digital Mandate & Distribution Scope"
                            subtitle="Digital platforms function as distribution endpoints. They do not replace institutional governance or archival authority."
                        />

                        <StudioCardGrid cols={4}>
                            {digitalMandates.map((item, idx) => (
                                <StudioLinkCard 
                                    key={idx}
                                    icon={item.icon}
                                    title={item.title}
                                    description={item.description}
                                />
                            ))}
                        </StudioCardGrid>
                    </div>
                </PageContainer>
            </Section>

            <Section background="midnight" spacing="normal">
                <PageContainer>
                    <div className="max-w-6xl mx-auto">
                        <StudioSectionHeader 
                            title="Verified Distribution Platforms"
                            subtitle="Owned and verified institutional channels alongside distribution destinations pending individual availability confirmation"
                        />

                        <div className="space-y-8">
                            {/* ── SufiPulse Radio — Owned Layer ───────────────────────────────── */}
                            <div id="sufi-fm" className="scroll-mt-28 elite-card p-10 md:p-12 border-amber-400/20 bg-gradient-to-br from-amber-400/5 to-transparent relative overflow-hidden group">
                                <div className="absolute top-0 right-0 p-12 opacity-5 group-hover:opacity-10 transition-opacity">
                                    <Radio size={160} className="text-amber-400" />
                                </div>
                                
                                <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-10">
                                    <div className="flex-1 space-y-6">
                                        <div className="flex items-center gap-4">
                                            <div className="p-4 bg-amber-400/10 rounded-2xl border border-amber-400/20">
                                                <Radio className="w-8 h-8 text-amber-400" />
                                            </div>
                                            <div>
                                                <h3 className="text-3xl font-bold text-white tracking-tight">
                                                    {ownedRadioBanner?.name || 'Sufi FM by SufiPulse USA'}
                                                </h3>
                                                <span className="text-[10px] font-black text-amber-400 bg-amber-400/5 border border-amber-400/10 px-3 py-1 rounded-full uppercase tracking-widest mt-2 inline-block">
                                                    {ownedRadioBanner?.status || 'Awaiting Broadcast Clearance'}
                                                </span>
                                            </div>
                                        </div>
                                        <p className="text-neutral-400 text-lg leading-relaxed font-light">
                                            {ownedRadioBanner?.description ||
                                                'Dedicated digital radio destination for planned continuous programming, authorized music and curated spiritual soundscapes. Public broadcasting has not yet begun.'}
                                        </p>
                                        <div className="p-6 bg-black/40 border border-white/5 rounded-2xl">
                                            <p className="text-[9px] text-neutral-600 font-black uppercase tracking-[0.4em] mb-2">Institutional Purpose</p>
                                            <p className="text-neutral-300 text-sm font-medium">
                                                {ownedRadioBanner?.purpose ||
                                                    'The planned continuous radio endpoint complements SufiTube video releases and SufiWave on-demand audio, subject to rights review and final broadcast authorization.'}
                                            </p>
                                        </div>
                                        <ChannelInstitutionalMetadataPanel
                                            items={sufiFmMetadata}
                                            surfaceClassName="bg-black/40"
                                        />
                                    </div>
                                    <div className="shrink-0">
                                        <a 
                                            href={`/api/track-click?type=playlist&slug=sufipulse-radio&action=brand_asset_click&assetType=website&assetName=SufiPulse+Radio&sourcePage=official-channels&redirect=${encodeURIComponent(ownedRadioBanner?.activeUrl || '/sufi-fm')}`}
                                            className="px-10 py-5 bg-amber-400 text-black font-black uppercase text-[11px] tracking-[0.3em] rounded-xl hover:bg-amber-500 transition-all flex items-center justify-center gap-3 shadow-2xl"
                                        >
                                            {ownedRadioBanner?.buttonText || 'View Sufi FM'} <ArrowRight size={14} />
                                        </a>
                                    </div>
                                </div>
                            </div>

                            {/* ── Directory Grid — Shared 6-Zone Universal Component ─────────── */}
                            <div className="grid grid-cols-1 gap-8 md:grid-cols-2 md:gap-x-8 md:gap-y-0 official-channels-card-grid">
                                {platforms.map((platform) => (
                                    <OfficialChannelCard key={platform.id} platform={platform} />
                                ))}
                            </div>
                        </div>
                    </div>
                </PageContainer>
            </Section>

            <Section background="slate" spacing="normal">
                <PageContainer>
                    <div className="max-w-6xl mx-auto">
                        <StudioSectionHeader 
                            title="Operational Clarity"
                            subtitle="Defining the relationship between institutional authority and digital endpoints"
                        />

                        <div className="elite-card p-10 md:p-12 mb-12">
                            <div className="grid md:grid-cols-2 gap-x-12 gap-y-6">
                                {[
                                    'Digital channels are distribution extensions',
                                    'Governance remains strictly centralized',
                                    'Content integrity precedes publication',
                                    'Public presence does not override institutional process'
                                ].map((item, idx) => (
                                    <div key={idx} className="flex items-center gap-4 group">
                                        <div className="w-1.5 h-1.5 rounded-full bg-amber-400 group-hover:shadow-[0_0_10px_rgba(212,175,55,0.6)] transition-all" />
                                        <p className="text-neutral-300 text-[11px] font-bold uppercase tracking-widest">{item}</p>
                                    </div>
                                ))}
                            </div>
                        </div>

                        <div className="bg-black/20 border border-white/5 rounded-xl p-8 text-center max-w-3xl mx-auto shadow-xl">
                            <p className="text-neutral-500 text-sm leading-relaxed italic">
                                &quot;Digital publication does not replace archival authority or registry validation. Authentic presence is anchored in governance.&quot;
                            </p>
                        </div>
                    </div>
                </PageContainer>
            </Section>

            <StudioSpecialistRoster areas={['distribution']} heading="Global Distribution & Cultural Outreach Specialists" description="Official channel publishing, Kashmir cultural partnerships and community distribution" />
            <StudioGovernancePanel 
                title="Structural Boundaries"
                description="Official channels follow institutional protocols. No commercial brand partnerships or independent publications occur outside the documented governance workflow."
                primaryCTA={{ label: "View Governance Charter", href: "/governance/mithaq" }}
                shieldText="Governed Digital Presence"
                background="midnight"
            />

            {/* Official Identity cross-link */}
            <Section background="slate" spacing="compact">
                <PageContainer>
                    <div className="max-w-4xl mx-auto text-center py-4">
                        <p className="text-[var(--color-text-tertiary)] text-sm mb-3">
                            Want to understand how SufiPulse determines official identity and affiliation?
                        </p>
                        <Link
                            href="/official-identity"
                            className="inline-flex items-center gap-2 text-[var(--color-gold)] hover:underline text-sm font-semibold"
                        >
                            <Shield className="w-4 h-4" />
                            Official Identity — Verify SufiPulse affiliation
                        </Link>
                    </div>
                </PageContainer>
            </Section>

            <style jsx global>{`
                .elite-card {
                    background: rgba(18, 18, 18, 0.4);
                    backdrop-filter: blur(12px);
                    border: 1px solid rgba(255, 255, 255, 0.04);
                    border-radius: 32px;
                    box-shadow: 
                        0 20px 40px rgba(0,0,0,0.4),
                        inset 0 1px 1px rgba(255,255,255,0.02);
                }

                @media (min-width: 768px) {
                    .official-channels-card-grid {
                        display: grid;
                        grid-template-columns: repeat(2, minmax(0, 1fr));
                        column-gap: 2rem;
                        row-gap: 0;
                    }

                    .official-channel-card {
                        display: grid;
                        grid-row: span 6;
                        grid-template-rows: subgrid;
                        row-gap: 0;
                        margin-bottom: 2rem;
                    }

                    .official-channel-card:last-child,
                    .official-channel-card:nth-child(odd):nth-last-child(2) {
                        margin-bottom: 0;
                    }
                }
            `}</style>
        </>
    );
}
