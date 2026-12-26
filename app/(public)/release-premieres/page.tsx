import Image from 'next/image';
import Link from 'next/link';
import { PremiereCategorySelector } from './components/PremiereCategorySelector';
import { PremiereCategoryAlert } from './components/PremiereCategoryAlert';
import { loadCatalogue } from '@/server/home-wave';
import { getPremieres, getActivePremieres, getAudioFirstListens, getAudioDistributionPremieres, buildPublicPremiereGallery, getPublicRadioPremieres } from '@/server/public-premieres';
import { PageContainer } from '@/app/components/layout/PageContainer';
import { HeroCTAGroup } from '@/app/components/ui/HeroCTAGroup';
import { PremiereReleaseCard } from '@/app/components/releases/PremiereReleaseCard';
import { UpcomingPremiereCard } from './components/UpcomingPremiereCard';

export const metadata = {
  title: 'The Premiere Room — Upcoming Sacred Releases',
  description: 'Upcoming full-length sacred music releases, premieres, and first listens from SufiPulse Studio USA.',
  alternates: {
    canonical: 'https://sufipulse.com/release-premieres',
  },
  openGraph: {
    title: 'The Premiere Room | SufiPulse Studio USA',
    description: 'Upcoming full-length sacred music releases, premieres, and first listens from SufiPulse Studio USA.',
    url: 'https://sufipulse.com/release-premieres',
    type: 'website',
  },
};

export const revalidate = 60;

