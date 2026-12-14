import Link from 'next/link';
import Image from 'next/image';
import { Play, AudioLines, Radio, CalendarDays, ArrowRight, Users } from 'lucide-react';
import { PageContainer } from '../layout/PageContainer';

const PLATFORMS = [
  {
    name: 'SufiTube',
    signature: 'Nazar Se Dil Tak',
    description: 'Cinematic Sufi music videos',
    cta: 'Watch Videos',
    href: '/releases',
    image: '/banner28.png',
    imageAlt: 'SufiTube cinematic video screening studio',
    icon: Play,
    badgeBg: 'bg-[#FF0000] text-white',
    borderHover: 'hover:border-[#FF0000]/50',
    ctaColor: 'text-[#FF4D4D] group-hover:text-[#FF6B6B]',
    dotColor: 'bg-[#FF0000]',
    statusLabel: null,
  },
  {
    name: 'SufiWave',
    signature: 'Sur Se Rooh Tak',
    description: 'On-demand audio experiences',
    cta: 'Listen Now',
    href: '/sufiwave',
    image: '/banner8.png',
    imageAlt: 'SufiWave audio listening studio',
    icon: AudioLines,
    badgeBg: 'bg-[#B89958] text-[#101010]',
    borderHover: 'hover:border-[#E8C77D]/50',
    ctaColor: 'text-[#E8C77D] group-hover:text-[#F3DBA3]',
    dotColor: 'bg-[#E8C77D]',
    statusLabel: null,
  },
  {
    name: 'Sufi FM',
    signature: 'Awaaz Se Dil Tak',
    description: 'Forthcoming digital radio',
    cta: 'Explore Station',
    href: '/sufi-fm',
    image: '/banner-sufi-fm-studio.jpg',
    imageAlt: 'Sufi FM digital radio broadcasting studio',
    icon: Radio,
    badgeBg: 'bg-[#1D4ED8] text-white',
    borderHover: 'hover:border-[#60A5FA]/50',
    ctaColor: 'text-[#60A5FA] group-hover:text-[#93C5FD]',
    dotColor: 'bg-[#3B82F6]',
    statusLabel: 'Pre-Launch',
  },
  {
    name: 'Premieres',
    signature: 'Intezaar Se Deedaar Tak',
    description: 'Exclusive upcoming releases',
    cta: 'Discover Premieres',
    href: '/release-premieres',
    image: '/banner5.png',
    imageAlt: 'SufiPulse Premiere Room preview stage',
    icon: CalendarDays,
    badgeBg: 'bg-[#25354D] text-white border border-white/15',
    borderHover: 'hover:border-slate-400/45',
    ctaColor: 'text-slate-200 group-hover:text-[#E8C77D]',
    dotColor: 'bg-slate-300',
    statusLabel: null,
  },
] as const;

