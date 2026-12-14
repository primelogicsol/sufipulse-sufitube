import Image from 'next/image';
import Link from 'next/link';
import {
  CalendarDays,
  Play,
  AudioLines,
  Radio,
  ArrowRight,
  Sparkles,
  Bell,
} from 'lucide-react';

import type { PublicPremiereGallery } from '@/server/public-premieres';

export function PremiereRoomHomeSection({ gallery }: { gallery: PublicPremiereGallery }) {
  const totalAnnounced = gallery.totalAnnounced;

  const categories = [
    {
      id: 'video',
      name: 'SufiTube Premieres',
      channelTag: gallery.video.channelTag,
      description:
        'Cinematic sacred music videos, visual teasers and scheduled screening events.',
      icon: Play,
      accent: '#FF0000',
      iconSurface: 'bg-[#FF0000]/15 border-[#FF0000]/35 text-[#FF0000]',
      topLine: 'from-transparent via-[#FF0000]/60 to-transparent',
      cardHover: 'hover:border-[#FF0000]/45',
      dotColor: 'bg-[#FF0000]',
      ctaLabel: 'Open Video Premieres',
      items: gallery.video.items,
      empty: gallery.video.status,
    },
    {
      id: 'audio',
      name: 'SufiWave Premieres',
      channelTag: gallery.audio.channelTag,
      description:
        'Early studio masters and authorized first-listen audio previews before wider release.',
      icon: AudioLines,
      accent: '#E8C77D',
      iconSurface: 'bg-[#E8C77D]/15 border-[#E8C77D]/35 text-[#E8C77D]',
      topLine: 'from-transparent via-[#E8C77D]/60 to-transparent',
      cardHover: 'hover:border-[#E8C77D]/45',
      dotColor: 'bg-[#E8C77D]',
      ctaLabel: 'Open First Listens',
      items: gallery.audio.items,
      empty: gallery.audio.status,
    },
    {
      id: 'radio',
      name: 'Sufi FM Premieres',
      channelTag: gallery.radio.channelTag,
      description:
        'Inaugural digital radio programmes, curated Kalam sessions and presenter conversations.',
      icon: Radio,
      accent: '#93C5FD',
      iconSurface: 'bg-[#3B82F6]/15 border-[#60A5FA]/35 text-[#93C5FD]',
      topLine: 'from-transparent via-[#60A5FA]/60 to-transparent',
      cardHover: 'hover:border-[#60A5FA]/45',
      dotColor: 'bg-[#60A5FA]',
      ctaLabel: 'Open Broadcast Premieres',
      items: gallery.radio.items,
      empty: gallery.radio.status,
    },
  ] as const;

  return (
    <section
      id="premiere-room"
      aria-labelledby="home-premiere-title"
      className="scroll-mt-28 bg-[var(--color-midnight)] px-4 py-9 sm:px-6 md:py-11 lg:px-8"
    >
      <div className="relative isolate mx-auto max-w-7xl overflow-hidden rounded-[28px] border border-slate-300/15 bg-[#070d1b] text-white shadow-[0_32px_80px_-24px_rgba(0,0,0,0.85)] ring-1 ring-inset ring-white/[0.04]">
        {/* Layered Premiere Stage Background */}
        <Image
          src="/banner5.png"
          alt=""
          fill
          quality={85}
          sizes="(max-width: 1280px) 100vw, 1280px"
          className="object-cover object-center opacity-50 -z-20"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 -z-10"
          style={{
            background:
              'linear-gradient(120deg, rgba(6,11,23,0.96) 0%, rgba(9,16,32,0.89) 48%, rgba(8,14,28,0.82) 100%), radial-gradient(ellipse 70% 55% at 50% 0%, rgba(148,163,184,0.16) 0%, transparent 68%)',
          }}
        />
        {/* Ceremonial Top Hairline Highlight */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-[8%] top-0 h-px bg-gradient-to-r from-transparent via-slate-200/45 to-transparent"
        />

        <div className="px-6 py-12 sm:px-8 md:px-11 md:py-16 lg:px-14 lg:py-20">
          {/* Editorial Split Header: Left Intro, Right Curated CTAs */}
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-[1.18fr_0.82fr] lg:items-end">
            <div>
              <div className="mb-4 flex flex-wrap items-center gap-2.5">
                <span className="inline-flex items-center gap-2 rounded-full border border-slate-300/25 bg-slate-300/[0.08] px-3.5 py-1.5 text-[11px] font-bold uppercase tracking-[0.15em] text-slate-200">
                  <CalendarDays size={14} aria-hidden="true" className="text-[#E8C77D]" />
                  <span>Intezaar Se Deedaar Tak</span>
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E8C77D]/25 bg-[#E8C77D]/[0.08] px-3 py-1 text-[11px] font-semibold tracking-wide text-[#E8C77D]">
                  <Sparkles size={12} aria-hidden="true" />
                  <span>
                    {totalAnnounced > 0
                      ? `${totalAnnounced} Scheduled First-Access ${totalAnnounced === 1 ? 'Event' : 'Events'}`
                      : 'Curated Cross-Platform Gallery'}
                  </span>
                </span>
              </div>

              <h2
                id="home-premiere-title"
                className="font-serif text-3xl font-bold tracking-tight text-white sm:text-4xl lg:text-[2.65rem] lg:leading-[1.14]"
              >
                The Premiere Room
              </h2>
              <p className="mt-3.5 max-w-2xl text-[15px] leading-relaxed text-slate-300 sm:text-base">
                Be among the first to experience new sacred music videos,
                exclusive audio first listens and forthcoming radio broadcasts —
                curated across every SufiPulse platform before wider release.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row lg:justify-end items-stretch sm:items-center gap-3.5">
              <Link
                href="/release-premieres"
                className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-slate-400/30 bg-[#25354D] px-5 py-3 text-sm font-bold !text-white !no-underline shadow-lg shadow-black/30 transition-all hover:-translate-y-0.5 hover:bg-[#314665]"
              >
                <span>Explore Premieres</span>
                <ArrowRight size={16} aria-hidden="true" />
              </Link>
              <Link
                href="/release-premieres#premiere-alerts"
                className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/[0.04] px-5 py-3 text-sm font-semibold !text-slate-200 !no-underline backdrop-blur-sm transition-colors hover:border-white/30 hover:bg-white/[0.08]"
              >
                <Bell size={15} aria-hidden="true" className="text-[#E8C77D]" />
                <span>Premiere Alerts</span>
              </Link>
            </div>
          </div>

          {/* Three Rich Curated Category Cards */}
          <div className="mt-10 grid grid-cols-1 gap-5 md:mt-12 lg:grid-cols-3 lg:gap-6">
            {categories.map(
              ({
                id,
                name,
                channelTag,
                description,
                icon: Icon,
                accent,
                iconSurface,
                topLine,
                cardHover,
                dotColor,
                ctaLabel,
                items,
                empty,
              }) => {
                const href =
                  '/release-premieres?category=' + id + '#premieres-content';
                return (
                  <Link
                    key={id}
                    href={href}
                    className={`group relative flex flex-col justify-between overflow-hidden rounded-2xl border border-white/10 bg-[#0A1326]/85 p-6 !no-underline backdrop-blur-xl shadow-2xl transition-all duration-300 hover:-translate-y-1 hover:bg-[#0D1830]/90 ${cardHover} focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E8C77D]`}
                  >
                    <div
                      aria-hidden="true"
                      className={`pointer-events-none absolute inset-x-6 top-0 h-px bg-gradient-to-r ${topLine}`}
                    />

                    <div>
                      {/* Card Top Bar: Icon Badge + Ceremonial Status Chip */}
                      <div className="flex items-center justify-between gap-3">
                        <span
                          className={`inline-flex h-11 w-11 items-center justify-center rounded-xl border ${iconSurface}`}
                        >
                          <Icon size={20} aria-hidden="true" />
                        </span>
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-300">
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${dotColor}`}
                            aria-hidden="true"
                          />
                          {channelTag}
                        </span>
                      </div>

                      {/* Category Title & Editorial Description */}
                      <h3
                        className="mt-5 font-serif text-xl font-bold leading-snug"
                        style={{ color: accent }}
                      >
                        {name}
                      </h3>
                      <p className="mt-2 text-sm leading-relaxed text-slate-300">
                        {description}
                      </p>

                      {/* Contained Status / Schedule Stage */}
                      <div className="mt-5 rounded-xl border border-white/[0.08] bg-[#060C19]/80 px-4 py-3.5">
                        <div className="mb-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400">
                          {items.length > 0 ? 'Premiere Lineup' : 'Gallery Status'}
                        </div>
                        {items.length > 0 ? (
                          <ul className="space-y-2 text-sm text-slate-100">
                            {items.slice(0, 3).map((item) => (
                              <li
                                key={item.id}
                                className="flex flex-col gap-0.5 break-words border-b border-white/[0.06] pb-1.5 last:border-0 last:pb-0"
                              >
                                <span className="font-semibold text-white">
                                  {item.title}
                                </span>
                                <span className="text-xs text-slate-400">
                                  {item.detail}
                                </span>
                              </li>
                            ))}
                            {items.length > 3 && (
                              <li className="text-xs font-medium text-slate-400">
                                +{items.length - 3} more in The Premiere Room
                              </li>
                            )}
                          </ul>
                        ) : (
                          <p className="text-sm leading-relaxed text-slate-200">
                            {empty}
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Directional CTA Footer */}
                    <div
                      className="mt-6 flex items-center justify-between border-t border-white/[0.07] pt-4 text-xs font-bold uppercase tracking-wider transition-colors"
                      style={{ color: accent }}
                    >
                      <span>{ctaLabel}</span>
                      <ArrowRight
                        size={15}
                        aria-hidden="true"
                        className="shrink-0 transition-transform duration-200 group-hover:translate-x-1"
                      />
                    </div>
                  </Link>
                );
              }
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
