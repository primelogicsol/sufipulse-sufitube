"use client";

import { useState, useEffect } from 'react';
import { Menu } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import Image from 'next/image';
import { PlatformCalligraphicSignature, PlatformHeartbeatStyles } from '../ui/PlatformCalligraphicSignature';
import { DesktopNav } from './header/DesktopNav';
import { PlatformWordmark, getActivePlatform, PremieresWordmark } from './header/PlatformWordmark';
import { MobileMenu } from './header/MobileMenu';

export function Header() {
  const pathname = usePathname() || '/';
  const activePlatform = getActivePlatform(pathname);
  const [isScrolled, setIsScrolled] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);

  useEffect(() => {
    const handleScroll = () => {
      setIsScrolled(window.scrollY > 30);
    };

    handleScroll();
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 1280px)');
    const sync = () => { if (desktop.matches) setIsMobileMenuOpen(false); };
    desktop.addEventListener('change', sync);
    sync();
    return () => desktop.removeEventListener('change', sync);
  }, []);

  return (
    <>
      <header
        suppressHydrationWarning
        className={`sp-site-header fixed top-0 left-0 right-0 h-20 md:h-24 z-50 flex items-center ${isScrolled ? 'sp-site-header--scrolled' : ''}`}
      >
        <div className="w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
          {/* Main Nav (Desktop) */}
          <div className="hidden xl:flex items-center justify-between w-full">
            <DesktopNav />
          </div>

          {/* Mobile & Tablet View */}
          <div className="xl:hidden grid grid-cols-[auto_minmax(0,1fr)_auto] items-center w-full min-w-0 gap-x-2 gap-y-0 sm:gap-x-3">
            <div className={activePlatform ? "col-start-1 row-start-1 flex shrink-0 items-center gap-2.5" : "contents sm:col-start-1 sm:row-start-1 sm:flex sm:shrink-0 sm:items-center sm:gap-2.5"}>
            <div className="col-start-1 row-start-1 shrink-0 flex items-center gap-2.5">
              <Link href="/" aria-label="SufiPulse home" className="shrink-0 flex items-center">
                <Image
                  src="/sufipulse-logo-v5.png"
                  alt="SufiPulse USA"
                  width={120}
                  height={36}
                  className="h-8 sm:h-9 w-auto object-contain"
                  priority
                />
              </Link>
            </div>
            <div className={activePlatform ? "flex items-center justify-center" : "col-span-3 row-start-2 flex items-center justify-center gap-4 sm:gap-2.5"}>
              {(!activePlatform || activePlatform === 'tube') && <Link href="/releases" aria-label="SufiTube video" className="inline-flex shrink-0 min-h-9 sm:min-h-11 items-center justify-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FF343D]">
                <Image src="/sufitube-logo-v5.png" alt="SufiTube Studio USA" width={140} height={36} className="h-8 sm:h-9 w-auto object-contain" />
              </Link>}
              {(!activePlatform || activePlatform === 'wave') && <Link href="/sufiwave" aria-label="SufiWave audio" className="inline-flex shrink-0 min-h-9 sm:min-h-11 items-center justify-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E8C77D]">
                <PlatformWordmark variant="wave" />
              </Link>}
              {(!activePlatform || activePlatform === 'fm') && <Link href="/sufi-fm" aria-label="Sufi FM radio" className="inline-flex shrink-0 min-h-9 sm:min-h-11 items-center justify-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#60A5FA]">
                <PlatformWordmark variant="fm" />
              </Link>}
              {activePlatform === 'premieres' && <Link href="/release-premieres" aria-label="SufiPulse Premieres" className="inline-flex shrink-0 min-h-9 sm:min-h-11 items-center justify-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E8C77D]">
                <PremieresWordmark />
              </Link>}
            </div>
            </div>

            <div className="col-start-2 row-start-1 flex min-w-0 items-center justify-center" data-mobile-brand-signature>
              <PlatformHeartbeatStyles />
              <Link href="/" aria-label="SufiPulse, Dil Se Dil Tak, home" className={activePlatform ? "flex min-w-0 w-full max-w-[480px] flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-3 !text-white" : "flex min-w-0 w-full max-w-[480px] flex-col min-[480px]:flex-row sm:flex-col min-[900px]:flex-row items-center justify-center gap-0.5 min-[900px]:gap-3 !text-white"}>
                <span className="shrink-0 whitespace-nowrap font-serif font-bold text-[18px] min-[480px]:text-[22px] sm:text-[22px] min-[900px]:text-[36px] leading-none tracking-tight">SufiPulse</span>
                <PlatformCalligraphicSignature
                  variant="dil-se-dil-tak"
                  idPrefix="spMobileHeader"
                  animated={true}
                  className={activePlatform ? "block min-w-0 w-full max-w-[180px] sm:flex-1 sm:w-0 sm:max-w-[275px] h-auto overflow-visible" : "block min-w-0 w-full max-w-[180px] min-[480px]:flex-1 min-[480px]:w-0 sm:flex-none sm:w-full min-[900px]:flex-1 min-[900px]:w-0 min-[900px]:max-w-[275px] h-auto overflow-visible"}
                />
              </Link>
            </div>

            <button
              onClick={() => setIsMobileMenuOpen(true)}
              className="col-start-3 row-start-1 inline-flex min-h-11 min-w-11 items-center justify-center p-2 text-white hover:text-[var(--color-gold)] transition-colors rounded-lg hover:bg-white/5 cursor-pointer"
              aria-label="Open Navigation Menu"
              aria-expanded={isMobileMenuOpen}
              aria-controls={isMobileMenuOpen ? "sp-mobile-navigation" : undefined}
            >
              <Menu size={26} />
            </button>
          </div>
        </div>
      </header>

      <MobileMenu
        isOpen={isMobileMenuOpen}
        onClose={() => setIsMobileMenuOpen(false)}
      />
    </>
  );
}