export function PlatformDiscovery() {
  return (
    <section
      id="explore-world-of-sufipulse"
      aria-labelledby="network-title"
      className="scroll-mt-28 relative py-14 md:py-16 bg-[var(--color-midnight)] border-b border-[var(--color-border)]"
    >
      <PageContainer>
        <div className="max-w-6xl mx-auto">
          <div className="text-center mb-10">
            <div className="inline-block px-3 py-1 bg-[var(--color-gold)]/10 border border-[var(--color-gold)]/30 rounded-full text-[11px] text-[var(--color-gold)] uppercase tracking-widest font-semibold mb-3">
              The Art of Awakening
            </div>
            <h2
              id="network-title"
              className="font-serif text-2xl sm:text-3xl md:text-4xl font-bold text-[var(--color-text-primary)] mb-2 tracking-tight"
            >
              Explore the World of SufiPulse
            </h2>
            <p className="font-serif italic text-base sm:text-lg text-[var(--color-text-secondary)]">
              Four pathways to consciousness through sacred art.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {PLATFORMS.map((platform) => {
              const Icon = platform.icon;
              return (
                <Link
                  key={platform.name}
                  href={platform.href}
                  className={`group !no-underline hover:!no-underline relative flex flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#111927]/85 shadow-xl transition-all duration-300 hover:-translate-y-0.5 ${platform.borderHover} focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-gold)]`}
                >
                  {/* Platform Hero Imagery Header */}
                  <div className="relative h-36 w-full overflow-hidden bg-[#0B111E]">
                    <Image
                      src={platform.image}
                      alt={platform.imageAlt}
                      fill
                      sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 25vw"
                      quality={85}
                      className="object-cover object-center transition-transform duration-500 group-hover:scale-105"
                    />
                    <div
                      className="absolute inset-0"
                      style={{
                        background:
                          'linear-gradient(180deg, rgba(11,17,30,0.25) 0%, rgba(11,17,30,0.52) 58%, rgba(17,25,39,0.98) 100%)',
                      }}
                    />

                    {/* Top-left Platform Pill */}
                    <span
                      className={`absolute top-3 left-3 inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold shadow-md ${platform.badgeBg}`}
                    >
                      <Icon size={13} aria-hidden="true" className="shrink-0" />
                      {platform.name}
                    </span>

                    {/* Pre-Launch Badge for Sufi FM */}
                    {platform.statusLabel && (
                      <span className="absolute top-3 right-3 inline-flex items-center gap-1.5 rounded-full border border-amber-400/35 bg-[#0B111E]/90 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-amber-300 backdrop-blur-sm">
                        <span className="h-1.5 w-1.5 rounded-full bg-amber-400 animate-pulse" />
                        {platform.statusLabel}
                      </span>
                    )}
                  </div>

                  {/* Card Body */}
                  <div className="flex flex-1 flex-col justify-between p-5">
                    <div>
                      <div className="flex items-center gap-2 mb-1">
                        <span className={`h-2 w-2 rounded-full shrink-0 ${platform.dotColor}`} />
                        <h3 className="font-serif text-lg font-bold text-[var(--color-text-primary)] leading-snug">
                          {platform.name}
                        </h3>
                      </div>
                      <p className="font-serif italic text-[15px] text-[#E8C77D] mb-2 leading-snug">
                        {platform.signature}
                      </p>
                      <p className="text-xs sm:text-sm text-[var(--color-text-secondary)] leading-relaxed">
                        {platform.description}
                      </p>
                    </div>

                    <div
                      className={`mt-4 pt-3 border-t border-white/5 inline-flex items-center gap-1.5 text-xs font-bold tracking-wide transition-colors ${platform.ctaColor}`}
                    >
                      <span>{platform.cta}</span>
                      <ArrowRight
                        size={13}
                        aria-hidden="true"
                        className="transition-transform duration-200 group-hover:translate-x-0.5"
                      />
                    </div>
                  </div>
                </Link>
              );
            })}
          </div>

          {/* Fifth Participation Pillar Bar */}
          <a
            href="#contributors"
            className="mt-5 flex flex-wrap items-center justify-center gap-2.5 rounded-xl border border-emerald-400/25 bg-emerald-400/[0.05] px-5 py-3.5 text-center transition-colors hover:bg-emerald-400/[0.1] hover:border-emerald-400/40"
          >
            <Users size={17} aria-hidden="true" className="text-[#4ADE80] shrink-0" />
            <span className="text-xs sm:text-sm font-bold text-white">Contributors</span>
            <span aria-hidden="true" className="text-white/35 hidden sm:inline">
              ·
            </span>
            <span className="text-xs sm:text-sm text-slate-300">
              Writers, Vocalists, Producers, Literary Contributors &amp; Radio Jockeys
            </span>
            <span className="inline-flex items-center gap-1 text-xs sm:text-sm font-semibold text-[#4ADE80]">
              Explore Roles <ArrowRight size={14} aria-hidden="true" />
            </span>
          </a>
        </div>
      </PageContainer>
    </section>
  );
}
