import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ChevronLeft, Play, Star, Tv } from 'lucide-react';
import type { SeriesDetailResponse } from '../types';
import { api } from '../lib/api';
import { cn, formatEpCode, formatRuntimeMinutes, getWatchSeriesHref } from '../lib/utils';
import { ResilientPosterImage } from '../components/ResilientPosterImage';

export function SeriesDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const subjectIdParam = searchParams.get('subjectId') || undefined;
  const titleParam = searchParams.get('title') || undefined;

  const [detail, setDetail] = useState<SeriesDetailResponse | null>(null);
  const [selectedSeason, setSelectedSeason] = useState<number>(1);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadDetail = useCallback(async () => {
    if (!id) return;
    setIsLoading(true);
    setError(null);
    try {
      const data = await api.getSeriesDetail(id, {
        subjectId: subjectIdParam,
        title: titleParam,
      });
      setDetail(data);
      if (data.seasons.length > 0) {
        setSelectedSeason(data.seasons[0].season);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load series details');
    } finally {
      setIsLoading(false);
    }
  }, [id, subjectIdParam, titleParam]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  const activeSeason =
    detail?.seasons.find((s) => s.season === selectedSeason) ?? detail?.seasons[0] ?? null;
  const firstEpisode = activeSeason?.episodes[0] ?? null;

  const totalEpisodes = detail
    ? detail.seasons.reduce((acc, s) => acc + s.episodes.length, 0)
    : 0;

  if (isLoading) {
    return (
      <div className="min-h-screen bg-[#0A0D10] text-[#F5F7FA]">
        <div className="relative h-64 sm:h-80 ff-shimmer" />
        <div className="max-w-4xl mx-auto px-4 md:px-6 -mt-20 relative z-10 space-y-6">
          <div className="flex gap-4 items-end">
            <div className="w-28 sm:w-36 aspect-[2/3] rounded-2xl ff-shimmer shrink-0" />
            <div className="flex-1 space-y-2.5 pb-2">
              <div className="h-7 w-2/3 rounded ff-shimmer" />
              <div className="h-4 w-1/2 rounded ff-shimmer" />
            </div>
          </div>
          <div className="h-12 w-48 rounded-full ff-shimmer" />
          <div className="space-y-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-24 rounded-xl ff-shimmer" />
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (error || !detail) {
    return (
      <div className="min-h-screen bg-[#0A0D10] text-[#F5F7FA] flex flex-col">
        <div className="p-4">
          <button
            type="button"
            onClick={() => navigate(-1)}
            aria-label="Go back"
            className="w-11 h-11 rounded-full flex items-center justify-center bg-[#13171D] text-[#F5F7FA]"
          >
            <ChevronLeft className="w-6 h-6" />
          </button>
        </div>
        <div className="flex-1 flex flex-col items-center justify-center px-6 text-center gap-4">
          <Tv className="w-10 h-10 text-[#6B7382]" />
          <p className="text-sm text-[#9AA3B2] max-w-sm">
            {error || 'We could not load episodes for this series.'}
          </p>
          <button
            type="button"
            onClick={() => void loadDetail()}
            className="px-6 py-2.5 rounded-full bg-[#00E084] text-[#041A11] text-sm font-bold"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  const effectiveSeriesId = detail.id || id || '';
  const effectiveSubjectId = detail.subjectId || subjectIdParam || undefined;

  return (
    <div className="min-h-screen bg-[#0A0D10] text-[#F5F7FA] pb-12">
      {/* Full-bleed Backdrop Hero */}
      <div className="relative h-[280px] sm:h-[340px] lg:h-[400px] overflow-hidden">
        <ResilientPosterImage
          primaryUrl={detail.backdropUrl || detail.posterUrl}
          fallbackUrl={detail.posterUrl}
          alt={detail.title}
          priority
          imgWidth={1080}
          className="w-full h-full"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-[#0A0D10]/70 via-[#0A0D10]/25 to-[#0A0D10]" />

        <div className="absolute top-0 left-0 right-0 p-3.5 md:p-6 z-10">
          <button
            type="button"
            onClick={() => navigate(-1)}
            aria-label="Go back"
            className="w-11 h-11 rounded-full flex items-center justify-center bg-[#0A0D10]/65 backdrop-blur-md border border-white/10 text-[#F5F7FA] hover:border-[#00E084]/40 transition-colors"
          >
            <ChevronLeft className="w-6 h-6" />
          </button>
        </div>
      </div>

      <div className="max-w-4xl mx-auto px-4 md:px-6 -mt-28 sm:-mt-32 relative z-10 space-y-6">
        {/* Overlapping Poster & Metadata */}
        <div className="flex gap-4 sm:gap-6 items-end">
          <div className="w-[112px] sm:w-[148px] aspect-[2/3] rounded-2xl overflow-hidden shrink-0 ring-1 ring-white/15 shadow-2xl bg-[#090E12]">
            <ResilientPosterImage
              primaryUrl={detail.posterUrl}
              fallbackUrl={detail.backdropUrl}
              alt={detail.title}
              priority
              imgWidth={320}
              className="w-full h-full"
            />
          </div>

          <div className="flex-1 min-w-0 pb-1 space-y-2">
            <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-[#F5F7FA] leading-tight">
              {detail.title}
            </h1>

            <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm text-[#9AA3B2]">
              {detail.rating && detail.rating > 0 ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#382408] text-[#F59E0B] font-bold tabular-nums">
                  <Star className="w-3.5 h-3.5 fill-[#F59E0B]" />
                  {detail.rating.toFixed(1)}
                </span>
              ) : null}
              <span>
                {[detail.year, detail.language, detail.industry].filter(Boolean).join(' • ') || 'TV Series'}
              </span>
            </div>

            <p className="text-xs text-[#9AA3B2] tabular-nums">
              {detail.seasons.length} {detail.seasons.length === 1 ? 'Season' : 'Seasons'} ·{' '}
              {totalEpisodes} {totalEpisodes === 1 ? 'Episode' : 'Episodes'}
            </p>
          </div>
        </div>

        {/* Primary CTA */}
        {firstEpisode && (
          <div className="flex items-center gap-3">
            <Link
              to={getWatchSeriesHref({
                seriesId: effectiveSeriesId,
                season: firstEpisode.season,
                episode: firstEpisode.episode,
                subjectId: firstEpisode.subjectId || effectiveSubjectId,
                title: detail.title,
                episodeTitle: firstEpisode.title,
              })}
              className="inline-flex items-center justify-center gap-2 h-12 px-7 rounded-full bg-[#00E084] hover:bg-[#00B86B] text-[#041A11] text-sm font-bold shadow-[0_6px_22px_rgba(0,224,132,0.3)] transition-transform active:scale-95"
            >
              <Play className="w-4 h-4 fill-[#041A11]" />
              Play {formatEpCode(firstEpisode.season, firstEpisode.episode)}
            </Link>
          </div>
        )}

        {/* Synopsis */}
        {detail.overview && (
          <p className="text-sm text-[#9AA3B2] leading-relaxed max-w-2xl">{detail.overview}</p>
        )}

        {/* Genre text */}
        {detail.genre && (
          <p className="text-xs text-[#6B7382]">{detail.genre}</p>
        )}

        {/* Season Switcher Chips */}
        {detail.seasons.length > 0 && (
          <section className="space-y-4 pt-2">
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
              {detail.seasons.map((s) => {
                const active = activeSeason?.season === s.season;
                return (
                  <button
                    key={s.season}
                    type="button"
                    onClick={() => setSelectedSeason(s.season)}
                    className={cn(
                      'min-h-[40px] px-4 rounded-full text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 border transition-colors',
                      active
                        ? 'bg-[#0A3323] text-[#00E084] border-[#00E084]/50'
                        : 'bg-[#13171D] text-[#9AA3B2] border-white/[0.06] hover:text-[#F5F7FA]'
                    )}
                  >
                    Season {s.season}
                  </button>
                );
              })}
            </div>

            {/* Episode Card List */}
            {activeSeason && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {activeSeason.episodes.map((ep) => {
                  const code = formatEpCode(ep.season, ep.episode);
                  const runtime = formatRuntimeMinutes(ep.durationSec);
                  return (
                    <Link
                      key={`${ep.season}-${ep.episode}`}
                      to={getWatchSeriesHref({
                        seriesId: effectiveSeriesId,
                        season: ep.season,
                        episode: ep.episode,
                        subjectId: ep.subjectId || effectiveSubjectId,
                        title: detail.title,
                        episodeTitle: ep.title,
                      })}
                      className="group flex items-center gap-3 p-2.5 rounded-2xl bg-[#13171D] border border-white/[0.06] hover:border-[#00E084]/40 hover:bg-[#1A2029] transition-colors"
                    >
                      <div className="relative w-[124px] sm:w-[136px] aspect-[16/10] rounded-xl overflow-hidden shrink-0 bg-[#090E12]">
                        <ResilientPosterImage
                          primaryUrl={ep.thumbnailUrl || detail.backdropUrl || detail.posterUrl}
                          fallbackUrl={detail.posterUrl}
                          alt={`${detail.title} ${code}`}
                          imgWidth={320}
                          className="w-full h-full"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-[#0A0D10]/75 via-transparent to-transparent" />
                        <span className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded bg-[#0A0D10]/85 text-[10px] font-bold text-[#F5F7FA] tabular-nums">
                          {code}
                        </span>
                      </div>

                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold text-[#F5F7FA] line-clamp-2 group-hover:text-[#00E084] transition-colors">
                          {ep.title}
                        </p>
                        {runtime && (
                          <p className="mt-1 text-[11px] text-[#9AA3B2] tabular-nums">{runtime}</p>
                        )}
                      </div>

                      <span className="w-9 h-9 rounded-full shrink-0 bg-[#1A2029] group-hover:bg-[#00E084] text-[#00E084] group-hover:text-[#041A11] flex items-center justify-center transition-colors mr-1">
                        <Play className="w-4 h-4 fill-current ml-0.5" />
                      </span>
                    </Link>
                  );
                })}
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
