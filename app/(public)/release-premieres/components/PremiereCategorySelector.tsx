'use client';

import { useState, type ReactNode } from 'react';
import Image from 'next/image';
import { Play, AudioLines, Radio, ChevronDown } from 'lucide-react';

type Category = 'video' | 'audio' | 'radio';

const categories = [
  { id: 'video', title: 'SufiTube Premieres', image: '/banner28.png', icon: Play, description: 'Upcoming sacred music videos, cinematic teasers and official first screenings.', accent: '#FF0000', cta: 'View video premieres' },
  { id: 'audio', title: 'SufiWave Premieres', image: '/banner8.png', icon: AudioLines, description: 'Authorized audio first listens connected to announced releases.', accent: '#E8C77D', cta: 'View audio premieres' },
  { id: 'radio', title: 'Sufi FM Premieres', image: '/banner-sufi-fm-studio.jpg', icon: Radio, description: 'Forthcoming radio programme launches, special broadcasts and presenter-led experiences.', accent: '#93C5FD', cta: 'View radio premieres' },
] as const;

export function PremiereCategorySelector({ video, audio, radio, videoStatus, audioStatus, radioStatus, initialCategory = 'video' }: {
  video: ReactNode; audio: ReactNode; radio: ReactNode; videoStatus: string; audioStatus: string; radioStatus: string; initialCategory?: Category;
}) {
  const [selected, setSelected] = useState<Category>(initialCategory);
  const panels = { video, audio, radio };
  const statuses = { video: videoStatus, audio: audioStatus, radio: radioStatus };
  return (
    <>
      <section aria-labelledby="premiere-platforms-title" className="mb-8 md:mb-10">
        <div className="mb-7 text-center">
          <h2 id="premiere-platforms-title" className="font-serif text-3xl font-bold text-white md:text-4xl">Three Platforms. One Premiere Room.</h2>
          <p className="mt-3 text-slate-300">Discover upcoming video, audio and radio experiences in one place.</p>
        </div>
        <div className="grid grid-cols-1 gap-5 md:grid-cols-3" role="group" aria-label="Premiere categories">
          {categories.map(({ id, title, image, icon: Icon, description, accent, cta }) => (
            <button key={id} type="button" aria-pressed={selected === id} aria-controls="premiere-category-content"
              onClick={() => setSelected(id)}
              className="group flex min-w-0 w-full cursor-pointer flex-col overflow-hidden rounded-2xl border text-left bg-[#111927] transition-colors hover:bg-[#182334] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
              style={{ borderColor: selected === id ? accent : 'rgba(255,255,255,.12)' }}>
              <span className="relative block h-36 w-full">
                <Image src={image} alt="" fill sizes="(max-width: 767px) 100vw, 33vw" className="object-cover" />
              </span>
              <span className="flex flex-1 flex-col p-5 w-full">
                <span className="flex items-center gap-2 font-serif text-2xl font-bold text-white"><Icon size={20} aria-hidden="true" className="shrink-0" />{title}</span>
                <span className="mt-2 text-sm text-slate-300">{description}</span>
                <span className="my-4 text-sm font-semibold text-white">{statuses[id]}</span>
                <span className="mt-auto flex items-center gap-2 text-sm font-semibold" style={{ color: accent }}>
                  {selected === id ? 'Selected category' : cta}
                  <ChevronDown size={16} aria-hidden="true" className={selected === id ? 'rotate-180' : ''} />
                </span>
              </span>
            </button>
          ))}
        </div>
      </section>
      <div id="premiere-category-content" role="region" aria-label={categories.find(c => c.id === selected)?.title} className="scroll-mt-28">
        {panels[selected]}
      </div>
    </>
  );
}
