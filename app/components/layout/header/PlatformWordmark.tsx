// Shared original SufiTube artwork, clipped to reuse its lettering without changing the source.
export function PlatformWordmark({ variant, className = 'block h-8 sm:h-9 w-auto shrink-0' }: { variant: 'wave' | 'fm'; className?: string }) {
  const wave = variant === 'wave';
  const width = wave ? 500 : 415;
  const end = width - 22;
  const badgeWidth = end - 195;
  const color = wave ? '#B89958' : '#1D4ED8';
  const tint = wave ? 'hue-rotate(43deg) saturate(0.62)' : 'hue-rotate(221deg)';
  const sprite = '/brand/sufitube-shared-lettering.webp';
  return (
    <svg viewBox={`0 0 ${width} 195`} aria-hidden="true" className={className}>
      <svg x="0" y="0" width="195" height="138" viewBox="0 0 195 138" overflow="hidden">
        <image href={sprite} width="480" height="195" />
      </svg>
      <rect x="195" y="16" width={badgeWidth} height="121" rx="29" fill={color} />
      <text x={195 + badgeWidth / 2} y="118" textAnchor="middle" fontFamily="Arial Narrow, Arial, sans-serif" fontSize="113" fontWeight="700" letterSpacing="-4" textLength={badgeWidth - 35} lengthAdjust="spacingAndGlyphs" fill={wave ? '#101010' : '#FFFFFF'}>{wave ? 'Wave' : 'FM'}</text>
      <svg x="14" y="137" width="194" height="52" viewBox="30 137 194 52" overflow="hidden">
        <image href={sprite} width="480" height="195" style={{filter:tint}} />
      </svg>
      <text x="217" y="178" fontFamily="Arial, sans-serif" fontSize="38" fontWeight="700" fill="#FFFFFF" textLength={width - 283} lengthAdjust="spacingAndGlyphs">{wave ? 'AUDIO' : 'RADIO'}</text>
      <svg x={width - 61} y="145" width="49" height="37" viewBox="416 145 49 37" overflow="hidden">
        <image href={sprite} width="480" height="195" style={{filter:tint}} />
      </svg>
    </svg>
  );
}

export function getActivePlatform(pathname: string) {
  const inRoute = (base: string) => pathname === base || pathname.startsWith(base + '/');
  return inRoute('/sufiwave') ? 'wave' : inRoute('/sufi-fm') ? 'fm' : inRoute('/release-premieres') ? 'premieres' : (inRoute('/sufitube') || inRoute('/releases') || inRoute('/release-detail')) ? 'tube' : null;
}

export function PremieresWordmark() {
  return <span aria-hidden="true" className="flex flex-col items-center justify-center whitespace-nowrap leading-none">
    <span className="rounded-[3px] bg-[#25354D] px-[4px] py-[2px] font-serif text-[14px] sm:text-[17px] font-bold !text-white">Premieres</span>
    <span className="mt-[2px] text-[7px] sm:text-[8px] font-semibold leading-none tracking-wide !text-[#E8C77D]">SufiPulse</span>
  </span>;
}
