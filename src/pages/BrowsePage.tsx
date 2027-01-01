import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Loader2, Search, X } from 'lucide-react';
import type { CatalogItem } from '../types';
import { DEFAULT_INDUSTRIES } from '../types';
import { api } from '../lib/api';
import { cn, compositeKey } from '../lib/utils';
import { AppShell } from '../components/AppShell';
import { PosterCard } from '../components/PosterCard';
import { ShimmerGrid } from '../components/ShimmerRow';

interface TabFeedState {
  items: CatalogItem[];
  page: number;
  hasMore: boolean;
  isLoading: boolean;
  isLoadingMore: boolean;
  error: string | null;
  initialized: boolean;
}

const initialFeedState = (): TabFeedState => ({
  items: [],
  page: 0,
  hasMore: true,
  isLoading: false,
  isLoadingMore: false,
  error: null,
  initialized: false,
});

export function BrowsePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab: 'movies' | 'series' = searchParams.get('tab') === 'series' ? 'series' : 'movies';
  const activeIndustry = searchParams.get('industry') || 'All';
  const activeSort: 'new' | 'trending' = searchParams.get('sort') === 'trending' ? 'trending' : 'new';
  const urlQuery = searchParams.get('q') || '';

  const [queryInput, setQueryInput] = useState(urlQuery);
  const [industries, setIndustries] = useState<string[]>([...DEFAULT_INDUSTRIES]);

  const [feeds, setFeeds] = useState<{ movies: TabFeedState; series: TabFeedState }>({
    movies: initialFeedState(),
    series: initialFeedState(),
  });

  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const loadedFilterKey = useRef<{ movies: string; series: string }>({ movies: '', series: '' });

  useEffect(() => {
    setQueryInput(urlQuery);
  }, [urlQuery]);

  useEffect(() => {
    api
      .getFacets()
      .then((res) => {
        if (Array.isArray(res.industries) && res.industries.length > 0) {
          setIndustries(res.industries);
        }
      })
      .catch(() => {
        // fallback already set
      });
  }, []);

  const updateFilter = (next: Partial<{ tab: 'movies' | 'series'; industry: string; sort: 'new' | 'trending'; q: string }>) => {
    const params = new URLSearchParams(searchParams);
    if (next.tab !== undefined) params.set('tab', next.tab);
    if (next.industry !== undefined) {
      if (next.industry === 'All') params.delete('industry');
      else params.set('industry', next.industry);
    }
    if (next.sort !== undefined) params.set('sort', next.sort);
    if (next.q !== undefined) {
      if (!next.q.trim()) params.delete('q');
      else params.set('q', next.q.trim());
    }
    setSearchParams(params, { replace: true });
  };

  const fetchPage = useCallback(
    async (tab: 'movies' | 'series', pageNum: number, replace: boolean) => {
      setFeeds((prev) => ({
        ...prev,
        [tab]: {
          ...prev[tab],
          isLoading: replace,
          isLoadingMore: !replace,
          error: null,
        },
      }));

      try {
        const req = tab === 'series' ? api.getSeries : api.getMovies;
        const res = await req({
          page: pageNum,
          limit: 30,
          industry: activeIndustry,
          sort: activeSort,
          q: urlQuery,
        });

        setFeeds((prev) => {
          const existing = replace ? [] : prev[tab].items;
          const seen = new Set(existing.map(compositeKey));
          const merged = [...existing];
          for (const item of res.items) {
            const k = compositeKey(item);
            if (!seen.has(k)) {
              seen.add(k);
              merged.push(item);
            }
          }
          return {
            ...prev,
            [tab]: {
              items: merged,
              page: pageNum,
              hasMore: res.hasMore && res.items.length > 0,
              isLoading: false,
              isLoadingMore: false,
              error: null,
              initialized: true,
            },
          };
        });
      } catch (err) {
        setFeeds((prev) => ({
          ...prev,
          [tab]: {
            ...prev[tab],
            isLoading: false,
            isLoadingMore: false,
            error: err instanceof Error ? err.message : 'Failed to load catalog',
            initialized: true,
          },
        }));
      }
    },
    [activeIndustry, activeSort, urlQuery]
  );

  // Trigger initial load or reset on filter change for active tab
  useEffect(() => {
    const filterKey = `${activeTab}|${activeIndustry}|${activeSort}|${urlQuery}`;
    if (loadedFilterKey.current[activeTab] !== filterKey) {
      loadedFilterKey.current[activeTab] = filterKey;
      void fetchPage(activeTab, 1, true);
    }
  }, [activeTab, activeIndustry, activeSort, urlQuery, fetchPage]);

  const currentFeed = feeds[activeTab];

  // Infinite scroll IntersectionObserver sentinel
  useEffect(() => {
    const node = sentinelRef.current;
    if (!node) return;
    if (currentFeed.isLoading || currentFeed.isLoadingMore || !currentFeed.hasMore || currentFeed.error) {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          void fetchPage(activeTab, currentFeed.page + 1, false);
        }
      },
      { rootMargin: '600px 0px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [activeTab, currentFeed, fetchPage]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    updateFilter({ q: queryInput });
  };

  return (
    <AppShell>
      <div className="px-4 md:px-6 lg:px-10 pt-5 space-y-5 max-w-[1600px] mx-auto">
        {/* Header & Movies/Series Toggle */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="inline-flex p-1 rounded-xl bg-[#13171D] border border-white/[0.06] self-start">
            <button
              type="button"
              onClick={() => updateFilter({ tab: 'movies' })}
              className={cn(
                'min-h-[40px] px-5 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap',
                activeTab === 'movies'
                  ? 'bg-[#00E084] text-[#041A11]'
                  : 'text-[#9AA3B2] hover:text-[#F5F7FA]'
              )}
            >
              Movies
            </button>
            <button
              type="button"
              onClick={() => updateFilter({ tab: 'series' })}
              className={cn(
                'min-h-[40px] px-5 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap',
                activeTab === 'series'
                  ? 'bg-[#00E084] text-[#041A11]'
                  : 'text-[#9AA3B2] hover:text-[#F5F7FA]'
              )}
            >
              Series
            </button>
          </div>

          {/* Inline search field */}
          <form onSubmit={handleSearchSubmit} className="relative flex-1 max-w-md">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#6B7382] pointer-events-none" />
            <input
              type="search"
              value={queryInput}
              onChange={(e) => setQueryInput(e.target.value)}
              placeholder={`Search ${activeTab}...`}
              className="w-full h-11 pl-10 pr-9 rounded-full bg-[#13171D] border border-[#28313E] text-sm text-[#F5F7FA] placeholder:text-[#6B7382] focus:outline-none focus:border-[#00E084]"
            />
            {queryInput && (
              <button
                type="button"
                onClick={() => {
                  setQueryInput('');
                  updateFilter({ q: '' });
                }}
                aria-label="Clear search"
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[#6B7382] hover:text-[#F5F7FA]"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </form>
        </div>

        {/* Sort + Industry Filter Chips */}
        <div className="space-y-2.5">
          <div className="flex items-center gap-2">
            {(['new', 'trending'] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => updateFilter({ sort: s })}
                className={cn(
                  'h-8 px-3.5 rounded-full text-xs font-semibold border transition-colors whitespace-nowrap',
                  activeSort === s
                    ? 'bg-[#0A3323] text-[#00E084] border-[#00E084]/45'
                    : 'bg-[#13171D] text-[#9AA3B2] border-white/[0.06] hover:text-[#F5F7FA]'
                )}
              >
                {s === 'new' ? 'New' : 'Trending'}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
            {industries.map((ind) => {
              const active = ind === activeIndustry;
              return (
                <button
                  key={ind}
                  type="button"
                  onClick={() => updateFilter({ industry: ind })}
                  className={cn(
                    'h-8 px-3.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 border transition-colors',
                    active
                      ? 'bg-[#00E084] text-[#041A11] border-[#00E084]'
                      : 'bg-[#13171D] text-[#9AA3B2] border-white/[0.06] hover:text-[#F5F7FA] hover:border-white/15'
                  )}
                >
                  {ind}
                </button>
              );
            })}
          </div>
        </div>

        {/* Grid Body */}
        {currentFeed.isLoading && currentFeed.items.length === 0 ? (
          <ShimmerGrid count={14} />
        ) : currentFeed.items.length === 0 && !currentFeed.isLoading ? (
          <div className="py-20 text-center space-y-3">
            <p className="text-sm text-[#9AA3B2]">
              {currentFeed.error || `No ${activeTab} matched your filters.`}
            </p>
            <button
              type="button"
              onClick={() => void fetchPage(activeTab, 1, true)}
              className="px-5 py-2.5 rounded-full bg-[#00E084] text-[#041A11] text-sm font-bold"
            >
              Retry
            </button>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7 gap-3 sm:gap-4">
              {currentFeed.items.map((item) => (
                <PosterCard key={compositeKey(item)} item={item} />
              ))}
            </div>

            {/* InfiniteScrollFooter + IntersectionObserver Sentinel */}
            <div ref={sentinelRef} className="py-8 flex flex-col items-center justify-center gap-2">
              {currentFeed.isLoadingMore && (
                <div className="inline-flex items-center gap-2 text-xs text-[#9AA3B2]">
                  <Loader2 className="w-4 h-4 text-[#00E084] animate-spin" />
                  Loading more {activeTab}...
                </div>
              )}
              {!currentFeed.isLoadingMore && currentFeed.error && (
                <div className="flex flex-col items-center gap-2">
                  <p className="text-xs text-[#FB7185]">{currentFeed.error}</p>
                  <button
                    type="button"
                    onClick={() => void fetchPage(activeTab, currentFeed.page + 1, false)}
                    className="px-4 py-1.5 rounded-full bg-[#1A2029] border border-[#00E084]/40 text-xs font-semibold text-[#00E084]"
                  >
                    Retry loading more
                  </button>
                </div>
              )}
              {!currentFeed.hasMore && !currentFeed.error && currentFeed.items.length > 0 && (
                <p className="text-xs text-[#6B7382]">You&apos;ve reached the end of the list</p>
              )}
            </div>
          </>
        )}
      </div>
    </AppShell>
  );
}
