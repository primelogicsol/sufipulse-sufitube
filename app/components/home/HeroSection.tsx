import Link from 'next/link';
import Image from 'next/image';
import { Play, AudioLines, Radio, CalendarDays } from 'lucide-react';
import { PageContainer } from '../layout/PageContainer';
import { CountUp } from '../ui/CountUp';
import { DilSeDilTakSignature, HeroHeartbeatStyles } from './DilSeDilTakSignature';
import { HeroContributorInvite } from './HeroContributorInvite';

interface HeroSectionProps {
  kpiStats: {
    releases: number;
    writers: number;
    institutions: number;
    globalReachImpressions?: number;
    countriesCount?: number;
  };
}

export function HeroSection({ kpiStats }: HeroSectionProps) {
  return (
    <section className="relative w-full min-h-[85vh] md:min-h-[90vh] flex flex-col justify-center overflow-hidden bg-[var(--color-midnight)] pb-16 md:pb-24 border-b border-[var(--color-border)] hero-bleed">
      <HeroHeartbeatStyles />
      {/* Cinematic Background Banner */}
      <div className="absolute inset-0 z-0 pointer-events-none">
        <Image
          src="/banner1.png"
          alt="SufiPulse Studio Cinematic Session"
          fill
          priority
          quality={95}
          className="object-cover object-center scale-105 transform motion-safe:animate-fade-in"
        />
        {/* Layered brand gradient overlays */}
        <div className="absolute inset-0 bg-gradient-to-b from-[var(--color-midnight)]/90 via-[var(--color-midnight)]/75 to-[var(--color-midnight)]" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,_var(--tw-gradient-stops))] from-transparent via-[var(--color-midnight)]/70 to-[var(--color-midnight)]" />
      </div>

      {/* Content */}
      <div className="relative z-10 pt-20 md:pt-32">
        <PageContainer>
          <div className="max-w-5xl mx-auto text-center">
            <div className="mb-6 inline-flex items-center gap-2 px-4 py-1 border border-[var(--color-gold)]/30 rounded-full bg-[var(--color-midnight)]/80 backdrop-blur-md shadow-lg shadow-[var(--color-gold)]/5">
              <span className="w-2 h-2 rounded-full bg-[var(--color-gold)] animate-pulse shrink-0" />
              <span className="text-[11px] md:text-xs text-[var(--color-gold)] uppercase tracking-widest font-semibold">
                Global Sufi Media Network · Rooted in Kashmir, Created for the World
              </span>
            </div>

            <h1 className="mb-5">
              <span className="flex flex-col md:flex-row items-center md:items-baseline justify-center gap-1.5 md:gap-4 lg:gap-5">
                <span className="font-serif text-5xl sm:text-6xl md:text-6xl lg:text-7xl font-bold text-[var(--color-text-primary)] leading-tight tracking-tight drop-shadow-md">
                  SufiPulse
                </span>
                <DilSeDilTakSignature />
              </span>
              <span className="block mt-3 md:mt-3.5 font-sans text-2xl sm:text-3xl md:text-4xl font-medium text-[var(--color-gold)] leading-snug tracking-normal drop-shadow-md">
                Where Sacred Art Awakens Consciousness
              </span>
            </h1>

            <p className="text-base sm:text-lg md:text-xl text-[var(--color-text-secondary)] max-w-3xl mx-auto mb-3.5 leading-[var(--leading-relaxed)] font-light drop-shadow">
              Experience original Sufi music, sacred Kalam and mystical poetry through cinematic
              videos, immersive audio and forthcoming digital radio.
            </p>

            <p className="text-xs sm:text-sm text-[var(--color-text-tertiary)] max-w-3xl mx-auto mb-7 leading-relaxed tracking-wide">
              <Link href="/official-identity" className="hover:text-[var(--color-gold)] transition-colors">
                SufiPulse USA
              </Link>{' '}
              ·{' '}
              <Link href="/studio" className="hover:text-[var(--color-gold)] transition-colors">
                SufiPulse Studio USA
              </Link>{' '}
              · Managed by Dr. Kumar Foundation USA
            </p>

            {/* Four Compact, Equally Prominent Platform CTAs */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3 max-w-sm sm:max-w-2xl mx-auto mb-3.5">
              <Link
                href="/releases"
                className="inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-transparent px-4 py-2.5 text-sm font-semibold shadow-md transition-colors bg-[#FF0000] hover:bg-[#CC0000] !text-white hover:!text-white focus-visible:!text-white visited:!text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#0F172A]"
              >
                <Play size={16} aria-hidden="true" className="shrink-0" />
                SufiTube
              </Link>
              <Link
                href="/sufiwave"
                className="inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-transparent px-4 py-2.5 text-sm font-semibold shadow-md transition-colors bg-[#B89958] hover:bg-[#CEB477] !text-[#101010] hover:!text-[#101010] focus-visible:!text-[#101010] visited:!text-[#101010] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#0F172A]"
              >
                <AudioLines size={16} aria-hidden="true" className="shrink-0" />
                SufiWave
              </Link>
              <Link
                href="/sufi-fm"
                className="inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-transparent px-4 py-2.5 text-sm font-semibold shadow-md transition-colors bg-[#1D4ED8] hover:bg-[#1E40AF] !text-white hover:!text-white focus-visible:!text-white visited:!text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#0F172A]"
              >
                <Radio size={16} aria-hidden="true" className="shrink-0" />
                Sufi FM
              </Link>
              <Link
                href="/release-premieres"
                className="inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-white/10 px-4 py-2.5 text-sm font-semibold shadow-md transition-colors bg-[#25354D] hover:bg-[#344963] !text-white hover:!text-white focus-visible:!text-white visited:!text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#0F172A]"
              >
                <CalendarDays size={16} aria-hidden="true" className="shrink-0" />
                Premieres
              </Link>
            </div>

            {/* Secondary Contributor Invitation CTA */}
            <div className="mb-12 md:mb-14 flex justify-center">
              <HeroContributorInvite />
            </div>

            {/* KPI Counter Strip */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 md:gap-8 pt-10 border-t border-[var(--color-border-strong)] bg-[var(--color-midnight)]/60 rounded-2xl p-6 backdrop-blur-md shadow-2xl border border-white/5">
              <Link href="/releases" className="group block">
                <div className="text-[var(--text-2xl)] md:text-[var(--text-3xl)] font-bold mb-1 text-[var(--color-gold)] group-hover:scale-105 transition-transform tabular-nums">
                  <CountUp target={kpiStats.releases} style={{ color: 'var(--color-gold)' }} />
                </div>
                <div className="text-[10px] md:text-[var(--text-xs)] text-[var(--color-text-tertiary)] uppercase tracking-widest font-semibold group-hover:text-amber-400 transition-colors">
                  Published Releases
                </div>
              </Link>

              <Link href="/literary-journal" className="group block">
                <div className="text-[var(--text-2xl)] md:text-[var(--text-3xl)] font-bold mb-1 text-[var(--color-gold)] group-hover:scale-105 transition-transform tabular-nums">
                  <CountUp target={kpiStats.writers} style={{ color: 'var(--color-gold)' }} />
                </div>
                <div className="text-[10px] md:text-[var(--text-xs)] text-[var(--color-text-tertiary)] uppercase tracking-widest font-semibold group-hover:text-amber-400 transition-colors">
                  Active Writers
                </div>
              </Link>

              <Link href="#global-reach-index" className="group block">
                <div className="text-[var(--text-2xl)] md:text-[var(--text-3xl)] font-bold mb-1 text-[var(--color-gold)] group-hover:scale-105 transition-transform tabular-nums">
                  <CountUp
                    target={Number(((kpiStats.globalReachImpressions || 1048614) / 1_000_000).toFixed(2))}
                    decimals={2}
                    suffix="M"
                    style={{ color: 'var(--color-gold)' }}
                  />
                </div>
                <div className="text-[10px] md:text-[var(--text-xs)] text-[var(--color-text-tertiary)] uppercase tracking-widest font-semibold group-hover:text-amber-400 transition-colors">
                  Global Reach Index
                </div>
              </Link>

              <Link href="#global-reach-index" className="group block">
                <div className="text-[var(--text-2xl)] md:text-[var(--text-3xl)] font-bold mb-1 text-[var(--color-gold)] group-hover:scale-105 transition-transform tabular-nums">
                  <CountUp target={kpiStats.countriesCount || 55} style={{ color: 'var(--color-gold)' }} />
                </div>
                <div className="text-[10px] md:text-[var(--text-xs)] text-[var(--color-text-tertiary)] uppercase tracking-widest font-semibold group-hover:text-amber-400 transition-colors">
                  Countries Reached
                </div>
              </Link>
            </div>
          </div>
        </PageContainer>
      </div>
    </section>
  );
}
