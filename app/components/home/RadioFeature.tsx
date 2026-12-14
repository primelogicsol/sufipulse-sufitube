import Link from 'next/link';
import Image from 'next/image';
import {
  Radio,
  Mic,
  ShieldCheck,
  ArrowRight,
  Sliders,
} from 'lucide-react';

const STATUS_CHIPS = [
  {
    label: 'Pre-Launch',
    dot: 'bg-amber-400 animate-pulse',
    style: 'border-amber-400/35 bg-amber-400/[0.09] text-amber-200',
  },
  {
    label: 'Broadcast Testing',
    dot: 'bg-[#60A5FA]',
    style: 'border-blue-400/30 bg-blue-500/[0.1] text-blue-200',
  },
  {
    label: 'Rights Review Underway',
    dot: 'bg-slate-300',
    style: 'border-white/15 bg-white/[0.05] text-slate-200',
  },
] as const;

const STATION_HIGHLIGHTS = [
  {
    icon: Mic,
    title: 'Ahl-e-Awaaz Presenters',
    detail: 'Accredited Radio Jockeys & hosts guiding conversations on sacred poetry.',
  },
  {
    icon: Radio,
    title: '24/7 Curated Programming',
    detail: 'Planned global stream uniting sacred Kalam and original studio recordings.',
  },
  {
    icon: ShieldCheck,
    title: 'Broadcast & Rights Readiness',
    detail: 'Music licensing, regulatory review and technical stream validation underway.',
  },
] as const;

