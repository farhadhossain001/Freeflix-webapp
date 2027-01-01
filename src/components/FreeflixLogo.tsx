interface FreeflixLogoProps {
  size?: 'sm' | 'md' | 'lg';
  showWordmark?: boolean;
}

export function FreeflixLogo({ size = 'md', showWordmark = false }: FreeflixLogoProps) {
  const boxSize = size === 'sm' ? 'w-8 h-8 rounded-[10px]' : size === 'lg' ? 'w-11 h-11 rounded-2xl' : 'w-10 h-10 rounded-xl';
  const iconSize = size === 'sm' ? 'w-5 h-5' : size === 'lg' ? 'w-7 h-7' : 'w-6 h-6';

  return (
    <span className="inline-flex items-center gap-2.5 select-none shrink-0">
      <span
        className={`${boxSize} relative flex items-center justify-center bg-[#090E12] border border-[#00E084]/30 shadow-[0_4px_16px_rgba(0,224,132,0.12)]`}
        aria-hidden="true"
      >
        <svg viewBox="0 0 64 64" fill="none" className={iconSize}>
          <defs>
            <linearGradient id="ff-logo-grad" x1="16" y1="12" x2="48" y2="52" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#34F5A4" />
              <stop offset="50%" stopColor="#00E084" />
              <stop offset="100%" stopColor="#009E5C" />
            </linearGradient>
          </defs>
          <path
            d="M19 14C19 12.8954 19.8954 12 21 12H45C46.1046 12 47 12.8954 47 14V19.5C47 20.6046 46.1046 21.5 45 21.5H28.5V29H41C42.1046 29 43 29.8954 43 31V35.5C43 36.6046 42.1046 37.5 41 37.5H28.5V49C28.5 50.1046 27.6046 51 26.5 51H21C19.8954 51 19 50.1046 19 49V14Z"
            fill="url(#ff-logo-grad)"
          />
          <path d="M35.5 39L48 45.5L35.5 52V39Z" fill="url(#ff-logo-grad)" fillOpacity="0.92" />
        </svg>
      </span>
      {showWordmark && (
        <span className="font-display text-lg font-extrabold tracking-tight text-[#F5F7FA] whitespace-nowrap">
          FREE<span className="text-[#00E084]">FLIX</span>
        </span>
      )}
    </span>
  );
}