export default async function ReleasePremieresPage({ searchParams }: { searchParams: Promise<{ category?: string }> }) {
  const { category } = await searchParams;
  const initialCategory = category === 'audio' || category === 'radio' ? category : 'video';
  const { featured, upcoming } = await getPremieres();
  const activePremieres = getActivePremieres({ featured, upcoming });
  const audioCatalogue = await loadCatalogue().catch(() => null);
  const audioFirstListens = getAudioFirstListens(activePremieres, audioCatalogue);
  const audioDistributionPremieres = await getAudioDistributionPremieres();
  const radioPremieres = await getPublicRadioPremieres();
  const gallery = buildPublicPremiereGallery({ featured, upcoming }, audioCatalogue, radioPremieres, audioDistributionPremieres);

  return (
    <>
      <section className="relative w-full min-h-[85vh] md:min-h-[90vh] flex flex-col justify-center overflow-hidden bg-[var(--color-midnight)] pb-16 md:pb-24 border-b border-[var(--color-border)] hero-bleed">
        {/* Cinematic Background Banner matching global hero */}
        <div className="absolute inset-0 z-0 pointer-events-none">
          <Image
            src="/banner5.png"
            alt="The Premiere Room"
            fill
            priority
            quality={95}
            className="object-cover object-center scale-105 transform motion-safe:animate-fade-in opacity-60"
          />
          {/* Layered brand gradient overlays */}
          <div className="absolute inset-0 bg-gradient-to-b from-[var(--color-midnight)]/90 via-[var(--color-midnight)]/75 to-[var(--color-midnight)]" />
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,_var(--tw-gradient-stops))] from-transparent via-[var(--color-midnight)]/70 to-[var(--color-midnight)]" />
        </div>

        {/* Content */}
        <div className="relative z-10 pt-20 md:pt-32 flex-1 flex flex-col justify-center">
          <PageContainer>
            <div className="max-w-4xl mx-auto text-center mb-16">
              <div className="mb-8 inline-flex items-center gap-2 px-4 py-1.5 border border-[var(--color-gold)]/30 rounded-full bg-[var(--color-midnight)]/80 backdrop-blur-md shadow-lg shadow-[var(--color-gold)]/5">
                <span className="w-2 h-2 rounded-full bg-[var(--color-gold)] animate-pulse" />
                <span className="text-xs text-[var(--color-gold)] uppercase tracking-widest font-bold">
                  SUFIPULSE USA — PREMIERE DIVISION
                </span>
              </div>

              <h1 className="font-serif text-[clamp(2.5rem,5vw,4.5rem)] font-bold text-white leading-[1.1] tracking-tight drop-shadow-lg mb-2">
                The Premiere Room
              </h1>
              <h2 className="font-serif text-[clamp(2rem,4vw,3.5rem)] font-bold text-[var(--color-gold)] leading-[1.1] tracking-tight drop-shadow-lg mb-8 italic">
                First Listen Before Release
              </h2>

              <p className="text-lg md:text-xl text-[var(--color-text-secondary)] max-w-3xl mx-auto mb-12 leading-relaxed font-light drop-shadow px-4">
                Discover forthcoming SufiPulse works across SufiTube video premieres, SufiWave audio first listens and Sufi FM broadcast announcements. Experience governed previews from SufiPulse Studio USA.
              </p>

              <div className="mb-14">
                <HeroCTAGroup 
                  primary={{ label: "EXPLORE PREMIERES", href: "#premieres-content" }}
                  secondary={{ label: "PREMIERE GOVERNANCE", href: "/governance" }}
                />
              </div>
            </div>
          </PageContainer>
        </div>

        {/* 4-Column Principles Strip */}
        <div className="relative z-10 w-full bg-black/40 backdrop-blur-md border-t border-white/5 mt-8 hidden md:block">
          <PageContainer>
            <div className="grid grid-cols-4 divide-x divide-white/10 py-6">
              <div className="px-6">
                <h4 className="text-[var(--color-gold)] text-xs font-bold uppercase tracking-widest mb-2">1. PREMIUM TEASERS</h4>
                <p className="text-neutral-400 text-sm leading-relaxed">Curated previews of forthcoming governed releases.</p>
              </div>
              <div className="px-6">
                <h4 className="text-[var(--color-gold)] text-xs font-bold uppercase tracking-widest mb-2">2. FIRST LISTEN</h4>
                <p className="text-neutral-400 text-sm leading-relaxed">Early access to selected musical excerpts.</p>
              </div>
              <div className="px-6">
                <h4 className="text-[var(--color-gold)] text-xs font-bold uppercase tracking-widest mb-2">3. RELEASE ALERTS</h4>
                <p className="text-neutral-400 text-sm leading-relaxed">Follow announced releases through their launch cycle.</p>
              </div>
              <div className="px-6">
                <h4 className="text-[var(--color-gold)] text-xs font-bold uppercase tracking-widest mb-2">4. CANONICAL CONTINUITY</h4>
                <p className="text-neutral-400 text-sm leading-relaxed">Every teaser remains attached to the same governed song identity.</p>
              </div>
            </div>
          </PageContainer>
        </div>
      </section>

      <div id="premieres-content" className="w-full bg-[var(--color-midnight)] py-16 md:py-24">
        <PageContainer>
          <PremiereCategoryAlert />
          <PremiereCategorySelector key={initialCategory} initialCategory={initialCategory}
            videoStatus={gallery.video.status}
            audioStatus={gallery.audio.status}
            radioStatus={gallery.radio.status}
            video={
          <section id="video-premieres" aria-labelledby="video-premieres-title" className="scroll-mt-28">
            <h2 id="video-premieres-title" className="mb-8 font-serif text-2xl font-bold text-white md:text-3xl">SufiTube Video Premieres</h2>

            {!featured && upcoming.length === 0 ? (
              <div className="py-20 text-center">
                <h3 className="text-2xl text-neutral-400 font-light">No video premieres are currently announced.</h3>
                <p className="text-neutral-500 mt-4">Check back later for upcoming releases.</p>
              </div>
            ) : (
              <>
                {/* Featured Upcoming Release */}
                {featured && (
                  <PremiereReleaseCard release={featured} variant="full" />
                )}

                {/* Upcoming Releases Grid */}
                {upcoming.length > 0 && (
                  <div className="mb-12">
                    <div className="flex items-center justify-between mb-8">
                      <h3 className="text-xl md:text-2xl font-bold text-white tracking-wide uppercase">
                        {upcoming.every(r => r.premiereStatus === "completed" || r.releaseLifecycle === "released") ? "Recently Premiered" : featured ? "More Premieres" : "Upcoming Releases"}
                      </h3>
                      <Link href="/releases" className="text-[var(--color-gold)] text-sm font-semibold hover:underline">
                        View Released Catalog →
                      </Link>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                      {upcoming.map((release) => (
                        <UpcomingPremiereCard key={release.id} release={release} />
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </section>
            }
            audio={
              <section id="audio-premieres" aria-labelledby="audio-premieres-title">
                <h2 id="audio-premieres-title" className="mb-8 font-serif text-2xl font-bold text-white md:text-3xl">SufiWave Audio Premieres</h2>
                {audioDistributionPremieres.length > 0 && (
                  <div className="space-y-12">
                    {audioDistributionPremieres.map((release) => (
                      <PremiereReleaseCard
                        key={release.id}
                        release={release}
                        variant="full"
                        experience="audio"
                      />
                    ))}
                  </div>
                )}
                {audioFirstListens.length > 0 ? (
                  <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
                    {audioFirstListens.map(track => (
                      <article key={track.releaseId} className="rounded-xl border border-white/10 bg-[#111927] p-5">
                        <p className="mb-2 text-xs font-semibold uppercase tracking-widest text-[#E8C77D]">Authorized First Listen</p>
                        <h3 className="break-words font-serif text-xl font-bold text-white">{track.title}</h3>
                        <p className="mt-2 text-sm text-slate-300">{track.artist}</p>
                        <Link href={'/sufiwave?track=' + encodeURIComponent(track.slug)} className="mt-5 inline-block font-semibold !text-[#E8C77D] hover:underline">Listen on SufiWave</Link>
                      </article>
                    ))}
                  </div>
                ) : audioDistributionPremieres.length === 0 ? (
                  <div className="max-w-3xl text-left">
                    <h3 className="font-serif text-2xl font-semibold text-white">{audioCatalogue === null ? 'Audio previews are temporarily unavailable' : 'Be among the first to listen'}</h3>
                    <p className="mt-3 leading-relaxed text-slate-300">Discover new sacred music, exclusive audio previews and first-listen experiences from SufiPulse Studio USA. The next audio premiere has yet to be announced.</p>
                  </div>
                ) : null}
                <div className="mt-6 text-left"><Link href="/sufiwave" className="inline-block rounded-lg border border-[#E8C77D]/40 px-5 py-3 font-semibold !text-[#E8C77D] hover:bg-white/5">Explore SufiWave</Link></div>
              </section>
            }
            radio={
              <section aria-labelledby="radio-premieres-title">
                <h2 id="radio-premieres-title" className="mb-8 font-serif text-2xl font-bold text-white md:text-3xl">Sufi FM Radio Premieres</h2>
                {radioPremieres.length > 0 && <ul className="mb-6 space-y-3">{radioPremieres.map(item => <li key={item.id} className="rounded-xl border border-white/10 p-4"><p className="font-semibold text-white">{item.title}</p><p className="text-sm text-slate-300">{item.detail}</p></li>)}</ul>}
                <div className="max-w-3xl text-left">
                  <p className="mb-3 text-sm font-semibold uppercase tracking-widest text-[#93C5FD]">Preparing for launch</p>
                  <h3 className="font-serif text-2xl font-semibold text-white">A new voice for the world of Sufism</h3>
                  <p className="mt-3 leading-relaxed text-slate-300">Discover forthcoming radio programmes, special broadcasts and conversations with our presenters. Sufi FM is preparing for its public launch, subject to broadcast clearance.</p>
                  <Link href="/sufi-fm" className="mt-6 inline-block rounded-lg border border-[#93C5FD]/40 px-5 py-3 font-semibold !text-[#93C5FD] hover:bg-white/5">Explore Sufi FM</Link>
                </div>
              </section>
            }
          />
          </PageContainer>
        </div>
    </>

  );
}