export function RadioFeature() {
  return (
    <section
      id="radio-station"
      aria-labelledby="home-radio-station-title"
      className="scroll-mt-28 bg-[var(--color-midnight)] px-4 pt-9 pb-16 sm:px-6 md:pt-11 md:pb-20 lg:px-8"
    >
      <div className="relative isolate mx-auto max-w-7xl overflow-hidden rounded-[28px] border border-blue-400/20 bg-[#050C1D] text-white shadow-[0_32px_80px_-24px_rgba(0,0,0,0.88)] ring-1 ring-inset ring-white/[0.05]">
        {/* Ambient Broadcast Studio Backdrop */}
        <Image
          src="/banner-sufi-fm-studio.jpg"
          alt=""
          fill
          quality={85}
          sizes="(max-width: 1280px) 100vw, 1280px"
          className="object-cover object-center opacity-40 -z-20"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 -z-10"
          style={{
            background:
              'linear-gradient(108deg, rgba(4,10,25,0.97) 0%, rgba(6,15,36,0.91) 46%, rgba(8,21,50,0.74) 100%), radial-gradient(ellipse 65% 60% at 82% 20%, rgba(37,99,235,0.22) 0%, transparent 68%)',
          }}
        />
        {/* Cool Sapphire Top Hairline Highlight */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-[8%] top-0 h-px bg-gradient-to-r from-transparent via-blue-400/60 to-transparent"
        />

        <div className="grid grid-cols-1 items-center gap-10 px-6 py-12 sm:px-8 md:px-11 md:py-16 lg:grid-cols-[1.06fr_0.94fr] lg:gap-12 lg:px-14 lg:py-20">
          {/* Left Column: Station Intro, Status Chips, Editorial Copy & Curated CTAs */}
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-blue-400/35 bg-blue-500/[0.12] px-3.5 py-1.5 text-[11px] font-bold uppercase tracking-[0.15em] text-[#93C5FD]">
              <Radio size={15} aria-hidden="true" />
              <span>Pre-Launch &middot; Awaaz Se Dil Tak</span>
            </div>

            <h2
              id="home-radio-station-title"
              className="mt-4 font-serif text-3xl font-bold tracking-tight text-white sm:text-4xl lg:text-[2.65rem] lg:leading-[1.14]"
            >
              Sufi FM Radio Station
            </h2>

            {/* Readiness Status Chips */}
            <div
              className="mt-4 flex flex-wrap items-center gap-2"
              aria-label="Broadcast readiness status"
            >
              {STATUS_CHIPS.map((chip) => (
                <span
                  key={chip.label}
                  className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold tracking-wide backdrop-blur-sm ${chip.style}`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${chip.dot}`}
                    aria-hidden="true"
                  />
                  {chip.label}
                </span>
              ))}
            </div>

            <p className="mt-5 max-w-xl text-[15px] leading-7 text-slate-200 sm:text-base">
              Sufi FM is being shaped as a digital radio destination for sacred
              Kalam, original recordings and thoughtful conversations on Sufi
              poetry. Broadcast testing is in progress, while music-rights
              review and programming readiness continue.
            </p>

            <div className="mt-8 flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-3.5">
              <Link
                href="/sufi-fm#broadcast-readiness"
                className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl bg-[#1D4ED8] px-6 py-3 text-sm font-bold !text-white !no-underline shadow-lg shadow-blue-900/40 transition-all hover:-translate-y-0.5 hover:bg-[#2563EB]"
              >
                <Sliders size={16} aria-hidden="true" />
                <span>FM Readiness</span>
              </Link>
              <Link
                href="/radio-hosts"
                className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-[#4ADE80]/35 bg-[#4ADE80]/[0.08] px-5 py-3 text-sm font-bold !text-[#86EFAC] !no-underline backdrop-blur-sm transition-all hover:border-[#4ADE80]/55 hover:bg-[#4ADE80]/[0.15]"
              >
                <span>Become a Radio Presenter</span>
                <ArrowRight size={16} aria-hidden="true" />
              </Link>
            </div>
          </div>

          {/* Right Column: Visual Studio Panel & Station Readiness Highlights */}
          <div className="overflow-hidden rounded-2xl border border-blue-300/20 bg-[#071126]/85 shadow-2xl backdrop-blur-xl">
            {/* Studio Host Visual Window */}
            <div className="relative h-48 w-full overflow-hidden bg-[#040A18] sm:h-56">
              <Image
                src="/banner-sufi-fm-studio.jpg"
                alt="Sufi FM digital broadcasting studio and presenter console"
                fill
                quality={85}
                sizes="(max-width: 1024px) 100vw, 560px"
                className="object-cover object-[center_26%]"
              />
              <div
                aria-hidden="true"
                className="absolute inset-0"
                style={{
                  background:
                    'linear-gradient(180deg, rgba(5,12,29,0.2) 0%, rgba(5,12,29,0.35) 55%, rgba(7,17,38,0.96) 100%)',
                }}
              />

              <div className="absolute top-3.5 left-3.5 inline-flex items-center gap-2 rounded-lg border border-blue-400/30 bg-[#050C1D]/85 px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider text-blue-200 backdrop-blur-md">
                <Radio size={13} aria-hidden="true" className="text-[#60A5FA]" />
                <span>Sufi FM &middot; Broadcast Lounge</span>
              </div>

              <div className="absolute right-3.5 bottom-3.5 inline-flex items-center gap-2 rounded-full border border-blue-400/25 bg-[#050C1D]/85 px-3 py-1 text-[11px] font-semibold text-blue-200 backdrop-blur-md">
                <span className="flex items-end gap-0.5 h-3" aria-hidden="true">
                  <span className="w-0.5 h-1.5 rounded-full bg-[#60A5FA]" />
                  <span className="w-0.5 h-3 rounded-full bg-[#93C5FD]" />
                  <span className="w-0.5 h-2 rounded-full bg-[#60A5FA]" />
                  <span className="w-0.5 h-2.5 rounded-full bg-[#E8C77D]" />
                </span>
                <span>Signal Calibration</span>
              </div>
            </div>

            {/* Station Readiness Highlights */}
            <div className="p-5 sm:p-6">
              <div className="space-y-3.5">
                {STATION_HIGHLIGHTS.map(({ icon: Icon, title, detail }) => (
                  <div
                    key={title}
                    className="flex items-start gap-3.5 rounded-xl border border-white/[0.07] bg-white/[0.025] px-4 py-3"
                  >
                    <span className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-blue-400/25 bg-blue-500/15 text-[#93C5FD]">
                      <Icon size={17} aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <h3 className="text-sm font-bold text-white leading-snug">
                        {title}
                      </h3>
                      <p className="mt-0.5 text-xs leading-relaxed text-slate-300">
                        {detail}
                      </p>
                    </div>
                  </div>
                ))}
              </div>

              <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] pt-4 text-xs text-slate-400">
                <span>SufiPulse USA &middot; Digital Radio Division</span>
                <Link
                  href="/sufi-fm"
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap font-bold !text-[#93C5FD] !no-underline hover:!underline"
                >
                  <span>Explore Sufi FM</span>
                  <ArrowRight size={13} aria-hidden="true" />
                </Link>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
