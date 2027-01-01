import { useEffect, useState } from 'react';
import { Film } from 'lucide-react';
import { cn, normalizeImageUrl } from '../lib/utils';

interface ResilientPosterImageProps {
  primaryUrl?: string | null;
  fallbackUrl?: string | null;
  alt: string;
  className?: string;
  priority?: boolean;
  aspectClass?: string;
}

export function ResilientPosterImage({
  primaryUrl,
  fallbackUrl,
  alt,
  className,
  priority = false,
  aspectClass = '',
}: ResilientPosterImageProps) {
  const normPrimary = normalizeImageUrl(primaryUrl);
  const normFallback = normalizeImageUrl(fallbackUrl);

  const [stage, setStage] = useState<'primary' | 'fallback' | 'placeholder'>(() => {
    if (normPrimary) return 'primary';
    if (normFallback) return 'fallback';
    return 'placeholder';
  });
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setLoaded(false);
    if (normPrimary) setStage('primary');
    else if (normFallback) setStage('fallback');
    else setStage('placeholder');
  }, [normPrimary, normFallback]);

  const currentSrc =
    stage === 'primary' ? normPrimary : stage === 'fallback' ? normFallback : null;

  const handleError = () => {
    if (stage === 'primary' && normFallback && normFallback !== normPrimary) {
      setLoaded(false);
      setStage('fallback');
    } else {
      setStage('placeholder');
    }
  };

  if (stage === 'placeholder' || !currentSrc) {
    return (
      <div
        className={cn(
          'poster-placeholder relative flex flex-col items-center justify-center overflow-hidden bg-[#090E12] border border-[#00E084]/10',
          aspectClass,
          className
        )}
        role="img"
        aria-label={alt}
      >
        <div
          className="absolute inset-0 opacity-25 pointer-events-none"
          style={{
            background:
              'linear-gradient(125deg, transparent 22%, rgba(0,224,132,0.18) 38%, rgba(0,224,132,0.02) 52%, transparent 66%)',
          }}
        />
        <Film className="w-7 h-7 text-[#00E084]/45 mb-1.5" strokeWidth={1.6} />
        <span className="px-2 text-center text-[10px] font-medium text-[#6B7382] line-clamp-2 leading-tight">
          {alt}
        </span>
      </div>
    );
  }

  return (
    <div className={cn('relative overflow-hidden bg-[#0F1916]', aspectClass, className)}>
      {!loaded && <div className="absolute inset-0 ff-shimmer" aria-hidden="true" />}
      <img
        src={currentSrc}
        alt={alt}
        loading={priority ? 'eager' : 'lazy'}
        decoding="async"
        fetchPriority={priority ? 'high' : 'auto'}
        referrerPolicy="no-referrer"
        onLoad={() => setLoaded(true)}
        onError={handleError}
        className={cn(
          'w-full h-full object-cover transition-opacity duration-[180ms] ease-out',
          loaded ? 'opacity-100' : 'opacity-0'
        )}
      />
    </div>
  );
}
