'use client';

import { Disc3 } from 'lucide-react';
import Link from 'next/link';

interface ExploreReleaseActionProps {
  releaseSlug: string;
  title?: string;
}

export function ExploreReleaseAction({ releaseSlug, title = 'Explore Original Release' }: ExploreReleaseActionProps) {
  return (
    <Link
      href={`/release-detail/${releaseSlug}`}
      className="group flex flex-wrap items-center justify-between gap-3 min-w-0 bg-gradient-to-br from-emerald-900/60 to-slate-900 border-2 border-emerald-500/50 hover:border-emerald-400 rounded-xl p-5 transition-all duration-300 shadow-[0_0_15px_rgba(16,185,129,0.15)] hover:shadow-[0_0_25px_rgba(16,185,129,0.25)]"
    >
      <div className="flex min-w-0 flex-[1_1_160px] items-center gap-3">
        <div className="w-14 h-14 shrink-0 rounded-full bg-emerald-500/20 flex items-center justify-center group-hover:scale-110 transition-transform duration-300">
          <Disc3 className="w-7 h-7 text-emerald-400" />
        </div>
        <div>
          <p className="text-xs font-bold text-emerald-400 uppercase tracking-wider mb-1">SufiPulse Full-Length Song</p>
          <h4 className="text-white font-bold text-base [overflow-wrap:anywhere]">{title}</h4>
        </div>
      </div>
      <div className="bg-emerald-500 text-slate-900 font-bold text-sm px-4 py-2 rounded-lg group-hover:bg-emerald-400 transition-colors shrink-0">
        Listen & Lyrics
      </div>
    </Link>
  );
}
