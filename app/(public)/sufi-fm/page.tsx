import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import {
  Radio,
  Play,
  Mic2,
  Headphones,
  CalendarDays,
  Globe2,
  AudioLines,
  CheckCircle2,
  Clock3,
  Circle,
} from 'lucide-react';
import {
  PlatformCalligraphicSignature,
  PlatformHeartbeatStyles,
} from '@/app/components/ui/PlatformCalligraphicSignature';

export const metadata: Metadata = {
  title: 'Sufi FM by SufiPulse USA',
  description: 'The Global Sound of Sufism. Sufi FM broadcast readiness and launch information.',
  robots: { index: false, follow: true },
};

const milestones = [
  { title: 'Station Identity & Strategic Planning', status: 'completed', label: 'Established' },
  { title: 'Digital Broadcasting Infrastructure', status: 'completed', label: 'Established' },
  { title: 'Radio Studio Infrastructure', status: 'validation', label: 'Framework Established' },
  { title: 'Global Streaming Infrastructure', status: 'validation', label: 'Prototype Validated' },
  { title: 'Original Music Library', status: 'completed', label: 'Catalogue Established' },
  { title: 'Radio Programming & Automation', status: 'completed', label: 'Established' },
  { title: 'Multilingual Broadcasting Capabilities', status: 'validation', label: 'Framework Established' },
  { title: 'Broadcast Quality & Performance Testing', status: 'validation', label: 'Local Validation Passed' },
  { title: 'Music Rights, Licensing & Regulatory Review', status: 'review', label: 'Awaiting Completion' },
  { title: 'Global Public Broadcasting', status: 'pending', label: 'Pending Launch' },
] as const;

