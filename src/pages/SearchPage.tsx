import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ChevronLeft,
  Clapperboard,
  Flame,
  Loader2,
  Play,
  Search,
  Star,
  Tv,
  X,
} from 'lucide-react';
import type { CatalogItem, SuggestionItem } from '../types';
import { api } from '../lib/api';
import { cn, getItemHref, shortLanguageLabel } from '../lib/utils';
import { ResilientPosterImage } from '../components/ResilientPosterImage';

const HOT_TABS = ['Hot Movies', 'Hot Series', 'Bollywood', 'Hollywood', 'Anime'] as const;
const FALLBACK_HOT_CHIPS = ['Spider-Man', 'Avengers', 'Action', 'Bollywood', 'Anime', 'Thriller'];

function rankBadgeStyle(rank: number): string {
  if (rank === 1) return 'bg-[#EC4899] text-white';
  if (rank === 2) return 'bg-[#F97316] text-white';
  if (rank === 3) return 'bg-[#F59E0B] text-[#1A1103]';
  return 'bg-[#28313E] text-[#F5F7FA]';
}

export function SearchPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialQuery = searchParams.get('q') || '';

  const [inputValue, setInputValue] = useState(initialQuery);
  const [submittedQuery, setSubmittedQuery] = useState(initialQuery);

  const [suggestions, setSuggestions] = useState<SuggestionItem[]>([]);
  const [isLoadingSuggestions, setIsLoadingSuggestions] = useState(false);

  const [results, setResults] = useState<CatalogItem[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [resultFilter, setResultFilter] = useState('All');

  const [hotTab, setHotTab] = useState<(typeof HOT_TABS)[number]>('Hot Movies');
  const [hotLists, setHotLists] = useState<Record<string, CatalogItem[]>>({});
  const [isLoadingHot, setIsLoadingHot] = useState(false);

  const inputRef = useRef<HTMLInputElement | null>(null);

  // Focus input on mount and on '/' shortcut
  useEffect(() => {
    inputRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '/' && document.activeElement !== inputRef.current) {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Load hot rankings list
  useEffect(() => {
    if (hotLists[hotTab]) return;
    let cancelled = false;
    setIsLoadingHot(true);
    const load = async () => {
      try {
        let items: CatalogItem[] = [];
        if (hotTab === 'Hot Movies') {
          items = (await api.getMovies({ limit: 15, sort: 'trending' })).items;
        } else if (hotTab === 'Hot Series') {
          items = (await api.getSeries({ limit: 15, sort: 'trending' })).items;
        } else {
          items = (await api.getMovies({ limit: 15, industry: hotTab, sort: 'trending' })).items;
        }
        if (!cancelled) {
          setHotLists((prev) => ({ ...prev, [hotTab]: items }));
        }
      } catch {
        if (!cancelled) {
          setHotLists((prev) => ({ ...prev, [hotTab]: [] }));
        }
      } finally {
        if (!cancelled) setIsLoadingHot(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [hotTab, hotLists]);

  // Dynamic hot search chips derived from trending titles
  const hotChips = useMemo(() => {
    const src = hotLists['Hot Movies'] || [];
    const derived = src
      .map((i) => i.title.split(':')[0].split('(')[0].trim())
      .filter((t) => t.length >= 3 && t.length <= 24);
    const unique = Array.from(new Set(derived)).slice(0, 8);
    return unique.length >= 4 ? unique : FALLBACK_HOT_CHIPS;
  }, [hotLists]);

  // Debounced live suggestions while typing
  useEffect(() => {
    const q = inputValue.trim();
    if (!q || q === submittedQuery) {
      setSuggestions([]);
      setIsLoadingSuggestions(false);
      return;
    }

    let cancelled = false;
    setIsLoadingSuggestions(true);
    const timer = window.setTimeout(() => {
      api
        .getSuggestions(q, 12)
        .then((res) => {
          if (!cancelled) setSuggestions(res.suggestions);
        })
        .catch(() => {
          if (!cancelled) setSuggestions([]);
        })
        .finally(() => {
          if (!cancelled) setIsLoadingSuggestions(false);
        });
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [inputValue, submittedQuery]);

  const executeSearch = useCallback(
    async (raw: string) => {
      const q = raw.trim();
      setInputValue(q);
      setSubmittedQuery(q);
      setSuggestions([]);
      setResultFilter('All');
      setSearchError(null);

      if (!q) {
        setResults([]);
        setSearchParams({}, { replace: true });
        return;
      }

      setSearchParams({ q }, { replace: true });
      setIsSearching(true);
      try {
        const [moviesRes, seriesRes] = await Promise.all([
          api.getMovies({ q, limit: 30 }).catch(() => ({ items: [] as CatalogItem[] })),
          api.getSeries({ q, limit: 30 }).catch(() => ({ items: [] as CatalogItem[] })),
        ]);
        const merged = [...moviesRes.items, ...seriesRes.items];
        const seen = new Set<string>();
        const deduped: CatalogItem[] = [];
        for (const it of merged) {
          const k = `${it.type}|${it.id}`;
          if (seen.has(k)) continue;
          seen.add(k);
          deduped.push(it);
        }
        setResults(deduped);
      } catch (err) {
        setSearchError(err instanceof Error ? err.message : 'Search failed');
      } finally {
        setIsSearching(false);
      }
    },
    [setSearchParams]
  );

  // Run initial query from URL if present
  useEffect(() => {
    if (initialQuery) {
      void executeSearch(initialQuery);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Auto-extracted Genre & Language result filter tabs
  const resultTabs = useMemo(() => {
    const extras = new Set<string>();
    for (const r of results) {
      if (r.language && r.language.length <= 16) extras.add(r.language);
      if (r.genre) {
        r.genre
          .split(/[,/|]/)
          .map((g) => g.trim())
          .filter((g) => g.length > 0 && g.length <= 16)
          .slice(0, 2)
          .forEach((g) => extras.add(g));
      }
    }
    return ['All', 'Movies', 'Series', ...Array.from(extras).slice(0, 8)];
  }, [results]);

  const filteredResults = useMemo(() => {
    if (resultFilter === 'All') return results;
    if (resultFilter === 'Movies') return results.filter((r) => r.type === 'movie');
    if (resultFilter === 'Series') return results.filter((r) => r.type === 'series');
    const needle = resultFilter.toLowerCase();
    return results.filter(
      (r) =>
        (r.language || '').toLowerCase().includes(needle) ||
        (r.genre || '').toLowerCase().includes(needle)
    );
  }, [results, resultFilter]);

  const showSuggestions = inputValue.trim().length > 0 && inputValue.trim() !== submittedQuery;
  const showResults = submittedQuery.trim().length > 0 && !showSuggestions;
  const currentHotList = hotLists[hotTab] || [];

  return (
    <div className="min-h-screen bg-[#0A0D10] text-[#F5F7FA]">
      <div className="max-w-3xl mx-auto px-4 pt-3 pb-10 space-y-5">
        {/* Top Search Bar */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void executeSearch(inputValue);
          }}
          className="sticky top-0 z-20 pt-1 pb-2 bg-[#0A0D10]/95 backdrop-blur-md flex items-center gap-2.5"
        >
          <button
            type="button"
            onClick={() => navigate(-1)}
            aria-label="Go back"
            className="w-11 h-11 rounded-full shrink-0 flex items-center justify-center text-[#F5F7FA] hover:bg-[#1A2029] transition-colors"
          >
            <ChevronLeft className="w-6 h-6" />
          </button>

          <div className="relative flex-1">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#00E084] pointer-events-none" />
            <input
              ref={inputRef}
              type="text"
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              placeholder="Search movies, series, anime..."
              className="w-full h-11 pl-10 pr-10 rounded-full bg-[#13171D] border border-[#28313E] text-sm text-[#F5F7FA] placeholder:text-[#6B7382] focus:outline-none focus:border-[#00E084]"
            />
            {inputValue && (
              <button
                type="button"
                onClick={() => {
                  setInputValue('');
                  setSubmittedQuery('');
                  setResults([]);
                  setSuggestions([]);
                  setSearchParams({}, { replace: true });
                  inputRef.current?.focus();
                }}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full flex items-center justify-center text-[#9AA3B2] hover:text-[#F5F7FA]"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </form>

        {/* Phase 2: Live Typing Suggestions */}
        {showSuggestions && (
          <div className="space-y-1">
            {isLoadingSuggestions && (
              <div className="flex items-center gap-2 px-3 py-3 text-xs text-[#9AA3B2]">
                <Loader2 className="w-4 h-4 text-[#00E084] animate-spin" />
                Searching suggestions...
              </div>
            )}
            {suggestions.map((sug) => (
              <button
                key={`${sug.type}-${sug.id}`}
                type="button"
                onClick={() => void executeSearch(sug.title)}
                className="w-full min-h-[48px] flex items-center gap-3 px-3 py-2.5 rounded-xl hover:bg-[#13171D] text-left transition-colors"
              >
                <Search className="w-4 h-4 text-[#6B7382] shrink-0" />
                <span className="flex-1 text-sm text-[#F5F7FA] truncate">{sug.title}</span>
                <span className="text-[11px] text-[#9AA3B2] shrink-0">
                  {[sug.type === 'series' ? 'Series' : 'Movie', sug.year].filter(Boolean).join(' · ')}
                </span>
              </button>
            ))}
            {!isLoadingSuggestions && suggestions.length === 0 && (
              <button
                type="button"
                onClick={() => void executeSearch(inputValue)}
                className="w-full min-h-[48px] flex items-center gap-3 px-3 py-2.5 rounded-xl hover:bg-[#13171D] text-left text-sm text-[#00E084]"
              >
                <Search className="w-4 h-4 shrink-0" />
                Search for &ldquo;{inputValue.trim()}&rdquo;
              </button>
            )}
          </div>
        )}

        {/* Phase 3: Submitted Search Results */}
        {showResults && (
          <div className="space-y-4">
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
              {resultTabs.map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setResultFilter(tab)}
                  className={cn(
                    'h-8 px-3.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 border transition-colors',
                    resultFilter === tab
                      ? 'bg-[#0A3323] text-[#00E084] border-[#00E084]/45'
                      : 'bg-[#13171D] text-[#9AA3B2] border-white/[0.06] hover:text-[#F5F7FA]'
                  )}
                >
                  {tab}
                </button>
              ))}
            </div>

            {isSearching ? (
              <div className="space-y-3">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div key={i} className="flex items-center gap-3 p-2">
                    <div className="w-[56px] h-[78px] rounded-lg ff-shimmer shrink-0" />
                    <div className="flex-1 space-y-2">
                      <div className="h-4 w-3/4 rounded ff-shimmer" />
                      <div className="h-3 w-1/2 rounded ff-shimmer" />
                    </div>
                  </div>
                ))}
              </div>
            ) : searchError ? (
              <div className="py-12 text-center space-y-3">
                <p className="text-sm text-[#FB7185]">{searchError}</p>
                <button
                  type="button"
                  onClick={() => void executeSearch(submittedQuery)}
                  className="px-5 py-2 rounded-full bg-[#00E084] text-[#041A11] text-sm font-bold"
                >
                  Retry
                </button>
              </div>
            ) : filteredResults.length === 0 ? (
              <div className="py-16 text-center text-sm text-[#9AA3B2]">
                No results found for &ldquo;{submittedQuery}&rdquo;.
              </div>
            ) : (
              <div className="divide-y divide-white/[0.06]">
                {filteredResults.map((item) => (
                  <CompactMediaRow key={`${item.type}-${item.id}`} item={item} />
                ))}
              </div>
            )}
          </div>
        )}

        {/* Phase 1: Idle / Empty Query (Hot Chips + Hot Rankings) */}
        {!showSuggestions && !showResults && (
          <div className="space-y-6">
            {/* Hot Search Chips */}
            <section className="space-y-3">
              <div className="flex items-center gap-1.5">
                <Flame className="w-4 h-4 text-[#FF5A4E] fill-[#FF5A4E]/80" />
                <h2 className="font-display text-sm font-bold text-[#F5F7FA]">Hot Searches</h2>
              </div>
              <div className="flex flex-wrap gap-2">
                {hotChips.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    onClick={() => void executeSearch(chip)}
                    className="h-9 px-3.5 rounded-full bg-[#13171D] border border-white/[0.08] text-xs font-medium text-[#F5F7FA] hover:border-[#00E084]/45 hover:text-[#00E084] transition-colors"
                  >
                    {chip}
                  </button>
                ))}
              </div>
            </section>

            {/* Hot Ranking Tabs */}
            <section className="space-y-3">
              <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
                {HOT_TABS.map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setHotTab(tab)}
                    className={cn(
                      'h-8 px-3.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 border transition-colors',
                      hotTab === tab
                        ? 'bg-[#0A3323] text-[#00E084] border-[#00E084]/45'
                        : 'bg-[#13171D] text-[#9AA3B2] border-white/[0.06] hover:text-[#F5F7FA]'
                    )}
                  >
                    {tab}
                  </button>
                ))}
              </div>

              {isLoadingHot && currentHotList.length === 0 ? (
                <div className="space-y-3">
                  {Array.from({ length: 6 }).map((_, i) => (
                    <div key={i} className="flex items-center gap-3 p-2">
                      <div className="w-[56px] h-[78px] rounded-lg ff-shimmer shrink-0" />
                      <div className="flex-1 space-y-2">
                        <div className="h-4 w-3/4 rounded ff-shimmer" />
                        <div className="h-3 w-1/2 rounded ff-shimmer" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="divide-y divide-white/[0.06]">
                  {currentHotList.map((item, idx) => (
                    <CompactMediaRow key={`${item.type}-${item.id}`} item={item} rank={idx + 1} />
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}

function CompactMediaRow({ item, rank }: { item: CatalogItem; rank?: number }) {
  const href = getItemHref(item);
  const lang = shortLanguageLabel(item);

  return (
    <Link
      to={href}
      className="group flex items-center gap-3.5 py-3 px-1.5 rounded-xl hover:bg-[#13171D]/80 transition-colors min-h-[48px]"
    >
      <div className="relative w-[56px] h-[78px] rounded-lg overflow-hidden shrink-0 bg-[#13171D] ring-1 ring-white/[0.06]">
        <ResilientPosterImage
          primaryUrl={item.posterUrl}
          fallbackUrl={item.backdropUrl}
          alt={item.title}
          imgWidth={180}
          className="w-full h-full"
        />
        {rank !== undefined && (
          <span
            className={cn(
              'absolute top-0 left-0 px-1.5 py-0.5 rounded-br-md text-[10px] font-extrabold tabular-nums leading-none',
              rankBadgeStyle(rank)
            )}
          >
            {rank}
          </span>
        )}
      </div>

      <div className="flex-1 min-w-0">
        <p className="text-[14px] font-semibold text-[#F5F7FA] leading-snug line-clamp-2 group-hover:text-[#00E084] transition-colors">
          {item.title}
        </p>
        <div className="mt-1.5 flex items-center flex-wrap gap-1.5 text-[11px] text-[#9AA3B2]">
          {item.type === 'series' ? (
            <Tv className="w-3 h-3 text-[#00E084] shrink-0" />
          ) : (
            <Clapperboard className="w-3 h-3 text-[#00E084] shrink-0" />
          )}
          {item.rating && item.rating > 0 ? (
            <span className="inline-flex items-center gap-0.5 text-[#F59E0B] font-semibold tabular-nums">
              <Star className="w-2.5 h-2.5 fill-[#F59E0B]" />
              {item.rating.toFixed(1)}
            </span>
          ) : null}
          <span className="truncate">
            {[item.year, item.industry, lang || item.genre?.split(',')[0]].filter(Boolean).join(' | ')}
          </span>
        </div>
      </div>

      <span
        className="w-10 h-10 rounded-full shrink-0 bg-[#1A2029] group-hover:bg-[#00E084] text-[#00E084] group-hover:text-[#041A11] border border-[#00E084]/30 flex items-center justify-center transition-colors"
        aria-hidden="true"
      >
        <Play className="w-4 h-4 fill-current ml-0.5" />
      </span>
    </Link>
  );
}
