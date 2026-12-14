"use client";
import Link from 'next/link';
import { Headphones, Radio, FileText } from 'lucide-react';
import { Section } from '../layout/Section';
import { PageContainer } from '../layout/PageContainer';
import { PrimaryButton } from '../primitives/PrimaryButton';

export function ArchitectureSection() {
  return (
    <Section background="midnight" spacing="normal">
      <PageContainer>
        <div className="max-w-6xl mx-auto">
          <div className="text-center mb-16">
            <div className="inline-block px-3 py-1 bg-[var(--color-gold)]/10 border border-[var(--color-gold)]/30 rounded text-[var(--text-xs)] text-[var(--color-gold)] uppercase tracking-widest font-semibold mb-4">
              Multi-Platform Ecosystem
            </div>
            <h2 className="text-[var(--text-section)] font-bold text-[var(--color-text-primary)] mb-4 leading-[1.2]">
              Integrated Channels of Sacred Transmission
            </h2>
            <p className="text-[var(--text-base)] md:text-[var(--text-lg)] text-[var(--color-text-secondary)] max-w-3xl mx-auto leading-[var(--leading-relaxed)]">
              Established video, audio, premiere, and literary services operate alongside forthcoming digital radio broadcasting under one constitutional framework.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-10">
            <div className="border-l-2 border-[var(--color-gold)] pl-6 flex flex-col justify-between">
              <div>
                <div className="mb-5">
                  <Headphones className="w-9 h-9 text-[var(--color-gold)] mb-4" />
                  <h3 className="text-[var(--text-2xl)] font-bold text-[var(--color-text-primary)] mb-1.5">
                    Audiovisual &amp; Audio Registry
                  </h3>
                  <div className="text-[var(--text-xs)] text-[var(--color-gold)] uppercase tracking-widest font-bold mb-4">
                    SufiTube · SufiWave · Premieres (Active)
                  </div>
                </div>
                <p className="text-[var(--text-base)] text-[var(--color-text-secondary)] leading-[var(--leading-relaxed)] mb-6">
                  Cinematic video productions on SufiTube, on-demand audio recordings and multilingual lyrics on SufiWave, and scheduled releases in The Premiere Room.
                </p>
                <div className="space-y-3.5 mb-8">
                  {[
                    'Writer–vocalist–producer studio coordination',
                    'Pre-production royalty & authorship locking',
                    'Canonical release & premiere archiving',
                  ].map((item, i) => (
                    <div key={i} className="flex items-start gap-3">
                      <div className="w-1.5 h-1.5 bg-[var(--color-gold)] rounded-full mt-2 flex-shrink-0" />
                      <span className="text-[var(--text-sm)] text-[var(--color-text-secondary)]">{item}</span>
                    </div>
                  ))}
                </div>
              </div>
              <Link href="/releases">
                <PrimaryButton variant="secondary" size="medium">
                  Explore Releases
                </PrimaryButton>
              </Link>
            </div>

            <div className="border-l-2 border-[#60A5FA] pl-6 flex flex-col justify-between">
              <div>
                <div className="mb-5">
                  <Radio className="w-9 h-9 text-[#93C5FD] mb-4" />
                  <h3 className="text-[var(--text-2xl)] font-bold text-[var(--color-text-primary)] mb-1.5">
                    Digital Radio Division
                  </h3>
                  <div className="text-[var(--text-xs)] text-amber-300 uppercase tracking-widest font-bold mb-4">
                    Sufi FM · Pre-Launch Review
                  </div>
                </div>
                <p className="text-[var(--text-base)] text-[var(--color-text-secondary)] leading-[var(--leading-relaxed)] mb-6">
                  Forthcoming 24/7 digital radio uniting sacred Kalam, curated spiritual programming, and accredited Radio Jockeys (Ahl-e-Awaaz) worldwide.
                </p>
                <div className="space-y-3.5 mb-8">
                  {[
                    'Presenter accreditation & programme preparation',
                    'Music rights, licensing & regulatory clearance',
                    'Technical validation prior to public launch',
                  ].map((item, i) => (
                    <div key={i} className="flex items-start gap-3">
                      <div className="w-1.5 h-1.5 bg-[#93C5FD] rounded-full mt-2 flex-shrink-0" />
                      <span className="text-[var(--text-sm)] text-[var(--color-text-secondary)]">{item}</span>
                    </div>
                  ))}
                </div>
              </div>
              <Link href="/sufi-fm">
                <PrimaryButton variant="secondary" size="medium">
                  View FM Readiness
                </PrimaryButton>
              </Link>
            </div>

            <div className="border-l-2 border-[var(--color-gold)] pl-6 flex flex-col justify-between">
              <div>
                <div className="mb-5">
                  <FileText className="w-9 h-9 text-[var(--color-gold)] mb-4" />
                  <h3 className="text-[var(--text-2xl)] font-bold text-[var(--color-text-primary)] mb-1.5">
                    Literary Division
                  </h3>
                  <div className="text-[var(--text-xs)] text-[var(--color-gold)] uppercase tracking-widest font-bold mb-4">
                    Ahl-e-Tahreer · Editorial Council (Active)
                  </div>
                </div>
                <p className="text-[var(--text-base)] text-[var(--color-text-secondary)] leading-[var(--leading-relaxed)] mb-6">
                  Essays, scholarly reflections, and written kalam published under multi-stage editorial oversight ensuring spiritual and intellectual rigor.
                </p>
                <div className="space-y-3.5 mb-8">
                  {[
                    'Contributor credential verification system',
                    'Multi-stage Majlis-e-Nazr editorial review',
                    'Intellectual property & citation protocols',
                  ].map((item, i) => (
                    <div key={i} className="flex items-start gap-3">
                      <div className="w-1.5 h-1.5 bg-[var(--color-gold)] rounded-full mt-2 flex-shrink-0" />
                      <span className="text-[var(--text-sm)] text-[var(--color-text-secondary)]">{item}</span>
                    </div>
                  ))}
                </div>
              </div>
              <Link href="/literary-journal">
                <PrimaryButton variant="secondary" size="medium">
                  View Literary Division
                </PrimaryButton>
              </Link>
            </div>
          </div>
        </div>
      </PageContainer>
    </Section>
  );
}