export default function SufiFMPage() {
  const heroCards = [
    {
      icon: Mic2,
      title: 'Radio Presenters',
      description: 'Discover the voices behind Sufi FM.',
      href: '/radio-hosts',
    },
    {
      icon: Radio,
      title: '24/7 Programming',
      description: 'Planned round-the-clock music and spiritual programming.',
      href: '#broadcast-readiness',
    },
    {
      icon: Globe2,
      title: 'Multilingual Radio',
      description: 'Bringing diverse languages and spiritual traditions together.',
      href: '#broadcast-readiness',
    },
    {
      icon: Headphones,
      title: 'Global Listening',
      description: 'Connecting listeners across cultures, continents and time zones.',
      href: '#broadcast-readiness',
    },
  ] as const;

  return (
    <>
      <section
        className="hero-bleed relative flex min-h-[85vh] w-full flex-col justify-center overflow-hidden border-b border-[var(--color-border)] bg-[#0B111E] pb-16 md:min-h-[90vh] md:pb-24"
        aria-labelledby="sufi-fm-title"
      >
        <PlatformHeartbeatStyles />
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
          <Image
            src="/banner-sufi-fm-studio.jpg"
            alt="Sufi FM Broadcasting Studio with Radio Presenters"
            fill
            priority
            sizes="100vw"
            quality={95}
            className="object-cover object-center scale-105 motion-safe:animate-fade-in"
          />
          <div
            className="absolute inset-0"
            style={{
              background:
                'linear-gradient(180deg,rgba(11,17,30,.84) 0%,rgba(11,17,30,.68) 45%,rgba(11,17,30,.96) 100%)',
            }}
          />
          <div
            className="absolute inset-0"
            style={{
              background:
                'radial-gradient(ellipse at center,rgba(29,78,216,.16) 0%,rgba(11,17,30,.58) 65%,rgba(11,17,30,.90) 100%)',
            }}
          />
        </div>

        <div className="relative z-10 mx-auto w-full max-w-5xl px-4 pt-20 text-center text-slate-100 sm:px-6 md:pt-32">
          <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-[#60A5FA]/35 bg-[#0B111E]/80 px-4 py-1 shadow-lg shadow-[#1D4ED8]/10 backdrop-blur-md">
            <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-[#60A5FA]" />
            <span className="text-[11px] font-semibold uppercase tracking-widest text-[#93C5FD] md:text-xs">
              Official Digital Radio · A SufiPulse USA Experience
            </span>
          </div>

          <h1 id="sufi-fm-title" className="mb-2.5">
            <span className="flex flex-col items-center justify-center gap-1.5 md:flex-row md:items-baseline md:gap-4 lg:gap-5">
              <span className="font-serif text-5xl font-bold leading-tight tracking-tight text-[var(--color-text-primary)] drop-shadow-md sm:text-6xl md:text-6xl lg:text-7xl">
                Sufi FM
              </span>
              <PlatformCalligraphicSignature variant="awaaz-se-dil-tak" />
            </span>
            <span className="mt-3 block font-sans text-2xl font-medium leading-snug tracking-normal text-[#93C5FD] drop-shadow-md sm:text-3xl md:mt-3.5 md:text-4xl">
              The Global Sound of Sufism
            </span>
          </h1>

          <p className="mb-3 font-serif text-lg italic tracking-wide text-[#E8C77D] drop-shadow sm:text-xl">
            Diwan-e-Sama · One World. One Spiritual Frequency.
          </p>

          <p className="mx-auto mb-4 max-w-3xl text-base font-light leading-[var(--leading-relaxed)] text-[var(--color-text-secondary)] drop-shadow sm:text-lg md:text-xl">
            Discover a world of original Sufi music, sacred Kalam, mystical poetry and curated radio
            programming, connecting hearts across cultures and continents.
          </p>

          {/* Compact Pre-Launch Status Notice */}
          <div className="mx-auto mb-3.5 flex max-w-2xl flex-col items-center gap-1.5">
            <span className="inline-flex items-center gap-2 rounded-full border border-amber-400/35 bg-[#0B111E]/85 px-3.5 py-1 text-xs font-semibold text-amber-300 backdrop-blur-md">
              <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-amber-400" />
              Final Review in Progress
            </span>
            <p className="text-xs leading-relaxed text-slate-300/90 sm:text-sm">
              Institutional and Technical Framework Established. Awaiting Operational Qualification and Global Broadcast Clearance.
            </p>
          </div>

          <p className="mx-auto mb-6 max-w-3xl text-xs leading-relaxed tracking-wide text-[var(--color-text-tertiary)] sm:text-sm">
            <Link href="/official-identity" className="transition-colors hover:text-[var(--color-gold)]">
              SufiPulse USA
            </Link>{' '}
            ·{' '}
            <Link href="/studio" className="transition-colors hover:text-[var(--color-gold)]">
              SufiPulse Studio USA
            </Link>{' '}
            · Managed by Dr. Kumar Foundation USA
          </p>

          {/* Four Compact, Equally Prominent Platform CTAs */}
          <div className="mx-auto mb-3.5 grid max-w-sm grid-cols-2 gap-2.5 sm:max-w-2xl sm:grid-cols-4 sm:gap-3">
            <a
              href="#broadcast-readiness"
              className="inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-transparent bg-[#1D4ED8] px-4 py-2.5 text-sm font-semibold !text-white shadow-md transition-colors hover:bg-[#1E40AF] hover:!text-white visited:!text-white focus-visible:!text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#0B111E]"
            >
              <Radio size={16} aria-hidden="true" className="shrink-0" />
              FM Readiness
            </a>
            <Link
              href="/releases"
              className="inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-transparent bg-[#FF0000] px-4 py-2.5 text-sm font-semibold !text-white shadow-md transition-colors hover:bg-[#CC0000] hover:!text-white visited:!text-white focus-visible:!text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#0B111E]"
            >
              <Play size={16} aria-hidden="true" className="shrink-0" />
              SufiTube
            </Link>
            <Link
              href="/sufiwave"
              className="inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-transparent bg-[#B89958] px-4 py-2.5 text-sm font-semibold !text-[#101010] shadow-md transition-colors hover:bg-[#CEB477] hover:!text-[#101010] visited:!text-[#101010] focus-visible:!text-[#101010] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#0B111E]"
            >
              <AudioLines size={16} aria-hidden="true" className="shrink-0" />
              SufiWave
            </Link>
            <Link
              href="/release-premieres"
              className="inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-white/10 bg-[#25354D] px-4 py-2.5 text-sm font-semibold !text-white shadow-md transition-colors hover:bg-[#344963] hover:!text-white visited:!text-white focus-visible:!text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#0B111E]"
            >
              <CalendarDays size={16} aria-hidden="true" className="shrink-0" />
              Premieres
            </Link>
          </div>

          {/* Dedicated Sufi FM Presenter Recruitment Secondary CTA */}
          <div className="mb-10 flex justify-center md:mb-12">
            <p className="!m-0 inline-flex flex-col items-center justify-center gap-0.5 text-[13px] leading-relaxed sm:flex-row sm:gap-0 sm:text-[14px]">
              <span className="text-white/70">Join the World of Sufi Broadcasting</span>
              <span aria-hidden="true" className="mx-1.5 hidden text-white/45 sm:inline">
                ·
              </span>
              <Link
                href="/radio-hosts"
                className="group inline-flex items-center gap-1 rounded-sm font-semibold !text-[#4ADE80] transition-colors hover:!text-[#86EFAC] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#4ADE80]"
              >
                <span className="underline-offset-4 group-hover:underline">
                  Become a Radio Presenter
                </span>
                <span
                  aria-hidden="true"
                  className="inline-block transition-transform duration-200 group-hover:translate-x-0.5"
                >
                  →
                </span>
              </Link>
            </p>
          </div>

          {/* Four Radio Information Cards */}
          <div className="grid grid-cols-2 gap-4 rounded-2xl border border-white/5 border-t-[var(--color-border-strong)] bg-[#0B111E]/65 p-6 shadow-2xl backdrop-blur-md md:grid-cols-4 md:gap-6">
            {heroCards.map(({ icon: Icon, title, description, href }) => (
              <Link
                key={title}
                href={href}
                className="group block rounded-xl p-2 text-center transition-colors hover:bg-white/[0.03]"
              >
                <Icon
                  aria-hidden="true"
                  className="mx-auto mb-2 h-6 w-6 text-[#93C5FD] transition-transform group-hover:scale-105"
                />
                <h2 className="mb-1 font-sans text-sm font-bold text-slate-100 transition-colors group-hover:text-[#93C5FD] md:text-base">
                  {title}
                </h2>
                <p className="text-xs leading-snug text-slate-400">{description}</p>
              </Link>
            ))}
          </div>
        </div>
      </section>

      <section
        id="broadcast-readiness"
        aria-labelledby="fm-readiness-heading"
        className="scroll-mt-28 bg-[#0B111E] px-4 py-12 text-slate-100 sm:px-6 md:py-16"
      >
        <div className="mx-auto max-w-5xl rounded-2xl border border-white/10 bg-[#151D2B] p-4 sm:p-8">
          <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <p className="!mb-1 text-xs font-semibold uppercase tracking-widest !text-[#93C5FD]">
                Sufi FM &middot; Station development
              </p>
              <h2
                id="fm-readiness-heading"
                className="!m-0 font-serif text-2xl font-semibold sm:text-3xl"
              >
                Global Broadcast Readiness
              </h2>
              <p className="mt-2 text-sm text-slate-400">
                Institutional and technical development milestones. Operational qualification and licensing remain pending; no independent technical or regulatory certification.
              </p>
            </div>
            <span className="inline-flex w-fit shrink-0 items-center gap-2 rounded-lg border border-amber-400/25 bg-amber-400/10 px-3 py-2 text-xs font-semibold text-amber-300">
              <Clock3 size={15} aria-hidden="true" /> Final review in progress
            </span>
          </div>
          <div
            role="list"
            aria-label="Broadcast development milestones"
            className="divide-y divide-white/10 overflow-hidden rounded-xl border border-white/10 bg-[#0D1420]"
          >
            {milestones.map((milestone) => {
              const { title, status, label } = milestone;
              const complete = status === 'completed',
                review = status === 'review' || status === 'validation';
              const Icon = complete ? CheckCircle2 : review ? Clock3 : Circle;
              const color = complete
                ? 'text-emerald-300'
                : review
                  ? 'text-amber-300'
                  : 'text-slate-400';
              return (
                <div
                  key={title}
                  role="listitem"
                  className="flex flex-col gap-2 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex items-center gap-3">
                    <Icon size={18} aria-hidden="true" className={'shrink-0 ' + color} />
                    <div>
                      <span className="text-sm font-medium text-slate-100">{title}</span>
                    </div>
                  </div>
                  <span className={'pl-[30px] text-xs font-semibold sm:pl-0 ' + color}>
                    {label}
                  </span>
                </div>
              );
            })}
          </div>
          <div className="mt-6 grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-amber-400/20 bg-[#0D1420] p-4">
              <p className="text-xs uppercase tracking-wider text-slate-400">Current Status</p>
              <p className="mt-2 font-semibold text-amber-300">
                Operational Qualification &amp; Licensing Review
              </p>
            </div>
            <div className="rounded-xl border border-white/10 bg-[#0D1420] p-4">
              <p className="text-xs uppercase tracking-wider text-slate-400">Global Premiere</p>
              <p className="mt-2 font-semibold text-slate-100">
                To Be Announced Upon Completion of Review
              </p>
            </div>
          </div>
          <p className="mt-6 text-center text-sm italic leading-relaxed text-[#93C5FD] sm:text-base">
            One frequency of love. One rhythm of humanity. One world connected through Sufism.
          </p>
        </div>
      </section>
    </>
  );
}
