import { Link } from 'react-router-dom';
import { Star } from 'lucide-react';
import type { CatalogItem } from '../types';
import { cn, getItemHref, shortLanguageLabel } from '../lib/utils';
import { ResilientPosterImage } from './ResilientPosterImage';

interface PosterCardProps {
  item: CatalogItem;
  rank?: number;
  className?: string;
  priority?: boolean;
}

export function PosterCard({ item, rank, className, priority = false }: PosterCardProps) {
  const badge = shortLanguageLabel(item);
  const isMulti = badge === 'Multi Audio';
  const href = getItemHref(item);

  return (
    <Link
      to={href}
      className={cn(
        'group block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00E084] rounded-xl',
        className
      )}
    >
      <div className="relative aspect-[2/3] w-full rounded-xl overflow-hidden bg-[#13171D] ring-1 ring-white/[0.06] transition-transform duration-200 group-hover:-translate-y-0.5 group-hover:ring-[#00E084]/40">
        <ResilientPosterImage
          primaryUrl={item.posterUrl}
          fallbackUrl={item.backdropUrl}
          alt={item.title}
          priority={priority}
          imgWidth={360}
          className="w-full h-full"
        />

        {/* Subtle bottom scrim for legibility */}
        <div
          className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-[#0A0D10]/90 via-[#0A0D10]/25 to-transparent pointer-events-none"
          aria-hidden="true"
        />

        {/* Top-right language / Multi Audio label */}
        {badge && (
          <span
            className={cn(
              'absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded text-[9px] font-bold tracking-tight whitespace-nowrap backdrop-blur-sm',
              isMulti
                ? 'bg-[#0A3323]/90 text-[#00E084] border border-[#00E084]/45'
                : 'bg-[#0A0D10]/80 text-[#F5F7FA]/90 border border-white/10'
            )}
          >
            {badge}
          </span>
        )}

        {/* Series indicator on top-left when type === series */}
        {item.type === 'series' && (
          <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-[#0A0D10]/80 border border-white/10 text-[9px] font-semibold text-[#9AA3B2] backdrop-blur-sm">
            Series
          </span>
        )}

        {/* Bottom-left rating star badge when unranked */}
        {!rank && item.rating && item.rating > 0 ? (
          <span className="absolute bottom-1.5 left-1.5 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[#0A0D10]/85 text-[10px] font-semibold text-[#F5F7FA] tabular-nums backdrop-blur-sm">
            <Star className="w-2.5 h-2.5 fill-[#F59E0B] text-[#F59E0B]" />
            {item.rating.toFixed(1)}
          </span>
        ) : null}

        {/* Oversized white rank number (1..12) bottom-right */}
        {rank !== undefined && rank > 0 && (
          <span
            className="rank-number-shadow font-display absolute -bottom-1.5 right-1.5 text-[42px] leading-none font-extrabold text-[#F5F7FA] select-none pointer-events-none tabular-nums"
            aria-label={`Rank ${rank}`}
          >
            {rank}
          </span>
        )}
      </div>

      <div className="mt-2 px-0.5">
        <p className="text-[13px] font-semibold text-[#F5F7FA] leading-snug line-clamp-1 group-hover:text-[#00E084] transition-colors">
          {item.title}
        </p>
        <p className="mt-0.5 text-[11px] text-[#9AA3B2] line-clamp-1 tabular-nums">
          {[item.year, item.industry || (item.type === 'series' ? 'Series' : 'Movie')]
            .filter(Boolean)
            .join(' · ')}
        </p>
      </div>
    </Link>
  );
}
