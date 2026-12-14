"use client";

import { useState, useRef, useEffect } from 'react';
import Link from 'next/link';
import { CONTRIBUTORS_ITEMS } from '../layout/header/constants';

export function HeroContributorInvite() {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;

    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setIsOpen(false);
      }
    }

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  return (
    <div ref={containerRef} className="relative inline-flex flex-wrap items-center justify-center text-[13px] sm:text-[14px] leading-relaxed">
      <span className="text-white/70">Join the World of Sufi Creativity</span>
      <span aria-hidden="true" className="mx-1.5 text-white/45">
        ·
      </span>
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-expanded={isOpen}
        aria-haspopup="true"
        aria-controls="hero-contributor-selector"
        className="group !inline-flex items-center !gap-1 !p-0 !text-[13px] sm:!text-[14px] !font-semibold text-[#4ADE80] hover:text-[#86EFAC] transition-colors cursor-pointer !bg-transparent !border-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#4ADE80] rounded-sm"
      >
        <span className="underline-offset-4 group-hover:underline">Become a Contributor</span>
        <span aria-hidden="true" className="inline-block transition-transform duration-200 group-hover:translate-x-0.5">
          →
        </span>
      </button>

      {isOpen && (
        <div
          id="hero-contributor-selector"
          role="menu"
          aria-label="Select Contributor Discipline"
          className="absolute top-full left-1/2 -translate-x-1/2 mt-3 w-[min(92vw,460px)] bg-[var(--color-slate)] border border-[var(--color-border-strong)] border-l-2 border-l-[var(--color-gold)] rounded-[var(--radius-base)] shadow-2xl p-2 z-[var(--z-dropdown)] text-left animate-[fadeSlideIn_200ms_ease-in-out]"
        >
          <div className="px-3 py-1.5 mb-1 border-b border-white/10 flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-widest text-[var(--color-gold)]">
              Select Contributor Path
            </span>
            <span className="text-[11px] text-white/50">Diwan Registry</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
            {CONTRIBUTORS_ITEMS.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                role="menuitem"
                aria-label={item.ariaLabel}
                onClick={() => setIsOpen(false)}
                className="block rounded-md px-3 py-2.5 hover:bg-[var(--color-midnight)] transition-colors group focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--color-gold)]"
              >
                <div className="flex flex-col gap-0.5">
                  <span className="text-sm font-medium text-[var(--color-text-primary)] group-hover:text-[var(--color-gold)] transition-colors">
                    {item.public}
                  </span>
                  <span className="text-xs text-[var(--color-gold)] opacity-75 group-hover:opacity-100 transition-opacity">
                    {item.mystical}
                  </span>
                </div>
              </Link>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
