"use client";
import { roleDisplayMap } from '../lib/roleDisplayMap';
import Link from 'next/link';
import { ArrowRight, Pen, Mic, Disc3, Radio, Feather } from 'lucide-react';
import { Section } from '../layout/Section';
import { PageContainer } from '../layout/PageContainer';
import { Card } from '../primitives/Card';

export function NetworkSection({ featured = {} }: { featured?: Record<string, string> }) {
  const roles = [
    { icon: Pen, label: 'Writers', mystical: 'Ahl-e-Qalam', href: '/writers' },
    { icon: Mic, label: 'Vocalists', mystical: 'Ahl-e-Sada', href: '/vocalists' },
    { icon: Disc3, label: 'Producers', mystical: 'Ahl-e-Naghma', href: '/producers' },
    { icon: Feather, label: 'Literary Contributors', mystical: 'Ahl-e-Tahreer', href: '/literary-contributors' },
    { icon: Radio, label: 'Radio Jockeys', mystical: roleDisplayMap.radio_host.mystical, href: '/radio-hosts' },
  ];

  return (
    <Section background="midnight" spacing="normal">
      <PageContainer>
        <div id="contributors" className="max-w-6xl mx-auto scroll-mt-32">
          <div className="sm:text-center mb-14">
            <div className="inline-block px-3 py-1 bg-[#4ADE80]/10 border border-[#4ADE80]/30 rounded-full text-[11px] text-[#4ADE80] uppercase tracking-widest font-semibold mb-3">
              Fifth Participation Pillar
            </div>
            <h2 className="font-serif text-[var(--text-section)] font-bold text-[var(--color-text-primary)] mb-3 leading-[1.2]">
              Become Part of SufiPulse
            </h2>
            <p className="font-serif italic text-[var(--text-base)] md:text-[var(--text-lg)] text-[var(--color-text-secondary)] max-w-3xl md:mx-auto leading-[var(--leading-relaxed)]">
              Your words, your voice, your creativity. A shared journey of spiritual expression.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            {roles.map((role, i) => (
              <Link key={i} href={role.href} className="group">
                <Card className="h-full flex flex-col justify-between bg-[var(--color-slate)]/25 border-[var(--color-text-tertiary)]/15 p-5 hover:border-[var(--color-gold)]/45 transition-all duration-300 text-center">
                  <div>
                    <div className="w-13 h-13 bg-[var(--color-gold)]/10 border border-[var(--color-gold)]/20 rounded-full flex items-center justify-center mb-5 mx-auto group-hover:scale-110 transition-transform duration-300">
                      <role.icon className="w-5 h-5 text-[var(--color-gold)]" />
                    </div>
                    <h3 className="text-base font-bold text-[var(--color-text-primary)] mb-1.5 tracking-wide group-hover:text-[var(--color-gold)] transition-colors leading-snug">
                      {role.label}
                    </h3>
                    <p className="text-[11px] text-[var(--color-gold)] font-bold uppercase tracking-[0.16em] mb-4 opacity-80">
                      {role.mystical}
                    </p>
                    {featured[role.href] && (
                      <p className="text-xs mb-4 text-slate-300 break-words">{featured[role.href]}</p>
                    )}
                  </div>
                  <div className="pt-3 border-t border-white/5 text-xs text-[#4ADE80] group-hover:text-[#86EFAC] font-semibold flex items-center justify-center gap-1.5 transition-colors">
                    <span>Apply</span>
                    <ArrowRight size={13} className="transition-transform duration-200 group-hover:translate-x-0.5" />
                  </div>
                </Card>
              </Link>
            ))}
          </div>
        </div>
      </PageContainer>
    </Section>
  );
}
