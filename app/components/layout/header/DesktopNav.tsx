"use client";
import Link from 'next/link';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import { PlatformWordmark, getActivePlatform, PremieresWordmark } from './PlatformWordmark';
import { CalendarDays } from 'lucide-react';
import { DropdownMenu } from '../../navigation/DropdownMenu';
import { DualNameDropdownMenu } from '../../navigation/DualNameDropdownMenu';
import { AvatarMenu } from '../../navigation/AvatarMenu';
import { CONTRIBUTORS_ITEMS, PRODUCTION_ITEMS, GOVERNANCE_ITEMS, ABOUT_ITEMS } from './constants';

export function DesktopNav() {
  const pathname = usePathname() || '/';
  const activePlatform = getActivePlatform(pathname);

  return (
    <nav className="flex items-center justify-between w-full text-[14px] 2xl:text-[15px]">
      <div data-desktop-brand-logos className="flex items-center gap-3 2xl:gap-4 shrink-0">
        <Link href="/" className="flex items-center gap-2.5 shrink-0 hover:opacity-90 transition-opacity">
          <Image
            src="/sufipulse-logo-v5.png"
            alt="SufiPulse USA"
            width={110}
            height={36}
            className="h-10 2xl:h-11 w-auto object-contain"
            priority
          />
          
        </Link>
        {(!activePlatform || activePlatform === 'tube') && <Link href="/releases" aria-label="SufiTube video" className="flex items-center shrink-0 hover:opacity-90 transition-opacity">
          <Image src="/sufitube-logo-v5.png" alt="SufiTube" width={140} height={36} className="h-10 2xl:h-11 w-auto object-contain" priority />
        </Link>}
        {(!activePlatform || activePlatform === 'wave') && <Link href="/sufiwave" aria-label="SufiWave audio" className="flex items-center shrink-0 hover:opacity-90 transition-opacity"><PlatformWordmark variant="wave" className="block h-10 2xl:h-11 w-auto shrink-0" /></Link>}
        {(!activePlatform || activePlatform === 'fm') && <Link href="/sufi-fm" aria-label="Sufi FM radio" className="flex items-center shrink-0 hover:opacity-90 transition-opacity"><PlatformWordmark variant="fm" className="block h-10 2xl:h-11 w-auto shrink-0" /></Link>}
        {activePlatform === 'premieres' && <Link href="/release-premieres" aria-label="SufiPulse Premieres" className="flex items-center shrink-0 hover:opacity-90 transition-opacity"><PremieresWordmark /></Link>}
      </div>

      <div className="flex items-center gap-2 2xl:gap-3">
        <Link
          href="/release-premieres"
          aria-current={pathname.startsWith('/release-premieres') ? 'page' : undefined}
          className={`inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-2 2xl:px-3.5 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#0B111E] bg-[#25354D] hover:bg-[#344963] !text-white hover:!text-white focus-visible:!text-white visited:!text-white ${(pathname.startsWith('/release-premieres')) ? 'ring-2 ring-white/80 ring-offset-2 ring-offset-[#0B111E]' : ''}`}
        >
          <CalendarDays size={15} aria-hidden="true" className="shrink-0" />
          Premieres
        </Link>
        <DualNameDropdownMenu className="text-nowrap" label="Contributors" greenTrigger items={CONTRIBUTORS_ITEMS} isActive={false} />
        <DualNameDropdownMenu className="text-nowrap" label="Studio Infrastructure" items={PRODUCTION_ITEMS} isActive={false} />
        <DualNameDropdownMenu className="text-nowrap" label="Governance" items={GOVERNANCE_ITEMS} isActive={false} />
        <DropdownMenu className="text-nowrap" label="About" items={ABOUT_ITEMS} isActive={false} />
      </div>

      <div className="shrink-0 pl-2">
        <AvatarMenu />
      </div>
    </nav>
  );
}
